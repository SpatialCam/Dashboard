// 후보 화면·이벤트 카드 순수 함수 테스트. 실행: npm run test (node:test + Node 내장 TS type stripping, Node 22.18 이상)
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { NormalizedBox, Suggestion, Unknown } from '../src/api/types.ts';
import { pickSimilar, sceneBox, sceneCaption, sceneOffsetLabel, shortLocalId, similarGroups } from '../src/lib/candidates.ts';
import { isPhotoOnly, subjectLabel } from '../src/lib/eventKinds.ts';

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

describe('pickSimilar — 서버 targetEventId 우선 (6-3)', () => {
  const run1 = unknown('r1-a', 'unknown-0', '2026-12-01T01:00:00Z');
  const run2 = unknown('r2-a', 'unknown-0', '2026-12-01T02:00:00Z');
  const withTarget = (target: string | null) => ({ ...similarTo('unknown-0'), targetEventId: target });

  test('targetEventId 가 가리키는 후보를 고른다 — as-of 규칙과 달라도 서버를 따른다', () => {
    const u = unknown('r2-b', 'unknown-1', '2026-12-01T02:10:00Z', { suggestion: withTarget('r1-a') });
    assert.equal(ids(pickSimilar(u, [u, run2, run1])), 'r1-a');
  });

  test('targetEventId 가 null 이면 대상 없음 — as-of 로 내려가지 않는다', () => {
    const u = unknown('r2-b', 'unknown-1', '2026-12-01T02:10:00Z', { suggestion: withTarget(null) });
    assert.equal(pickSimilar(u, [u, run2, run1]), null);
  });

  test('목록에 없는 대상(이미 등록·목록 밖)이면 버튼 숨김', () => {
    const u = unknown('r2-b', 'unknown-1', '2026-12-01T02:10:00Z', { suggestion: withTarget('gone') });
    assert.equal(pickSimilar(u, [u, run2, run1]), null);
  });

  test('자기 자신·다른 카메라를 가리키면 null', () => {
    const self = unknown('self', 'unknown-1', '2026-12-01T02:10:00Z', { suggestion: withTarget('self') });
    assert.equal(pickSimilar(self, [self, run2]), null);
    const otherCam = unknown('cam2', 'unknown-0', '2026-12-01T02:00:00Z', { cameraId: 'cam-2' });
    const u = unknown('u', 'unknown-1', '2026-12-01T02:10:00Z', { suggestion: withTarget('cam2') });
    assert.equal(pickSimilar(u, [u, otherCam]), null);
  });

  test('이름 있는 제안이면 targetEventId 가 있어도 null (붙이기 버튼 쪽)', () => {
    const u = unknown('u', 'unknown-1', '2026-12-01T02:10:00Z', {
      suggestion: { profileId: 'p-1', name: '엄마', localId: 'unknown-0', score: 0.6, targetEventId: 'r2-a' },
    });
    assert.equal(pickSimilar(u, [u, run2]), null);
  });
});

