/*
 * 카메라 ID + 기기 비밀번호 입력칸 (카메라 등록, 비밀번호 찾기).
 *
 * 앱은 이 칸을 채우지 않는다(상태는 빈 문자열에서 시작, 저장소 사용 금지). 그런데 "글자 칸 + type=password" 한 쌍은 브라우저
 * 비밀번호 관리자에게 로그인 폼으로 보인다 → 저장된 로그인 아이디·비밀번호를 채워 넣는다(12-03 사용자 제보). Chrome 은
 * password 칸의 autocomplete="off" 를 무시한다(로그인 정보 채우기는 사이트가 끌 수 없게 한 결정).
 *
 * 대책:
 * - 기기 비밀번호 칸: autocomplete="new-password". 표준상 "새 비밀번호" 라 저장된 로그인 비밀번호를 채우지 않는다. 가림(type
 *   password)은 그대로 둔다 — 옆 사람에게 기기 비밀번호가 보이지 않게.
 * - 카메라 ID 칸: autocomplete="off" + 이름·id 가 username/email 로 보이지 않게 한다.
 * - 외부 비밀번호 관리자(1Password·LastPass·Bitwarden 등)는 각자의 무시 속성을 본다 — 둘 다 붙인다(값 없는 표시용 속성).
 * 남는 것: Chrome 이 new-password 칸에 "강력한 비밀번호 추천" 을 띄울 수 있다(채우지는 않음). 기기에 인쇄된 값을 넣는 칸이라
 * 추천을 고르면 등록이 실패할 뿐 계정에는 영향이 없다.
 */

/** 외부 비밀번호 관리자에게 "이 칸은 로그인 칸이 아님" 을 알리는 속성. */
const NOT_A_LOGIN = {
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-bwignore': 'true',
  'data-form-type': 'other',
} as const;

export const CAMERA_ID_INPUT = {
  name: 'camera-id',
  autoComplete: 'off',
  autoCapitalize: 'none',
  autoCorrect: 'off',
  spellCheck: false,
  maxLength: 64,
  ...NOT_A_LOGIN,
} as const;

export const DEVICE_SECRET_INPUT = {
  type: 'password',
  name: 'device-secret',
  autoComplete: 'new-password',
  autoCapitalize: 'none',
  autoCorrect: 'off',
  spellCheck: false,
  ...NOT_A_LOGIN,
} as const;
