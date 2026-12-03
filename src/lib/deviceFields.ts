/*
 * 카메라 ID + 기기 비밀번호 입력칸 (카메라 등록, 비밀번호 찾기).
 *
 * 앱은 이 칸을 채우지 않는다(상태는 빈 문자열에서 시작, 저장소 사용 금지). 그런데 "글자 칸 + type=password" 한 쌍은 브라우저
 * 비밀번호 관리자에게 로그인 폼으로 보인다 → 저장된 로그인 아이디·비밀번호를 채워 넣는다(12-03 사용자 제보). Chrome 은
 * password 칸의 autocomplete="off" 를 무시한다(로그인 정보 채우기는 사이트가 끌 수 없게 한 결정).
 *
 * 대책:
 * - 기기 비밀번호 칸: autocomplete="one-time-code"(12-03 사용자 결정 — 제품에 인쇄된 값을 넣는 칸에 비밀번호 추천이 뜨면 안 됨).
 *   · 왜 이 값인가: 브라우저가 password 칸을 "로그인 비밀번호" 로 보지 않게 하는 표준 토큰 중, 저장된 로그인 채우기와 새 비밀번호
 *     추천을 둘 다 끄는 것이 이것뿐이다. Chrome 비밀번호 관리자는 one-time-code 칸을 일회용 코드(OTP) 칸으로 분류해 비밀번호
 *     칸에서 뺀다 → 이 폼에 비밀번호 칸이 남지 않으므로 채우기·추천·"비밀번호를 저장할까요?" 가 모두 생기지 않는다.
 *     (current-password → 저장된 로그인 채움, new-password → 강력한 비밀번호 추천, off → Chrome 이 password 칸에선 무시)
 *   · 의미: HTML 표준의 "본인 확인용 일회용 코드". 기기 비밀번호는 일회용은 아니지만 카메라 소유 확인(등록·비밀번호 찾기)에만
 *     쓰는 값이라 가장 가깝다. Safari 는 문자로 받은 코드를 제안할 수 있다(채우지는 않음 — 사용자가 고를 때만).
 *   · 가림(type password)은 그대로 둔다 — 옆 사람에게 기기 비밀번호가 보이지 않게.
 *   · 쓰지 않은 대안: type="text" + CSS 가림(-webkit-text-security)은 비표준이라 지원하지 않는 브라우저에서 값이 그대로 보이고,
 *     readonly 를 두었다가 포커스 때 푸는 방법은 브라우저 동작에 기대는 편법이라 깨지기 쉽다.
 * - 카메라 ID 칸: autocomplete="off" + 이름·id 가 username/email 로 보이지 않게 한다. 짝이 되는 비밀번호 칸이 없으므로 Chrome
 *   이 로그인 아이디 칸으로 보지 않는다.
 * - 외부 비밀번호 관리자(1Password·LastPass·Bitwarden 등)는 각자의 무시 속성을 본다 — 둘 다 붙인다(값 없는 표시용 속성).
 * 남는 것: 브라우저 쪽 분류 규칙은 표준이 아니라 각 브라우저 구현이다 — 바뀌면 이 주석과 tests/deviceFields.test.ts 를 같이
 * 고친다. 확인 방법: 카메라 탭을 열어 두 칸이 비어 있고, 기기 비밀번호 칸을 눌러도 계정·추천 드롭다운이 없는지.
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
  autoComplete: 'one-time-code',
  autoCapitalize: 'none',
  autoCorrect: 'off',
  spellCheck: false,
  ...NOT_A_LOGIN,
} as const;
