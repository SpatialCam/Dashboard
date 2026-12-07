import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { eventApi } from '../api/endpoints';
import type { FeedEvent } from '../api/types';
import { Dialog } from '../components/Dialog';
import { FormMessage } from '../components/ui';
import { errorMessage } from '../lib/errors';
import {
  deleteCascadeNote,
  deleteFailure,
  EVENT_DELETE_BLOCKED,
  EVENT_DELETE_GONE,
  EVENT_DELETED,
} from '../lib/eventDelete';
import { focusEventCard } from '../lib/focusCard';
import { formatDateTime } from '../lib/format';
import { useSingleFlight } from '../lib/useSingleFlight';

/*
 * 이벤트 삭제 확인 (DELETE /api/events/{id}). 피드·사람별 목록·검색 결과가 같이 쓴다.
 *
 * - 되돌릴 수 없다 → 반드시 확인 단계. 기본 포커스는 [취소].
 * - 삭제는 useSingleFlight 잠금 — 연타해도 DELETE 1건.
 * - 204(이미 지운 이벤트도 204)·404 → 닫고 화면이 그 카드를 뺀다(onDone). 함께 지워진 카드(같은 체류·접힌 도착)는
 *   SSE event.deleted 와 재조회가 뺀다 — 응답에는 본문이 없다.
 * - 409(아직 지울 수 없는 종류)·그 밖의 오류는 창 안에 텍스트로. 서버 detail 은 보여 주지 않는다(6.7).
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
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useSingleFlight();
  const cascade = deleteCascadeNote(event);

  // 닫힐 때(취소·삭제 모두) 그 카드로, 카드가 빠졌으면 첫 카드·화면 제목으로 포커스 (lib/focusCard.ts)
  const eventId = event.eventId;
  useEffect(() => () => focusEventCard(eventId), [eventId]);

  function confirm() {
    setError(null);
    void run(async () => {
      try {
        await eventApi.remove(eventId);
        onDone(eventId, EVENT_DELETED, 'success');
      } catch (err) {
        const failure = deleteFailure(err instanceof ApiError ? err.status : null);
        if (failure === 'gone') onDone(eventId, EVENT_DELETE_GONE, 'error');
        else if (failure === 'blocked') setError(EVENT_DELETE_BLOCKED);
        else if (failure === 'error') setError(errorMessage(err));
      }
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
        {cascade ? <> {cascade}</> : null}
      </p>
      {error ? <FormMessage tone="error">{error}</FormMessage> : null}
      <div className="dialog__actions">
        <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy} autoFocus>
          취소
        </button>
        <button type="button" className="btn btn--danger" onClick={confirm} disabled={busy} aria-busy={busy || undefined}>
          {busy ? '삭제 중…' : '삭제'}
        </button>
      </div>
    </Dialog>
  );
}
