// 후보 화면·이벤트 카드 순수 함수 테스트. 실행: npm run test (node:test + Node 내장 TS type stripping, Node 22.18 이상)
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Suggestion, Unknown } from '../src/api/types.ts';
import { pickSimilar } from '../src/lib/candidates.ts';
import { isPhotoOnly } from '../src/lib/eventKinds.ts';

function unknown(eventId: string, localId: string, detectedAt: string, extra: Partial<Unknown> = {}): Unknown {
  return { eventId, cameraId: 'cam-1', localId, detectedAt, snapshotUrl: null, suggestion: null, ...extra };
}

/** 이름 없는 "다른 후보와 비슷함" 제안 (서버는 profileId 에 로컬 id 를 그대로 준다). */
function similarTo(localId: string): Suggestion {
  return { profileId: localId, name: null, localId, score: 0.6 };
}

function ids(u: Unknown | null): string | null {
  return u ? u.eventId : null;
}

describe('pickSimilar — 서버 as-of 규칙', () => {
  // 엣지 실행 3번에서 각각 unknown-0 이 생긴 상황 (번호 재사용)
  const run1 = unknown('r1-a', 'unknown-0', '2026-12-01T01:00:00Z');
  const run2 = unknown('r2-a', 'unknown-0', '2026-12-01T02:00:00Z');
  const run3 = unknown('r3-a', 'unknown-0', '2026-12-01T03:00:00Z');

  test('번호가 재사용돼도 후보 감지 시각 이전의 최신 행을 고른다 (가장 최근·가장 오래된 것이 아님)', () => {
    const u = unknown('r2-b', 'unknown-1', '2026-12-01T02:10:00Z', { suggestion: similarTo('unknown-0') });
    const list = [run3, u, run2, run1]; // 서버 순서: 최신순
    assert.equal(ids(pickSimilar(u, list)), 'r2-a');
  });

  test('목록 순서와 무관', () => {
    const u = unknown('r2-b', 'unknown-1', '2026-12-01T02:10:00Z', { suggestion: similarTo('unknown-0') });
    assert.equal(ids(pickSimilar(u, [run1, run2, run3, u])), 'r2-a');
  });

  test('후보보다 늦게 감지된 행(다음 실행)은 고르지 않는다 — 이전 행이 없으면 null', () => {
    const u = unknown('r1-b', 'unknown-1', '2026-12-01T00:59:00Z', { suggestion: similarTo('unknown-0') });
    assert.equal(pickSimilar(u, [run3, run2, run1, u]), null);
  });

  test('여유 5초: 대상이 4.999초 늦게 찍혀도 고르고, 5.001초면 고르지 않는다', () => {
    const u = unknown('u', 'unknown-1', '2026-12-01T05:00:00.000Z', { suggestion: similarTo('unknown-0') });
    const within = unknown('in', 'unknown-0', '2026-12-01T05:00:04.999Z');
    const beyond = unknown('out', 'unknown-0', '2026-12-01T05:00:05.001Z');
    assert.equal(ids(pickSimilar(u, [beyond, within, u])), 'in');
    assert.equal(pickSimilar(u, [beyond, u]), null);
  });

  test('경계는 마이크로초까지 비교한다 (정확히 +5 s 는 포함, 1 µs 넘으면 제외)', () => {
    const u = unknown('u', 'unknown-1', '2026-12-01T05:00:00.123456Z', { suggestion: similarTo('unknown-0') });
    const exact = unknown('exact', 'unknown-0', '2026-12-01T05:00:05.123456Z');
    const over = unknown('over', 'unknown-0', '2026-12-01T05:00:05.123457Z');
    assert.equal(ids(pickSimilar(u, [over, exact, u])), 'exact');
    assert.equal(pickSimilar(u, [over, u]), null);
  });

  test('같은 ms 안의 순서도 마이크로초로 가린다', () => {
    const u = unknown('u', 'unknown-1', '2026-12-01T06:00:00Z', { suggestion: similarTo('unknown-0') });
    const earlier = unknown('z-earlier', 'unknown-0', '2026-12-01T05:59:00.100001Z');
    const later = unknown('a-later', 'unknown-0', '2026-12-01T05:59:00.100002Z');
    assert.equal(ids(pickSimilar(u, [earlier, later, u])), 'a-later');
  });

  test('시각이 같으면 eventId 가 큰 쪽 (서버 order by detected_at desc, event_id desc)', () => {
    const u = unknown('u', 'unknown-1', '2026-12-01T06:00:00Z', { suggestion: similarTo('unknown-0') });
    const a = unknown('ev-a', 'unknown-0', '2026-12-01T05:59:00Z');
    const b = unknown('ev-b', 'unknown-0', '2026-12-01T05:59:00Z');
    assert.equal(ids(pickSimilar(u, [a, b, u])), 'ev-b');
    assert.equal(ids(pickSimilar(u, [b, a, u])), 'ev-b');
  });

  test('다른 카메라·다른 localId 는 보지 않는다', () => {
    const u = unknown('u', 'unknown-1', '2026-12-01T06:00:00Z', { suggestion: similarTo('unknown-0') });
    const otherCam = unknown('cam2', 'unknown-0', '2026-12-01T05:59:00Z', { cameraId: 'cam-2' });
    const otherId = unknown('other', 'unknown-2', '2026-12-01T05:59:30Z');
    assert.equal(pickSimilar(u, [otherCam, otherId, u]), null);
  });

  test('규칙상 대상이 자기 자신이면 더 오래된 행으로 내려가지 않고 null', () => {
    const u = unknown('self', 'unknown-0', '2026-12-01T06:00:00Z', { suggestion: similarTo('unknown-0') });
    const older = unknown('older', 'unknown-0', '2026-12-01T05:00:00Z');
    assert.equal(pickSimilar(u, [u, older]), null);
  });

  test('이름 있는 제안·제안 없음·localId 없는 제안·시각을 못 읽으면 null', () => {
    const target = unknown('t', 'unknown-0', '2026-12-01T05:00:00Z');
    const named = unknown('n', 'unknown-1', '2026-12-01T06:00:00Z', {
      suggestion: { profileId: 'p-1', name: '엄마', localId: 'unknown-0', score: 0.6 },
    });
    const none = unknown('x', 'unknown-1', '2026-12-01T06:00:00Z');
    const direct = unknown('d', 'unknown-1', '2026-12-01T06:00:00Z', {
      suggestion: { profileId: 'p-9', name: null, localId: null, score: 0.6 },
    });
    const badTime = unknown('b', 'unknown-1', 'not-a-time', { suggestion: similarTo('unknown-0') });
    for (const u of [named, none, direct, badTime]) assert.equal(pickSimilar(u, [target, u]), null);
  });

  test('대상 쪽 시각을 못 읽으면 그 행은 건너뛴다', () => {
    const u = unknown('u', 'unknown-1', '2026-12-01T06:00:00Z', { suggestion: similarTo('unknown-0') });
    const broken = unknown('broken', 'unknown-0', '???');
    const ok = unknown('ok', 'unknown-0', '2026-12-01T05:00:00Z');
    assert.equal(ids(pickSimilar(u, [broken, ok, u])), 'ok');
  });
});

describe('isPhotoOnly — 영상이 오지 않는 이벤트 종류', () => {
  test('처음 보는 사람만 사진 전용, 나머지(모르는 종류 포함)는 영상 대상', () => {
    assert.equal(isPhotoOnly('UNKNOWN_DETECTED'), true);
    for (const t of ['FALL', 'LOITERING', 'TRANSIT', 'UNRECOGNIZED', '']) assert.equal(isPhotoOnly(t), false);
  });
});
