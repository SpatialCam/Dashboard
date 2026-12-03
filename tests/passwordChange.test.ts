// 계정 비밀번호 변경 (#/account/password, 12-03) — 요청 전 검사·서버 오류 판정·경로. 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { checkPassword } from '../src/lib/accountRules.ts';
import {
  changeErrorField,
  isWrongCurrentPassword,
  passwordChangeProblem,
  WRONG_CURRENT_DETAILS,
  WRONG_CURRENT_MESSAGE,
} from '../src/lib/passwordChange.ts';
import { ACCOUNT_PASSWORD_ROUTE, isAccountRoute, parseProfileRoute } from '../src/lib/routes.ts';

const USER = 'kevin';
const OLD = 'blue-river-stone-7';
const NEW = 'quiet-maple-lamp-42';

function problem(current: string, next: string, confirm: string) {
  return passwordChangeProblem({ current, next, confirm, nextCheck: checkPassword(next, USER) });
}

describe('passwordChangeProblem — 요청 전 검사 (위 칸부터 하나씩)', () => {
  test('모두 맞으면 null', () => {
    assert.equal(problem(OLD, NEW, NEW), null);
  });

  test('현재 비밀번호 비어 있음 → current', () => {
    assert.deepEqual(problem('', NEW, NEW)?.field, 'current');
  });

  test('새 비밀번호 규칙 위반(짧음·아이디 포함) → next', () => {
    assert.equal(problem(OLD, 'short', 'short')?.field, 'next');
    assert.equal(problem(OLD, `${USER}-maple-lamp-42`, `${USER}-maple-lamp-42`)?.field, 'next');
  });

  test('새 비밀번호가 지금 것과 같음 → next', () => {
    const p = problem(NEW, NEW, NEW);
    assert.equal(p?.field, 'next');
    assert.equal(p?.message, '지금 쓰는 비밀번호와 다른 비밀번호로 정해 주세요.');
  });

  test('확인 불일치 → confirm', () => {
    assert.equal(problem(OLD, NEW, `${NEW}x`)?.field, 'confirm');
  });
});

describe('isWrongCurrentPassword — 서버 400 판정', () => {
  test('400 + 알려진 detail 만 "현재 비밀번호 틀림"', () => {
    for (const detail of WRONG_CURRENT_DETAILS) assert.equal(isWrongCurrentPassword(400, detail), true, detail);
    assert.equal(isWrongCurrentPassword(400, 'password is too easy to guess'), false);
    assert.equal(isWrongCurrentPassword(400, null), false);
    assert.equal(isWrongCurrentPassword(429, WRONG_CURRENT_DETAILS[0] ?? ''), false);
    assert.equal(isWrongCurrentPassword(401, WRONG_CURRENT_DETAILS[0] ?? ''), false);
  });

  test('changeErrorField — 서버 detail 을 칸에 연결, 칸과 무관한 오류는 null', () => {
    assert.equal(changeErrorField(400, 'current password is incorrect'), 'current');
    assert.equal(changeErrorField(400, 'current password is required'), 'current');
    assert.equal(changeErrorField(400, 'new password must be different from the current password'), 'next');
    assert.equal(changeErrorField(400, 'password is too easy to guess'), 'next');
    assert.equal(changeErrorField(400, 'request body is not valid JSON of the expected shape'), null);
    assert.equal(changeErrorField(429, 'too many attempts, try again later'), null);
    assert.equal(changeErrorField(409, null), null);
  });

  test('문구는 사용자 결정 그대로', () => {
    assert.equal(WRONG_CURRENT_MESSAGE, '현재 비밀번호가 올바르지 않습니다.');
  });
});

describe('계정 경로', () => {
  test('#/account/password 만 계정 화면, 등록된 사람 상세와 겹치지 않음', () => {
    assert.equal(isAccountRoute(ACCOUNT_PASSWORD_ROUTE), true);
    for (const route of ['account', 'account/', 'account/password/x', 'profiles', 'cameras']) {
      assert.equal(isAccountRoute(route), false, route);
    }
    assert.equal(parseProfileRoute(ACCOUNT_PASSWORD_ROUTE), null);
  });
});
