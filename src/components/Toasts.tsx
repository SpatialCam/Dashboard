import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export type ToastTone = 'info' | 'success' | 'error' | 'alert';

interface Toast {
  id: number;
  text: string;
  tone: ToastTone;
}

interface ToastApi {
  push: (text: string, tone?: ToastTone) => void;
  clear: () => void;
}

const ToastContext = createContext<ToastApi>({ push: () => {}, clear: () => {} });

const DURATION_MS: Record<ToastTone, number> = { info: 5000, success: 4000, error: 7000, alert: 15000 };
const MAX_TOASTS = 4;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (text: string, tone: ToastTone = 'info') => {
      const id = nextId.current++;
      setToasts((list) => [...list, { id, text, tone }].slice(-MAX_TOASTS));
      timers.current.set(id, window.setTimeout(() => dismiss(id), DURATION_MS[tone]));
    },
    [dismiss],
  );

  const clear = useCallback(() => {
    for (const t of timers.current.values()) window.clearTimeout(t);
    timers.current.clear();
    setToasts([]);
  }, []);

  useEffect(() => clear, [clear]);

  const api = useMemo(() => ({ push, clear }), [push, clear]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast--${t.tone}`} role={t.tone === 'alert' || t.tone === 'error' ? 'alert' : 'status'}>
            <span className="toast__text">{t.text}</span>
            <button type="button" className="toast__close" onClick={() => dismiss(t.id)} aria-label="알림 닫기">
              ×
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext);
}
