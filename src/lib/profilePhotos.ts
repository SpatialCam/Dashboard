import type { Profile, ProfileUnknown, SnapshotCrop } from '../api/types';

/*
 * 등록된 사람 상세의 "합쳐진 사진" (R2, 사용자 요청 12-04): 사진 한 장을 이 사람에서 빼기(→ 후보 탭으로 돌아감),
 * 대표 사진(머리말의 동그란 사진) 바꾸기. 사용자 결정: 빼는 단위 = 사진 한 장, **마지막 남은 사진은 뺄 수 없음**
 * (사람을 지우려면 "사람 삭제"), 빼낸 후보의 "혹시 이 사람?" 제안에서 원래 사람을 숨기는 것은 서버가 한다.
 * 이 파일은 화면 규칙만 (서버 호출·React 없음 — node:test 로 시험).
 */

/** 마지막 남은 사진은 뺄 수 없다 (서버도 409). */
export function canDetach(count: number): boolean {
  return count > 1;
}

export const LAST_PHOTO_NOTE = '마지막 남은 사진은 뺄 수 없습니다. 이 사람을 지우려면 ‘등록된 사람’ 목록에서 삭제해 주세요.';

/** 사진 크게 보기에서 대표 사진 버튼을 어떻게 보일지. */
export type PinAction =
  /** 이 사진을 대표로 (PUT) */
  | { kind: 'pin' }
  /** 이미 사용자가 고른 대표 — 고른 것을 풀고 자동(가장 최근 사진)으로 (DELETE) */
  | { kind: 'unpin' }
  /** 버튼 없이 안내만 */
  | { kind: 'note'; note: string };

/**
 * - 대표가 아닌 사진 → "대표 사진으로". 사진이 지워졌으면(snapshotUrl null) 쓸 수 없으므로 안내만.
 * - 사용자가 고른 대표 → "자동 선택으로 되돌리기".
 * - 자동으로 고른 대표 → 안내만.
 * pinned 가 없으면(옛 서버) 자동으로 본다.
 */
export function pinAction(photo: Pick<ProfileUnknown, 'representative' | 'snapshotUrl'>, pinned: boolean | undefined): PinAction {
  if (photo.representative) {
    return pinned ? { kind: 'unpin' } : { kind: 'note', note: '지금 대표 사진입니다. 따로 고르지 않으면 가장 최근 사진이 쓰입니다.' };
  }
  if (!photo.snapshotUrl) return { kind: 'note', note: '사진 파일이 없어 대표 사진으로 쓸 수 없습니다.' };
  return { kind: 'pin' };
}

/** crop = 대표 사진의 원형 아바타에 보일 부분 저장 (같은 eventId 로 PUT + crop, 12-04) */
export type PhotoMutation = 'detach' | 'pin' | 'unpin' | 'crop';

/** 서버 R2 409 ProblemDetail type (12-04 확정). 이유 없는 기존 409 는 type 이 없다. */
export const PROBLEM_LAST_CANDIDATE = 'urn:spatialcam:problem:last-candidate';
export const PROBLEM_INVALID_VECTOR = 'urn:spatialcam:problem:invalid-vector';
export const PROBLEM_SNAPSHOT_UNAVAILABLE = 'urn:spatialcam:problem:snapshot-unavailable';

const INVALID_VECTOR_MESSAGE = '남은 사진만으로는 이 사람을 알아볼 정보를 만들 수 없어 이 사진을 뺄 수 없습니다.';
const SNAPSHOT_UNAVAILABLE_MESSAGE = '사진 파일이 없어 대표 사진으로 쓸 수 없습니다.';

/**
 * 실패 → 화면 처리. null = 이 규칙에 없는 실패(공통 오류 처리 mutationFailure 로).
 * - close: 대화상자를 닫고 토스트(사진·사람이 이미 바뀐 경우), 아니면 대화상자 안에 문구.
 * - 어느 쪽이든 화면은 목록을 다시 받는다(다른 기기에서 먼저 바꿨을 수 있음).
 *
 * 빼기 409 의 두 뜻은 ProblemDetail `type` 으로 고른다(last-candidate / invalid-vector). type 이 없으면(옛 서버)
 * 화면이 아는 남은 개수로 고르고, 2장 이상이면 두 경우를 함께 말한다(다른 기기에서 먼저 빼서 마지막이 됐을 수도 있음).
 */
