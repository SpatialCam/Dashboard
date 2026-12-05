// 체류 전체 녹화(HLS) 재생 규칙 테스트 (사용자 결정 12-04, 서버 078c800). 실행: npm run test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import type { Recording } from '../src/api/types.ts';
import {
  choosePlayer,
  clampToStay,
  formatClock,
  formatLength,
  fullscreenMode,
  IPHONE_NATIVE_FULLSCREEN,
  LIVE_SYNC_SEGMENTS,
  LEAVE_LEAD_SEC,
  leaveMomentSec,
  needsReload,
  reachedOut,
  recordingNote,
  recordingStart,
  resumeAfterReload,
  SEEK_STEP_SEC,
  stayClock,
  stayDisplaySeconds,
  stayPosition,
  stayTime,
  stayTotal,
  stayValueText,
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

describe('끝난 체류 자체 컨트롤 — 체류 구간 기준 (12-05 사용자 결정)', () => {
  // 실제 예: 재생 목록 42 s, 체류 3.568–34.301 = 약 31 s
  const stay: Recording = { hls: HLS, live: false, inSec: 3.568, outSec: 34.301 };

  test('구간 길이: 끝난 체류만, 진행 중이면 null(기본 controls)', () => {
    assert.ok(Math.abs((stayTotal(stay) ?? 0) - 30.733) < 1e-9);
    assert.equal(stayTotal(live), null);
  });

  test('영상 시각 → 막대 위치: 0 = inSec, 끝 = outSec, 구간 밖·모르는 값은 가장자리', () => {
    assert.equal(stayPosition(stay, 3.568), 0);
    assert.ok(Math.abs(stayPosition(stay, 15.568) - 12) < 1e-9);
    assert.equal(stayPosition(stay, 0), 0);
    assert.equal(stayPosition(stay, 41.9), stayTotal(stay));
    assert.equal(stayPosition(stay, Number.NaN), 0);
    assert.equal(stayPosition(live, 50), 0);
  });

  test('막대 위치 → 영상 시각: 구간 밖으로는 가지 않는다', () => {
    assert.equal(stayTime(stay, 0), 3.568);
    assert.ok(Math.abs(stayTime(stay, 12) - 15.568) < 1e-9);
    assert.equal(stayTime(stay, -5), 3.568);
    assert.equal(stayTime(stay, 999), 34.301);
    assert.equal(stayTime(stay, Number.NaN), 3.568);
    assert.equal(stayTime(stay, Number.POSITIVE_INFINITY), 3.568);
  });

  test('구간 밖 탐색은 가장자리로 되돌린다(iPhone 전체 화면 등), 안·진행 중이면 그대로', () => {
    assert.equal(clampToStay(stay, 0), 3.568);
    assert.equal(clampToStay(stay, 40), 34.301);
    assert.equal(clampToStay(stay, 3.568), null);
    assert.equal(clampToStay(stay, 3.4), null, '탐색 직후의 작은 어긋남은 되돌리지 않는다');
    assert.equal(clampToStay(stay, 34.301), null);
    assert.equal(clampToStay(stay, 20), null);
    assert.equal(clampToStay(live, 0), null);
    assert.equal(clampToStay(stay, Number.NaN), null);
  });

  test('되돌린 위치는 다시 되돌리지 않는다 (seeking 반복 없음)', () => {
    for (const t of [0, 40, 1e6]) {
      const back = clampToStay(stay, t);
      assert.ok(back !== null);
      assert.equal(clampToStay(stay, back), null);
    }
  });

  test('시계 표기와 화면 낭독기 값', () => {
    assert.equal(formatClock(0), '0:00');
    assert.equal(formatClock(12.9), '0:12');
    assert.equal(formatClock(30.733), '0:30');
    assert.equal(formatClock(725), '12:05');
    assert.equal(formatClock(3723), '1:02:03');
    assert.equal(formatClock(Number.NaN), '0:00');
    assert.equal(stayValueText(12.4, 30.733), '12초 / 31초');
    assert.equal(stayValueText(30.733, 30.733), '31초 / 31초');
  });

  test('막대 옆 전체 길이는 아래 안내문과 같은 반올림, 현재 위치는 내림 — 끝에서는 전체와 같다 (verify1204 12-05)', () => {
    // 30.733 s 체류: 안내문 "(31초)" 와 막대 옆 전체가 같은 값
    assert.equal(recordingNote(stay, false), '머문 시간 전체 영상 (31초)입니다.');
    assert.equal(stayClock(0, 30.733), '0:00 / 0:31');
    assert.equal(stayClock(26.79, 30.733), '0:26 / 0:31');
    assert.equal(stayClock(30.5, 30.733), '0:30 / 0:31');
    assert.equal(stayClock(30.733, 30.733), '0:31 / 0:31');
    assert.equal(stayClock(30.7, 30.733), '0:31 / 0:31', 'outSec 여유 안이면 끝');
    // 내림해도 전체를 넘지 않는다 (30.2 s → 전체 0:30)
    assert.equal(stayClock(30.1, 30.2), '0:30 / 0:30');
    assert.equal(stayClock(300, 300), '5:00 / 5:00');
    assert.equal(stayClock(Number.NaN, 30.733), '0:00 / 0:31');
    assert.deepEqual(stayDisplaySeconds(12.9, 30.733), { elapsed: 12, total: 31 });
    const player = readFileSync(new URL('../src/components/RecordingPlayer.tsx', import.meta.url), 'utf8');
    assert.ok(player.includes('{stayClock(shownPos, total)}'));
    assert.equal(stayValueText(0, 300), '0초 / 5분');
    assert.equal(SEEK_STEP_SEC, 5);
  });

  test('전체 화면: 상자 전체 화면이 되면 그것, iPhone(요소 전체 화면 없음)은 기본 플레이어, 둘 다 없으면 버튼 없음', () => {
    assert.equal(fullscreenMode(true, true), 'element');
    assert.equal(fullscreenMode(true, false), 'element');
    assert.equal(fullscreenMode(false, true), IPHONE_NATIVE_FULLSCREEN ? 'video' : 'none');
    assert.equal(fullscreenMode(false, false), 'none');
  });
});

describe('RecordingPlayer 소스 — 끝난 체류만 자체 컨트롤, live 와 같은 video', () => {
  const player = readFileSync(new URL('../src/components/RecordingPlayer.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

  test('기본 controls 는 진행 중일 때만, video 요소는 한 곳(조건 분기 밖)', () => {
    assert.ok(player.includes('controls={rec.live}'));
    assert.equal(player.split('<video').length - 1, 1, 'live·끝남이 같은 video — 전환에서 다시 만들지 않는다');
    assert.ok(!/\n\s+controls\n/.test(player), '무조건 켜는 controls 가 남아 있지 않다');
  });

  test('자체 컨트롤은 구간 길이가 있을 때만(끝난 체류) 그린다', () => {
    assert.ok(player.includes('const total = stayTotal(rec);'));
    assert.ok(player.includes('{total !== null ? (\n          <div className="rp__controls" role="group"'));
  });

  test('막대 = 기본 range(slider), 범위는 체류 구간, 화면 낭독기 값, CSP 상 style 속성 없이 SVG 로 채움', () => {
    assert.ok(player.includes('type="range"'));
    assert.ok(player.includes('max={total}'));
    assert.ok(player.includes('aria-valuetext={stayValueText(shownPos, total)}'));
    assert.ok(player.includes('aria-label="재생 위치"'));
    assert.ok(player.includes('<rect className="rp__track-fill" width={'));
    assert.ok(!/\sstyle=/.test(player));
  });

  test('막대·키보드 이동은 구간 안으로만, 재생 상태는 그대로', () => {
    const seekStay = player.slice(player.indexOf('function seekStay'), player.indexOf('function nudge'));
    assert.ok(seekStay.includes('stayTime(r, position)'));
    assert.ok(seekStay.includes('seek(target, false)'));
    assert.ok(player.includes('nudge(-SEEK_STEP_SEC)') && player.includes('nudge(SEEK_STEP_SEC)'));
  });

  test('구간 밖 탐색은 seeking 에서 되돌리고, 키보드는 live 에서 가로채지 않는다', () => {
    assert.ok(player.includes('onSeeking={onSeeking}'));
    assert.ok(player.includes('clampToStay(recRef.current, v.currentTime)'));
    assert.ok(player.includes('if (r.live || e.defaultPrevented'));
    assert.ok(player.includes("if (onButton && e.key === ' ') return;"), '버튼 위 Space 는 버튼의 기본 동작');
  });

  test('전체 화면은 상자째(자체 컨트롤 유지), iPhone 만 기본 플레이어', () => {
    assert.ok(player.includes('box.requestFullscreen()'));
    assert.ok(player.includes('webkitEnterFullscreen'));
    assert.ok(player.includes("{fsMode !== 'none' ? ("));
    assert.ok(css.includes('.rp:fullscreen .clip__video'));
  });

  test('좁은 화면(420 px 이하) 컨트롤 줄 규칙과 터치 드래그(touch-action)', () => {
    const narrow = css.slice(css.indexOf('@media (max-width: 420px) {\n  .rp__controls'));
    assert.ok(narrow.startsWith('@media (max-width: 420px)'));
    assert.ok(narrow.slice(0, 300).includes('.rp__btn'));
    assert.ok(/\.rp__range \{[^}]*touch-action: none;/.test(css));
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
