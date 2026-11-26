/**
 * img/video 의 src·poster 에 넣을 수 있는 URL 만 통과시킨다 (보안 6.3).
 * 서버가 준 서명 링크(snapshotUrl·clip.url·clip.keyframeUrl)만 넣고, 그중에서도 http:/https: 스킴만 허용.
 * javascript:, data:, blob: 등은 null → 화면은 "이미지 없음" 으로 그린다.
 */
export function safeMediaUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.origin);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
