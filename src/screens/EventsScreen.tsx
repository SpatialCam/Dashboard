import { useCallback, useEffect, useRef, useState } from 'react';
import { eventApi } from '../api/endpoints';
import type { FeedEvent } from '../api/types';
import { EventCard } from '../components/EventCard';
import { useToast } from '../components/Toasts';
import { EmptyState, ErrorState, Spinner } from '../components/ui';
import { errorMessage, isStatus } from '../lib/errors';
import { foldedCardFor, hideFolded, mergeAfterPage, mergeEvents, nextPageCursor, replaceEvent } from '../lib/eventKinds';
import { deletedEventIds, dialogsAfterDelete, EVENT_DELETED_ELSEWHERE, removeEvents } from '../lib/eventDelete';
import { focusEventCard } from '../lib/focusCard';
import { createListGuard } from '../lib/listGuard';
import { useStreamRefresh, useStreamSignal } from '../realtime/StreamContext';
import { NoCameras, PageHead, RefreshError, SIGNED_URL_REFRESH_MS, type ScreenProps } from './common';
import { EventDeleteDialog } from './EventDeleteDialog';
import { TagEditDialog } from './TagEditDialog';

/** 한 번에 받는 개수와, 재조회 때 다시 받는 최대 개수 (서버 상한 200). */
const PAGE = 50;
const MAX_REFRESH = 200;
/** seen 한 번에 보내는 id 최대 개수 (서버 MAX_SEEN_IDS). */
const MAX_SEEN_IDS = 200;

type FeedState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; items: FeedEvent[]; hasMore: boolean; refreshError: string | null };

interface Props extends ScreenProps {
  /** 읽음 지점을 옮긴 뒤 — 안 읽음 배지를 다시 받는다. */
  onSeen: () => void;
}

export function EventsScreen({ hasCameras, onGoCameras, onSeen }: Props) {
  if (!hasCameras) {
    return (
      <div className="page">
        <PageHead title="이벤트" sub="넘어짐 등 카메라가 감지한 상황입니다." />
        <NoCameras onGoCameras={onGoCameras} />
      </div>
    );
  }
  return <Feed onSeen={onSeen} />;
}

