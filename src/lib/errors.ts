import { ApiError, NetworkError } from '../api/client';
import { tooManyMessage } from './retryAfter';

/**
 * 오류 → 화면 문구 (HANDOFF 6.7). 반환값은 항상 텍스트로만 렌더한다.
 * 400 은 서버 detail 을 보여 주되, 알려진 문구는 한국어로 바꾼다. 5xx 는 서버 detail 을 노출하지 않는다.
 */

const KNOWN_DETAILS: Record<string, string> = {
  "username must be 3-32 characters of letters, digits, '_' or '-'": '아이디는 영문·숫자·_·- 로 3~32자여야 합니다.',
  'username is already taken': '이미 사용 중인 아이디입니다.',
  'privacy consent is required': '개인정보 처리에 동의해야 가입할 수 있습니다.',
  'password is required': '비밀번호를 입력해 주세요.',
  'password must be 15 to 20 characters': '비밀번호는 15~20자여야 합니다.',
  'password is too long in bytes (emoji etc. count as 4 bytes)': '비밀번호가 너무 깁니다. 이모지 같은 특수 문자를 줄여 주세요.',
  'password must not contain the username': '비밀번호에 아이디를 넣을 수 없습니다.',
  'password is too easy to guess': '비밀번호가 너무 쉽습니다. 짧은 문장처럼 만들어 보세요.',
  // 계정 비밀번호 변경 (POST /api/auth/password, 12-03). "current password is incorrect" 는 화면이 따로 문구를 둔다(passwordChange.ts)
  'current password is required': '현재 비밀번호를 입력해 주세요.',
  'new password must be different from the current password': '지금 쓰는 비밀번호와 다른 비밀번호로 정해 주세요.',
  'request body is not valid JSON of the expected shape': '요청을 처리하지 못했습니다. 화면을 새로 고친 뒤 다시 시도해 주세요.',
  'reset token is invalid or expired': '재설정 시간이 지났거나 이미 사용된 요청입니다. 비밀번호 찾기를 처음부터 다시 해 주세요.',
  'invalid camera id or device secret': '카메라 ID 또는 기기 비밀번호가 올바르지 않습니다.',
  "cameraId must be 1-64 characters of letters, digits, '.', '_', ':' or '-'": '카메라 ID 형식이 올바르지 않습니다 (영문·숫자·. _ : - 1~64자).',
  'username and password are required': '아이디와 비밀번호를 입력해 주세요.',
  'name is required': '이름을 입력해 주세요.',
  'name must be at most 50 characters': '이름은 50자 이하로 입력해 주세요.',
  'unknownEventIds is required': '후보를 하나 이상 선택해 주세요.',
  'unknownEventIds must not contain blanks': '선택한 후보 정보가 올바르지 않습니다. 목록을 새로 고친 뒤 다시 시도해 주세요.',
  'at most 50 unknowns per request': '한 번에 최대 50개까지 선택할 수 있습니다.',
};

/** 뒤에 id 목록이 붙는 문구 (앞부분으로 판별). */
const KNOWN_DETAIL_PATTERNS: [RegExp, string][] = [
  [/^unknowns from different cameras cannot be merged/, '같은 카메라의 후보끼리만 한 사람으로 묶을 수 있습니다.'],
  [/^unknown \S+ is from camera /, '이 사람과 다른 카메라의 후보는 붙일 수 없습니다.'],
];

export const MESSAGES = {
  network: '서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.',
  unauthorized: '로그인이 필요합니다.',
  forbidden: '이 작업을 할 권한이 없습니다.',
  notFound: '이미 삭제되었거나 접근할 수 없습니다.',
  conflict: '다른 곳에서 먼저 처리되었습니다.',
  generic: '일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
  badRequest: '입력한 값을 확인해 주세요.',
} as const;

/** 서버 detail(400) → 한국어. 모르는 문구는 그대로 (텍스트로만 렌더되므로 안전), 너무 길면 일반 문구. */
export function translateDetail(detail: string | null): string {
  if (!detail) return MESSAGES.badRequest;
  const known = KNOWN_DETAILS[detail];
  if (known) return known;
  for (const [pattern, text] of KNOWN_DETAIL_PATTERNS) {
    if (pattern.test(detail)) return text;
  }
  return detail.length <= 200 ? detail : MESSAGES.badRequest;
}

/** 이 앱이 직접 만든, 화면에 그대로 보여도 되는 한국어 오류. */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserFacingError';
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof UserFacingError) return err.message;
  if (err instanceof NetworkError) return MESSAGES.network;
  if (!(err instanceof ApiError)) return MESSAGES.generic;
  switch (err.status) {
    case 400:
      return translateDetail(err.detail);
    case 401:
      return MESSAGES.unauthorized;
    case 403:
      return MESSAGES.forbidden;
    case 404:
      return MESSAGES.notFound;
    case 409:
      return MESSAGES.conflict;
    case 429:
      // 시도 횟수 제한(login·recovery·카메라 등록): "N분 후에 다시 시도" — 자동 재시도는 하지 않는다 (retryAfter.ts)
      return tooManyMessage(err.type, err.retryAfterSeconds);
    default:
      return MESSAGES.generic;
  }
}

export function isStatus(err: unknown, status: number): boolean {
  return err instanceof ApiError && err.status === status;
}

/** ProblemDetail type 으로 구분하는 서버 오류 (rag_design 11절). */
export const PROBLEM_SEARCH_DISABLED = 'urn:spatialcam:problem:search-disabled';
export const PROBLEM_SEARCH_UNAVAILABLE = 'urn:spatialcam:problem:search-unavailable';

export function isProblem(err: unknown, type: string): boolean {
  return err instanceof ApiError && err.type === type;
}

/** 요청을 우리가 취소했다 (새 검색·화면 이탈). 오류로 보여 주지 않는다. */
export function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}
