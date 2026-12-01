/*
 * 이벤트 종류별 영상 유무. 엣지는 넘어짐·오래 머무름(시작·끝)·이동만 클립을 올리고, 처음 보는 사람(UnknownDetected)은
 * 스냅샷 사진만 보낸다 (Docs design/edge/clip_upload_design.md ⑤ CLIP_EVENT_TYPES).
 * 서버 응답에 "클립이 올 예정인가" 필드가 생기면(6-3 후보) 이 목록 대신 그것을 쓴다.
 */
const PHOTO_ONLY_TYPES: ReadonlySet<string> = new Set(['UNKNOWN_DETECTED']);

/** 이 종류는 영상이 오지 않는다 (clip 이 null 이어도 "도착 대기" 가 아니다). */
export function isPhotoOnly(type: string): boolean {
  return PHOTO_ONLY_TYPES.has(type);
}
