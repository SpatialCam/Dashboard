const dateTime = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const shortDateTime = new Intl.DateTimeFormat('ko-KR', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

/**
 * 카드용 짧은 시각 (폰 2열 카드 폭 약 150 px 안에 카메라 id 와 한 줄로, 12-04): 올해면 연도를 빼고 시는 한 자리도 그대로
 * ("12월 4일 오후 3:21"). 다른 해면 formatDateTime 과 같다. 전체 시각은 카드 대화상자에.
 */
export function formatShortDateTime(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.getFullYear() === now.getFullYear() ? shortDateTime.format(date) : dateTime.format(date);
}

/** 서버의 ISO-8601 UTC 문자열 → 사용자 지역 시각. 해석 못 하면 빈 문자열. */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : dateTime.format(date);
}