function Feed({ onSeen }: { onSeen: () => void }) {
  const [feed, setFeed] = useState<FeedState>({ status: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  /** 설명을 고치는 중인 이벤트 (열 때의 값 — 재조회로 목록이 바뀌어도 다이얼로그는 그대로) */
  const [editing, setEditing] = useState<FeedEvent | null>(null);
  /** 설명 고치기가 지금 열려 있는가 — 창이 닫힌 뒤 늦게 온 저장 응답을 가려낸다 */
  const editingRef = useRef(editing);
  editingRef.current = editing;
  /** 삭제 확인 중인 이벤트 (열 때의 값) */
  const [deleting, setDeleting] = useState<FeedEvent | null>(null);
  const toast = useToast();
  const itemsRef = useRef<FeedEvent[]>([]);
  const hasMoreRef = useRef(false);
  /** 재조회 순번·더 보기 중 삭제 기록 (lib/listGuard.ts) */
  const [guard] = useState(createListGuard);
  /** 이 화면을 보는 동안 한 번이라도 "안 읽음" 이었던 항목 — 읽음 처리 뒤 재조회해도 강조를 유지한다. */
  const highlighted = useRef(new Set<string>());

  useEffect(() => {
    itemsRef.current = feed.status === 'ready' ? feed.items : [];
    hasMoreRef.current = feed.status === 'ready' && feed.hasMore;
    if (feed.status === 'ready') {
      for (const e of feed.items) if (e.unread) highlighted.current.add(e.eventId);
    }
  }, [feed]);

  // 열어 둔 체류 시작이 떠난 뒤 재조회로 자리 떠남 카드에 접혔으면 대화상자를 그 카드로 옮긴다 (서버 1529794, lib/eventKinds.ts foldedCardFor)
  useEffect(() => {
    if (feed.status !== 'ready') return;
    const target = foldedCardFor(feed.items, openId);
    if (target) setOpenId(target);
  }, [feed, openId]);

  /** 첫 페이지(이미 더 본 만큼까지)를 다시 받는다. 그보다 옛 항목은 그대로 이어 붙인다. */
  const refresh = useCallback(async () => {
    const id = guard.startRefresh();
    const loaded = itemsRef.current;
    const limit = Math.min(Math.max(loaded.length, PAGE), MAX_REFRESH);
    try {
      const page = await eventApi.list(limit, null);
      if (!guard.isCurrent(id)) return;
      const full = page.length === limit;
      const lastOfPage = page[page.length - 1];
      let items = page;
      let hasMore = full;
      if (full && lastOfPage && loaded.length > page.length) {
        // 페이지 마지막과 같은 밀리초인 받은 항목도 남긴다 (lib/eventKinds.ts mergeAfterPage)
        items = mergeAfterPage(page, loaded);
        hasMore = hasMoreRef.current;
      }
      setFeed({ status: 'ready', items: hideFolded(items), hasMore, refreshError: null });
    } catch (err) {
      if (!guard.isCurrent(id) || isStatus(err, 401)) return;
      const message = errorMessage(err);
      setFeed((prev) => (prev.status === 'ready' ? { ...prev, refreshError: message } : { status: 'error', message }));
    }
  }, []);

  const refreshSoonTimer = useRef<number | undefined>(undefined);
  const refreshSoon = useCallback(() => {
    window.clearTimeout(refreshSoonTimer.current);
    refreshSoonTimer.current = window.setTimeout(() => void refresh(), 300);
  }, [refresh]);

  useEffect(() => {
    void refresh();
    return () => {
      guard.invalidate();
      window.clearTimeout(refreshSoonTimer.current);
    };
  }, [refresh]);

  // 새 이벤트·클립/사진 도착(event.updated)·사람 이름 변경(personName) → 재조회. 연결될 때마다, 그리고 서명 링크 만료 전 주기적으로.
  useStreamRefresh(['event.created', 'event.updated', 'profile.changed'], () => void refresh(), {
    intervalMs: SIGNED_URL_REFRESH_MS,
  });

  async function loadMore() {
    // 마지막 항목의 (occurredAt, eventId) — 같은 밀리초 이벤트가 페이지 경계에 걸려도 빠지지 않게 (서버 7f42860)
    const cursor = nextPageCursor(itemsRef.current);
    if (loadingMore || !cursor) return;
    setLoadingMore(true);
    setMoreError(null);
    // 기다리는 동안 지워진 카드는 응답(삭제 전 스냅샷)에서 빼고, 그런 일이 있었으면 한 번 더 재조회한다 (검토 S1, lib/listGuard.ts)
    const token = guard.startMore();
    try {
      const more = await eventApi.list(PAGE, cursor);
      const { items: fresh, stale } = guard.finishMore(token, more);
      setFeed((prev) =>
        prev.status === 'ready' ? { ...prev, items: hideFolded(mergeEvents(prev.items, fresh)), hasMore: more.length === PAGE } : prev,
      );
      if (stale) refreshSoon();
    } catch (err) {
      if (!isStatus(err, 401)) setMoreError(errorMessage(err));
    } finally {
      guard.endMore(token);
      setLoadingMore(false);
    }
  }

  // ---- 읽음 지점: 화면에 보여 준 안 읽은 항목들의 id 를 보낸다 (맨 위 하나가 아니라) ----
  // 서버 지점은 수신 시각 기준이라, 맨 위 항목만 보내면 늦게 도착한 옛 이벤트가 계속 안 읽음으로 남는다.
  // 새 안 읽은 항목이 목록에 들어올 때마다(재조회·더 보기) 아직 안 보낸 것만 보낸다.
  const sentIds = useRef(new Set<string>());
  const onSeenRef = useRef(onSeen);
  onSeenRef.current = onSeen;
  /** 화면을 떠난 뒤에는 보내지 않는다 — 200개 넘는 나머지를 이어 보내다가 안 본 것까지 읽음 처리하지 않게. */
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);

  const sendSeen = useCallback(() => {
    // 탭이 백그라운드면 "보여 준" 것이 아니다 → 다시 보일 때 보낸다
    if (unmounted.current || document.visibilityState !== 'visible') return;
    const ids = itemsRef.current
      .filter((e) => e.unread && !sentIds.current.has(e.eventId))
      .slice(0, MAX_SEEN_IDS)
      .map((e) => e.eventId);
    if (ids.length === 0) return;
    for (const id of ids) sentIds.current.add(id);
    eventApi
      .seen(ids)
      .then(() => {
        onSeenRef.current(); // 배지는 Shell 것이라 화면을 떠났어도 갱신한다
        sendSeen(); // 200개를 넘게 보여 줬으면 나머지 (화면을 떠났으면 sendSeen 이 멈춘다)
      })
      .catch((err: unknown) => {
        // 401: 로그인 화면으로 감. 400: 다시 보내도 같다.
        // 404(그사이 모두 사라짐)·네트워크·5xx: 다음 재조회 때 목록에 남아 있는 것만 다시 보낸다.
        if (isStatus(err, 401) || isStatus(err, 400)) return;
        for (const id of ids) sentIds.current.delete(id);
      });
  }, []);

  useEffect(() => {
    sendSeen();
  }, [feed, sendSeen]);

  useEffect(() => {
    const onVisible = () => sendSeen();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [sendSeen]);

  /**
   * 설명 저장 성공: 응답으로 그 항목을 바로 바꾸고, PATCH 전에 시작된 재조회(8분 주기·profile.changed 등)는
   * 순번을 올려 버린 뒤 새로 받는다 — SSE 가 재연결 중이면 event.updated 가 오지 않아, 늦게 온 옛 응답이 옛 문장으로
   * 덮을 수 있기 때문이다(검토 S3). 버린 재조회에 들어 있던 다른 변경도 이 재조회가 받는다.
   */
  function onTagDone(updated: FeedEvent, message: string) {
    // 저장 중에 그 이벤트가 지워져 창이 이미 닫혔으면(event.deleted) 늦게 온 응답은 버린다 — 토스트가 겹치지 않게 (검토 N2)
    if (editingRef.current === null) return;
    setEditing(null);
    guard.invalidate();
    setFeed((prev) => (prev.status === 'ready' ? { ...prev, items: hideFolded(replaceEvent(prev.items, updated)) } : prev));
    refreshSoon();
    toast.push(message, 'success');
  }

  /** 404(그사이 지워짐·접근 불가): 닫고 목록을 다시 받는다. */
  function onTagStale(_eventId: string, message: string) {
    if (editingRef.current === null) return; // 이미 event.deleted 로 닫고 알렸다 (검토 N2)
    setEditing(null);
    toast.push(message, 'error');
    void refresh();
  }

  /**
   * 지워진 카드를 바로 빼고 다시 받는다 (내 삭제의 204·404, SSE event.deleted 공용). 먼저 시작된 재조회는 버리고
   * (삭제 전 목록이 늦게 와 카드를 되살리지 않게 — onTagDone 과 같은 이유) 진행 중인 더 보기에는 지워진 id 를 적어 둔다
   * (guard.noteDeleted). 재조회가 함께 지워진 카드(같은 체류·접힌 도착)와 빈 자리를 맞춘다. 지운 id 는 기억하지 않는다 —
   * 기기가 다시 보내 event.created 로 돌아온 카드는 재조회로 다시 나타났다가 다음 event.deleted 에서 빠진다(계약: 두 신호를
   * 순서대로 처리).
   */
  function dropEvents(eventIds: readonly string[]) {
    guard.noteDeleted(eventIds);
    setFeed((prev) => (prev.status === 'ready' ? { ...prev, items: hideFolded(removeEvents(prev.items, eventIds)) } : prev));
    refreshSoon();
  }

  function onDeleteDone(eventId: string, message: string, tone: 'success' | 'error') {
    setDeleting(null);
    dropEvents([eventId]);
    toast.push(message, tone);
    // SSE 가 끊겨 있으면 event.deleted 가 오지 않는다 → 안 읽음 수를 직접 다시 받는다 (검토 N4)
    onSeenRef.current();
  }

  // 다른 탭·기기(또는 이 탭의 요청)가 지운 이벤트. 닫을 창은 lib/eventDelete.ts dialogsAfterDelete — 열려 있던 대화상자는
  // 재생(HLS·클립)과 함께 닫히고, 확인 창(deleting)은 건드리지 않는다.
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
    dropEvents(ids);
  });

  let body;
  if (feed.status === 'loading') {
    body = <Spinner />;
  } else if (feed.status === 'error') {
    body = <ErrorState message={feed.message} onRetry={() => void refresh()} />;
  } else if (feed.items.length === 0) {
    body = (
      <EmptyState title="아직 이벤트가 없습니다">
        카메라가 넘어짐 같은 상황을 감지하면 여기에 나타납니다. 이 화면을 열어 두면 바로 갱신됩니다.
      </EmptyState>
    );
  } else {
    body = (
      <>
        <RefreshError message={feed.refreshError} onRetry={() => void refresh()} />
        <ul className="ev-grid">
          {feed.items.map((e) => (
            <EventCard
              key={e.eventId}
              event={e}
              highlight={e.unread || highlighted.current.has(e.eventId)}
              open={openId === e.eventId}
              onToggle={() => setOpenId((cur) => (cur === e.eventId ? null : e.eventId))}
              onExpired={refreshSoon}
              onEditDescription={() => setEditing(e)}
              onDelete={() => setDeleting(e)}
            />
          ))}
        </ul>
        {feed.hasMore ? (
          <div className="feed__more">
            {moreError ? <p className="field__hint field__hint--bad">{moreError}</p> : null}
            <button type="button" className="btn btn--secondary" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? '불러오는 중…' : '더 보기'}
            </button>
          </div>
        ) : (
          <p className="muted list-note">마지막 이벤트입니다.</p>
        )}
      </>
    );
  }

  return (
    <div className="page">
      <PageHead title="이벤트" sub="카메라가 감지한 상황입니다. 카드를 누르면 영상과 자세한 내용을 볼 수 있습니다." />
      {body}
      {editing ? (
        <TagEditDialog event={editing} onClose={() => setEditing(null)} onDone={onTagDone} onStale={onTagStale} />
      ) : null}
      {deleting ? <EventDeleteDialog event={deleting} onClose={() => setDeleting(null)} onDone={onDeleteDone} /> : null}
    </div>
  );
}
