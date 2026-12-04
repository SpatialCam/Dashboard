import type { FeedEvent } from '../api/types';

/*
 * 카드 대화상자의 "도착 전 이동 장면" (서버 6bbeca4 arrivedVia, 12-04) 상태 규칙 — React·fetch 없이 시험한다.
 * EventCard 의 EventDialog 가 GET /api/events/{arrivedVia.eventId} 결과를 이 규칙으로 화면 상태에 옮긴다.
 */

export type ViaState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'notFound' }
  | { status: 'ready'; event: FeedEvent };

/**
 * 요청을 시작할 때의 상태. 이미 보여 주던 장면을 다시 받는 경우(서명 링크 만료 재조회)는 그 장면을 그대로 두고
 * 새 응답으로 바꾼다 — 재생 중인 영상이 "불러오는 중…" 으로 사라지지 않게. 처음·오류 뒤 재시도는 "불러오는 중".
 */
export function viaStart(prev: ViaState, reload: boolean): ViaState {
  return reload && prev.status === 'ready' ? prev : { status: 'loading' };
}

/**
 * 실패 → 상태. null = 화면을 바꾸지 않는다(401 은 client 가 로그인 화면으로 보낸다).
 * 404 = 남의 것·없음(삭제) → "찾을 수 없음", 그 밖(네트워크·5xx) → 오류 문구 + 다시 시도.
 */
export function viaFailure(status: number | null, message: string): ViaState | null {
  if (status === 401) return null;
  if (status === 404) return { status: 'notFound' };
  return { status: 'error', message };
}
