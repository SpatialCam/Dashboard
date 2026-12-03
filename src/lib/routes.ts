/*
 * 탭이 아닌 화면 경로 (해시 라우팅 — hashRoute.ts): 등록된 사람 상세 `#/profiles/<profileId>`, 계정 비밀번호 변경
 * `#/account/password`. profileId 는 서버가 만든 불투명 id 라 URL 에 두어도 된다(이름·검색어·인증 정보는 두지 않는다 — 보안 6.1).
 */

/** 계정 비밀번호 변경 (헤더의 아이디 메뉴). 카메라가 없는 계정도 연다 — 처음 안내(카메라 화면으로)에서 뺀다. */
export const ACCOUNT_PASSWORD_ROUTE = 'account/password';

export function isAccountRoute(route: string): boolean {
  return route === ACCOUNT_PASSWORD_ROUTE;
}

const PROFILE_PREFIX = 'profiles/';
/** 서버 GET /api/events?profileId= 의 상한 (넘으면 400). */
export const MAX_PROFILE_ID_LENGTH = 64;

/** 등록된 사람 상세의 경로 (navigate·href 에 넣는 값, 앞의 `#/` 없이). */
export function profileRoute(profileId: string): string {
  return `${PROFILE_PREFIX}${encodeURIComponent(profileId)}`;
}

/**
 * `profiles/<id>` 이면 그 profileId, 아니면 null. 서버가 400 으로 거절할 값(빈 값·공백만·64자 초과)과 깨진 퍼센트
 * 인코딩, 하위 경로(`profiles/a/b`)도 null — 그런 주소는 목록 화면으로 보낸다.
 */
export function parseProfileRoute(route: string): string | null {
  if (!route.startsWith(PROFILE_PREFIX)) return null;
  const raw = route.slice(PROFILE_PREFIX.length);
  if (raw === '' || raw.includes('/')) return null;
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (id.trim() === '' || id.length > MAX_PROFILE_ID_LENGTH) return null;
  return id;
}
