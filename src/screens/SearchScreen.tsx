import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { searchApi } from '../api/endpoints';
import type { FeedEvent, SearchItem, SearchResult } from '../api/types';
import { EventCard } from '../components/EventCard';
import { useToast } from '../components/Toasts';
import { EmptyState, ErrorState, FormMessage, Spinner } from '../components/ui';
import { removeEvent, replaceEvent } from '../lib/eventKinds';
import {
  errorMessage,
  isAbort,
  isProblem,
  isStatus,
  PROBLEM_SEARCH_DISABLED,
  PROBLEM_SEARCH_UNAVAILABLE,
} from '../lib/errors';
import {
  describeInterpreted,
  MAX_QUERY_LENGTH,
  QUERY_COUNTER_FROM,
  queryProblem,
  textLength,
} from '../lib/searchFormat';
import { deletedEventIds, dialogsAfterDelete, EVENT_DELETED_ELSEWHERE, removeEvents } from '../lib/eventDelete';
import { focusEventCard } from '../lib/focusCard';
import { useStreamSignal } from '../realtime/StreamContext';
import { NoCameras, PageHead, type ScreenProps } from './common';
import { EventDeleteDialog } from './EventDeleteDialog';
import { TagEditDialog } from './TagEditDialog';

/** 마지막 검색의 결과. query 는 실제로 보낸 검색어(입력란은 그 뒤 바뀌었을 수 있다). */
export type SearchOutcome =
  | { kind: 'result'; query: string; result: SearchResult; /** 검색한 시각 — "(오늘)" 같은 표시의 기준 */ at: number }
  | { kind: 'unavailable'; query: string }
  | { kind: 'error'; query: string; message: string };

/**
 * 검색 상태. Shell 메모리에만 둔다 — 탭을 오가도 남고, 로그아웃하면 Shell 과 함께 사라진다.
 * 검색어는 사생활 정보라 URL(해시)·storage·브라우저 입력 기록(autocomplete)에 남기지 않는다.
 */
export interface SearchMemory {
  draft: string;
  outcome: SearchOutcome | null;
}

export const EMPTY_SEARCH: SearchMemory = { draft: '', outcome: null };

interface Props extends ScreenProps {
  memory: SearchMemory;
  onMemory: (update: (prev: SearchMemory) => SearchMemory) => void;
  /** 검색 중 503 search-disabled — Shell 이 탭을 조용히 숨긴다(사용자에게 알리지 않음). */
  onDisabled: () => void;
  /** 이 화면에서 이벤트를 지운 뒤 — 안 읽음 배지를 다시 받는다 */
  onDeleted: () => void;
}

export function SearchScreen({ hasCameras, onGoCameras, ...rest }: Props) {
  if (!hasCameras) {
    return (
      <div className="page">
        <PageHead title="검색" sub="찾고 싶은 장면을 말하듯이 적어 보세요." />
        <NoCameras onGoCameras={onGoCameras} />
      </div>
    );
  }
  return <Search {...rest} />;
}

const MESSAGE_UNAVAILABLE = '지금은 검색할 수 없습니다. 잠시 후 다시 시도해 주세요.';

