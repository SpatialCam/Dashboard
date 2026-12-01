import type { FeedEvent } from '../api/types';

/*
 * 이벤트 종류·대상 클래스의 화면 표기 (EventCard 와 테스트가 같이 쓴다).
 *
 * 영상 유무: 엣지는 넘어짐·오래 머무름(시작·끝)·이동만 클립을 올리고, 처음 보는 사람(UnknownDetected)은
 * 스냅샷 사진만 보낸다 (Docs design/edge/clip_upload_design.md ⑤ CLIP_EVENT_TYPES). 서버 6-3 부터 그 사진이
 * EventView.snapshotUrl 로 온다.
 */
const PHOTO_ONLY_TYPES: ReadonlySet<string> = new Set(['UNKNOWN_DETECTED']);

/** 이 종류는 영상이 오지 않는다 (clip 이 null 이어도 "도착 대기" 가 아니다). */
export function isPhotoOnly(type: string): boolean {
  return PHOTO_ONLY_TYPES.has(type);
}

/** COCO person. 엣지 Re-ID·서버 이름 풀이는 사람만 한다. */
export const CLASS_PERSON = 0;
const CLASS_CAT = 15;
const CLASS_DOG = 16;

/** 사람이 아닌 대상의 종류 이름과 셀 단위 (엣지 판정 대상: COCO 15 고양이, 16 개). */
export function nonPersonKind(classId: number): { name: string; unit: string } {
  switch (classId) {
    case CLASS_CAT:
      return { name: '고양이', unit: '마리' };
    case CLASS_DOG:
      return { name: '강아지', unit: '마리' };
    default:
      return { name: '기타 대상', unit: '개' };
  }
}

/**
 * 카드 메타 줄의 주체 표기 (classId 는 서버 6-3 부터):
 * - 사람(0): 등록 이름, 없으면 "미등록 사람" (엣지가 id 를 못 붙였어도 사람임은 안다 — companions 와 같은 규칙)
 * - 고양이(15)·개(16): 종류 이름
 * - 그 밖의 클래스·classId 가 없는 구 서버: 이전 표기(이름 → localId 있으면 "미등록 사람" → 표시 없음)
 */
export function subjectLabel(e: Pick<FeedEvent, 'classId' | 'personName' | 'localId'>): string | null {
  if (e.classId === CLASS_PERSON) return e.personName || '미등록 사람';
  if (e.classId === CLASS_CAT || e.classId === CLASS_DOG) return nonPersonKind(e.classId).name;
  if (e.personName) return e.personName;
  if (e.localId) return '미등록 사람';
  return null;
}
