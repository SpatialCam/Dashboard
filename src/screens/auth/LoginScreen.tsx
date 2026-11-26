import { useState, type FormEvent } from 'react';
import { authApi } from '../../api/endpoints';
import { FormMessage } from '../../components/ui';
import { errorMessage, isStatus } from '../../lib/errors';
import { AuthLayout } from './AuthLayout';

interface Props {
  /** 로그인 쿠키가 설정된 뒤 호출 — App 이 me 로 세션을 확정한다. */
  onLoggedIn: () => Promise<void>;
  notice: string | null;
  onNavigate: (route: string) => void;
}

export function LoginScreen({ onLoggedIn, notice, onNavigate }: Props) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!username.trim() || !password) {
      setError('아이디와 비밀번호를 입력해 주세요.');
      return;
    }
    setBusy(true);
    setError(null);
    const pw = password;
    // 비밀번호는 요청에만 쓰고 상태에서 바로 지운다 (보안 6.1)
    setPassword('');
    try {
      await authApi.login(username.trim(), pw);
      await onLoggedIn();
    } catch (err) {
      // 아이디/비밀번호 중 무엇이 틀렸는지 구분하지 않는다
      setError(isStatus(err, 401) ? '아이디 또는 비밀번호가 올바르지 않습니다.' : errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <AuthLayout
      title="로그인"
      footer={
        <>
          <button type="button" className="link" onClick={() => onNavigate('signup')}>
            가입하기
          </button>
          <span aria-hidden="true">·</span>
          <button type="button" className="link" onClick={() => onNavigate('recovery')}>
            비밀번호 찾기
          </button>
        </>
      }
    >
      {notice ? <FormMessage tone="info">{notice}</FormMessage> : null}
      <form className="form" onSubmit={submit} noValidate>
        <label className="field">
          <span className="field__label">아이디</span>
          <input
            className="input"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            disabled={busy}
            required
          />
        </label>
        <label className="field">
          <span className="field__label">비밀번호</span>
          <input
            className="input"
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={busy}
            required
          />
        </label>
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <button type="submit" className="btn btn--primary btn--block" disabled={busy}>
          {busy ? '로그인 중…' : '로그인'}
        </button>
      </form>
    </AuthLayout>
  );
}
