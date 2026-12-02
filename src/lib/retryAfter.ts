/**
 * 429 의 "언제 다시 시도할 수 있나" (서버 시도 횟수 제한 — login·recovery·카메라 등록).
 *
 * 서버는 problem+json `{type: "urn:spatialcam:problem:too-many-attempts", retryAfterSeconds}` 와 같은 값의 `Retry-After`
 * (정수 초, 올림, 1 이상) 헤더를 준다. 화면은 자동으로 다시 시도하지 않고 남은 시간만 알린다 — 기다렸다 보내도 잠금 중
 * 실패는 잠금을 늘리지 않지만, 사용자가 모르는 사이 요청이 나가지 않게.
 * SSE 연결 상한의 429(본문 없음)는 realtime/stream.ts 가 따로 다룬다.
 *
 * 다른 모듈을 값으로 import 하지 않는다 — `npm run test` 가 번들러 없이 바로 읽는다(searchFormat.ts 와 같은 규칙).
 */

/** 서버가 시도 횟수 제한으로 잠갔을 때의 ProblemDetail type. */
export const PROBLEM_TOO_MANY_ATTEMPTS = 'urn:spatialcam:problem:too-many-attempts';

/**
 * 보여 줄 수 있는 최대 대기(24시간). 넘으면 값을 믿지 않고 "잠시 후" 문구로 — 잘못된 값이 "1.6e+19분" 처럼 보이지 않게.
 * 서버 기본 잠금은 15분이다.
 */
export const MAX_RETRY_AFTER_SECONDS = 24 * 60 * 60;

/** 본문 값으로 쓸 수 있나: 0 초과 ~ 24시간 이하 유한 수(초, 내림). 0·음수·너무 큰 값·숫자 아님은 null. */
function bodySeconds(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_RETRY_AFTER_SECONDS) return null;
  return Math.max(1, Math.floor(value));
}

/**
 * 남은 시간: 본문 retryAfterSeconds(0 초과일 때만)를 먼저, 아니면 Retry-After 헤더의 정수 초(숫자만 — "60, 60" 처럼
 * 헤더가 둘 합쳐진 값·HTTP-date 는 읽지 않는다. 서버는 초만 보낸다 — 시계 차이로 틀린 시간을 보이느니 일반 문구).
 * 어느 쪽이든 24시간을 넘으면 null.
 */
export function retryAfterSeconds(bodyValue: unknown, header: string | null): number | null {
  const fromBody = bodySeconds(bodyValue);
  if (fromBody !== null) return fromBody;
  const h = header?.trim() ?? '';
  if (!/^\d{1,9}$/.test(h)) return null;
  const n = Number(h);
  return n <= MAX_RETRY_AFTER_SECONDS ? n : null;
}

/**
 * 서버가 준 남은 초 → "N분", 분 단위 올림(14분 1초 → 15분, 40초 → 1분 — 기다린 뒤엔 확실히 풀려 있게). 0 이하도 1분.
 * 잠금 시간을 화면에 고정하지 않는다 — 서버 설정(spatialcam.auth.attempts.*.lockout)이 바뀌어도 응답 값을 따른다.
 */
export function waitLabel(secs: number): string {
  return `${Math.max(1, Math.ceil(secs / 60))}분`;
}

/**
 * 429 화면 문구. 시도 횟수 제한(type 일치)은 "실패한 시도" 로, 그 밖의 429 는 "요청" 으로 쓴다 — 배포 앞단 nginx limit_req 는
 * 본문(HTML)·Retry-After 없이 429 를 먼저 낼 수 있다(type·retryAfter 모두 null → 시간 없는 문구, 헤더만 있으면 그 값).
 * 남은 시간을 모르면 시간 없이. 문구는 응답 시점 기준이다(카운트다운하지 않음).
 */
export function tooManyMessage(type: string | null, retryAfter: number | null): string {
  const head = type === PROBLEM_TOO_MANY_ATTEMPTS ? '실패한 시도가 너무 많습니다.' : '요청이 많습니다.';
  return retryAfter === null
    ? `${head} 잠시 후 다시 시도해 주세요.`
    : `${head} ${waitLabel(retryAfter)} 후에 다시 시도해 주세요.`;
}
