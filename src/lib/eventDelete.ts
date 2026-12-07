import { ApiError } from '../api/client';
import type { FeedEvent } from '../api/types';
import { errorMessage } from './errors';

/*
 * 이벤트 삭제 (DELETE /api/events/{id}, SSE event.deleted) 의 화면 규칙 — React·fetch 없이 시험한다.
 * 피드·사람별 목록·검색 결과가 같이 쓴다. 목록 요청과의 경합(재조회·더 보기)은 lib/listGuard.ts.
 */

/**
 * 삭제 버튼을 내지 않는 종류 — **종류 조건은 여기 한 곳**.
 * 지금은 비어 있다: 서버 b994f81 부터 처음 보는 사람 감지(UNKNOWN_DETECTED)도 지울 수 있다. 그 전 서버는 그 종류에
 * 409 를 주는데, 서버 버전을 알 길이 없으므로 버튼은 내고 409 를 "지금은 지울 수 없음" 으로 받는다(deleteFailure).
 * 모르는 종류("기타 이벤트")도 서버가 받으므로 버튼을 낸다.
 */
const NOT_DELETABLE_TYPES: ReadonlySet<string> = new Set();

/** 이 종류는 카드 대화상자에 "삭제" 를 보여 준다. */
export function isDeletable(type: string): boolean {
  return !NOT_DELETABLE_TYPES.has(type);
}

/** 처음 보는 사람 감지 — 영상 없이 얼굴 사진만 있는 카드. 지우면 그 사진과 후보가 같이 사라진다. */
const DETECTION_TYPE = 'UNKNOWN_DETECTED';

/** 확인 창: 병합 클립·겹치는 체류의 녹화처럼 다른 이벤트와 같이 쓰는 영상은 서버가 남긴다 (검토 S2) */
export const DELETE_SHARED_NOTE = '다른 이벤트와 함께 쓰는 영상은 그 이벤트에 남습니다.';

/*
 * 감지 카드 확인 창 문구 — **여기 한 곳** (12-08, 서버 9776a91·80c7dc0 기준).
 */
/**
 * 이름 없는 후보였던 감지 (서버 ① 9776a91 "엣지가 지운 후보를 잊음"): 엣지가 그 로컬 번호를 잊어, 그 사람이 다시 보이면
 * 새 번호의 새 후보로 올라온다 — 화면에 있으면 곧바로일 수 있다.
 * **①은 12/10 데모 전에 빠질 수 있다** — 빠지면 이 상수만 옛 문구로 되돌린다:
 * '이름 없는 후보라면 ‘후보’ 목록에서도 사라지며, 이 사람은 한동안 후보에 다시 나타나지 않습니다.'
 */
export const DETECTION_CANDIDATE_NOTE =
  '이름 없는 후보라면 ‘후보’ 목록에서도 사라지며, 카메라가 이 사람을 다시 처음 보는 사람으로 인식합니다(지금 카메라 앞에 있으면 곧 새 후보로 나타날 수 있습니다).';
/**
 * 이미 사람에 합쳐진 감지 (서버 ② 80c7dc0): 그 사람의 인식 정보를 남은 사진으로 다시 만든다(한동안 덜 알아볼 수 있음).
 * 예외 — 남은 사진으로 만들 수 없으면(그 사람의 마지막 감지 등) 인식 정보는 그대로 남는다. EventView 로는 마지막 감지인지
 * 알 수 없어 두 경우를 한 문장(조건)으로 쓴다.
 */
export const DETECTION_MERGED_NOTE =
  '이 사람은 남은 사진으로 다시 학습되어 한동안 덜 알아볼 수 있습니다. 이 사람의 마지막 감지였다면 그대로 남으며, 이 사람을 알아보는 데 쓰인 정보는 사람을 지워야 지워집니다.';

