// 429 남은 시간·문구 순수 함수 테스트. 실행: npm run test (node:test + Node 내장 TS type stripping, Node 22.18 이상)
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  PROBLEM_TOO_MANY_ATTEMPTS,
  retryAfterSeconds,
  tooManyMessage,
  waitLabel,
} from '../src/lib/retryAfter.ts';

describe('retryAfterSeconds', () => {
  test('본문 retryAfterSeconds 가 먼저 (헤더와 달라도)', () => {
    assert.equal(retryAfterSeconds(900, '30'), 900);
    assert.equal(retryAfterSeconds(1, null), 1);
  });

  test('본문이 숫자가 아니거나 없으면 Retry-After 정수 초', () => {
    assert.equal(retryAfterSeconds(undefined, '120'), 120);
    assert.equal(retryAfterSeconds('900', ' 60 '), 60);
    assert.equal(retryAfterSeconds(-5, '60'), 60);
    assert.equal(retryAfterSeconds(Number.NaN, '60'), 60);
  });

  test('24시간(86400초) 상한 — 넘으면 모름(null) → "잠시 후" 문구', () => {
    assert.equal(retryAfterSeconds(86400, null), 86400);
    assert.equal(retryAfterSeconds(86401, null), null);
    assert.equal(retryAfterSeconds(1e21, null), null);
    assert.equal(retryAfterSeconds(null, '86400'), 86400);
    assert.equal(retryAfterSeconds(null, '86401'), null);
    assert.equal(retryAfterSeconds(null, '999999999'), null);
    assert.equal(tooManyMessage(PROBLEM_TOO_MANY_ATTEMPTS, retryAfterSeconds(1e21, null)), '실패한 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.');
  });

  test('본문 0 은 쓰지 않고 헤더로 (0 초과일 때만 본문 우선)', () => {
    assert.equal(retryAfterSeconds(0, '60'), 60);
    assert.equal(retryAfterSeconds(0, null), null);
    assert.equal(retryAfterSeconds(1e21, '60'), 60); // 본문이 상한을 넘으면 헤더
  });

  test('헤더 "60, 60"(두 헤더가 합쳐진 값)은 모름', () => {
    assert.equal(retryAfterSeconds(null, '60, 60'), null);
  });

  test('HTTP-date·음수·소수·빈 헤더는 모름(null)', () => {
    assert.equal(retryAfterSeconds(null, 'Wed, 02 Dec 2026 05:00:00 GMT'), null);
    assert.equal(retryAfterSeconds(null, '-1'), null);
    assert.equal(retryAfterSeconds(null, '1.5'), null);
    assert.equal(retryAfterSeconds(null, ''), null);
    assert.equal(retryAfterSeconds(null, null), null);
  });
});

describe('waitLabel', () => {
  test('분 단위 올림 — 서버 값을 따른다(잠금 시간을 고정하지 않음)', () => {
    assert.equal(waitLabel(1), '1분');
    assert.equal(waitLabel(40), '1분');
    assert.equal(waitLabel(60), '1분');
    assert.equal(waitLabel(61), '2분');
    assert.equal(waitLabel(841), '15분'); // 14분 1초
    assert.equal(waitLabel(900), '15분');
    assert.equal(waitLabel(1800), '30분'); // 잠금 설정이 30분으로 바뀌면
  });

  test('0 이하도 1분', () => {
    assert.equal(waitLabel(0), '1분');
    assert.equal(waitLabel(-3), '1분');
  });
});

describe('tooManyMessage', () => {
  test('시도 횟수 제한: "실패한 시도" + 남은 시간', () => {
    assert.equal(tooManyMessage(PROBLEM_TOO_MANY_ATTEMPTS, 900), '실패한 시도가 너무 많습니다. 15분 후에 다시 시도해 주세요.');
  });

  test('그 밖의 429(type 다름)는 "요청", 시간을 모르면 시간 없이', () => {
    assert.equal(tooManyMessage('about:blank', null), '요청이 많습니다. 잠시 후 다시 시도해 주세요.');
    assert.equal(tooManyMessage(PROBLEM_TOO_MANY_ATTEMPTS, null), '실패한 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.');
  });

  test('nginx limit_req: HTML 본문(type·retryAfterSeconds 없음) — 헤더 없으면 시간 없이, 헤더만 있으면 그 값', () => {
    assert.equal(tooManyMessage(null, retryAfterSeconds(null, null)), '요청이 많습니다. 잠시 후 다시 시도해 주세요.');
    assert.equal(tooManyMessage(null, retryAfterSeconds(null, '30')), '요청이 많습니다. 1분 후에 다시 시도해 주세요.');
    assert.equal(tooManyMessage(null, retryAfterSeconds(null, '120')), '요청이 많습니다. 2분 후에 다시 시도해 주세요.');
  });
});
