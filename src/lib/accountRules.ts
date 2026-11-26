/**
 * 아이디·비밀번호 규칙을 화면에서 미리 안내·검사한다. 기준은 서버
 * (AuthService.USERNAME, PasswordPolicy) — 여기 판단은 안내용이고 최종 판정은 서버의 400 이다.
 */

export const USERNAME_PATTERN = /^[A-Za-z0-9_-]{3,32}$/;
export const PASSWORD_MIN = 15;
export const PASSWORD_MAX = 20;
const PASSWORD_MAX_BYTES = 72;
const MAX_REPEAT_UNIT = 4;

const SEQUENCES = [
  'abcdefghijklmnopqrstuvwxyz',
  '0123456789',
  'qwertyuiop',
  'asdfghjkl',
  'zxcvbnm',
  'qwertyuiopasdfghjklzxcvbnm',
  '1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik9ol0p',
  '1q2w3e4r5t6y7u8i9o0p',
];

const BLOCKLIST = new Set([
  'passwordpassword', 'password1234567', 'password12345678', 'iloveyouiloveyou',
  'letmeinletmein1', 'administrator123', 'welcome12345678', 'changemechangeme',
  'spatialcampassword', 'spatialcam123456', 'qwerty123456789', '123456789qwerty',
  'aaaaaaaaaaaaaaaa', 'correcthorsebattery',
]);

/** 글자 수 = Unicode code point 수 (한글 한 글자 = 1자, 서버와 같은 기준). */
export function passwordLength(password: string): number {
  return [...password].length;
}

function isShortUnitRepeated(s: string): boolean {
  for (let unit = 1; unit <= MAX_REPEAT_UNIT; unit++) {
    let repeated = true;
    for (let i = unit; i < s.length; i++) {
      if (s.charAt(i) !== s.charAt(i - unit)) {
        repeated = false;
        break;
      }
    }
    if (repeated) return true;
  }
  return false;
}

function isSequence(s: string): boolean {
  return SEQUENCES.some((seq) => {
    const cycled = seq.repeat(3);
    const reversed = [...cycled].reverse().join('');
    return cycled.includes(s) || reversed.includes(s);
  });
}

export interface PasswordCheck {
  lengthOk: boolean;
  bytesOk: boolean;
  noUsername: boolean;
  notGuessable: boolean;
  ok: boolean;
}

export function checkPassword(password: string, username: string): PasswordCheck {
  const length = passwordLength(password);
  const lower = password.toLowerCase();
  const lengthOk = length >= PASSWORD_MIN && length <= PASSWORD_MAX;
  const bytesOk = new TextEncoder().encode(password).length <= PASSWORD_MAX_BYTES;
  const trimmedUser = username.trim();
  const noUsername = trimmedUser === '' || !lower.includes(trimmedUser.toLowerCase());
  const notGuessable = password === '' || !(isShortUnitRepeated(lower) || isSequence(lower) || BLOCKLIST.has(lower));
  return {
    lengthOk,
    bytesOk,
    noUsername,
    notGuessable,
    ok: lengthOk && bytesOk && noUsername && notGuessable,
  };
}
