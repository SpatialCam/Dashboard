import { ApiError, NetworkError } from '../api/client';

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
  'reset token is invalid or expired': '재설정 시간이 지났거나 이미 사용된 요청입니다. 비밀번호 찾기를 처음부터 다시 해 주세요.',
  'invalid camera id or device secret': '카메라 ID 또는 기기 비밀번호가 올바르지 않습니다.',
  "cameraId must be 1-64 characters of letters, digits, '.', '_', ':' or '-'": '카메라 ID 형식이 올바르지 않습니다 (영문·숫자·. _ : - 1~64자).',
  'username and password are required': '아이디와 비밀번호를 입력해 주세요.',
};

export const MESSAGES = {
  network: '서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.',
  unauthorized: '로그인이 필요합니다.',
  forbidden: '이 작업을 할 권한이 없습니다.',
  notFound: '이미 삭제되었거나 접근할 수 없습니다.',
  conflict: '다른 곳에서 먼저 처리되었습니다.',
  tooMany: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
  generic: '일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.',
  badRequest: '입력한 값을 확인해 주세요.',
} as const;

/** 서버 detail(400) → 한국어. 모르는 문구는 그대로 (텍스트로만 렌더되므로 안전), 너무 길면 일반 문구. */
export function translateDetail(detail: string | null): string {
  if (!detail) return MESSAGES.badRequest;
  const known = KNOWN_DETAILS[detail];
  if (known) return known;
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
      return MESSAGES.tooMany;
    default:
      return MESSAGES.generic;
  }
}

export function isStatus(err: unknown, status: number): boolean {
  return err instanceof ApiError && err.status === status;
}
