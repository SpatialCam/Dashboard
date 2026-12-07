import { useCallback, useEffect, useRef, useState } from 'react';
import { eventApi, profileApi } from '../api/endpoints';
import type { FeedEvent } from '../api/types';
import { EventCard } from '../components/EventCard';
import { Avatar } from '../components/Avatar';
import { useToast } from '../components/Toasts';
import { EmptyState, ErrorState, Spinner } from '../components/ui';
import { errorMessage, isStatus } from '../lib/errors';
import { foldedCardFor, hideFolded, mergeAfterPage, mergeEvents, nextPageCursor, replaceEvent } from '../lib/eventKinds';
import { formatDateTime } from '../lib/format';
import { useResource } from '../lib/useResource';
import { deletedEventIds, dialogsAfterDelete, EVENT_DELETED_ELSEWHERE, removeEvents } from '../lib/eventDelete';
import { focusEventCard } from '../lib/focusCard';
import { createListGuard } from '../lib/listGuard';
import { useStreamRefresh, useStreamSignal } from '../realtime/StreamContext';
import { EventDeleteDialog } from './EventDeleteDialog';
import { NoCameras, PageHead, RefreshError, SIGNED_URL_REFRESH_MS, type ScreenProps } from './common';
import { ProfilePhotos } from './ProfilePhotos';
import { TagEditDialog } from './TagEditDialog';

/** 한 번에 받는 개수와, 재조회 때 다시 받는 최대 개수 (서버 상한 200) — 피드와 같다. */
const PAGE = 50;
const MAX_REFRESH = 200;

const SUB = '이 사람이 나온 체류·넘어짐·이동 이벤트입니다. 함께 있던 장면도 들어 있습니다. 항목을 누르면 영상을 볼 수 있습니다.';

type ListState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  /** 404(남의 것·없음·삭제된 사람)·400(잘못된 id) — 다시 해도 같다 */
  | { status: 'notFound' }
  | { status: 'ready'; items: FeedEvent[]; hasMore: boolean; refreshError: string | null };

interface Props extends ScreenProps {
  profileId: string;
  onBack: () => void;
  /** 이 화면에서 이벤트를 지운 뒤 — 안 읽음 배지를 다시 받는다 */
  onDeleted: () => void;
}

/**
 * 등록된 사람 상세 (#/profiles/<id>, 사용자 요청 12-03): 그 사람이 나온 이벤트를 피드 카드(EventCard) 그대로 보여 준다.
 * - 주인공/함께 있던 사람 구분은 하지 않는다(사용자 결정 — 서버도 role 을 주지 않음).
 * - 읽음 처리(seen)를 하지 않는다 — 검색 결과처럼 안 읽음 표시만. 읽음은 이벤트 피드에서 한다.
 * - 이름은 서버가 발생 시각 기준(as-of)으로 풀어 준 그대로. 엣지가 두 사람을 한 id 로 합쳤으면 다른 사람 장면도 섞인다(데이터 문제).
 */
export function ProfileDetailScreen({ hasCameras, onGoCameras, profileId, onBack, onDeleted }: Props) {
  if (!hasCameras) {
    return (
      <div className="page">
        <PageHead title="등록된 사람" sub={SUB} />
        <NoCameras onGoCameras={onGoCameras} />
      </div>
    );
  }
  return <Detail profileId={profileId} onBack={onBack} onDeleted={onDeleted} />;
}

