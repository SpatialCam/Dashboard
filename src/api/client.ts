/**
 * 서버 REST 호출의 단일 통로. 모든 화면은 이 파일의 request() 만 쓴다.
 *
 * - 같은 출처 상대 경로 `/api/...` 만 허용 (CORS 없음, 서버 주소를 번들에 넣지 않음).
 * - 인증은 HttpOnly 쿠키(spatialcam_token) — JS 는 토큰을 보지도, 저장하지도 않는다.
 * - CSRF: `XSRF-TOKEN` 쿠키 값을 상태 변경 요청(POST·PUT·PATCH·DELETE)의 `X-XSRF-TOKEN` 헤더로 되돌려 보낸다.
 *   403 이면 `GET /api/auth/me` 로 토큰을 새로 받고 1회만 재시도한다.
 * - 오류는 ApiError(status, detail) / NetworkError 로 통일. 401 은 등록된 핸들러(로그인 화면 전환)를 부른다.
 */

import { retryAfterSeconds } from '../lib/retryAfter';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * 서버가 응답한 오류 (RFC 9457 ProblemDetail). detail 은 텍스트로만 보관하고, type 은 같은 상태 코드의 오류를
 * 구분하는 데만 쓴다(예: 검색 503 의 search-disabled / search-unavailable) — 화면에 내보내지 않는다.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly detail: string | null;
  readonly type: string | null;
  /** 429 일 때만: 다시 시도할 수 있기까지 남은 초 (본문 retryAfterSeconds → Retry-After 헤더). 모르면 null. 자동 재시도에 쓰지 않는다. */
  readonly retryAfterSeconds: number | null;

  constructor(status: number, detail: string | null, type: string | null = null, retryAfterSeconds: number | null = null) {
    super(`HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
    this.type = type;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** 서버에 닿지 못함 (오프라인, 서버 꺼짐 등). */
export class NetworkError extends Error {
  constructor() {
    super('network error');
    this.name = 'NetworkError';
  }
}

export interface RequestOptions {
  method?: HttpMethod;
  body?: unknown;
  /** false 면 401 에서 로그인 화면으로 보내지 않는다 (me·login 처럼 401 이 정상 응답인 경우). */
  redirectOn401?: boolean;
  /** true 면 성공 응답 본문을 읽지 않는다 (login: 본문의 토큰은 무시 — 보안 규칙 6.1). */
  discardBody?: boolean;
  signal?: AbortSignal;
}

export interface ApiResponse<T> {
  status: number;
  data: T;
}

const CSRF_COOKIE = 'XSRF-TOKEN';
const CSRF_HEADER = 'X-XSRF-TOKEN';
const ME_PATH = '/api/auth/me';

let unauthorizedHandler: () => void = () => {};

/** 401(로그인 만료·로그아웃됨) 때 부를 함수. App 이 등록한다. */
export function setUnauthorizedHandler(handler: () => void): void {
  unauthorizedHandler = handler;
}

/**
 * 요청 함수 밖에서 401 을 알게 됐을 때(재생 목록·영상 조각을 hls.js·브라우저가 직접 받는 경우) 같은 로그인 화면 경로로 보낸다.
 */
export function notifyUnauthorized(): void {
  unauthorizedHandler();
}

/** 서버가 준 CSRF 쿠키 값 (JS 로 읽기만 한다 — 쓰지 않는다). */
function readCsrfToken(): string | null {
  for (const part of document.cookie.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === CSRF_COOKIE) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function assertApiPath(path: string): void {
  if (!path.startsWith('/api/')) {
    throw new Error(`API path must be same-origin /api/...: ${path}`);
  }
}

async function send(path: string, opts: RequestOptions): Promise<Response> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') {
    const token = readCsrfToken();
    if (token) headers[CSRF_HEADER] = token;
  }
  try {
    return await fetch(path, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: opts.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new NetworkError();
  }
}

/** `me` 를 호출하면 서버가 XSRF-TOKEN 쿠키를 (재)발급한다. 결과는 쓰지 않는다. */
async function refreshCsrfToken(): Promise<void> {
  try {
    await fetch(ME_PATH, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
  } catch {
    // 재시도 요청이 NetworkError 로 다시 드러난다
  }
}

interface Problem {
  detail: string | null;
  type: string | null;
  /** 본문의 retryAfterSeconds (검사 전 원값 — retryAfterSeconds() 가 숫자만 받는다) */
  retryAfter: unknown;
}

/** ProblemDetail 의 detail·type(문자열)·retryAfterSeconds 만 꺼낸다. 다른 필드·HTML 은 쓰지 않는다. */
async function readProblem(res: Response): Promise<Problem> {
  const none: Problem = { detail: null, type: null, retryAfter: null };
  const contentType = res.headers.get('Content-Type') ?? '';
  if (!contentType.includes('json')) return none;
  try {
    const body: unknown = await res.json();
    if (!body || typeof body !== 'object') return none;
    const { detail, type, retryAfterSeconds: retryAfter } = body as {
      detail?: unknown;
      type?: unknown;
      retryAfterSeconds?: unknown;
    };
    return {
      detail: typeof detail === 'string' ? detail : null,
      type: typeof type === 'string' ? type : null,
      retryAfter,
    };
  } catch {
    // 본문이 JSON 이 아님
  }
  return none;
}

export async function requestWithStatus<T>(path: string, opts: RequestOptions = {}): Promise<ApiResponse<T>> {
  assertApiPath(path);
  const method = opts.method ?? 'GET';
  let res = await send(path, opts);

  // 상태 변경 요청의 403 = CSRF 토큰 없음/불일치일 수 있다 → 토큰 새로 받고 1회만 재시도.
  // 재시도도 403 이면 권한 문제(운영자 계정 등)로 보고 그대로 올린다.
  if (res.status === 403 && method !== 'GET') {
    await refreshCsrfToken();
    res = await send(path, opts);
  }

  if (!res.ok) {
    const { detail, type, retryAfter } = await readProblem(res);
    if (res.status === 401 && opts.redirectOn401 !== false) unauthorizedHandler();
    // 429: 남은 시간만 싣는다 — 다시 보내는 건 사용자가 정한다(자동 재시도 없음)
    const wait = res.status === 429 ? retryAfterSeconds(retryAfter, res.headers.get('Retry-After')) : null;
    throw new ApiError(res.status, detail, type, wait);
  }

  if (opts.discardBody || res.status === 204) {
    return { status: res.status, data: undefined as T };
  }
  const type = res.headers.get('Content-Type') ?? '';
  if (!type.includes('json')) {
    return { status: res.status, data: undefined as T };
  }
  return { status: res.status, data: (await res.json()) as T };
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  return (await requestWithStatus<T>(path, opts)).data;
}