/**
 * 감지 카드가 후보인지 이미 사람에 합쳐진 것인지 — EventView 에 그걸 직접 말해 주는 필드는 없다. personName 으로 추정한다:
 * 서버가 그 감지의 로컬 id 를 발생 시각 기준으로 등록된 사람에 풀어 이름을 채우므로, 이름이 있으면 합쳐진 감지다.
 * 이름이 없으면 후보이거나 지워진 사람에 묶였던 감지 — 그래서 후보 쪽 문구는 "후보라면" 으로 쓴다.
 */
export function detectionNote(e: Pick<FeedEvent, 'type' | 'personName'>): string | null {
  if (e.type !== DETECTION_TYPE) return null;
  return e.personName ? DETECTION_MERGED_NOTE : DETECTION_CANDIDATE_NOTE;
}

/**
 * 확인 창 본문: `{what} 지워지며 되돌릴 수 없습니다.` 뒤에 notes 를 이어 쓴다.
 * 감지 카드는 영상·설명 수정이 없고 얼굴 사진이 지워진다 — 같이 쓰는 영상 안내는 붙이지 않는다.
 */
export function deleteConfirmText(e: Pick<FeedEvent, 'type' | 'arrivedVia' | 'personName'>): { what: string; notes: string[] } {
  const detection = detectionNote(e);
  if (detection) return { what: '이 감지 기록과 얼굴 사진이', notes: [detection] };
  const cascade = deleteCascadeNote(e);
  return { what: '이 이벤트의 영상·대표 사진·고친 설명이', notes: cascade ? [cascade, DELETE_SHARED_NOTE] : [DELETE_SHARED_NOTE] };
}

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

/**
 * 후보 화면·합쳐진 사진처럼 eventId 로 묶인 다른 목록에서 지워진 것을 뺀다(후보의 eventId = 그 감지 이벤트의 id).
 * 모르는 id 는 무시. 빠진 것이 없으면 받은 배열 그대로 돌려준다(다시 그리지 않게).
 */
export function withoutEventIds<T extends { eventId: string }>(items: readonly T[], eventIds: Iterable<string>): readonly T[] {
  const gone = eventIds instanceof Set ? (eventIds as ReadonlySet<string>) : new Set(eventIds);
  if (gone.size === 0) return items;
  const kept = items.filter((u) => !gone.has(u.eventId));
  return kept.length === items.length ? items : kept;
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
 * - blocked: 409 → 창 안에 "지금은 지울 수 없음". 뜻이 둘이라 문구 하나로 받는다: 새 서버는 감지를 지우는 순간 그 감지가
 *   사람에 합쳐지는 중이었다(드묾, 다시 보내면 된다), 옛 서버(b994f81 전)는 감지 종류를 아직 못 지운다(다시 눌러도 같다).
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
export const EVENT_DELETE_BLOCKED = '지금은 지울 수 없습니다. 잠시 뒤 다시 시도해 주세요.';
/** 보고 있던(대화상자·설명 고치기) 이벤트가 다른 곳에서 지워졌을 때 */
export const EVENT_DELETED_ELSEWHERE = '보고 있던 이벤트가 삭제되었습니다.';

/**
 * 확인 창의 [삭제] 한 번의 결과 (EventDeleteDialog 가 그대로 화면에 옮긴다 — 분기를 React 없이 시험하려고 뺐다, 검토 S3).
 * - done: 창을 닫고 카드를 뺀다 + 토스트 (204 = success, 404 = error 톤)
 * - form: 창 안에 문구. retry = 실패 뒤 포커스를 [삭제] 에 둔다 — 409 도 다시 보내면 되는 경우가 있어 지금은 항상 true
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
        return { kind: 'form', message: EVENT_DELETE_BLOCKED, retry: true };
      case 'none':
        return { kind: 'none' };
      default:
        // 서버 detail 은 보여 주지 않는다(6.7) — 400(id 128자 초과)은 화면이 만들 수 없는 요청이라 일반 문구로 충분하다
        return { kind: 'form', message: err instanceof ApiError && err.status === 400 ? DELETE_FAILED : errorMessage(err), retry: true };
    }
  }
}

const DELETE_FAILED = '이벤트를 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.';
