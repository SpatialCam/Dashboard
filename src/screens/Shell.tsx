import { useCallback, useEffect, useRef, useState } from 'react';
import { authApi, cameraApi, eventApi, searchApi } from '../api/endpoints';
import { ROLE_USER, type Camera, type Me } from '../api/types';
import { AccountMenu } from '../components/AccountMenu';
import { useToast } from '../components/Toasts';
import { ErrorState, Spinner } from '../components/ui';
import { isStatus, errorMessage } from '../lib/errors';
import { deletedEventIds, removeEvents } from '../lib/eventDelete';
import { ACCOUNT_PASSWORD_ROUTE, isAccountRoute, parseProfileRoute } from '../lib/routes';
import { useSingleFlight } from '../lib/useSingleFlight';
import { StreamClient, type StreamStatus } from '../realtime/stream';
import { StreamProvider, useStreamRefresh, useStreamSignal, useStreamStatus } from '../realtime/StreamContext';
import { AccountPasswordScreen } from './AccountPasswordScreen';
import { CamerasScreen } from './CamerasScreen';
import { CandidatesScreen } from './CandidatesScreen';
import { EventsScreen } from './EventsScreen';
import { ProfilesScreen } from './ProfilesScreen';
import { ProfileDetailScreen } from './ProfileDetailScreen';
import { EMPTY_SEARCH, SearchScreen, type SearchMemory } from './SearchScreen';

export type CamerasState =
  | { status: 'loading' }
  | { status: 'ready'; list: Camera[] }
  | { status: 'error'; message: string };