function Detail({ profileId, onBack, onDeleted }: { profileId: string; onBack: () => void; onDeleted: () => void }) {
  const toast = useToast();
  // 사람 한 명을 받는 경로가 없다 → 목록에서 찾는다 (이름·사진·카메라. 이름 변경·삭제도 profile.changed 로 따라온다)
  const loadProfiles = useCallback((signal: AbortSignal) => profileApi.list(signal), []);
  const profiles = useResource(loadProfiles);
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  /** 설명을 고치는 중인 이벤트 (열 때의 값) */
  const [editing, setEditing] = useState<FeedEvent | null>(null);
  /** 설명 고치기가 지금 열려 있는가 — 창이 닫힌 뒤 늦게 온 저장 응답을 가려낸다 */
  const editingRef = useRef(editing);
  editingRef.current = editing;
  /** 삭제 확인 중인 이벤트 (열 때의 값) */
  const [deleting, setDeleting] = useState<FeedEvent | null>(null);
  const itemsRef = useRef<FeedEvent[]>([]);
  const hasMoreRef = useRef(false);
  /** 재조회 순번·더 보기 중 삭제 기록 (lib/listGuard.ts) */
  const [guard] = useState(createListGuard);

  useEffect(() => {
    itemsRef.current = list.status === 'ready' ? list.items : [];
    hasMoreRef.current = list.status === 'ready' && list.hasMore;
  }, [list]);

  // 열어 둔 체류 시작이 떠난 뒤 자리 떠남 카드에 접혔으면 대화상자를 그 카드로 옮긴다 (피드와 같은 규칙, lib/eventKinds.ts foldedCardFor)
  useEffect(() => {
    if (list.status !== 'ready') return;
    const target = foldedCardFor(list.items, openId);
    if (target) setOpenId(target);
  }, [list, openId]);

  /** 첫 페이지(이미 더 본 만큼까지)를 다시 받는다. 그보다 옛 항목은 그대로 이어 붙인다 (피드 EventsScreen 과 같은 규칙). */
  const refresh = useCallback(async () => {
    const id = guard.startRefresh();
    const loaded = itemsRef.current;
    const limit = Math.min(Math.max(loaded.length, PAGE), MAX_REFRESH);
    try {
      const page = await eventApi.listByProfile(profileId, limit, null);
      if (!guard.isCurrent(id)) return;
      const full = page.length === limit;
      const lastOfPage = page[page.length - 1];
      let items = page;
      let hasMore = full;
      if (full && lastOfPage && loaded.length > page.length) {
        items = mergeAfterPage(page, loaded);
        hasMore = hasMoreRef.current;
      }
      setList({ status: 'ready', items: hideFolded(items), hasMore, refreshError: null });
    } catch (err) {
      if (!guard.isCurrent(id) || isStatus(err, 401)) return;
      if (isStatus(err, 404) || isStatus(err, 400)) {
        setList({ status: 'notFound' });
        return;
      }
      const message = errorMessage(err);
      setList((prev) => (prev.status === 'ready' ? { ...prev, refreshError: message } : { status: 'error', message }));
    }
  }, [profileId]);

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

  // 새 이벤트·클립 도착·설명 수정(event.updated)·사람 등록/붙이기/이름 변경/삭제(profile.changed — 붙이면 옛 이벤트가 더해지고,
  // 지우면 404) → 재조회. 연결될 때마다, 그리고 서명 링크 만료 전 주기적으로.
  useStreamRefresh(['event.created', 'event.updated', 'profile.changed'], () => void refresh(), {
    intervalMs: SIGNED_URL_REFRESH_MS,
  });
  useStreamRefresh(['profile.changed'], () => void profiles.reload());

  async function loadMore() {
    const cursor = nextPageCursor(itemsRef.current);
    if (loadingMore || !cursor) return;
    setLoadingMore(true);
    setMoreError(null);
    // 기다리는 동안 지워진 카드는 응답에서 빼고, 그런 일이 있었으면 한 번 더 재조회 — 피드와 같다 (검토 S1, lib/listGuard.ts)
    const token = guard.startMore();
    try {
      const more = await eventApi.listByProfile(profileId, PAGE, cursor);
      const { items: fresh, stale } = guard.finishMore(token, more);
      setList((prev) =>
        prev.status === 'ready' ? { ...prev, items: hideFolded(mergeEvents(prev.items, fresh)), hasMore: more.length === PAGE } : prev,
      );
      if (stale) refreshSoon();
    } catch (err) {
      if (isStatus(err, 401)) return;
      if (isStatus(err, 404) || isStatus(err, 400)) setList({ status: 'notFound' });
      else setMoreError(errorMessage(err));
    } finally {
      guard.endMore(token);
      setLoadingMore(false);
    }
  }

  /** 설명 저장 성공 — 피드와 같다: 그 항목을 바로 바꾸고, 먼저 시작된 재조회는 버린 뒤 새로 받는다(검토 S3). */
  function onTagDone(updated: FeedEvent, message: string) {
    if (editingRef.current === null) return; // 저장 중에 지워져 이미 닫고 알렸다 (검토 N2)
    setEditing(null);
    guard.invalidate();
    setList((prev) => (prev.status === 'ready' ? { ...prev, items: hideFolded(replaceEvent(prev.items, updated)) } : prev));
    refreshSoon();
    toast.push(message, 'success');
  }

  function onTagStale(_eventId: string, message: string) {
    if (editingRef.current === null) return; // 이미 event.deleted 로 닫고 알렸다 (검토 N2)
    setEditing(null);
    toast.push(message, 'error');
    void refresh();
  }

  /** 지워진 카드를 바로 빼고, 먼저 시작된 재조회는 버린 뒤 다시 받는다 — 피드(EventsScreen dropEvents)와 같은 규칙. */
  function dropEvents(eventIds: readonly string[]) {
    guard.noteDeleted(eventIds);
    setList((prev) => (prev.status === 'ready' ? { ...prev, items: hideFolded(removeEvents(prev.items, eventIds)) } : prev));
    refreshSoon();
  }

  function onDeleteDone(eventId: string, message: string, tone: 'success' | 'error') {
    setDeleting(null);
    dropEvents([eventId]);
    toast.push(message, tone);
    onDeleted(); // SSE 가 끊겨 있어도 안 읽음 수를 다시 받게 (검토 N4)
  }

  // SSE event.deleted — 피드와 같다(lib/eventDelete.ts dialogsAfterDelete): 보고 있던 대화상자·설명 고치기는 닫고, 확인 창은 그대로 둔다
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

  const profile =
    profiles.state.status === 'ready' ? (profiles.state.data.find((p) => p.profileId === profileId) ?? null) : undefined;
  // 목록에 없음(삭제·남의 것) 또는 이벤트 조회 404 → 같은 안내
  const notFound = profile === null || list.status === 'notFound';

  if (notFound) {
    return (
      <div className="page">
        <BackLink />
        <EmptyState
          title="이 사람을 찾을 수 없습니다"
          action={
            <button type="button" className="btn btn--primary" onClick={onBack}>
              등록된 사람 목록으로
            </button>
          }
        >
          삭제되었거나 볼 수 없는 사람입니다.
        </EmptyState>
      </div>
    );
  }

  let body;
  if (list.status === 'loading') {
    body = <Spinner />;
  } else if (list.status === 'error') {
    body = <ErrorState message={list.message} onRetry={() => void refresh()} />;
  } else if (list.items.length === 0) {
    body = (
      <EmptyState title="이 사람이 나온 이벤트가 아직 없습니다">
        오래 머무름·넘어짐·이동이 감지되면 여기에 나타납니다. 처음 감지된 기록(후보)은 여기에 나오지 않습니다.
      </EmptyState>
    );
  } else {
    body = (
      <>
        <RefreshError message={list.refreshError} onRetry={() => void refresh()} />
        <ul className="ev-grid">
          {list.items.map((e) => (
            <EventCard
              key={e.eventId}
              event={e}
              // 읽음 처리는 하지 않는다 — 안 읽음 표시만 (검색 결과와 같은 규칙)
              highlight={e.unread}
              open={openId === e.eventId}
              onToggle={() => setOpenId((cur) => (cur === e.eventId ? null : e.eventId))}
              onExpired={refreshSoon}
              onEditDescription={() => setEditing(e)}
              onDelete={() => setDeleting(e)}
            />
          ))}
        </ul>
        {list.hasMore ? (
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
      <BackLink />
      <div className="page__head person-head">
        {profile ? (
          <Avatar
            url={profile.snapshotUrl}
            crop={profile.snapshotCrop}
            alt={profile.name}
            className="person-head__thumb"
            onExpired={profiles.reloadSoon}
          />
        ) : null}
        <div className="person-head__text">
          <h1 className="page__title">{profile ? profile.name : '등록된 사람'}</h1>
          {profile ? (
            <p className="person__meta">
              <span className="mono">{profile.cameraId}</span> · 등록 {formatDateTime(profile.createdAt)}
            </p>
          ) : null}
        </div>
      </div>
      {profile ? (
        <ProfilePhotos
          key={profile.profileId}
          profile={profile}
          onChanged={() => {
            // 머리말 사진(대표)·이벤트 목록(뺀 사진의 이벤트가 빠짐)을 다시 — SSE profile.changed 도 오지만 기다리지 않는다
            void profiles.reload();
            refreshSoon();
          }}
        />
      ) : null}
      <p className="page__sub person-head__sub">{SUB}</p>
      {body}
      {editing ? (
        <TagEditDialog event={editing} onClose={() => setEditing(null)} onDone={onTagDone} onStale={onTagStale} />
      ) : null}
      {deleting ? <EventDeleteDialog event={deleting} onClose={() => setDeleting(null)} onDone={onDeleteDone} /> : null}
    </div>
  );
}

function BackLink() {
  return (
    <a className="back-link" href="#/profiles">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m15 18-6-6 6-6" />
      </svg>
      등록된 사람
    </a>
  );
}
