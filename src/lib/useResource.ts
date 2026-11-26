import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, isStatus } from './errors';

export type Resource<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T; refreshError: string | null }
  | { status: 'error'; message: string };

const SOON_MS = 300;

/**
 * 목록 하나를 서버에서 받아 들고 있는다.
 * - 새로 받을 때마다 이전 요청은 취소하고, 늦게 도착한 옛 응답은 버린다 (SSE 로 재조회가 몰려도 순서가 꼬이지 않게).
 * - 이미 보여 주던 데이터가 있으면 재조회 실패 시 그대로 두고 refreshError 만 채운다.
 * - 401 은 API 클라이언트가 로그인 화면으로 보내므로 여기서는 아무것도 하지 않는다.
 * - reloadSoon: 짧게 묶어서 한 번만 (이미지 여러 장이 동시에 만료돼도 재조회 1회).
 */
export function useResource<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState<Resource<T>>({ status: 'loading' });
  const loadRef = useRef(load);
  loadRef.current = load;
  const seq = useRef(0);
  const inflight = useRef<AbortController | null>(null);
  const soonTimer = useRef<number | undefined>(undefined);

  const reload = useCallback(async () => {
    const id = ++seq.current;
    inflight.current?.abort();
    const controller = new AbortController();
    inflight.current = controller;
    try {
      const data = await loadRef.current(controller.signal);
      if (id !== seq.current) return;
      setState({ status: 'ready', data, refreshError: null });
    } catch (err) {
      if (controller.signal.aborted || id !== seq.current || isStatus(err, 401)) return;
      const message = errorMessage(err);
      setState((prev) => (prev.status === 'ready' ? { ...prev, refreshError: message } : { status: 'error', message }));
    }
  }, []);

  const reloadSoon = useCallback(() => {
    window.clearTimeout(soonTimer.current);
    soonTimer.current = window.setTimeout(() => void reload(), SOON_MS);
  }, [reload]);

  useEffect(() => {
    void reload();
    return () => {
      seq.current++;
      inflight.current?.abort();
      window.clearTimeout(soonTimer.current);
    };
  }, [reload]);

  return { state, reload, reloadSoon };
}
