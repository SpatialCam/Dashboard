// 체류 끝 = "자리 떠남" 화면 규칙 테스트 (사용자 결정 12-04). 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { formatDwell, isLeaving, leavingDwell } from '../src/lib/eventKinds.ts';
import { LEAVE_WORDS, playbackNote } from '../src/lib/playback.ts';

describe('isLeaving — 서버 phase 가 ENDED 인 체류만', () => {
  test('LOITERING + ENDED 만 참', () => {
    assert.equal(isLeaving({ type: 'LOITERING', phase: 'ENDED' }), true);
    assert.equal(isLeaving({ type: 'LOITERING', phase: 'STARTED' }), false);
    assert.equal(isLeaving({ type: 'FALL', phase: 'ENDED' }), false);
  });

  test('옛 서버(필드 없음)·null 은 지금처럼 오래 머무름', () => {
    assert.equal(isLeaving({ type: 'LOITERING' }), false);
    assert.equal(isLeaving({ type: 'LOITERING', phase: null }), false);
  });
});

describe('formatDwell', () => {
  test('초·분·시간', () => {
    assert.equal(formatDwell(0.4), '1초');
    assert.equal(formatDwell(40), '40초');
    assert.equal(formatDwell(59.4), '59초');
    assert.equal(formatDwell(60), '1분');
    assert.equal(formatDwell(12 * 60 + 20), '12분');
    assert.equal(formatDwell(3600), '1시간');
    assert.equal(formatDwell(3900), '1시간 5분');
  });

  test('모름·이상한 값 → null', () => {
    assert.equal(formatDwell(null), null);
    assert.equal(formatDwell(undefined), null);
    assert.equal(formatDwell(-1), null);
    assert.equal(formatDwell(Number.NaN), null);
  });
});

describe('leavingDwell — 자리 떠남일 때만 "N분 머묾"', () => {
  test('떠남 + 값 있음', () => {
    assert.equal(leavingDwell({ type: 'LOITERING', phase: 'ENDED', dwellSec: 754 }), '13분 머묾');
  });

  test('시작·값 없음·다른 종류 → null', () => {
    assert.equal(leavingDwell({ type: 'LOITERING', phase: 'STARTED', dwellSec: 754 }), null);
    assert.equal(leavingDwell({ type: 'LOITERING', phase: 'ENDED', dwellSec: null }), null);
    assert.equal(leavingDwell({ type: 'LOITERING', phase: 'ENDED' }), null);
  });
});

describe('재생 문구 — 자리 떠남은 "떠나기 N초 전" · "떠난 시점"', () => {
  const clip = (momentSec: number, playFromSec?: number) => ({
    startTime: '2026-12-04T00:00:00.000Z',
    eventTime: new Date(Date.parse('2026-12-04T00:00:00.000Z') + momentSec * 1000).toISOString(),
    playFromSec,
  });

  test('보통 클립', () => {
    assert.equal(playbackNote(clip(8, 0), Number.NaN, LEAVE_WORDS), '떠나기 8초 전부터 재생합니다.');
  });

  test('옛 서버(값 없음)', () => {
    assert.equal(playbackNote(clip(8), Number.NaN, LEAVE_WORDS), '떠난 시점(8초)부터 재생합니다.');
  });

  test('words 를 안 넘기면 지금 문구 그대로', () => {
    assert.equal(playbackNote(clip(8, 0)), '감지 8초 전부터 재생합니다.');
  });
});
