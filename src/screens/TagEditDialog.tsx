import { useEffect, useId, useState, type FormEvent } from 'react';
import { eventApi } from '../api/endpoints';
import type { FeedEvent } from '../api/types';
import { MAX_TAG_LENGTH, tagUnchanged } from '../lib/eventKinds';
import { textLength, textProblem } from '../lib/searchFormat';
import { isStatus } from '../lib/errors';
import { focusEventCard } from '../lib/focusCard';
import { useSingleFlight } from '../lib/useSingleFlight';
import { mutationFailure } from './common';
import { Dialog } from '../components/Dialog';
import { FormMessage } from '../components/ui';

/*
 * 이벤트 설명 직접 고치기 (서버 6-3 D, PATCH /api/events/{id}/tag). 피드·검색 결과가 같이 쓴다.
 *
 * - 미리 채운 값 = 지금 설명. 저장하면 그 문장이 자동 설명을 통째로 대신한다(동반 대상·이름 변경이 자동으로 들어가지 않음).
 * - 저장 / 취소만 있다. 자동 설명으로 되돌리기는 없다(사용자 결정 12-02 — 서버도 null 을 400 으로 바꾼다).
 * - 저장은 useSingleFlight 잠금 — 연타해도 PATCH 1건.
 * - 서버 400 detail 은 보여 주지 않는다(6.7 — 원문이 섞일 수 있음). 404 는 닫고 목록 쪽에서 정리(onStale).
 * - 대상 이벤트는 열 때의 값을 들고 있다 — 그사이 SSE 재조회로 목록이 다시 그려져도 입력이 사라지지 않는다.
 */

export const TAG_SAVED = '설명을 고쳤습니다. 검색에는 잠시 뒤 반영됩니다.';
const TAG_BAD_REQUEST = `설명을 저장할 수 없습니다. 1~${MAX_TAG_LENGTH}자로 입력해 주세요.`;

interface Props {
  event: FeedEvent;
  onClose: () => void;
  /** 성공: 서버가 돌려준 이벤트(새 설명)와 토스트 문구. 화면이 그 항목을 제자리 교체한다. */
  onDone: (updated: FeedEvent, message: string) => void;
  /** 404 등 — 다이얼로그를 닫고 목록에서 그 이벤트(eventId)를 정리한다. */
  onStale: (eventId: string, message: string) => void;
}

export function TagEditDialog({ event, onClose, onDone, onStale }: Props) {
  const textId = useId();
  const countId = useId();
  const noteId = useId();
  const errorId = useId();
  const [draft, setDraft] = useState(event.description ?? '');
  const [error, setError] = useState<string | null>(null);
  const { busy, run, locked } = useSingleFlight();

  // 닫힐 때(취소·저장·404 로 항목이 빠짐 모두) 그 카드로 포커스 — 이벤트 대화상자는 열 때 이미 닫았다 (검토 A1)
  const eventId = event.eventId;
  useEffect(() => () => focusEventCard(eventId), [eventId]);

  // 서버처럼 NFC 로 센다(검토 S2 — 조합형 한글 붙여넣기). 보내는 값은 그대로 (textLength)
  const length = textLength(draft);
  const tooLong = length > MAX_TAG_LENGTH;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (locked()) return;
    const problem = textProblem(draft, MAX_TAG_LENGTH);
    if (problem) {
      setError(problem === 'empty' ? '설명을 입력해 주세요.' : `${MAX_TAG_LENGTH}자 이하로 줄여 주세요.`);
      return;
    }
    if (tagUnchanged(draft, event.description)) {
      onClose();
      return;
    }
    const text = draft.trim();
    setError(null);
    void run(async () => {
      try {
        const updated = await eventApi.setTag(event.eventId, text);
        onDone(updated, TAG_SAVED);
      } catch (err) {
        if (isStatus(err, 400)) {
          setError(TAG_BAD_REQUEST);
          return;
        }
        const failure = mutationFailure(err);
        if (failure.kind === 'form') setError(failure.message);
        else if (failure.kind === 'stale') onStale(event.eventId, failure.message);
      }
    });
  }

  return (
    <Dialog title="설명 고치기" onClose={onClose} busy={busy}>
      <form className="form" onSubmit={submit} noValidate>
        <div className="field">
          <label className="field__label" htmlFor={textId}>
            설명
          </label>
          <textarea
            id={textId}
            className="input textarea"
            name="event-description"
            rows={4}
            // maxLength 는 걸지 않는다 — UTF-16 단위라 이모지에서 잘린다. 상한은 code point 카운터로 막는다
            autoComplete="off"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            // 진행 중에는 readOnly — disabled 와 달리 포커스가 textarea 에 남는다(검토 nit)
            readOnly={busy}
            aria-invalid={error || tooLong ? true : undefined}
            aria-describedby={error ? `${errorId} ${countId} ${noteId}` : `${countId} ${noteId}`}
            autoFocus
          />
          <span id={countId} className={`field__hint${tooLong ? ' field__hint--bad' : ''}`}>
            {length} / {MAX_TAG_LENGTH}자{tooLong ? ` — ${MAX_TAG_LENGTH}자 이하로 줄여 주세요.` : ''}
          </span>
          <span id={noteId} className="field__hint">
            저장하면 이 문장이 자동 설명을 대신합니다. 함께 있던 사람도 이 문장에 적어 주세요. 등록된 사람을 삭제하면 그
            이름이 든 설명은 자동 설명으로 되돌아갑니다(별명·띄어 쓴 이름은 남을 수 있습니다).
          </span>
        </div>
        {error ? (
          <FormMessage tone="error" id={errorId}>
            {error}
          </FormMessage>
        ) : null}
        <div className="dialog__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy || tooLong} aria-busy={busy || undefined}>
            {busy ? '저장 중…' : '저장'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
