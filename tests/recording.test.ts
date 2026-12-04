// 체류 전체 녹화(HLS) 재생 규칙 테스트 (사용자 결정 12-04, 서버 078c800). 실행: npm run test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import type { Recording } from '../src/api/types.ts';
import {
  choosePlayer,
  formatLength,
  LIVE_SYNC_SEGMENTS,
  LEAVE_LEAD_SEC,
  leaveMomentSec,
  needsReload,
  reachedOut,
  recordingNote,
  recordingStart,
  resumeAfterReload,
  validHlsPath,
  validRecording,
} from '../src/lib/recording.ts';

const HLS = '/api/events/ev-1/hls/index.m3u8';
const ended: Recording = { hls: HLS, live: false, inSec: 12, outSec: 312 };
const live: Recording = { hls: HLS, live: true, inSec: 12, outSec: null };

describe('choosePlayer — hls.js 우선 / 기본 재생 / 없음 (12-05 사용자 결정)', () => {
  test('hls.js 가 되면 canPlayType 이 maybe 여도 hls.js (Chrome 158 의 기본 HLS 는 live seek 불가)', () => {
    assert.equal(choosePlayer(true, 'maybe'), 'hlsjs');
    assert.equal(choosePlayer(true, 'probably'), 'hlsjs');
    assert.equal(choosePlayer(true, ''), 'hlsjs');
  });

  test('hls.js 가 안 되면(MSE 없는 옛 iOS) 기본 재생, 그것도 안 되면 none', () => {
    assert.equal(choosePlayer(false, 'maybe'), 'native');
    assert.equal(choosePlayer(false, 'probably'), 'native');
    assert.equal(choosePlayer(false, ''), 'none');
  });

  test('라이브 지연 = 조각 2개 (약 20 s)', () => {
    assert.equal(LIVE_SYNC_SEGMENTS, 2);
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

  test('경로 벗어나기(.. · 인코딩된 / \ .)·백슬래시는 거부, camera_id 의 . : 와 퍼센트 인코딩은 받는다 (검토 nit)', () => {
    for (const id of ['..', '.', '%2F%2F', '%2f', '%5C', '%2e%2e', 'a\b', 'a b', '']) {
      assert.equal(validHlsPath(`/api/events/${id}/hls/index.m3u8`), false, id);
    }
    for (const id of ['cam.1:a-1733-42', 'cam.1%3Aa-1733-42', 'garage-1-2', 'a..b']) {
      assert.equal(validHlsPath(`/api/events/${id}/hls/index.m3u8`), true, id);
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

  test('끝남 → live(같은 주소, 드묾)도 다시 불러옴', () => {
    assert.equal(needsReload(ended, { ...ended, live: true, outSec: null }), true);
  });

  test('live 그대로(조각만 늘어남)·끝난 체류의 값 변화는 그대로 이어 재생', () => {
    assert.equal(needsReload(live, { ...live }), false);
    assert.equal(needsReload(ended, { ...ended, outSec: 320 }), false);
    assert.equal(needsReload(ended, { ...ended, inSec: 10 }), false);
  });
});

describe('resumeAfterReload — 다시 불러온 뒤 이어 갈 곳 (검토 S3)', () => {
  test('보던 위치에서, 재생 중이었으면 이어서 재생', () => {
    assert.deepEqual(resumeAfterReload(ended, 100, true), { at: 100, play: true });
    assert.deepEqual(resumeAfterReload(live, 100, false), { at: 100, play: false });
  });

  test('위치를 모르면 처음 규칙(null)', () => {
    assert.deepEqual(resumeAfterReload(ended, 0, true), { at: null, play: true });
    assert.deepEqual(resumeAfterReload(ended, Number.NaN, false), { at: null, play: false });
  });

  test('live → 끝남인데 이미 outSec 이상(라이브 끝)을 보던 중이면 outSec 에 두고 멈춤 — inSec 으로 튀지 않게', () => {
    assert.deepEqual(resumeAfterReload(ended, 330, true), { at: 312, play: false });
    assert.deepEqual(resumeAfterReload(ended, 311.97, true), { at: 312, play: false });
  });
});

describe('RecordingPlayer 소스 — 라이브 시작·오류 정리·401 (검토 M1·S1·S2)', () => {
  const player = readFileSync(new URL('../src/components/RecordingPlayer.tsx', import.meta.url), 'utf8');

  test('MSE 가 있으면 먼저 hls.js 를 받고, 없으면 청크 없이 기본 재생 (ManagedMediaSource 포함)', () => {
    assert.ok(player.includes("typeof window.MediaSource === 'function' || 'ManagedMediaSource' in window"));
    assert.ok(player.includes('choosePlayer(Hls.isSupported(), canPlayNative)'));
    assert.ok(player.includes('liveSyncDurationCount: LIVE_SYNC_SEGMENTS'));
    assert.ok(player.indexOf("import('hls.js/light')") > player.indexOf('if (!mse)'), 'MSE 확인 뒤에만 청크를 받는다');
  });

  test('진행 중이면 첫 LEVEL_LOADED 에서 liveSyncPosition 으로 startLoad (EXT-X-START 무시)', () => {
    assert.ok(player.includes('instance.once(Hls.Events.LEVEL_LOADED'));
    assert.ok(player.includes('instance.startLoad(sync)'));
    assert.ok(player.includes("start ?? (live ? nativeLiveEdge(video) : null)"), 'Safari 는 loadedmetadata 에서 라이브 끝');
  });

  test('치명 오류·만료는 teardown(hls.destroy + src 정리) 뒤에 오류 화면', () => {
    const fail = player.slice(player.indexOf('function fail()'), player.indexOf('function onMetadata()'));
    assert.ok(fail.indexOf('teardown()') < fail.indexOf("setStatus({ kind: 'error' })"));
    assert.ok(player.includes('hls?.destroy();'));
  });

  test('hls.js 401 과 Safari 오류 후 me 401 은 로그인 화면 경로(notifyUnauthorized)', () => {
    assert.ok(player.includes('data.response?.code === 401'));
    assert.ok(player.includes('isStatus(err, 401) ? expired() : fail()'));
    assert.ok(player.includes('notifyUnauthorized()'));
  });
});

describe('EventDetail — 녹화가 나중에 생겨도 보던 클립을 끊지 않음 (12-05 사용자 결정)', () => {
  const card = readFileSync(new URL('../src/components/EventCard.tsx', import.meta.url), 'utf8');
  const detail = card.slice(card.indexOf('function EventDetail'), card.indexOf('\n}\n', card.indexOf('function EventDetail')));

  test('열 때 recording 이 없으면 클립으로 시작, 이벤트가 바뀌어 초기화할 때도 같은 규칙', () => {
    assert.ok(detail.includes('useState(() => rec === null)'));
    assert.ok(detail.includes('setUseClip(rec === null)'));
    assert.ok(!/setShownId\(e\.eventId\);\s*setUseClip\(false\)/.test(detail), '초기화에서 무조건 녹화로 바꾸지 않는다');
  });

  test('녹화가 있을 때만 [체류 전체 영상으로] 버튼, 녹화로 바꾸는 건 사용자 조작뿐', () => {
    assert.ok(detail.includes('rec && !useClip ?'));
    assert.ok(detail.includes('{rec ? ('));
    assert.equal(detail.split('setUseClip(false)').length - 1, 1, '[체류 전체 영상으로] onClick 한 곳');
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
