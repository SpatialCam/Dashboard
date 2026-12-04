/*
 * 이벤트 카드로 포커스 돌려주기 (검토 A1, 12-04). "설명 고치기" 대화상자는 이벤트 대화상자를 닫고 연다(겹쳐 열지 않음) →
 * 닫힐 때 포커스를 그 카드 버튼으로. 카드가 목록에서 빠졌으면(404 stale·검색 결과에서 제거) 첫 카드, 그것도 없으면
 * 화면 제목으로 — body 로 떨어지지 않게.
 */
export function focusEventCard(eventId: string): void {
  window.setTimeout(() => {
    const cards = Array.from(document.querySelectorAll<HTMLElement>('.evc__button[data-event-id]'));
    const target = cards.find((el) => el.dataset.eventId === eventId) ?? cards[0];
    if (target) {
      target.focus();
      return;
    }
    const title = document.querySelector<HTMLElement>('main .page__title');
    if (title) {
      if (!title.hasAttribute('tabindex')) title.tabIndex = -1;
      title.focus();
    }
  }, 0);
}
