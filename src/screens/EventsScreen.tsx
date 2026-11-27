import { useCallback, useEffect, useRef, useState } from 'react';
import { eventApi } from '../api/endpoints';
import type { Clip, FeedEvent } from '../api/types';
import { EmptyState, ErrorState, Spinner } from '../components/ui';
import { errorMessage, isStatus } from '../lib/errors';
import { formatDateTime } from '../lib/format';
import { useSignedSrc } from '../lib/useSignedSrc';
import { useStreamRefresh } from '../realtime/StreamContext';
import { NoCameras, PageHead, RefreshError, SIGNED_URL_REFRESH_MS, type ScreenProps } from './common';

/** 한 번에 받는 개수와, 재조회 때 다시 받는 최대 개수 (서버 상한 200). */
const PAGE = 50;
const MAX_REFRESH = 200;
/** seen 한 번에 보내는 id 최대 개수 (서버 MAX_SEEN_IDS). */
const MAX_SEEN_IDS = 200;

interface TypeInfo {
  label: string;
  tone: 'alert' | 'person' | 'normal';
  icon: string;
}

const ICON_ALERT = 'M12 8v5m0 3h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z';
const ICON_PERSON = 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0';
const ICON_CLOCK = 'M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z';
const ICON_MOVE = 'M5 12h14m-6-6 6 6-6 6';
const ICON_OTHER = 'M12 8v4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z';

/** 서버 type 이름 → 화면 문구. 모르는 종류(UNRECOGNIZED 등)도 "기타 이벤트" 로 보여 준다. */
function typeInfo(e: FeedEvent): TypeInfo {
  switch (e.type) {
    case 'FALL':
      return { label: '넘어짐', tone: 'alert', icon: ICON_ALERT };
    case 'UNKNOWN_DETECTED':
      return { label: '처음 보는 사람', tone: 'person', icon: ICON_PERSON };
    case 'LOITERING':
      return { label: '오래 머무름', tone: 'normal', icon: ICON_CLOCK };
    case 'TRANSIT':
      return { label: '이동', tone: 'normal', icon: ICON_MOVE };
    default:
      return { label: `기타 이벤트 (${e.typeCode})`, tone: 'normal', icon: ICON_OTHER };
  }
}

/** 주체의 사람 표시. 사람이 아닌 주체(고양이·개 등)는 서버가 localId·personName 을 null 로 준다 → 표시 없음. */
function personLabel(e: FeedEvent): string | null {
  if (e.personName) return e.personName;
  if (e.localId) return '미등록 사람';
  return null;
}

const CLASS_PERSON = 0;

/** 사람이 아닌 대상의 종류 이름과 셀 단위 (엣지 판정 대상: COCO 15 고양이, 16 개). */
function nonPersonKind(classId: number): { name: string; unit: string } {
  switch (classId) {
    case 15:
      return { name: '고양이', unit: '마리' };
    case 16:
      return { name: '강아지', unit: '마리' };
    default:
      return { name: '기타 대상', unit: '개' };
  }
}

/**
 * "함께: 엄마, 미등록 사람 2명, 강아지" — 등록된 사람은 이름을 하나씩, 이름 모르는 사람은 엣지가 로컬 id 를 붙였든
 * (unknown-N) 못 붙였든(미해석) 사용자에게는 같은 "미등록 사람" 이라 한 묶음으로 센다. 동물은 종류별로 센다.
 * 각 묶음은 처음 나온 자리에 둬서 서버 순서(등록 → 미등록 → 미해석 → 동물)를 유지한다.
 */
function companionsLabel(e: FeedEvent): string | null {
  const list = e.companions ?? [];
  if (list.length === 0) return null;
  const parts: { label: string; unit: string; count: number }[] = [];
  const groups = new Map<string, (typeof parts)[number]>();
  for (const c of list) {
    if (c.personName) {
      parts.push({ label: c.personName, unit: '', count: 1 });
      continue;
    }
    const kind = c.classId === CLASS_PERSON ? { name: '미등록 사람', unit: '명' } : nonPersonKind(c.classId);
    const group = groups.get(kind.name);
    if (group) {
      group.count++;
    } else {
      const part = { label: kind.name, unit: kind.unit, count: 1 };
      groups.set(kind.name, part);
      parts.push(part);
    }
  }
  return parts.map((p) => (p.count > 1 ? `${p.label} ${p.count}${p.unit}` : p.label)).join(', ');
}

