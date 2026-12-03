/*
 * 계정 비밀번호 변경 화면의 검사·오류 판정 (서버 안 A, 12-03). 최종 판정은 서버다 — 여기는 요청 전에 막을 수 있는 것만.
 *
 * 타입만 import 한다 — `npm run test` 가 번들러 없이 이 파일을 바로 읽는다(retryAfter.ts 와 같은 규칙).
 */
import type { PasswordCheck } from './accountRules';

/** 어느 칸의 문제인가 — 화면이 그 칸에 포커스·aria-invalid 를 건다. */
export type PasswordField = 'current' | 'next' | 'confirm';

export interface ChangeProblem {
  field: PasswordField;
  message: string;
}

/** 현재 비밀번호가 틀렸을 때의 문구(사용자 결정 12-03). */
export const WRONG_CURRENT_MESSAGE = '현재 비밀번호가 올바르지 않습니다.';

/**
 * 서버 400 detail (server-be HANDOFF 행 12-03, 서버 AuthController — 문자열 그대로). 문구 번역은 errors.ts KNOWN_DETAILS.
 * 서버 검사 순서: 빈 현재 → 새 = 현재 → 정책 → 잠금 → 현재 비밀번호 확인. 형식 오류는 시도로 세지 않는다.
 */
export const WRONG_CURRENT_DETAILS: readonly string[] = ['current password is incorrect'];
const CURRENT_FIELD_DETAILS: readonly string[] = [...WRONG_CURRENT_DETAILS, 'current password is required'];
/** 새 비밀번호 칸의 문제: 새 = 현재 + PasswordPolicy(signup·password-reset 과 같은 문자열) */
const NEXT_FIELD_DETAILS: readonly string[] = [
  'new password must be different from the current password',
  'password is required',
  'password must be 15 to 20 characters',
  'password is too long in bytes (emoji etc. count as 4 bytes)',
  'password must not contain the username',
  'password is too easy to guess',
];

/** 409: 두 탭에서 동시에 바꿔 다른 요청이 먼저 끝남 — 비밀번호는 그 값으로 바뀌었고 이 세션은 곧 401 이 될 수 있다. */
export const CONFLICT_MESSAGE = '다른 창에서 비밀번호가 먼저 바뀌었습니다. 다시 로그인해야 할 수 있습니다.';

/** 서버 오류를 어느 칸에 걸지 (포커스·aria-invalid). 칸과 무관한 오류(429·409·5xx·형식)는 null. */
export function changeErrorField(status: number | null, detail: string | null): PasswordField | null {
  if (status !== 400 || detail === null) return null;
  if (CURRENT_FIELD_DETAILS.includes(detail)) return 'current';
  if (NEXT_FIELD_DETAILS.includes(detail)) return 'next';
  return null;
}

/**
 * 요청 전 검사. 문제가 있으면 첫 문제 하나(위 칸부터), 없으면 null.
 * 새 비밀번호 규칙은 accountRules.checkPassword 결과를 받는다(화면의 PasswordRules 와 같은 판정).
 */
export function passwordChangeProblem(input: {
  current: string;
  next: string;
  confirm: string;
  nextCheck: PasswordCheck;
}): ChangeProblem | null {
  const { current, next, confirm, nextCheck } = input;
  if (current === '') return { field: 'current', message: '현재 비밀번호를 입력해 주세요.' };
  if (!nextCheck.ok) return { field: 'next', message: '새 비밀번호 규칙을 확인해 주세요.' };
  if (next === current) return { field: 'next', message: '지금 쓰는 비밀번호와 다른 비밀번호로 정해 주세요.' };
  if (confirm !== next) return { field: 'confirm', message: '새 비밀번호 확인이 일치하지 않습니다.' };
  return null;
}

/** 서버 오류가 "현재 비밀번호 틀림" 인가 (400 + 알려진 detail). */
export function isWrongCurrentPassword(status: number | null, detail: string | null): boolean {
  return status === 400 && detail !== null && WRONG_CURRENT_DETAILS.includes(detail);
}
