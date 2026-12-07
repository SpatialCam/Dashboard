import { ApiError } from '../api/client';
import type { FeedEvent } from '../api/types';
import { errorMessage } from './errors';

/*
 * 이벤트 삭제 (DELETE /api/events/{id}, SSE event.deleted) 의 화면 규칙 — React·fetch 없이 시험한다.
 * 피드·사람별 목록·검색 결과가 같이 쓴다. 목록 요청과의 경합(재조회·더 보기)은 lib/listGuard.ts.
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

/** 확인 창: 병합 클립·겹치는 체류의 녹화처럼 다른 이벤트와 같이 쓰는 영상은 서버가 남긴다 (검토 S2) */
export const DELETE_SHARED_NOTE = '다른 이벤트와 함께 쓰는 영상은 그 이벤트에 남습니다.';

/**
 * 확인 창의 "함께 지워지는 것" 안내. 체류(LOITERING) 카드를 지우면 서버가 같은 체류의 시작·종료 이벤트를 같이 지우고,
 * 그 카드에 도착이 접혀 있으면(arrivedVia) 그 이동 장면도 지운다 — 접힌 도착이 없으면 언급하지 않는다(검토 S2).
 * 쓰러짐·이동은 그 이벤트 하나만 → null.
 */
export function deleteCascadeNote(e: Pick<FeedEvent, 'type' | 'arrivedVia'>): string | null {
  if (e.type !== 'LOITERING') return null;
  return e.arrivedVia
    ? '같은 체류의 ‘오래 머무름’·‘자리 떠남’ 카드와 도착 전 이동 장면도 함께 삭제됩니다.'
    : '같은 체류의 ‘오래 머무름’·‘자리 떠남’ 카드도 함께 삭제됩니다.';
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

/** 화면이 지금 띄워 둔 것: 카드 대화상자(openId)와 설명 고치기(editingId). 삭제 확인 창은 여기 없다(아래). */
export interface OpenDialogs {
  openId: string | null;
  editingId: string | null;
}

/**
 * event.deleted 를 받았을 때 닫을 창 (피드·사람별 목록·검색 공용, 검토 S3).
 * - 카드 대화상자: 닫는다 — 재생 중인 HLS·클립(presigned URL 이 살아 있어도)이 함께 멈춘다.
 * - 설명 고치기: 닫는다 — 저장해도 404 다.
 * - notify: 보고 있던 것이 사라졌으니 한 번 알린다(둘 다 닫혀도 토스트 하나).
 * 삭제 확인 창은 닫지 않는다: 내 요청의 신호가 응답보다 먼저 올 수 있고, 이미 지워진 이벤트를 지워도 서버는 204 다.
 */
export function dialogsAfterDelete(
  dialogs: OpenDialogs,
  eventIds: readonly string[],
): { closeOpen: boolean; closeEditing: boolean; notify: boolean } {
  const closeOpen = dialogs.openId !== null && eventIds.includes(dialogs.openId);
  const closeEditing = dialogs.editingId !== null && eventIds.includes(dialogs.editingId);
  return { closeOpen, closeEditing, notify: closeOpen || closeEditing };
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

/**
 * 확인 창의 [삭제] 한 번의 결과 (EventDeleteDialog 가 그대로 화면에 옮긴다 — 분기를 React 없이 시험하려고 뺐다, 검토 S3).
 * - done: 창을 닫고 카드를 뺀다 + 토스트 (204 = success, 404 = error 톤)
 * - form: 창 안에 문구. retry = 다시 누를 수 있다(네트워크·5xx·400), false = 다시 눌러도 같다(409)
 * - none: 401 — 아무것도 하지 않는다(로그인 화면으로 가는 중)
 */
export type DeleteResult =
  | { kind: 'done'; message: string; tone: 'success' | 'error' }
  | { kind: 'form'; message: string; retry: boolean }
  | { kind: 'none' };

export async function requestDelete(remove: (eventId: string) => Promise<void>, eventId: string): Promise<DeleteResult> {
  try {
    await remove(eventId);
    return { kind: 'done', message: EVENT_DELETED, tone: 'success' };
  } catch (err) {
    switch (deleteFailure(err instanceof ApiError ? err.status : null)) {
      case 'gone':
        return { kind: 'done', message: EVENT_DELETE_GONE, tone: 'error' };
      case 'blocked':
        return { kind: 'form', message: EVENT_DELETE_BLOCKED, retry: false };
      case 'none':
        return { kind: 'none' };
      default:
        // 서버 detail 은 보여 주지 않는다(6.7) — 400(id 128자 초과)은 화면이 만들 수 없는 요청이라 일반 문구로 충분하다
        return { kind: 'form', message: err instanceof ApiError && err.status === 400 ? DELETE_FAILED : errorMessage(err), retry: true };
    }
  }
}

const DELETE_FAILED = '이벤트를 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.';