function time(e: FeedEvent): number {
  const t = Date.parse(e.occurredAt);
  return Number.isNaN(t) ? 0 : t;
}

/** 두 목록을 합쳐 eventId 로 중복 제거, 최신순 정렬. 같은 id 는 앞 목록(더 새로 받은 쪽)을 쓴다. */
function merge(fresh: FeedEvent[], older: FeedEvent[]): FeedEvent[] {
  const seen = new Set(fresh.map((e) => e.eventId));
  const out = fresh.concat(older.filter((e) => !seen.has(e.eventId)));
  return out.sort((a, b) => time(b) - time(a));
}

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
  const itemsRef = useRef<FeedEvent[]>([]);
  const hasMoreRef = useRef(false);
  const seq = useRef(0);
  /** 이 화면을 보는 동안 한 번이라도 "안 읽음" 이었던 항목 — 읽음 처리 뒤 재조회해도 강조를 유지한다. */
  const highlighted = useRef(new Set<string>());

  useEffect(() => {
    itemsRef.current = feed.status === 'ready' ? feed.items : [];
    hasMoreRef.current = feed.status === 'ready' && feed.hasMore;
    if (feed.status === 'ready') {
      for (const e of feed.items) if (e.unread) highlighted.current.add(e.eventId);
    }
  }, [feed]);

  /** 첫 페이지(이미 더 본 만큼까지)를 다시 받는다. 그보다 옛 항목은 그대로 이어 붙인다. */
  const refresh = useCallback(async () => {
    const id = ++seq.current;
    const loaded = itemsRef.current;
    const limit = Math.min(Math.max(loaded.length, PAGE), MAX_REFRESH);
    try {
      const page = await eventApi.list(limit, null);
      if (id !== seq.current) return;
      const full = page.length === limit;
      const lastOfPage = page[page.length - 1];
      let items = page;
      let hasMore = full;
      if (full && lastOfPage && loaded.length > page.length) {
        const last = time(lastOfPage);
        items = merge(page, loaded.filter((e) => time(e) < last));
        hasMore = hasMoreRef.current;
      }
      setFeed({ status: 'ready', items, hasMore, refreshError: null });
    } catch (err) {
      if (id !== seq.current || isStatus(err, 401)) return;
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
      seq.current++;
      window.clearTimeout(refreshSoonTimer.current);
    };
  }, [refresh]);

  // 새 이벤트·클립 도착·사람 이름 변경(personName) → 재조회. 연결될 때마다, 그리고 서명 링크 만료 전 주기적으로.
  useStreamRefresh(['event.created', 'event.updated', 'profile.changed'], () => void refresh(), {
    intervalMs: SIGNED_URL_REFRESH_MS,
  });

  async function loadMore() {
    const oldest = itemsRef.current[itemsRef.current.length - 1];
    if (loadingMore || !oldest) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const more = await eventApi.list(PAGE, oldest.occurredAt);
      setFeed((prev) =>
        prev.status === 'ready' ? { ...prev, items: merge(prev.items, more), hasMore: more.length === PAGE } : prev,
      );
    } catch (err) {
      if (!isStatus(err, 401)) setMoreError(errorMessage(err));
    } finally {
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
        <ul className="feed">
          {feed.items.map((e) => (
            <FeedItem
              key={e.eventId}
              event={e}
              highlight={e.unread || highlighted.current.has(e.eventId)}
              open={openId === e.eventId}
              onToggle={() => setOpenId((cur) => (cur === e.eventId ? null : e.eventId))}
              onExpired={refreshSoon}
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
      <PageHead title="이벤트" sub="카메라가 감지한 상황입니다. 항목을 누르면 영상을 볼 수 있습니다." />
      {body}
    </div>
  );
}

interface ItemProps {
  event: FeedEvent;
  highlight: boolean;
  open: boolean;
  onToggle: () => void;
  onExpired: () => void;
}

function FeedItem({ event: e, highlight, open, onToggle, onExpired }: ItemProps) {
  const info = typeInfo(e);
  const person = personLabel(e);
  const companions = companionsLabel(e);
  const panelId = `ev-panel-${e.eventId}`;
  return (
    <li className={`ev ev--${info.tone}${highlight ? ' ev--unread' : ''}${open ? ' ev--open' : ''}`}>
      <button type="button" className="ev__head" aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
        <span className="ev__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <path d={info.icon} />
          </svg>
        </span>
        <span className="ev__main">
          <span className="ev__title">
            {info.label}
            {highlight ? <span className="pill pill--new">새 이벤트</span> : null}
          </span>
          <span className="ev__meta">
            {formatDateTime(e.occurredAt)}
            {person ? <> · {person}</> : null} · <span className="mono">{e.cameraId}</span>
          </span>
          {companions ? <span className="ev__with">함께: {companions}</span> : null}
          {e.description ? <span className="ev__desc">{e.description}</span> : null}
        </span>
        <span className="ev__side">
          {e.clip ? (
            <span className="ev__clip">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M8 5v14l11-7L8 5Z" />
              </svg>
              영상
            </span>
          ) : null}
          <svg className="ev__chevron" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </button>
      {open ? (
        <div id={panelId} className="ev__panel">
          <ClipPanel clip={e.clip} onExpired={onExpired} />
        </div>
      ) : null}
    </li>
  );
}

function ClipPanel({ clip, onExpired }: { clip: Clip | null; onExpired: () => void }) {
  if (!clip) {
    return <p className="clip-note">영상이 아직 도착하지 않았습니다. 도착하면 여기에 자동으로 나타납니다.</p>;
  }
  if (clip.contentType !== 'video/mp4') {
    return <p className="clip-note">이 형식의 영상({clip.contentType})은 브라우저에서 재생할 수 없습니다.</p>;
  }
  return <ClipVideo clip={clip} onExpired={onExpired} />;
}

/** 재생 시작 위치: eventTime - startTime (초). 영상 길이 안일 때만 이동한다. */
function eventOffset(clip: Clip): number | null {
  const offset = (Date.parse(clip.eventTime) - Date.parse(clip.startTime)) / 1000;
  return Number.isFinite(offset) && offset > 0 ? offset : null;
}

function ClipVideo({ clip, onExpired }: { clip: Clip; onExpired: () => void }) {
  const video = useSignedSrc(clip.url, onExpired);
  const poster = useSignedSrc(clip.keyframeUrl, onExpired);
  const ref = useRef<HTMLVideoElement>(null);
  const offset = eventOffset(clip);

  function seekToEvent() {
    const v = ref.current;
    if (!v || offset === null) return;
    if (Number.isFinite(v.duration) && offset >= v.duration) return;
    v.currentTime = offset;
  }

  if (!video.src) {
    return <p className="clip-note">영상을 불러오지 못했습니다. 잠시 후 다시 열어 보세요.</p>;
  }
  return (
    <div className="clip">
      <video
        key={video.src}
        ref={ref}
        className="clip__video"
        src={video.src}
        poster={poster.src ?? undefined}
        controls
        playsInline
        preload="metadata"
        onLoadedMetadata={seekToEvent}
        onLoadedData={video.onLoad}
        onError={video.onError}
      >
        이 브라우저는 영상 재생을 지원하지 않습니다.
      </video>
      {offset !== null ? (
        <div className="clip__bar">
          <span className="muted">감지 시점({offset.toFixed(1)}초)부터 재생합니다.</span>
          <button type="button" className="btn btn--ghost btn--small" onClick={seekToEvent}>
            감지 시점으로
          </button>
        </div>
      ) : null}
    </div>
  );
}