const TABS = [
  { route: 'candidates', label: '후보', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0' },
  { route: 'profiles', label: '등록된 사람', icon: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9a6 6 0 0 1 12 0m2-9 2 2 4-4' },
  { route: 'events', label: '이벤트', icon: 'M12 8v5m0 3h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z' },
  // 서버가 검색을 켰을 때만 보인다 (ShellBody 의 탐침)
  { route: 'search', label: '검색', icon: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm10 3-5.2-5.2' },
  { route: 'cameras', label: '카메라', icon: 'M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8Zm9 9a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z' },
] as const;

type TabRoute = (typeof TABS)[number]['route'];

/** 새 사람(unknown.created) 신호를 하나의 토스트로 모으는 시간. */
const NEW_PEOPLE_WINDOW_MS = 2000;

function isTabRoute(route: string): route is TabRoute {
  return TABS.some((t) => t.route === route);
}

/** 탭 화면, 탭 아래 화면(등록된 사람 상세 `profiles/<id>`), 계정 화면. 그 밖의 주소는 후보 화면으로 보낸다. */
function isKnownRoute(route: string): boolean {
  return isTabRoute(route) || parseProfileRoute(route) !== null || isAccountRoute(route);
}

interface Props {
  me: Me;
  route: string;
  navigate: (route: string, opts?: { replace?: boolean }) => void;
  onLogout: () => Promise<void>;
  onUnauthorized: () => void;
}

/**
 * 로그인한 USER 의 화면 틀. 여기서 앱 전체의 EventSource 하나를 만들고(언마운트 시 닫음), 카메라 목록을 들고 있다.
 * App 이 세션마다 key 를 바꿔 새로 마운트하므로, 로그아웃하면 이 아래의 모든 화면 데이터가 메모리에서 사라진다.
 */
export function Shell(props: Props) {
  const onUnauthorizedRef = useRef(props.onUnauthorized);
  onUnauthorizedRef.current = props.onUnauthorized;

  const [client] = useState(
    () =>
      new StreamClient(
        async () => {
          try {
            const now = await authApi.me();
            // 다른 탭에서 다른 계정(운영자 등)으로 로그인해 쿠키가 바뀌었으면 이 화면은 낡은 세션이다 → 로그인 화면.
            // 그냥 두면 스트림이 403 → me 200 → 재시도를 끝없이 반복한다.
            const sameUser = now.username === props.me.username && now.roles.includes(ROLE_USER);
            return sameUser ? 'ok' : 'unauthorized';
          } catch (err) {
            return isStatus(err, 401) ? 'unauthorized' : 'unknown';
          }
        },
        () => onUnauthorizedRef.current(),
      ),
  );

  useEffect(() => {
    client.start();
    return () => client.stop();
  }, [client]);

  return (
    <StreamProvider client={client}>
      <ShellBody {...props} />
    </StreamProvider>
  );
}

const STATUS_LABEL: Record<StreamStatus, string> = {
  connecting: '연결 중',
  open: '실시간 연결됨',
  reconnecting: '재연결 중',
  closed: '연결 끊김',
};

function ConnectionStatus() {
  const status = useStreamStatus();
  return (
    <span className={`conn conn--${status}`} role="status" title={STATUS_LABEL[status]}>
      <span className="conn__dot" aria-hidden="true" />
      <span className="conn__label">{STATUS_LABEL[status]}</span>
    </span>
  );
}

function ShellBody({ me, route, navigate, onLogout }: Props) {
  const toast = useToast();
  const [cameras, setCameras] = useState<CamerasState>({ status: 'loading' });
  // 로그아웃은 멱등이지만 다른 상태 변경 버튼과 같은 잠금으로 (useSingleFlight)
  const { busy: loggingOut, run: runLogout } = useSingleFlight();
  const [guided, setGuided] = useState(false);

  const reloadCameras = useCallback(async () => {
    try {
      const list = await cameraApi.list();
      setCameras({ status: 'ready', list });
    } catch (err) {
      if (isStatus(err, 401)) return; // client 가 로그인 화면으로 보낸다
      setCameras((prev) => (prev.status === 'ready' ? prev : { status: 'error', message: errorMessage(err) }));
    }
  }, []);

  useEffect(() => {
    void reloadCameras();
  }, [reloadCameras]);

  // 카메라 목록에는 SSE 신호가 없다 → 연결(재연결) 때만 다시 받는다
  useStreamRefresh([], () => void reloadCameras());

  // 처음 들어왔을 때: 카메라가 없으면 카메라 화면으로, 있으면 (주소가 화면이 아닐 때) 후보 화면으로.
  // 계정 화면(비밀번호 변경)은 카메라와 무관하므로 카메라가 없어도 그대로 둔다
  useEffect(() => {
    if (cameras.status !== 'ready' || guided) return;
    setGuided(true);
    if (cameras.list.length === 0 && !isAccountRoute(route)) navigate('cameras', { replace: true });
    else if (!isKnownRoute(route)) navigate('candidates', { replace: true });
  }, [cameras, guided, route, navigate]);

  useEffect(() => {
    if (guided && !isKnownRoute(route)) navigate('candidates', { replace: true });
  }, [guided, route, navigate]);

  // ---- 검색 탭: 서버가 검색을 켰을 때만 보인다 (GET /api/search/status 의 enabled) ----
  // 처음엔 숨김, enabled=true 면 표시, false 면 숨김 유지, 조회 실패(네트워크·5xx)는 지금 상태 유지.
  // 설정은 서버 재시작으로만 바뀌므로 앱을 열 때와 SSE 재연결 때 다시 확인한다. 쓰는 중에 꺼지면 검색 요청의
  // 503 search-disabled 로도 숨긴다(onSearchDisabled).
  const [searchState, setSearchState] = useState<'unknown' | 'enabled' | 'disabled'>('unknown');
  const [probing, setProbing] = useState(true);
  const searchStateRef = useRef(searchState);
  searchStateRef.current = searchState;
  const probeSeq = useRef(0);
  const probeInFlight = useRef(false);
  const probeSearch = useCallback(async () => {
    const id = ++probeSeq.current;
    probeInFlight.current = true;
    setProbing(true);
    try {
      const { enabled } = await searchApi.status();
      if (id === probeSeq.current) setSearchState(enabled === true ? 'enabled' : 'disabled');
    } catch {
      // 일시 장애 — 지금 상태 유지 (401 은 client 가 로그인 화면으로 보낸다)
    } finally {
      if (id === probeSeq.current) {
        probeInFlight.current = false;
        setProbing(false);
      }
    }
  }, []);

  useEffect(() => {
    void probeSearch();
  }, [probeSearch]);

  // 첫 연결은 위의 조회와 겹치므로, 그 조회가 끝났는데도 아직 모를 때(실패)만 다시 묻는다 — 시작 시 조회가
  // 두 번 나가지 않게. 재연결(서버 재시작 가능)은 항상 다시 묻는다.
  const streamOpened = useRef(false);
  useStreamRefresh([], () => {
    const reconnect = streamOpened.current;
    streamOpened.current = true;
    if (reconnect || (searchStateRef.current === 'unknown' && !probeInFlight.current)) void probeSearch();
  });

  // 검색을 쓸 수 없는데 #/search 에 있으면(직접 입력·쓰다가 꺼짐) 이벤트 화면으로 — 안내는 띄우지 않는다
  useEffect(() => {
    if (guided && route === 'search' && searchState !== 'enabled' && !probing) navigate('events', { replace: true });
  }, [guided, route, searchState, probing, navigate]);

  const [searchMemory, setSearchMemory] = useState<SearchMemory>(EMPTY_SEARCH);
  const onSearchDisabled = useCallback(() => setSearchState('disabled'), []);

  // ---- 안 읽음 배지: 로그인 직후·SSE (재)연결·event.created 마다 다시 받는다 ----
  // 다른 기기에서 읽음 처리한 것은 신호가 없으므로, 이 탭이 다시 보일 때와 1분마다도 확인한다.
  const [unread, setUnread] = useState(0);
  // 여러 경로(탭 복귀·SSE·seen 직후)에서 동시에 부를 수 있다 → 마지막 요청의 응답만 반영한다.
  // 안 그러면 seen 전의 옛 count 가 늦게 도착해 사라진 배지가 되살아난다(다음 1분 주기까지).
  const unreadSeq = useRef(0);
  const reloadUnread = useCallback(async () => {
    const id = ++unreadSeq.current;
    try {
      const { count } = await eventApi.unreadCount();
      if (id === unreadSeq.current) setUnread(count);
    } catch {
      // 배지는 보조 정보 — 실패해도 화면을 막지 않는다 (401 은 client 가 로그인 화면으로 보낸다)
    }
  }, []);

  useEffect(() => {
    void reloadUnread();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reloadUnread();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reloadUnread]);

  // 안 읽은 이벤트가 지워지면 수가 줄어든다 → event.deleted 에도 다시 받는다
  useStreamRefresh(['event.created', 'event.deleted'], () => void reloadUnread(), { intervalMs: 60_000 });

  // ---- 새 사람 토스트: 엣지는 한 장면의 여러 사람을 연달아 보낸다 → 첫 신호부터 잠깐 모아 한 번만 띄운다 ----
  // 넘어짐은 안전 알림이라 묶지 않고 즉시 따로 띄운다.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const newPeople = useRef<{ count: number; cameras: Set<string>; timer: number | undefined }>({
    count: 0,
    cameras: new Set(),
    timer: undefined,
  });

  useEffect(() => {
    const batch = newPeople.current;
    return () => window.clearTimeout(batch.timer);
  }, []);

  const flushNewPeople = useCallback(() => {
    const batch = newPeople.current;
    const { count, cameras: seenOn } = batch;
    batch.count = 0;
    batch.cameras = new Set();
    batch.timer = undefined;
    if (count === 0) return;
    const [only] = seenOn;
    const where = seenOn.size === 1 && only ? ` (카메라 ${only})` : seenOn.size > 1 ? ` (카메라 ${seenOn.size}대)` : '';
    const who = count === 1 ? '새로운 사람이' : `새로운 사람 ${count}명이`;
    toastRef.current.push(`${who} 감지됐습니다${where}`, 'info');
  }, []);

  useStreamSignal((signal) => {
    const camera = typeof signal.data.cameraId === 'string' ? signal.data.cameraId : null;
    if (signal.name === 'unknown.created') {
      const batch = newPeople.current;
      batch.count++;
      if (camera) batch.cameras.add(camera);
      // 고정 창(디바운스 아님): 신호가 계속 와도 첫 신호 뒤 NEW_PEOPLE_WINDOW_MS 안에는 반드시 띄운다
      if (batch.timer === undefined) batch.timer = window.setTimeout(flushNewPeople, NEW_PEOPLE_WINDOW_MS);
    } else if (signal.name === 'event.created' && signal.data.type === 'FALL') {
      const where = camera ? ` (카메라 ${camera})` : '';
      toast.push(`넘어짐이 감지되었습니다${where}. 이벤트 화면에서 확인하세요.`, 'alert');
    } else if (signal.name === 'event.deleted') {
      // 검색 결과는 신호로 다시 받지 않지만, 지워진 이벤트는 결과 메모리에서 뺀다 — 검색 탭이 안 열려 있어도(메모리는 여기에 있다).
      // 다시 검색하지는 않는다. 끊긴 동안 놓친 삭제는 다음 검색에서 빠진다(그 카드의 삭제·설명 고치기는 204·404 로 정리된다).
      const ids = deletedEventIds(signal.data);
      setSearchMemory((prev) => {
        const outcome = prev.outcome;
        if (outcome?.kind !== 'result' || ids.length === 0) return prev;
        return { ...prev, outcome: { ...outcome, result: { ...outcome.result, items: removeEvents(outcome.result.items, ids) } } };
      });
    }
  });

  function logout() {
    void runLogout(onLogout);
  }

  // 등록된 사람 상세는 "등록된 사람" 탭 아래 화면 — 탭 표시는 그 탭에 둔다
  const profileDetailId = parseProfileRoute(route);
  const active: TabRoute | null = isTabRoute(route) ? route : profileDetailId !== null ? 'profiles' : null;
  const visibleTabs = TABS.filter((t) => t.route !== 'search' || searchState === 'enabled');
  const hasCameras = cameras.status === 'ready' && cameras.list.length > 0;
  const goCameras = () => navigate('cameras');

  let content;
  if (isAccountRoute(route)) {
    // 카메라와 무관한 계정 화면 — 카메라 목록이 오기 전·실패해도 연다
    content = <AccountPasswordScreen username={me.username} onDone={() => navigate(hasCameras ? 'candidates' : 'cameras')} />;
  } else if (cameras.status === 'error' && !guided) {
    content = <ErrorState message={cameras.message} onRetry={() => void reloadCameras()} />;
  } else if (cameras.status === 'loading' || !guided || !active) {
    content = <Spinner />;
  } else if (active === 'cameras') {
    content = <CamerasScreen cameras={cameras} reload={reloadCameras} />;
  } else if (active === 'candidates') {
    content = <CandidatesScreen hasCameras={hasCameras} onGoCameras={goCameras} />;
  } else if (active === 'profiles' && profileDetailId !== null) {
    content = (
      <ProfileDetailScreen
        // 다른 사람으로 바로 옮겨 가도 이전 사람의 목록·순번이 남지 않게 새로 마운트한다
        key={profileDetailId}
        profileId={profileDetailId}
        hasCameras={hasCameras}
        onGoCameras={goCameras}
        onBack={() => navigate('profiles')}
        onDeleted={() => void reloadUnread()}
      />
    );
  } else if (active === 'profiles') {
    content = <ProfilesScreen hasCameras={hasCameras} onGoCameras={goCameras} />;
  } else if (active === 'search') {
    content =
      searchState === 'enabled' ? (
        <SearchScreen
          hasCameras={hasCameras}
          onGoCameras={goCameras}
          memory={searchMemory}
          onMemory={setSearchMemory}
          onDisabled={onSearchDisabled}
          onDeleted={() => void reloadUnread()}
        />
      ) : (
        <Spinner />
      );
  } else {
    content = <EventsScreen hasCameras={hasCameras} onGoCameras={goCameras} onSeen={() => void reloadUnread()} />;
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="topbar__brand">
          <span className="brand-mark" aria-hidden="true" />
          <span className="brand-name">SpatialCam</span>
        </div>
        <ConnectionStatus />
        <div className="topbar__account">
          <AccountMenu
            username={me.username}
            passwordHref={`#/${ACCOUNT_PASSWORD_ROUTE}`}
            onLogout={logout}
            loggingOut={loggingOut}
          />
        </div>
      </header>

      <nav className={`tabs${visibleTabs.length === 5 ? ' tabs--5' : ''}`} aria-label="화면">
        {visibleTabs.map((t) => (
          <a
            key={t.route}
            href={`#/${t.route}`}
            className={`tab${active === t.route ? ' tab--active' : ''}`}
            aria-current={active === t.route ? 'page' : undefined}
          >
            <span className="tab__icon-wrap">
              <svg className="tab__icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d={t.icon} />
              </svg>
              {t.route === 'events' && unread > 0 ? (
                <span className="tab__badge" aria-hidden="true">
                  {unread > 99 ? '99+' : unread}
                </span>
              ) : null}
            </span>
            <span className="tab__label">{t.label}</span>
            {t.route === 'events' && unread > 0 ? (
              <span className="visually-hidden">, 안 읽은 이벤트 {unread}개</span>
            ) : null}
          </a>
        ))}
      </nav>

      <main className="content">{content}</main>
    </div>
  );
}
