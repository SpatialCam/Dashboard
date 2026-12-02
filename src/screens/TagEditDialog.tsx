import { useId, useState, type FormEvent } from 'react';
import { eventApi } from '../api/endpoints';
import type { FeedEvent } from '../api/types';
import { MAX_TAG_LENGTH, tagUnchanged } from '../lib/eventKinds';
import { codePointLength, textProblem } from '../lib/searchFormat';
import { isStatus } from '../lib/errors';
import { useSingleFlight } from '../lib/useSingleFlight';
import { mutationFailure } from './common';
import { Dialog } from '../components/Dialog';
import { FormMessage } from '../components/ui';

/*
 * 이벤트 설명 직접 고치기 (서버 6-3 D, PATCH /api/events/{id}/tag). 피드·검색 결과가 같이 쓴다.
 *
 * - 미리 채운 값 = 지금 설명. 저장하면 그 문장이 자동 설명을 통째로 대신한다(동반 대상·이름 변경이 자동으로 들어가지 않음).
 * - "자동 설명으로 되돌리기" 는 늘 보인다: EventView 에 "직접 고침" 표시가 없고(사용자 결정 — 서버 필드 요청 안 함),
 *   수정본이 없을 때 되돌리면 서버가 no-op 200 이라 해가 없다.
 * - 저장·되돌리기는 잠금 하나(useSingleFlight) — 연타·두 버튼 엇갈림으로 요청 순서가 뒤바뀌지 않게.
 * - 서버 400 detail 은 보여 주지 않는다(6.7 — 원문이 섞일 수 있음). 404 는 닫고 목록 쪽에서 정리(onStale).
 * - 대상 이벤트는 열 때의 값을 들고 있다 — 그사이 SSE 재조회로 목록이 다시 그려져도 입력이 사라지지 않는다.
 */

export const TAG_SAVED = '설명을 고쳤습니다. 검색에는 잠시 뒤 반영됩니다.';
export const TAG_REVERTED = '자동 설명으로 되돌렸습니다.';
const TAG_BAD_REQUEST = `설명을 저장할 수 없습니다. 1~${MAX_TAG_LENGTH}자로 입력해 주세요.`;

interface Props {
  event: FeedEvent;
  onClose: () => void;
  /** 성공: 서버가 돌려준 이벤트(새 설명)와 토스트 문구. 화면이 그 항목을 제자리 교체한다. */
  onDone: (updated: FeedEvent, message: string) => void;
  /** 404 등 — 다이얼로그를 닫고 목록을 정리한다. */
  onStale: (message: string) => void;
}

export function TagEditDialog({ event, onClose, onDone, onStale }: Props) {
  const textId = useId();
  const countId = useId();
  const noteId = useId();
  const [draft, setDraft] = useState(event.description ?? '');
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<'save' | 'revert' | null>(null);
  const { busy, run, locked } = useSingleFlight();

  const length = codePointLength(draft.trim());
  const tooLong = length > MAX_TAG_LENGTH;

  function send(text: string | null) {
    setError(null);
    setAction(text === null ? 'revert' : 'save');
    void run(async () => {
      try {
        const updated = await eventApi.setTag(event.eventId, text);
        onDone(updated, text === null ? TAG_REVERTED : TAG_SAVED);
      } catch (err) {
        if (isStatus(err, 400)) {
          setError(TAG_BAD_REQUEST);
          return;
        }
        const failure = mutationFailure(err);
        if (failure.kind === 'form') setError(failure.message);
        else if (failure.kind === 'stale') onStale(failure.message);
      }
    });
  }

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
    send(draft.trim());
  }

  function revert() {
    if (locked()) return;
    send(null);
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
            disabled={busy}
            aria-invalid={error || tooLong ? true : undefined}
            aria-describedby={`${countId} ${noteId}`}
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
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <div className="dialog__actions dialog__actions--split">
          <button
            type="button"
            className="btn btn--ghost dialog__actions-start"
            onClick={revert}
            disabled={busy}
            aria-busy={(busy && action === 'revert') || undefined}
          >
            {busy && action === 'revert' ? '되돌리는 중…' : '자동 설명으로 되돌리기'}
          </button>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
            취소
          </button>
          <button
            type="submit"
            className="btn btn--primary"
            disabled={busy || tooLong}
            aria-busy={(busy && action === 'save') || undefined}
          >
            {busy && action === 'save' ? '저장 중…' : '저장'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
