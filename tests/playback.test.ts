// 클립 재생 시작 위치 순수 함수 테스트 (사용자 결정 12-04 "이벤트 몇 초 전부터 재생"). 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Clip } from '../src/api/types.ts';
import {
  eventMomentSec,
  eventSeekTarget,
  formatSec,
  playbackNote,
  playbackStart,
  shouldRetrySeek,
} from '../src/lib/playback.ts';

type Times = Pick<Clip, 'startTime' | 'eventTime' | 'playFromSec'>;

const START = '2026-12-04T10:00:00.000Z';

/** 클립 시작 + eventSec 에 감지 순간, playFromSec 는 그대로 (undefined = 옛 서버 — 필드 없음) */
function clip(eventSec: number, playFromSec?: number | null): Times {
  const eventTime = new Date(Date.parse(START) + eventSec * 1000).toISOString();
  return playFromSec === undefined ? { startTime: START, eventTime } : { startTime: START, eventTime, playFromSec };
}

describe('eventMomentSec', () => {
  test('eventTime − startTime (초)', () => {
    assert.equal(eventMomentSec(clip(8)), 8);
    assert.equal(eventMomentSec(clip(3.5)), 3.5);
  });

  test('0 이하·깨진 시각 → null', () => {
    assert.equal(eventMomentSec(clip(0)), null);
    assert.equal(eventMomentSec(clip(-1)), null);
    assert.equal(eventMomentSec({ startTime: START, eventTime: 'not-a-time' }), null);
  });
});

describe('playbackStart', () => {
  test('서버 값이 있으면 그 위치 — 보통 클립은 0(창 시작 = 클립 시작), 병합 클립의 늦은 이벤트는 그 안쪽', () => {
    assert.equal(playbackStart(clip(8, 0), 10), 0);
    assert.equal(playbackStart(clip(10.5, 7.5), 12.5), 7.5);
  });

  test('음수는 0 으로 (창 시작이 클립보다 앞 — truncated)', () => {
    assert.equal(playbackStart(clip(5, -3), 7), 0);
  });

  test('길이 이상이면 이동 안 함, 길이를 모르면 막지 않음', () => {
    assert.equal(playbackStart(clip(8, 12), 10), null);
    assert.equal(playbackStart(clip(8, 10), 10), null);
    assert.equal(playbackStart(clip(8, 9.9), 10), 9.9);
    assert.equal(playbackStart(clip(8, 12)), 12);
    assert.equal(playbackStart(clip(8, 12), Number.POSITIVE_INFINITY), 12);
  });

  test('서버 값이 없거나(필드 없음·null) 숫자가 아니면 감지 순간으로 후퇴 (지금 규칙)', () => {
    assert.equal(playbackStart(clip(8), 10), 8);
    assert.equal(playbackStart(clip(8, null), 10), 8);
    assert.equal(playbackStart(clip(8, Number.NaN), 10), 8);
    assert.equal(playbackStart(clip(8, Number.POSITIVE_INFINITY), 10), 8);
  });

  test('후퇴할 때도 길이 밖·감지 순간 없음이면 이동 안 함', () => {
    assert.equal(playbackStart(clip(8), 8), null);
    assert.equal(playbackStart(clip(0), 10), null);
  });
});

describe('formatSec', () => {
  test('정수에 가까우면 정수, 아니면 소수 한 자리', () => {
    assert.equal(formatSec(8), '8');
    assert.equal(formatSec(7.99), '8');
    assert.equal(formatSec(3.5), '3.5');
    assert.equal(formatSec(2.04), '2');
  });
});

describe('playbackNote', () => {
  test('보통 클립: 시작 0, 감지 8초 → "감지 8초 전부터"', () => {
    assert.equal(playbackNote(clip(8, 0)), '감지 8초 전부터 재생합니다.');
  });

  test('병합 클립의 체류 시작(자기 PRE 3 s): 감지 10.5초, 시작 7.5 → "감지 3초 전부터"', () => {
    assert.equal(playbackNote(clip(10.5, 7.5)), '감지 3초 전부터 재생합니다.');
  });

  test('truncated(음수 → 0): 실제로 볼 수 있는 앞부분 길이로', () => {
    assert.equal(playbackNote(clip(5, -3)), '감지 5초 전부터 재생합니다.');
  });

  test('옛 서버(값 없음): 지금까지의 문구', () => {
    assert.equal(playbackNote(clip(8)), '감지 시점(8초)부터 재생합니다.');
    assert.equal(playbackNote(clip(8, 8)), '감지 시점(8초)부터 재생합니다.');
  });

  test('시작이 감지 순간보다 뒤(잘못된 값)면 위치만 말한다', () => {
    assert.equal(playbackNote(clip(8, 9)), '9초 지점부터 재생합니다.');
  });

  test('감지 순간을 모를 때: 이동이 있으면 위치, 없으면 문구 없음', () => {
    assert.equal(playbackNote(clip(0, 2)), '2초 지점부터 재생합니다.');
    assert.equal(playbackNote(clip(0, 0)), null);
    assert.equal(playbackNote(clip(0)), null);
  });
});

describe('영상 길이를 알 때 (검토 P1 — 잘린 클립)', () => {
  test('후퇴 규칙에서 감지 순간이 길이 밖이면: 이동 없음, 문구 없음, 버튼 없음', () => {
    assert.equal(playbackStart(clip(8), 6), null);
    assert.equal(playbackNote(clip(8), 6), null);
    assert.equal(eventSeekTarget(clip(8), 6), null);
  });

  test('서버 값은 길이 안, 감지 순간은 길이 밖이면: "N초 지점부터", 버튼 없음', () => {
    assert.equal(playbackNote(clip(8, 3), 6), '3초 지점부터 재생합니다.');
    assert.equal(eventSeekTarget(clip(8, 3), 6), null);
  });

  test('둘 다 길이 안이면 길이를 모를 때와 같은 문구, 버튼은 감지 순간', () => {
    assert.equal(playbackNote(clip(8, 0), 10), playbackNote(clip(8, 0)));
    assert.equal(eventSeekTarget(clip(8, 0), 10), 8);
  });

  test('길이를 모르면(NaN) 막지 않는다', () => {
    assert.equal(eventSeekTarget(clip(8)), 8);
  });
});

describe('shouldRetrySeek (검토 P2 — iOS 가 첫 이동을 무시)', () => {
  test('아직 맨 앞이고 시작점이 0.5 s 넘게 뒤면 한 번 더 이동', () => {
    assert.equal(shouldRetrySeek(0, 7.5), true);
    assert.equal(shouldRetrySeek(0.01, 3), true);
  });

  test('이미 옮겨졌거나(사용자 포함) 시작점이 0·가깝거나 없으면 안 함', () => {
    assert.equal(shouldRetrySeek(7.5, 7.5), false);
    assert.equal(shouldRetrySeek(2, 7.5), false);
    assert.equal(shouldRetrySeek(0, 0), false);
    assert.equal(shouldRetrySeek(0, 0.4), false);
    assert.equal(shouldRetrySeek(0, null), false);
  });
});
