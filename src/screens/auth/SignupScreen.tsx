import { useState, type FormEvent } from 'react';
import { authApi } from '../../api/endpoints';
import { PasswordRules } from '../../components/PasswordRules';
import { FormMessage } from '../../components/ui';
import { checkPassword, USERNAME_PATTERN } from '../../lib/accountRules';
import { errorMessage } from '../../lib/errors';
import { useSingleFlight } from '../../lib/useSingleFlight';
import { AuthLayout } from './AuthLayout';

interface Props {
  onLoggedIn: () => Promise<void>;
  onNavigate: (route: string) => void;
}

export function SignupScreen({ onLoggedIn, onNavigate }: Props) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 중복 제출 방지: 두 번째 요청은 409 "이미 있는 아이디" 라 가입됐는데 오류가 보인다 (useSingleFlight)
  const { busy, run, locked } = useSingleFlight();

  const usernameOk = USERNAME_PATTERN.test(username);
  const passwordOk = checkPassword(password, username).ok;
  const confirmOk = confirm.length > 0 && confirm === password;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (locked()) return;
    if (!usernameOk) return setError('아이디는 영문·숫자·_·- 로 3~32자여야 합니다.');
    if (!passwordOk) return setError('비밀번호 규칙을 확인해 주세요.');
    if (!confirmOk) return setError('비밀번호 확인이 일치하지 않습니다.');
    if (!consent) return setError('개인정보 처리에 동의해야 가입할 수 있습니다.');

    setError(null);
    const name = username;
    const pw = password;
    // 비밀번호는 요청에만 쓰고 상태에서 바로 지운다 (보안 6.1)
    setPassword('');
    setConfirm('');
    void run(async () => {
      try {
        await authApi.signup(name, pw);
      } catch (err) {
        setError(errorMessage(err));
        return;
      }
      try {
        // 가입은 쿠키를 주지 않는다 → 같은 값으로 바로 로그인
        await authApi.login(name, pw);
        await onLoggedIn();
      } catch (err) {
        setError(`가입은 완료되었습니다. 로그인 화면에서 다시 로그인해 주세요. (${errorMessage(err)})`);
      }
    });
  }

  return (
    <AuthLayout
      title="가입"
      footer={
        <button type="button" className="link" onClick={() => onNavigate('login')}>
          이미 계정이 있으면 로그인
        </button>
      }
    >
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
            maxLength={32}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            aria-describedby="signup-username-hint"
            aria-invalid={username.length > 0 && !usernameOk}
            disabled={busy}
            required
          />
          <span id="signup-username-hint" className={`field__hint${username && !usernameOk ? ' field__hint--bad' : ''}`}>
            영문·숫자·_·- 로 3~32자. 대소문자를 구분합니다.
          </span>
        </label>

        <label className="field">
          <span className="field__label">비밀번호</span>
          <input
            className="input"
            type="password"
            name="new-password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby="signup-password-rules"
            aria-invalid={password.length > 0 && !passwordOk}
            disabled={busy}
            required
          />
        </label>
        <PasswordRules id="signup-password-rules" password={password} username={username} />

        <label className="field">
          <span className="field__label">비밀번호 확인</span>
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

        <label className="check">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} disabled={busy} />
          <span>
            <strong>[필수]</strong> 카메라가 감지한 사람의 얼굴 특징 정보를 등록·식별 목적으로 처리하는 데 동의합니다.
          </span>
        </label>

        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <button type="submit" className="btn btn--primary btn--block" disabled={busy} aria-busy={busy || undefined}>
          {busy ? '가입 중…' : '가입하기'}
        </button>
      </form>
    </AuthLayout>
  );
}