describe('similarGroups — 바로 이웃만 양방향 (12-03 사용자 결정 (가))', () => {
  // 12-03 실측과 같은 모양: 새것부터 C0→C2, C1→C3, C2→C4, C3→C4, C4 는 제안 없음
  const to = (target: string) => ({ ...similarTo('unknown-x'), targetEventId: target });
  const c4 = unknown('c4', 'unknown-4', '2026-12-03T06:57:21Z');
  const c3 = unknown('c3', 'unknown-3', '2026-12-03T08:23:45Z', { suggestion: to('c4') });
  const c2 = unknown('c2', 'unknown-2', '2026-12-03T08:23:48Z', { suggestion: to('c4') });
  const c1 = unknown('c1', 'unknown-1', '2026-12-03T08:23:52Z', { suggestion: to('c3') });
  const c0 = unknown('c0', 'unknown-0', '2026-12-03T08:25:06Z', { suggestion: to('c2') });
  const list = [c0, c1, c2, c3, c4];
  const group = (id: string) => (similarGroups(list).get(id) ?? []).map((u) => u.eventId);

  test('먼저 들어온 후보에서도 나중 후보가 묶인다 — 가리키는 쪽 + 가리켜지는 쪽, 목록 순서', () => {
    assert.deepEqual(group('c2'), ['c0', 'c4']);
    assert.deepEqual(group('c0'), ['c2']);
  });

  test('자기 제안이 없는 가장 오래된 후보도 자기를 가리키는 후보들과 묶인다', () => {
    assert.deepEqual(group('c4'), ['c2', 'c3']);
  });

  test('사슬은 더 따라가지 않는다 — 이웃의 이웃은 빠진다', () => {
    assert.deepEqual(group('c1'), ['c3']);
    assert.equal(group('c0').includes('c4'), false);
  });

  test('다른 카메라·자기 자신·목록 밖·이름 있는 제안은 연결하지 않는다', () => {
    const otherCam = unknown('o', 'unknown-9', '2026-12-03T08:30:00Z', { cameraId: 'cam-2', suggestion: to('c4') });
    const self = unknown('s', 'unknown-8', '2026-12-03T08:31:00Z', { suggestion: to('s') });
    const outside = unknown('g', 'unknown-7', '2026-12-03T08:32:00Z', { suggestion: to('gone') });
    const named = unknown('n', 'unknown-6', '2026-12-03T08:33:00Z', {
      suggestion: { profileId: 'p-1', name: '엄마', localId: 'unknown-4', score: 0.6, targetEventId: 'c4' },
    });
    const groups = similarGroups([otherCam, self, outside, named, c4]);
    for (const id of ['o', 's', 'g', 'n', 'c4']) assert.deepEqual(groups.get(id), [], id);
  });
});

