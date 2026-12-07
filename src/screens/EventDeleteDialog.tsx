import { useEffect, useRef, useState } from 'react';
import { eventApi } from '../api/endpoints';
import type { FeedEvent } from '../api/types';
import { Dialog } from '../components/Dialog';
import { FormMessage } from '../components/ui';
import { DELETE_SHARED_NOTE, deleteCascadeNote, requestDelete } from '../lib/eventDelete';
import { focusEventCard } from '../lib/focusCard';
import { formatDateTime } from '../lib/format';
import { useSingleFlight } from '../lib/useSingleFlight';

/*
 * 이벤트 삭제 확인 (DELETE /api/events/{id}). 피드·사람별 목록·검색 결과가 같이 쓴다.
 *
 * - 되돌릴 수 없다 → 반드시 확인 단계. 처음 포커스는 [취소] — Enter 연타로 지워지지 않게.
 * - 삭제는 useSingleFlight 잠금 — 연타해도 DELETE 1건.
 * - 결과 분기는 lib/eventDelete.ts requestDelete: 204(이미 지운 이벤트도 204)·404 → 닫고 화면이 그 카드를 뺀다(onDone),
 *   409·그 밖의 오류는 창 안에 텍스트로(서버 detail 은 보여 주지 않는다, 6.7). 함께 지워진 카드(같은 체류·접힌 도착)는
 *   SSE event.deleted 와 재조회가 뺀다 — 응답에는 본문이 없다.
 * - 대상 이벤트는 열 때의 값을 들고 있다 — 그사이 재조회·event.deleted 로 목록이 바뀌어도 창은 그대로이고,
 *   이미 지워진 이벤트를 다시 지워도 서버는 204 다.
 */

interface Props {
  event: FeedEvent;
  onClose: () => void;
  /** 그 카드를 목록에서 뺀다. tone: 지웠으면 success, 이미 없었으면(404) error. */
  onDone: (eventId: string, message: string, tone: 'success' | 'error') => void;
}

export function EventDeleteDialog({ event, onClose, onDone }: Props) {
  /** retry = 다시 누를 수 있는 실패. 실패 뒤 포커스를 어디에 둘지 정한다 */
  const [error, setError] = useState<{ message: string; retry: boolean } | null>(null);
  const { busy, run } = useSingleFlight();
  const cascade = deleteCascadeNote(event);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  // 닫힐 때(취소·삭제 모두) 그 카드로, 카드가 빠졌으면 첫 카드·화면 제목으로 포커스 (lib/focusCard.ts)
  const eventId = event.eventId;
  useEffect(() => () => focusEventCard(eventId), [eventId]);

  // 처음 포커스를 [취소] 에 명시적으로 둔다 — showModal 의 기본(DOM 순서상 첫 버튼)에 기대지 않는다(검토 N7).
  // 자식(Dialog)의 showModal effect 가 먼저 돈 뒤라 여기서 옮긴 포커스가 남는다.
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  // 실패 뒤: 진행 중 disabled 였던 버튼에서 포커스가 빠진다 → 다시 누를 수 있으면 [삭제], 아니면 [취소] 로 (검토 N6)
  useEffect(() => {
    if (!error || busy) return;
    (error.retry ? confirmRef : cancelRef).current?.focus();
  }, [error, busy]);

  function confirm() {
    setError(null);
    void run(async () => {
      const result = await requestDelete(eventApi.remove, eventId);
      if (result.kind === 'done') onDone(eventId, result.message, result.tone);
      else if (result.kind === 'form') setError({ message: result.message, retry: result.retry });
    });
  }

  return (
    <Dialog title="이 이벤트를 삭제할까요?" onClose={onClose} busy={busy}>
      <p className="evd__meta">
        {formatDateTime(event.occurredAt)} · <span className="mono">{event.cameraId}</span>
      </p>
      {event.description ? <p className="evd__desc">{event.description}</p> : null}
      <p className="dialog__text">
        이 이벤트의 영상·대표 사진·고친 설명이 지워지며 <strong>되돌릴 수 없습니다.</strong>
        {cascade ? <> {cascade}</> : null} {DELETE_SHARED_NOTE}
      </p>
      {error ? <FormMessage tone="error">{error.message}</FormMessage> : null}
      <div className="dialog__actions">
        <button ref={cancelRef} type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
          취소
        </button>
        <button
          ref={confirmRef}
          type="button"
          className="btn btn--danger"
          onClick={confirm}
          disabled={busy}
          aria-busy={busy || undefined}
        >
          {busy ? '삭제 중…' : '삭제'}
        </button>
      </div>
    </Dialog>
  );
}
