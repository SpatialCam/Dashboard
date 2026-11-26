import { checkPassword, passwordLength, PASSWORD_MAX, PASSWORD_MIN } from '../lib/accountRules';

/** 새 비밀번호 입력 아래의 실시간 규칙 안내 + 글자 수 카운터. */
export function PasswordRules({ id, password, username }: { id: string; password: string; username: string }) {
  const length = passwordLength(password);
  const check = checkPassword(password, username);
  const touched = password.length > 0;

  const rules: { ok: boolean; text: string }[] = [
    { ok: check.lengthOk, text: `${PASSWORD_MIN}~${PASSWORD_MAX}자 (한글도 한 글자)` },
    { ok: check.noUsername, text: '아이디를 포함하지 않기' },
    { ok: check.notGuessable, text: '같은 글자 반복·연속 문자(1234, abcd, qwerty) 피하기' },
  ];
  if (!check.bytesOk) rules.push({ ok: false, text: '이모지 같은 특수 문자는 줄이기' });

  const counterTone = !touched ? '' : check.lengthOk ? ' counter--ok' : ' counter--bad';

  return (
    <div id={id} className="password-rules">
      <p className="password-rules__hint">
        대문자·특수문자 규칙은 없습니다. <strong>짧은 문장처럼</strong> 만드세요 (띄어쓰기·한글 모두 됩니다).
      </p>
      <p className={`counter${counterTone}`} aria-live="polite">
        {length} / {PASSWORD_MAX}자
      </p>
      <ul className="rule-list">
        {rules.map((r) => (
          <li key={r.text} className={!touched ? 'rule' : r.ok ? 'rule rule--ok' : 'rule rule--bad'}>
            <span className="rule__mark" aria-hidden="true">
              {!touched ? '·' : r.ok ? '✓' : '✕'}
            </span>
            <span>{r.text}</span>
            {touched ? <span className="visually-hidden">{r.ok ? ' (충족)' : ' (미충족)'}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