describe('pickSimilar — 구 서버(targetEventId 없음) fallback: 서버 as-of 규칙', () => {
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

describe('sceneBox / sceneCaption — 장면 전체 (서버 A-2)', () => {
  test('정상 박스는 그대로', () => {
    assert.deepEqual(sceneBox({ x: 0.1, y: 0.2, w: 0.3, h: 0.5 }), { x: 0.1, y: 0.2, w: 0.3, h: 0.5 });
  });

  test('그림 밖으로 살짝 넘치면 안으로 자른다', () => {
    const b = sceneBox({ x: -0.1, y: 0.5, w: 0.4, h: 0.7 });
    const r = (v: number | undefined) => (v === undefined ? null : Math.round(v * 1e6) / 1e6);
    assert.deepEqual([r(b?.x), r(b?.y), r(b?.w), r(b?.h)], [0, 0.5, 0.3, 0.5]);
  });

  test('없음·크기 0·그림 밖·숫자 아님은 null (박스 없이 장면만)', () => {
    const bad = [
      null,
      undefined,
      { x: 0.1, y: 0.1, w: 0, h: 0.2 },
      { x: 1.2, y: 0.1, w: 0.2, h: 0.2 },
      { x: Number.NaN, y: 0.1, w: 0.2, h: 0.2 },
      { x: '0.1', y: 0.1, w: 0.2, h: 0.2 } as unknown as NormalizedBox,
    ];
    for (const box of bad) assert.equal(sceneBox(box), null);
  });

  test('시간 차가 1 s 미만이거나 없으면(옛 서버) "장면 전체", local-id 는 추정으로 약하게', () => {
    assert.equal(sceneCaption({ match: 'track', offsetSec: 0.4 }), '장면 전체');
    assert.equal(sceneCaption({ match: 'local-id', offsetSec: -0.99 }), '장면 전체 · 같은 사람으로 추정');
    assert.equal(sceneCaption({ match: 'track' }), '장면 전체');
    assert.equal(sceneCaption({ match: 'track', offsetSec: null }), '장면 전체');
    assert.equal(sceneCaption({ match: 'track', offsetSec: Number.NaN }), '장면 전체');
  });

  test('시간 차 1 s 이상 — 실제 예 0ff4 −1.434 → 약 1초 전, 6d12 +75.5 → 약 1분 뒤', () => {
    assert.equal(sceneCaption({ match: 'track', offsetSec: -1.434 }), '약 1초 전 장면');
    assert.equal(sceneCaption({ match: 'track', offsetSec: 75.5 }), '약 1분 뒤 장면');
    assert.equal(sceneCaption({ match: 'local-id', offsetSec: -12.6 }), '약 13초 전 장면 · 같은 사람으로 추정');
  });

  test('sceneOffsetLabel — 반올림과 단위 경계', () => {
    assert.equal(sceneOffsetLabel(1), '약 1초 뒤');
    assert.equal(sceneOffsetLabel(-1), '약 1초 전');
    assert.equal(sceneOffsetLabel(59.4), '약 59초 뒤');
    assert.equal(sceneOffsetLabel(59.6), '약 1분 뒤');
    assert.equal(sceneOffsetLabel(-90), '약 2분 전');
    assert.equal(sceneOffsetLabel(3569), '약 59분 뒤');
    assert.equal(sceneOffsetLabel(3600), '약 1시간 뒤');
    assert.equal(sceneOffsetLabel(-7300), '약 2시간 전');
    assert.equal(sceneOffsetLabel(0.999), null);
    assert.equal(sceneOffsetLabel(Number.POSITIVE_INFINITY), null);
  });
});

describe('shortLocalId — 화면 표시용 로컬 id', () => {
  test('unknown-<16 hex> 는 앞 6자리로 (대소문자 무관)', () => {
    assert.equal(shortLocalId('unknown-3f9a0c1b2d3e4f50'), 'unknown-3f9a0c');
    assert.equal(shortLocalId('unknown-3F9A0C1B2D3E4F50'), 'unknown-3F9A0C');
  });

  test('옛 unknown-N·형식이 다른 값은 그대로', () => {
    for (const v of ['unknown-0', 'unknown-12', 'unknown-3f9a0c1b2d3e4f5', 'unknown-3f9a0c1b2d3e4f500', 'unknown-zz9a0c1b2d3e4f50', 'p-1', '']) {
      assert.equal(shortLocalId(v), v);
    }
  });
});

describe('subjectLabel — 카드의 주체 표기 (classId)', () => {
  test('사람: 이름, 없으면 미등록 사람 (localId 가 없어도)', () => {
    assert.equal(subjectLabel({ classId: 0, personName: '엄마', localId: 'unknown-0' }), '엄마');
    assert.equal(subjectLabel({ classId: 0, personName: null, localId: 'unknown-0' }), '미등록 사람');
    assert.equal(subjectLabel({ classId: 0, personName: null, localId: null }), '미등록 사람');
  });

  test('고양이·개는 종류 이름', () => {
    assert.equal(subjectLabel({ classId: 15, personName: null, localId: null }), '고양이');
    assert.equal(subjectLabel({ classId: 16, personName: null, localId: null }), '강아지');
  });

  test('그 밖의 클래스·구 서버(classId 없음)는 이전 표기', () => {
    assert.equal(subjectLabel({ classId: 2, personName: null, localId: null }), null);
    const legacy = { personName: null, localId: 'unknown-0' } as unknown as Parameters<typeof subjectLabel>[0];
    assert.equal(subjectLabel(legacy), '미등록 사람');
    const legacyNone = { personName: null, localId: null } as unknown as Parameters<typeof subjectLabel>[0];
    assert.equal(subjectLabel(legacyNone), null);
  });
});

describe('isPhotoOnly — 영상이 오지 않는 이벤트 종류', () => {
  test('처음 보는 사람만 사진 전용, 나머지(모르는 종류 포함)는 영상 대상', () => {
    assert.equal(isPhotoOnly('UNKNOWN_DETECTED'), true);
    for (const t of ['FALL', 'LOITERING', 'TRANSIT', 'UNRECOGNIZED', '']) assert.equal(isPhotoOnly(t), false);
  });
});
