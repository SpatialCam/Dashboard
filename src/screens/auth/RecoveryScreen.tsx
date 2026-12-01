import { useEffect, useState, type FormEvent } from 'react';
import { authApi } from '../../api/endpoints';
import { PasswordRules } from '../../components/PasswordRules';
import { FormMessage } from '../../components/ui';
import { checkPassword } from '../../lib/accountRules';
import { errorMessage, MESSAGES } from '../../lib/errors';
import { useSingleFlight } from '../../lib/useSingleFlight';
import { AuthLayout } from './AuthLayout';

interface Props {
  /** 재설정 성공 → 로그인 화면 + 안내 문구. */
  onReset: () => void;
  onNavigate: (route: string) => void;
}

/**
 * 재설정 토큰은 이 컴포넌트의 메모리 상태로만 든다 (보안 6.1).
 * 저장소·URL 에 쓰지 않고, 성공·화면 이탈(언마운트) 시 함께 사라진다.
 */
interface ResetTicket {
  username: string;
  resetToken: string;
  expiresAt: number;
}

export function RecoveryScreen({ onReset, onNavigate }: Props) {
  const [ticket, setTicket] = useState<ResetTicket | null>(null);

  return ticket ? (
    <NewPasswordStep
      ticket={ticket}
      onRestart={() => setTicket(null)}
      onDone={() => {
        setTicket(null);
        onReset();
      }}
      onNavigate={onNavigate}
    />
  ) : (
    <VerifyStep onVerified={setTicket} onNavigate={onNavigate} />
  );
}

function VerifyStep({
  onVerified,
  onNavigate,
}: {
  onVerified: (ticket: ResetTicket) => void;
  onNavigate: (route: string) => void;
}) {
  const [cameraId, setCameraId] = useState('');
  const [deviceSecret, setDeviceSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  // 중복 제출 방지: 두 번 나가면 기기 비밀번호 대조가 두 번 기록되고 재설정 토큰이 둘 생긴다 (useSingleFlight)
  const { busy, run, locked } = useSingleFlight();

  function submit(e: FormEvent) {
    e.preventDefault();
    if (locked()) return;
    if (!cameraId.trim() || !deviceSecret.trim()) {
      setError('카메라 ID와 기기 비밀번호를 입력해 주세요.');
      return;
    }
    setError(null);
    const id = cameraId.trim();
    const secret = deviceSecret.trim();
    setDeviceSecret('');
    void run(async () => {
      try {
        const r = await authApi.recovery(id, secret);
        onVerified({ username: r.username, resetToken: r.resetToken, expiresAt: Date.now() + r.expiresIn * 1000 });
      } catch (err) {
        setError(errorMessage(err));
      }
    });
  }

  return (
    <AuthLayout
      title="비밀번호 찾기"
      footer={
        <button type="button" className="link" onClick={() => onNavigate('login')}>
          로그인으로 돌아가기
        </button>
      }
    >
      <p className="lead">내 계정에 등록한 카메라로 본인을 확인합니다. 기기 뒷면 또는 배터리 덮개 안에 인쇄된 값을 입력하세요.</p>
      <form className="form" onSubmit={submit} noValidate>
        <label className="field">
          <span className="field__label">카메라 ID</span>
          <input
            className="input"
            name="camera-id"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={64}
            value={cameraId}
            onChange={(e) => setCameraId(e.target.value)}
            disabled={busy}
            required
          />
        </label>
        <label className="field">
          <span className="field__label">기기 비밀번호</span>
          <input
            className="input"
            type="password"
            name="device-secret"
            autoComplete="off"
            value={deviceSecret}
            onChange={(e) => setDeviceSecret(e.target.value)}
            disabled={busy}
            required
          />
        </label>
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <button type="submit" className="btn btn--primary btn--block" disabled={busy} aria-busy={busy || undefined}>
          {busy ? '확인 중…' : '확인'}
        </button>
      </form>
    </AuthLayout>
  );
}

function useRemainingSeconds(expiresAt: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return Math.max(0, Math.round((expiresAt - now) / 1000));
}

function NewPasswordStep({
  ticket,
  onRestart,
  onDone,
  onNavigate,
}: {
  ticket: ResetTicket;
  onRestart: () => void;
  onDone: () => void;
  onNavigate: (route: string) => void;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  // 중복 제출 방지: 두 번째 요청은 1회용 토큰이 이미 쓰여 400 "토큰 무효" — 바뀌었는데 실패로 보인다 (useSingleFlight)
  const { busy, run, locked } = useSingleFlight();
  const remaining = useRemainingSeconds(ticket.expiresAt);
  const expired = remaining <= 0;

  const passwordOk = checkPassword(password, ticket.username).ok;
  const confirmOk = confirm.length > 0 && confirm === password;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (locked() || expired) return;
    if (!passwordOk) return setError('비밀번호 규칙을 확인해 주세요.');
    if (!confirmOk) return setError('비밀번호 확인이 일치하지 않습니다.');
    setError(null);
    const pw = password;
    setPassword('');
    setConfirm('');
    void run(async () => {
      try {
        await authApi.passwordReset(ticket.resetToken, pw);
        onDone();
      } catch (err) {
        setError(errorMessage(err) || MESSAGES.generic);
      }
    });
  }

  const minutes = Math.floor(remaining / 60);
  const seconds = String(remaining % 60).padStart(2, '0');

  return (
    <AuthLayout
      title="새 비밀번호"
      footer={
        <button type="button" className="link" onClick={() => onNavigate('login')}>
          취소하고 로그인으로
        </button>
      }
    >
      <p className="lead">
        아이디 <strong className="mono">{ticket.username}</strong> 의 새 비밀번호를 정하세요.
      </p>
      {expired ? (
        <>
          <FormMessage tone="error">10분이 지나 요청이 만료되었습니다. 처음부터 다시 해 주세요.</FormMessage>
          <button type="button" className="btn btn--primary btn--block" onClick={onRestart}>
            다시 확인하기
          </button>
        </>
      ) : (
        <form className="form" onSubmit={submit} noValidate>
          <p className="timer" aria-live="off">
            남은 시간 {minutes}:{seconds} — 10분 안에 완료해 주세요.
          </p>
          {/* 비밀번호 관리자가 어느 계정의 비밀번호인지 알 수 있게 (화면에만 있는 값, 저장하지 않음) */}
          <input type="text" name="username" autoComplete="username" value={ticket.username} readOnly hidden />
          <label className="field">
            <span className="field__label">새 비밀번호</span>
            <input
              className="input"
              type="password"
              name="new-password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby="reset-password-rules"
              aria-invalid={password.length > 0 && !passwordOk}
              disabled={busy}
              required
            />
          </label>
          <PasswordRules id="reset-password-rules" password={password} username={ticket.username} />
          <label className="field">
            <span className="field__label">새 비밀번호 확인</span>
            <input
              className="input"
              type="password"
              name="confirm-password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              aria-invalid={confirm.length > 0 && !confirmOk}
              disabled={busy}
              required
            />
            {confirm.length > 0 && !confirmOk ? (
              <span className="field__hint field__hint--bad">비밀번호가 일치하지 않습니다.</span>
            ) : null}
          </label>
          <p className="field__hint">변경하면 모든 기기에서 로그아웃됩니다.</p>
          {error ? <FormMessage tone="error">{error}</FormMessage> : null}
          <button type="submit" className="btn btn--primary btn--block" disabled={busy} aria-busy={busy || undefined}>
            {busy ? '변경 중…' : '비밀번호 변경'}
          </button>
        </form>
      )}
    </AuthLayout>
  );
}
