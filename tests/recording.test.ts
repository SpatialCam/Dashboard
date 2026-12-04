// 체류 전체 녹화(HLS) 재생 규칙 테스트 (사용자 결정 12-04, 서버 078c800). 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Recording } from '../src/api/types.ts';
import {
  choosePlayer,
  formatLength,
  LEAVE_LEAD_SEC,
  leaveMomentSec,
  needsReload,
  reachedOut,
  recordingNote,
  recordingStart,
  validRecording,
} from '../src/lib/recording.ts';

const HLS = '/api/events/ev-1/hls/index.m3u8';
const ended: Recording = { hls: HLS, live: false, inSec: 12, outSec: 312 };
const live: Recording = { hls: HLS, live: true, inSec: 12, outSec: null };

describe('choosePlayer — Safari 기본 재생 / hls.js / 없음', () => {
  test('canPlayType 이 maybe·probably 면 기본 재생 (hls.js 를 받지 않는다)', () => {
    assert.equal(choosePlayer('maybe', true), 'native');
    assert.equal(choosePlayer('probably', false), 'native');
  });

  test('기본 재생이 안 되면 MSE 지원 시 hls.js, 아니면 none', () => {
    assert.equal(choosePlayer('', true), 'hlsjs');
    assert.equal(choosePlayer('', false), 'none');
  });
});

describe('validRecording — 같은 출처 서버 경로·숫자 범위만', () => {
  test('끝난 체류·진행 중 체류', () => {
    assert.deepEqual(validRecording(ended), ended);
    assert.deepEqual(validRecording({ ...live, outSec: 99 }), live, 'live 면 outSec 은 무시');
  });

  test('다른 출처·절대 URL·프로토콜 상대·이상한 경로는 버린다', () => {
    for (const hls of ['https://evil.example/x.m3u8', '//evil.example/api/events/a/hls/index.m3u8', '/api/events/a/b/hls/index.m3u8', '/api/events/a/hls/index.m3u8?x=1', 'javascript:alert(1)']) {
      assert.equal(validRecording({ ...ended, hls }), null, hls);
    }
  });

  test('숫자가 이상하면 null (지금처럼 이벤트 클립)', () => {
    assert.equal(validRecording(null), null);
    assert.equal(validRecording({ ...ended, inSec: -1 }), null);
    assert.equal(validRecording({ ...ended, outSec: 12 }), null);
    assert.equal(validRecording({ ...ended, outSec: null }), null);
    assert.equal(validRecording({ ...ended, live: 'no' }), null);
    assert.equal(validRecording({ ...ended, inSec: Number.NaN }), null);
  });
});

describe('in/out 계산', () => {
  test('끝난 체류는 inSec 에서 시작, live 는 플레이어에 맡김(null)', () => {
    assert.equal(recordingStart(ended), 12);
    assert.equal(recordingStart(live), null);
  });

  test('떠나는 순간 = outSec − 5 s, inSec 보다 앞으로는 안 감, live 면 없음', () => {
    assert.equal(leaveMomentSec(ended), 312 - LEAVE_LEAD_SEC);
    assert.equal(leaveMomentSec({ ...ended, outSec: 14 }), 12);
    assert.equal(leaveMomentSec(live), null);
  });

  test('outSec 에 닿으면 멈춤 — live 는 멈추지 않음', () => {
    assert.equal(reachedOut(ended, 311.9), false);
    assert.equal(reachedOut(ended, 311.96), true);
    assert.equal(reachedOut(ended, 400), true);
    assert.equal(reachedOut(live, 99999), false);
    assert.equal(reachedOut(ended, Number.NaN), false);
  });
});

describe('needsReload — 재조회 반영 (서버 검토 12-04)', () => {
  test('재생 목록 주소가 바뀌면 다시 불러옴', () => {
    assert.equal(needsReload(ended, { ...ended, hls: '/api/events/ev-2/hls/index.m3u8' }), true);
  });

  test('live 중 inSec 변경·live → 끝남이면 다시 불러옴', () => {
    assert.equal(needsReload(live, { ...live, inSec: 8 }), true);
    assert.equal(needsReload(live, { ...live, live: false, outSec: 300 }), true);
  });

  test('live 그대로(조각만 늘어남)·끝난 체류의 값 변화는 그대로 이어 재생', () => {
    assert.equal(needsReload(live, { ...live }), false);
    assert.equal(needsReload(ended, { ...ended, outSec: 320 }), false);
    assert.equal(needsReload(ended, { ...ended, inSec: 10 }), false);
  });
});

describe('안내 문구', () => {
  test('길이 표기', () => {
    assert.equal(formatLength(40), '40초');
    assert.equal(formatLength(59.6), '1분');
    assert.equal(formatLength(300), '5분');
    assert.equal(formatLength(301), '5분 1초');
  });

  test('끝난 체류·자리 떠남·실시간', () => {
    assert.equal(recordingNote(ended, false), '머문 시간 전체 영상 (5분)입니다.');
    assert.equal(recordingNote(ended, true), '머문 시간 전체 영상 (5분)을 처음부터 재생합니다.');
    assert.ok(recordingNote(live, false).includes('실시간'));
  });
});
