import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Signal, SignalName, StreamClient, StreamStatus } from './stream';

const StreamContext = createContext<StreamClient | null>(null);

export function StreamProvider({ client, children }: { client: StreamClient; children: ReactNode }) {
  return <StreamContext.Provider value={client}>{children}</StreamContext.Provider>;
}

function useStreamClient(): StreamClient | null {
  return useContext(StreamContext);
}

/** 인증 쿠키가 바뀐 직후 실시간 연결을 새 쿠키로 다시 연다 (StreamClient.reconnect). Provider 밖이면 아무것도 안 함. */
export function useStreamReconnect(): () => void {
  const client = useStreamClient();
  return useCallback(() => client?.reconnect(), [client]);
}

export function useStreamStatus(): StreamStatus {
  const client = useStreamClient();
  const [status, setStatus] = useState<StreamStatus>(client?.status ?? 'closed');
  useEffect(() => {
    if (!client) return;
    setStatus(client.status);
    return client.onStatus(setStatus);
  }, [client]);
  return status;
}

/** 신호 하나하나에 반응 (토스트 등). */
export function useStreamSignal(handler: (signal: Signal) => void): void {
  const client = useStreamClient();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => {
    if (!client) return;
    return client.onSignal((s) => handlerRef.current(s));
  }, [client]);
}

export interface RefreshOptions {
  /** 신호가 몰리면 묶어서 한 번만 (기본 300ms). */
  debounceMs?: number;
  /** 주기적 재조회 (서명 링크 10분 만료 대비 8분 등). */
  intervalMs?: number;
}

/**
 * 목록 재조회 트리거: 지정한 신호 + 연결(재연결) 시 + (선택) 주기. 몰리는 신호는 debounce 로 묶는다.
 * refresh 는 최신 함수를 ref 로 들고 있어 매 렌더마다 구독을 다시 걸지 않는다.
 */
export function useStreamRefresh(names: readonly SignalName[], refresh: () => void, options: RefreshOptions = {}): void {
  const client = useStreamClient();
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const key = names.join(',');
  const { debounceMs = 300, intervalMs } = options;

  useEffect(() => {
    if (!client) return;
    const watched = new Set(key.split(','));
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => refreshRef.current(), debounceMs);
    };
    const offSignal = client.onSignal((s) => {
      if (watched.has(s.name)) schedule();
    });
    const offOpen = client.onOpen(schedule);
    const interval = intervalMs ? window.setInterval(() => refreshRef.current(), intervalMs) : undefined;
    return () => {
      offSignal();
      offOpen();
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [client, key, debounceMs, intervalMs]);
}