export function photoFailure(
  action: PhotoMutation,
  status: number,
  count: number,
  type: string | null = null,
): { close: boolean; message: string } | null {
  if (action === 'detach') {
    if (status === 404) return { close: true, message: '이 사진은 이미 이 사람에서 빠졌습니다.' };
    if (status === 409) {
      if (type === PROBLEM_LAST_CANDIDATE) return { close: false, message: LAST_PHOTO_NOTE };
      if (type === PROBLEM_INVALID_VECTOR) return { close: false, message: INVALID_VECTOR_MESSAGE };
      return {
        close: false,
        message: canDetach(count)
          ? '이 사진은 지금 뺄 수 없습니다. 남은 사진만으로는 이 사람을 알아볼 정보를 만들 수 없거나, 남은 사진이 이것뿐입니다.'
          : LAST_PHOTO_NOTE,
      };
    }
    return null;
  }
  if (action === 'pin' || action === 'crop') {
    if (status === 404) return { close: true, message: '이 사진은 더 이상 이 사람의 사진이 아닙니다.' };
    // 영역 값이 서버 검증(범위·최소 크기)에 걸림 — 화면이 같은 규칙으로 만들므로 드물다. 다시 고르게 둔다
    if (action === 'crop' && status === 400) return { close: false, message: '보일 부분을 저장하지 못했습니다. 다시 골라 주세요.' };
    // 서버의 PUT 409 는 snapshot-unavailable 하나뿐 — type 이 없어도(옛 초안) 같은 문구
    if (status === 409) return { close: false, message: SNAPSHOT_UNAVAILABLE_MESSAGE };
    return null;
  }
  if (status === 404) return { close: true, message: '이 사람을 찾을 수 없습니다.' };
  return null;
}

/** 성공 토스트 */
export const PHOTO_DONE: Record<PhotoMutation, string> = {
  detach: '사진을 이 사람에서 뺐습니다. ‘후보’ 탭에서 다시 볼 수 있습니다.',
  pin: '대표 사진을 바꿨습니다.',
  unpin: '대표 사진을 자동 선택(가장 최근 사진)으로 되돌렸습니다.',
  crop: '원 안에 보일 부분을 저장했습니다.',
};

/**
 * 사진 없는 항목(snapshotUrl null)을 뺄 때의 안내. 감지 이벤트를 지워 얼굴 사진이 지워진 항목은 빼도 후보 목록으로
 * 돌아오지 않는다(서버 b994f81). 서명 실패로 잠깐 링크가 없는 경우와 화면에서 구분할 수 없어 "지워진 사진이라면" 으로 쓴다.
 */
export const DETACH_NO_PHOTO_NOTE = '사진이 없는 항목입니다. 사진이 지워진 감지라면 빼도 ‘후보’ 탭으로 돌아오지 않습니다.';

/** 성공 토스트 — 사진 없는 항목을 뺐으면 "후보 탭에서 다시 볼 수 있다" 고 말하지 않는다. */
export function photoDoneMessage(action: PhotoMutation, photo: Pick<ProfileUnknown, 'snapshotUrl'>): string {
  if (action === 'detach' && !photo.snapshotUrl) return '사진 없는 항목을 이 사람에서 뺐습니다.';
  return PHOTO_DONE[action];
}

/**
 * "보일 부분 바꾸기" 버튼을 보일까: 지금 대표 사진이고 사진 파일이 있을 때만 (사용자 결정 c — 대표 지정 뒤 별도 버튼).
 * 자동으로 고른 대표에도 보인다 — 저장하면(PUT) 그 사진이 대표로 고정된다(CROP_PINS_NOTE 로 미리 알린다).
 */
export function canEditCrop(photo: Pick<ProfileUnknown, 'representative' | 'snapshotUrl'>): boolean {
  return photo.representative && !!photo.snapshotUrl;
}

export const CROP_PINS_NOTE = '저장하면 이 사진이 대표 사진으로 고정됩니다(새 사진이 와도 자동으로 바뀌지 않습니다).';

/**
 * 영역 저장 성공 토스트. 영역을 보냈는데 응답에 snapshotCrop 필드가 아예 없으면 서버가 아직 영역을 모르는 것이다
 * (옛 서버는 crop 을 무시하고 대표만 정한다) — 성공처럼 말하지 않는다.
 */
export function cropDoneMessage(response: Pick<Profile, 'snapshotCrop'>, sent: SnapshotCrop | null): { message: string; tone: 'success' | 'error' } {
  if (sent !== null && !('snapshotCrop' in response)) {
    return { message: '서버가 아직 보일 부분 저장을 지원하지 않아 기본 모습으로 보입니다.', tone: 'error' };
  }
  return { message: sent === null ? '원 안에 보일 부분을 기본(위쪽 가운데)으로 되돌렸습니다.' : PHOTO_DONE.crop, tone: 'success' };
}
