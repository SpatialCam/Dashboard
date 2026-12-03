import { useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { authApi } from '../api/endpoints';
import { PasswordRules } from '../components/PasswordRules';
import { useToast } from '../components/Toasts';
import { FormMessage } from '../components/ui';
import { checkPassword, PASSWORD_MAX, PASSWORD_MIN } from '../lib/accountRules';
import { errorMessage } from '../lib/errors';
import {
  changeErrorField,
  CONFLICT_MESSAGE,
  isWrongCurrentPassword,
  passwordChangeProblem,
  WRONG_CURRENT_MESSAGE,
  type PasswordField,
} from '../lib/passwordChange';
import { useSingleFlight } from '../lib/useSingleFlight';
import { useStreamReconnect } from '../realtime/StreamContext';
import { PageHead } from './common';

interface Props {
  /** 로그인한 아이디 — 규칙 검사(아이디 포함 금지)와, 비밀번호 관리자가 어느 계정인지 알게 하는 숨은 칸에만 쓴다 */
  username: string;
  /** 변경 성공 또는 취소 → 이전 화면으로 */
  onDone: () => void;
}

/**
 * 계정 비밀번호 변경 (#/account/password, 헤더의 아이디 메뉴 → "비밀번호 변경"). 서버 안 A(12-03):
 * 성공하면 서버가 새 인증 쿠키를 주어 이 창은 로그인 상태로 남고, 다른 기기의 세션만 끊긴다.
 *
 * - 현재 비밀번호 = autocomplete current-password(저장된 비밀번호 채우기 허용), 새 비밀번호·확인 = new-password —
 *   자기 계정이라 Chrome 의 강력한 비밀번호 추천을 허용한다(사용자 결정 12-03). minLength·maxLength 로 생성기를 규칙
 *   길이 안에 둔다(최종 판정은 PasswordRules·서버).
 * - 세 칸 모두 요청 전에 상태에서 지운다(보안 6.1 — 로그인·재설정과 같다). 틀리면 다시 입력.
 * - 시도 제한은 로그인과 공유하는 429 — 남은 시간만 알리고 자동으로 다시 보내지 않는다.
 */
export function AccountPasswordScreen({ username, onDone }: Props) {
  const toast = useToast();
  const reconnectStream = useStreamReconnect();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<{ field: PasswordField | null; message: string } | null>(null);
  const { busy, run, locked } = useSingleFlight();
  const refs = {
    current: useRef<HTMLInputElement>(null),
    next: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };

  const nextCheck = checkPassword(next, username);
  const confirmMismatch = confirm.length > 0 && confirm !== next;

  function fail(field: PasswordField | null, message: string) {
    setError({ field, message });
    if (field) refs[field].current?.focus();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (locked()) return;
    const problem = passwordChangeProblem({ current, next, confirm, nextCheck });
    if (problem) return fail(problem.field, problem.message);
    setError(null);
    const [cur, pw] = [current, next];
    setCurrent('');
    setNext('');
    setConfirm('');
    void run(async () => {
      try {
        await authApi.changePassword(cur, pw);
        // 서버가 이 사용자의 SSE 를 닫는다 → 새 쿠키로 바로 다시 연다(로그인 화면·"세션 만료" 없이, realtime/stream.ts reconnect)
        reconnectStream();
        toast.push('비밀번호를 바꿨습니다. 다른 기기에서는 다시 로그인해야 합니다.', 'success');
        onDone();
      } catch (err) {
        // 401(세션 만료·다른 곳에서 비밀번호 변경)은 client 가 로그인 화면으로 보낸다
        const status = err instanceof ApiError ? err.status : null;
        const detail = err instanceof ApiError ? err.detail : null;
        if (isWrongCurrentPassword(status, detail)) fail('current', WRONG_CURRENT_MESSAGE);
        else if (status === 409) fail(null, CONFLICT_MESSAGE);
        else fail(changeErrorField(status, detail), errorMessage(err));
      }
    });
  }

  const invalid = (field: PasswordField) => error?.field === field || undefined;

  return (
    <div className="page">
      <PageHead title="비밀번호 변경" sub="바꾸면 이 기기는 로그인된 채로 있고, 다른 기기에서는 다시 로그인해야 합니다." />
      <section className="card" aria-label="비밀번호 변경">
        <form className="form" onSubmit={submit} noValidate>
          {/* 비밀번호 관리자가 어느 계정의 비밀번호인지 알 수 있게 (화면에만 있는 값, 저장하지 않음) */}
          <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
          <label className="field">
            <span className="field__label">현재 비밀번호</span>
            <input
              ref={refs.current}
              className="input"
              type="password"
              name="current-password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              aria-invalid={invalid('current')}
              aria-describedby={error?.field === 'current' ? 'password-change-error' : undefined}
              disabled={busy}
              required
            />
          </label>
          <label className="field">
            <span className="field__label">새 비밀번호</span>
            <input
              ref={refs.next}
              className="input"
              type="password"
              name="new-password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN}
              maxLength={PASSWORD_MAX}
              value={next}
              onChange={(e) => setNext(e.target.value)}
              aria-invalid={invalid('next') ?? (next.length > 0 && !nextCheck.ok ? true : undefined)}
              aria-describedby={`password-change-rules${error?.field === 'next' ? ' password-change-error' : ''}`}
              disabled={busy}
              required
            />
          </label>
          <PasswordRules id="password-change-rules" password={next} username={username} />
          <label className="field">
            <span className="field__label">새 비밀번호 확인</span>
            <input
              ref={refs.confirm}
              className="input"
              type="password"
              name="confirm-password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN}
              maxLength={PASSWORD_MAX}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              aria-invalid={invalid('confirm') ?? (confirmMismatch ? true : undefined)}
              aria-describedby={error?.field === 'confirm' ? 'password-change-error' : undefined}
              disabled={busy}
              required
            />
            {confirmMismatch ? <span className="field__hint field__hint--bad">비밀번호가 일치하지 않습니다.</span> : null}
          </label>
          {error ? (
            <FormMessage tone="error" id="password-change-error">
              {error.message}
            </FormMessage>
          ) : null}
          <div className="form__actions">
            <button type="button" className="btn btn--ghost" onClick={onDone} disabled={busy}>
              취소
            </button>
            <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy || undefined}>
              {busy ? '바꾸는 중…' : '비밀번호 변경'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
