// 카메라 ID·기기 비밀번호 칸에 브라우저가 로그인 정보를 채우지 않게 (12-03 사용자 제보). 실행: npm run test
// 화면을 그려 보는 도구는 들이지 않으므로(의존성 최소화) 속성 상수와, 두 화면이 그것을 쓰는지 소스를 읽어 확인한다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { CAMERA_ID_INPUT, DEVICE_SECRET_INPUT } from '../src/lib/deviceFields.ts';

const LOGIN_LIKE_NAME = /user|mail|login|account|^pass|password/i;
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const FORMS = ['../src/screens/CamerasScreen.tsx', '../src/screens/auth/RecoveryScreen.tsx'];

describe('기기 칸 autocomplete', () => {
  test('기기 비밀번호: 가리되 one-time-code — 저장된 로그인 채우기도, 강력한 비밀번호 추천도 없다', () => {
    assert.equal(DEVICE_SECRET_INPUT.type, 'password');
    // current-password = 저장된 로그인 채움, new-password = 비밀번호 추천(12-03 사용자 거부), off = Chrome 이 password 칸에선 무시
    assert.equal(DEVICE_SECRET_INPUT.autoComplete, 'one-time-code');
    for (const bad of ['current-password', 'new-password', 'off', 'username']) {
      assert.equal(DEVICE_SECRET_INPUT.autoComplete === bad, false, bad);
    }
    assert.equal(DEVICE_SECRET_INPUT['data-1p-ignore'], 'true');
    assert.equal(DEVICE_SECRET_INPUT['data-lpignore'], 'true');
  });

  test('카메라 ID: autocomplete off, 이름이 아이디·비밀번호 칸처럼 보이지 않는다', () => {
    assert.equal(CAMERA_ID_INPUT.autoComplete, 'off');
    assert.equal(LOGIN_LIKE_NAME.test(CAMERA_ID_INPUT.name), false);
    assert.equal(LOGIN_LIKE_NAME.test(DEVICE_SECRET_INPUT.name), false);
  });

  test('카메라 등록·비밀번호 찾기 폼: 빈 값으로 시작하고 위 속성을 쓴다', () => {
    for (const path of FORMS) {
      const src = source(path);
      assert.equal(src.includes("const [cameraId, setCameraId] = useState('');"), true, `${path} 카메라 ID 빈 값`);
      assert.equal(src.includes("const [deviceSecret, setDeviceSecret] = useState('');"), true, `${path} 비밀번호 빈 값`);
      assert.equal(src.includes('{...CAMERA_ID_INPUT}'), true, path);
      assert.equal(src.includes('{...DEVICE_SECRET_INPUT}'), true, path);
    }
    // 카메라 화면에는 상수를 거치지 않은 password 칸이 없다 (짝 없는 카메라 ID 칸 = 로그인 아이디 칸으로 보이지 않음)
    assert.equal(source(FORMS[0] ?? '').includes('type="password"'), false);
    assert.equal(/autoComplete="(new|current)-password"/.test(source(FORMS[0] ?? '')), false);
  });
});