function Search({ memory, onMemory, onDisabled, onDeleted }: Omit<Props, keyof ScreenProps>) {
  const inputId = useId();
  const hintId = useId();
  /** 진행 중인 검색어 (없으면 null) */
  const [pending, setPending] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  /** 결과의 썸네일·영상 서명 링크가 만료됨 → "다시 검색" 안내 (자동으로 다시 검색하지 않는다) */
  const [expired, setExpired] = useState(false);
  /** 설명을 고치는 중인 결과 항목 */
  const [editing, setEditing] = useState<FeedEvent | null>(null);
  /** 설명 고치기가 지금 열려 있는가 — 창이 닫힌 뒤 늦게 온 저장 응답을 가려낸다 */
  const editingRef = useRef(editing);
  editingRef.current = editing;
  /** 삭제 확인 중인 결과 항목 */
  const [deleting, setDeleting] = useState<FeedEvent | null>(null);
  const toast = useToast();
  const controller = useRef<AbortController | null>(null);
  const seq = useRef(0);

  // 화면을 떠나면 진행 중인 검색을 취소한다
  useEffect(
    () => () => {
      seq.current++;
      controller.current?.abort();
    },
    [],
  );

  async function run(raw: string) {
    const query = raw.trim();
    const problem = queryProblem(query);
    if (problem) {
      setFormError(problem === 'empty' ? '검색어를 입력해 주세요.' : `검색어는 ${MAX_QUERY_LENGTH}자까지 입력할 수 있습니다.`);
      return;
    }
    if (pending === query) return; // 같은 검색이 이미 진행 중
    setFormError(null);
    // 새 검색이 이전 검색을 대신한다: 이전 요청은 취소하고, 늦게 온 응답은 순번으로 버린다
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    const id = ++seq.current;
    setPending(query);
    try {
      const result = await searchApi.search(query, ctrl.signal);
      if (id !== seq.current) return;
      setOpenId(null);
      setExpired(false);
      onMemory((prev) => ({ ...prev, outcome: { kind: 'result', query, result, at: Date.now() } }));
    } catch (err) {
      if (id !== seq.current || isAbort(err) || isStatus(err, 401)) return; // 401 은 client 가 로그인 화면으로
      if (isProblem(err, PROBLEM_SEARCH_DISABLED)) {
        onDisabled();
      } else if (isProblem(err, PROBLEM_SEARCH_UNAVAILABLE)) {
        onMemory((prev) => ({ ...prev, outcome: { kind: 'unavailable', query } }));
      } else if (isStatus(err, 400)) {
        // 서버 detail 은 운영용 문구라 보여 주지 않는다
        setFormError(`검색어를 확인해 주세요 (1~${MAX_QUERY_LENGTH}자).`);
      } else {
        onMemory((prev) => ({ ...prev, outcome: { kind: 'error', query, message: errorMessage(err) } }));
      }
    } finally {
      if (id === seq.current) setPending(null);
    }
  }

  /**
   * 검색 결과는 SSE 로 다시 받지 않는다(HANDOFF 4절) → 결과 메모리의 그 항목만 바꾸거나 뺀다. 순위·검색 반영(재임베딩)은
   * 다음 검색에서. 결과가 그사이 바뀌었으면(다른 검색) 그 id 가 없으니 아무것도 바뀌지 않는다.
   */
  function updateResultItems(update: (items: SearchItem[]) => SearchItem[]) {
    onMemory((prev) => {
      const outcome = prev.outcome;
      if (outcome?.kind !== 'result') return prev;
      return { ...prev, outcome: { ...outcome, result: { ...outcome.result, items: update(outcome.result.items) } } };
    });
  }

  /*
   * 피드(EventsScreen onTagDone)와 달리 순번을 올릴 필요가 없다 — PATCH 보다 먼저 시작된 검색 응답이 늦게 와 옛 문장으로
   * 덮는 경로가 없다(검토 확인 12-02): 검색 중에는 결과 대신 Spinner 라 카드·"설명 고치기" 를 누를 수 없고, 다이얼로그가
   * 열려 있는 동안은 showModal 이 페이지를 inert 로 만들어 새 검색(입력·다시 검색·다시 시도)을 시작할 수 없다.
   * 이 둘 중 하나가 바뀌면(예: 검색 중에도 이전 결과를 보여 줌) 여기서도 seq.current++ 로 진행 중 검색을 버려야 한다.
   */
  function onTagDone(updated: FeedEvent, message: string) {
    if (editingRef.current === null) return; // 저장 중에 지워져 이미 닫고 알렸다 (검토 N2)
    setEditing(null);
    // 응답은 EventView 라 검색 필드(score·matchedBy·episodeKey)가 없다 → replaceEvent 가 이벤트 필드만 덮는다
    updateResultItems((items) => replaceEvent(items, updated));
    toast.push(message, 'success');
  }

  /** 404(그사이 지워짐·접근 불가): 닫고 그 항목을 결과에서 뺀다 — 자동으로 다시 검색하지 않는 규칙은 그대로. */
  function onTagStale(eventId: string, message: string) {
    if (editingRef.current === null) return; // 이미 event.deleted 로 닫고 알렸다 (검토 N2)
    setEditing(null);
    updateResultItems((items) => removeEvent(items, eventId));
    toast.push(message, 'error');
  }

  /**
   * 내 삭제의 204·404: 그 항목을 결과에서 뺀다 — 자동으로 다시 검색하지 않는다(결과 수가 줄어든 채로 둔다).
   * 함께 지워진 카드와 다른 탭·기기의 삭제는 Shell 이 event.deleted 로 결과 메모리에서 뺀다(이 화면이 안 열려 있어도).
   */
  function onDeleteDone(eventId: string, message: string, tone: 'success' | 'error') {
    setDeleting(null);
    updateResultItems((items) => removeEvents(items, [eventId]));
    toast.push(message, tone);
    onDeleted(); // SSE 가 끊겨 있어도 안 읽음 수를 다시 받게 (검토 N4)
  }

  // SSE event.deleted: 결과에서 빼는 것은 Shell 몫. 여기서는 보고 있던 대화상자(카드와 함께 사라짐)·설명 고치기를 정리한다.
  // 확인 창(deleting)은 그대로 둔다 — 내 요청의 신호가 응답보다 먼저 올 수 있다.
  useStreamSignal((signal) => {
    if (signal.name !== 'event.deleted') return;
    const ids = deletedEventIds(signal.data);
    const after = dialogsAfterDelete({ openId, editingId: editingRef.current?.eventId ?? null }, ids);
    if (after.closeOpen && openId !== null) {
      setOpenId(null);
      focusEventCard(openId);
    }
    if (after.closeEditing) {
      editingRef.current = null;
      setEditing(null);
    }
    if (after.notify) toast.push(EVENT_DELETED_ELSEWHERE, 'info');
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void run(memory.draft);
  }

  // 앞뒤 공백은 보내지 않으므로(run 의 trim) 글자 수도 trim 기준 — 199자 + 뒤 공백이 막히지 않게. NFC 로 센다(서버와 같이,
  // queryProblem 과 같은 textLength — 조합형 한글 붙여넣기가 막히지 않게)
  const length = textLength(memory.draft);
  const tooLong = length > MAX_QUERY_LENGTH;
  const outcome = memory.outcome;

  let body;
  if (pending !== null) {
    body = <Spinner label="검색 중" />;
  } else if (!outcome) {
    body = (
      <EmptyState title="말하듯이 적어 영상을 찾아보세요">
        예: ‘어제 저녁 넘어진 사람’, ‘오늘 강아지랑 있던 사람’. 날짜나 시간대를 넣으면 그 범위 안에서 찾습니다.
      </EmptyState>
    );
  } else if (outcome.kind === 'unavailable') {
    body = <ErrorState message={MESSAGE_UNAVAILABLE} onRetry={() => void run(outcome.query)} />;
  } else if (outcome.kind === 'error') {
    body = <ErrorState message={outcome.message} onRetry={() => void run(outcome.query)} />;
  } else {
    const { result } = outcome;
    const conditions = describeInterpreted(result.interpreted, outcome.at);
    body = (
      <div className="search__results">
        {conditions.length > 0 ? (
          <p className="search__interp">
            <span className="search__interp-label">검색 조건</span>
            {conditions.join(' · ')}
          </p>
        ) : null}
        {result.noMatch || result.items.length === 0 ? (
          <EmptyState title="관련 영상을 찾을 수 없습니다">검색어를 바꾸거나 날짜·시간대나 조건(종류·위치)을 넓혀 보세요.</EmptyState>
        ) : (
          <>
            {expired ? (
              <div className="refresh-error">
                <FormMessage tone="info">영상 링크가 만료되었습니다. 같은 검색어로 다시 검색하면 새로 받습니다.</FormMessage>
                <button type="button" className="btn btn--secondary btn--small" onClick={() => void run(outcome.query)}>
                  다시 검색
                </button>
              </div>
            ) : null}
            <p className="muted search__count">결과 {result.items.length}건</p>
            <ul className="ev-grid">
              {result.items.map((e) => (
                <EventCard
                  key={e.eventId}
                  event={e}
                  // 검색 결과로는 읽음 처리(seen)를 하지 않는다 — 안 읽음 표시만 보여 준다 (HANDOFF 3.5)
                  highlight={e.unread}
                  open={openId === e.eventId}
                  onToggle={() => setOpenId((cur) => (cur === e.eventId ? null : e.eventId))}
                  onExpired={() => setExpired(true)}
                  // 검색 결과는 클립 도착 신호로 다시 받지 않는다 → 기다리지 않게 할 일을 알려 준다
                  clipPendingNote="영상이 아직 도착하지 않았습니다. 잠시 후 다시 검색해 보세요."
                  onEditDescription={() => setEditing(e)}
                  onDelete={() => setDeleting(e)}
                />
              ))}
            </ul>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="page">
      <PageHead title="검색" sub="찾고 싶은 장면을 말하듯이 적어 보세요. 날짜·시간대, 종류(넘어짐·머무름 등), 대상, 가구 위치도 알아듣습니다." />
      <form className="search__form" role="search" onSubmit={onSubmit} noValidate>
        <label className="visually-hidden" htmlFor={inputId}>
          검색어
        </label>
        <input
          id={inputId}
          className="input search__input"
          type="search"
          value={memory.draft}
          onChange={(e) => {
            const draft = e.target.value;
            onMemory((prev) => ({ ...prev, draft }));
            setFormError(null);
          }}
          placeholder="예: 어제 저녁 넘어진 사람"
          // 브라우저가 검색어를 입력 기록으로 저장하지 않게 (검색어도 사생활 정보)
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          aria-invalid={tooLong || formError !== null}
          aria-describedby={hintId}
        />
        <button type="submit" className="btn btn--primary" disabled={tooLong}>
          {pending !== null ? '검색 중…' : '검색'}
        </button>
      </form>
      <div id={hintId} className="search__hints">
        {formError ? (
          <p className="field__hint field__hint--bad" role="alert">
            {formError}
          </p>
        ) : null}
        {length >= QUERY_COUNTER_FROM ? (
          <p className={`field__hint${tooLong ? ' field__hint--bad' : ''}`}>
            {length}/{MAX_QUERY_LENGTH}자
          </p>
        ) : null}
      </div>
      {body}
      {editing ? (
        <TagEditDialog event={editing} onClose={() => setEditing(null)} onDone={onTagDone} onStale={onTagStale} />
      ) : null}
      {deleting ? <EventDeleteDialog event={deleting} onClose={() => setDeleting(null)} onDone={onDeleteDone} /> : null}
    </div>
  );
}
