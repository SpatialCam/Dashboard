/**
 * SSE 클라이언트 — 앱 전체에 EventSource 하나 (서버 상한: 사용자당 5개, 전체 50개).
 *
 * 신호는 "무엇이 바뀌었다" 만 담는다 (notify-then-fetch). 화면은 신호를 받으면 REST 로 다시 받는다.
 * 연결(open)될 때마다 "resync" 를 알린다 — 끊긴 동안 놓친 신호를 서버가 다시 보내지 않으므로 전체 재조회.
 *
 * 재연결:
 * - 연결이 끊기면 EventSource 가 서버의 `retry: 3000` 에 따라 스스로 재연결한다 (readyState CONNECTING).
 * - 200 이 아닌 응답(401·403·429)을 받으면 EventSource 는 재연결을 멈춘다 (readyState CLOSED).
 *   → `GET /api/auth/me` 로 확인: 401 이면 로그인 화면, 그 외(429 상한 초과 등)면 10초부터 지수 백오프(최대 1분)로
 *     새 EventSource 를 만든다.
 */

export const SIGNAL_NAMES = [
  'unknown.created',
  'unknown.updated',
  'profile.changed',
  'event.created',
  'event.updated',
  // { cameraId, eventIds: [...] } — 지워진 카드를 빼고 재조회 (lib/eventDelete.ts deletedEventIds)
  'event.deleted',
] as const;

export type SignalName = (typeof SIGNAL_NAMES)[number];

/** data 는 식별자 몇 개뿐인 JSON. 값은 화면 분기용으로만 쓰고 렌더하지 않는다. */
export interface Signal {
  name: SignalName;
  data: Record<string, unknown>;
}

export type StreamStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export type AuthCheck = () => Promise<'ok' | 'unauthorized' | 'unknown'>;

const STREAM_PATH = '/api/stream';
/** 서버의 429 Retry-After 와 같은 값에서 시작. */
const INITIAL_BACKOFF_MS = 10_000;
const MAX_BACKOFF_MS = 60_000;

export class StreamClient {
  private source: EventSource | null = null;
  private retryTimer: number | undefined;
  private backoffMs = INITIAL_BACKOFF_MS;
  private stopped = true;
  private currentStatus: StreamStatus = 'closed';

  private readonly signalListeners = new Set<(signal: Signal) => void>();
  private readonly openListeners = new Set<() => void>();
  private readonly statusListeners = new Set<(status: StreamStatus) => void>();

  private readonly checkAuth: AuthCheck;
  private readonly onUnauthorized: () => void;

  constructor(checkAuth: AuthCheck, onUnauthorized: () => void) {
    this.checkAuth = checkAuth;
    this.onUnauthorized = onUnauthorized;
  }

  get status(): StreamStatus {
    return this.currentStatus;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.backoffMs = INITIAL_BACKOFF_MS;
    this.connect();
  }

  /** 로그아웃·화면 종료 시. 다시 열리지 않는다. */
  stop(): void {
    this.stopped = true;
    window.clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.source?.close();
    this.source = null;
    this.setStatus('closed');
  }

  /**
   * 지금 연결을 버리고 곧바로 새 EventSource 를 연다 — 인증 쿠키가 바뀐 직후(비밀번호 변경 성공)에 쓴다.
   * 서버는 변경 성공 때 그 사용자의 SSE 를 닫는다(server b60a83a 후속). 그냥 두면 브라우저가 3초 뒤 스스로 다시 붙거나,
   * 옛 쿠키로 붙어 401 → me 확인 → 백오프(10초)를 거친다. 그 사이 me 가 옛 쿠키로 나가면 로그인 화면으로 갈 수도 있다.
   * 새 쿠키를 받은 뒤 여기서 바로 다시 열면 옛 연결의 끊김·오류는 `this.source !== source` 로 무시된다.
   * 남는 한계: 서버가 SSE 를 닫고 3초가 넘게 지나서야 변경 응답이 도착하면(아주 느린 망) 브라우저의 자동 재연결이 먼저 옛 쿠키로
   * 나갈 수 있다 — 그래도 me 는 그보다 뒤라 대개 새 쿠키로 확인된다.
   */
  reconnect(): void {
    if (this.stopped) return;
    window.clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.source?.close();
    this.source = null;
    this.backoffMs = INITIAL_BACKOFF_MS;
    this.connect();
  }

  onSignal(listener: (signal: Signal) => void): () => void {
    this.signalListeners.add(listener);
    return () => this.signalListeners.delete(listener);
  }

  /** 연결이 열릴 때마다 (최초 + 재연결). 목록 전체 재조회 시점. */
  onOpen(listener: () => void): () => void {
    this.openListeners.add(listener);
    return () => this.openListeners.delete(listener);
  }

  onStatus(listener: (status: StreamStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private connect(): void {
    if (this.stopped) return;
    this.setStatus(this.currentStatus === 'closed' ? 'connecting' : 'reconnecting');
    // same-origin 이라 인증 쿠키가 자동으로 실린다 (withCredentials 불필요)
    const source = new EventSource(STREAM_PATH);
    this.source = source;

    source.onopen = () => {
      if (this.source !== source) return;
      this.backoffMs = INITIAL_BACKOFF_MS;
      this.setStatus('open');
      for (const listener of [...this.openListeners]) listener();
    };

    for (const name of SIGNAL_NAMES) {
      source.addEventListener(name, (ev) => {
        if (this.source !== source) return;
        this.dispatch(name, (ev as MessageEvent<string>).data);
      });
    }

    source.onerror = () => {
      if (this.source !== source) return;
      if (source.readyState === EventSource.CLOSED) {
        void this.handleClosed(source);
      } else {
        // 브라우저가 retry 간격(3초)으로 스스로 재연결 중
        this.setStatus('reconnecting');
      }
    };
  }

  private async handleClosed(source: EventSource): Promise<void> {
    source.close();
    this.source = null;
    this.setStatus('closed');
    const auth = await this.checkAuth();
    // 확인하는 사이 reconnect() 로 새 연결이 열렸으면 이 옛 연결의 결과는 버린다 — 옛 쿠키로 나간 me 의 401 이 새 쿠키로 이미
    // 붙은 화면을 로그인 화면으로 보내지 않게 (비밀번호 변경 직후)
    if (this.stopped || this.source !== null) return;
    if (auth === 'unauthorized') {
      this.stop();
      this.onUnauthorized();
      return;
    }
    // 로그인은 유효 → 동시 연결 상한(429) 등. 백오프 후 새 EventSource.
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);
    this.setStatus('reconnecting');
    window.clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = undefined;
      this.connect();
    }, delay);
  }

  private dispatch(name: SignalName, raw: string): void {
    let data: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      // 형식이 이상한 신호도 "무언가 바뀌었다" 로 보고 재조회는 하게 둔다
    }
    const signal: Signal = { name, data };
    for (const listener of [...this.signalListeners]) listener(signal);
  }

  private setStatus(status: StreamStatus): void {
    if (this.currentStatus === status) return;
    this.currentStatus = status;
    for (const listener of [...this.statusListeners]) listener(status);
  }
}
