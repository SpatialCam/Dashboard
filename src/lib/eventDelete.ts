import type { FeedEvent } from '../api/types';

/*
 * 이벤트 삭제 (DELETE /api/events/{id}, SSE event.deleted) 의 화면 규칙 — React·fetch 없이 시험한다.
 * 피드·사람별 목록·검색 결과가 같이 쓴다.
 */

/**
 * 삭제 버튼을 내지 않는 종류 — **종류 조건은 여기 한 곳**.
 * UNKNOWN_DETECTED 는 서버가 아직 409 로 거절한다(얼굴 사진·프로필과 얽혀 있어 다음 서버 버전에서 열림).
 * 서버가 열면 이 집합에서 빼기만 하면 된다. 모르는 종류("기타 이벤트")는 서버가 받으므로 버튼을 낸다.
 */
const NOT_DELETABLE_TYPES: ReadonlySet<string> = new Set(['UNKNOWN_DETECTED']);

/** 이 종류는 카드 대화상자에 "삭제" 를 보여 준다. */
export function isDeletable(type: string): boolean {
  return !NOT_DELETABLE_TYPES.has(type);
}

/**
 * 확인 창의 "함께 지워지는 것" 안내. 체류(LOITERING) 카드를 지우면 서버가 같은 체류의 시작·종료 이벤트와 그 카드에 접혀
 * 있던 도착(arrivedVia)을 같이 지운다. 쓰러짐·이동은 그 이벤트 하나만 → null.
 */
export function deleteCascadeNote(e: Pick<FeedEvent, 'type'>): string | null {
  return e.type === 'LOITERING'
    ? '같은 체류의 ‘오래 머무름’·‘자리 떠남’ 카드와 도착 전 이동 장면도 함께 삭제됩니다.'
    : null;
}

/**
 * SSE event.deleted 의 data(`{cameraId, eventIds: [...]}`)에서 지워진 id 목록. 문자열이 아닌 값·빈 문자열은 버린다.
 * 형식이 이상하면 빈 배열 — 화면은 아무것도 빼지 않고 재조회만 한다.
 */
export function deletedEventIds(data: Record<string, unknown>): string[] {
  const raw = data.eventIds;
  if (!Array.isArray(raw)) return [];
  return raw.filter((id): id is string => typeof id === 'string' && id !== '');
}

/**
 * 지워진 이벤트를 목록에서 뺀다. 모르는 id 는 무시(목록 그대로). 남은 카드가 지워진 이동 장면을 가리키면(arrivedVia)
 * 그 연결도 비운다 — 대화상자의 "도착 전 이동 장면" 이 재조회를 기다리지 않고 닫히게(재생 중인 클립 포함).
 * 검색 결과의 추가 필드(score 등)는 그대로 둔다.
 */
export function removeEvents<T extends FeedEvent>(items: readonly T[], eventIds: readonly string[]): T[] {
  if (eventIds.length === 0) return [...items];
  const gone = new Set(eventIds);
  const out: T[] = [];
  for (const e of items) {
    if (gone.has(e.eventId)) continue;
    out.push(e.arrivedVia && gone.has(e.arrivedVia.eventId) ? { ...e, arrivedVia: null } : e);
  }
  return out;
}

/**
 * 삭제 요청 실패 → 화면 동작.
 * - gone: 404(남의 것·없음 — 구분 없음) → 창을 닫고 그 카드를 뺀다.
 * - blocked: 409(아직 지울 수 없는 종류) → 창 안에 안내. 다시 눌러도 같다.
 * - none: 401 — client 가 로그인 화면으로 보냈다.
 * - error: 그 밖(400·네트워크·5xx) → 창 안에 오류 문구, 다시 누를 수 있다.
 * (성공 204 와 "이미 지운 이벤트" 204 는 실패가 아니라 여기 오지 않는다.)
 */
export type DeleteFailure = 'gone' | 'blocked' | 'none' | 'error';

export function deleteFailure(status: number | null): DeleteFailure {
  if (status === 401) return 'none';
  if (status === 404) return 'gone';
  if (status === 409) return 'blocked';
  return 'error';
}

export const EVENT_DELETED = '이벤트를 삭제했습니다.';
export const EVENT_DELETE_GONE = '이미 삭제되었거나 찾을 수 없는 이벤트입니다.';
export const EVENT_DELETE_BLOCKED = '이 종류의 이벤트는 아직 삭제할 수 없습니다.';
/** 보고 있던(대화상자·설명 고치기) 이벤트가 다른 곳에서 지워졌을 때 */
export const EVENT_DELETED_ELSEWHERE = '보고 있던 이벤트가 삭제되었습니다.';
