// 같은 도착의 "이동해 멈춤" + "오래 머무름" 접기 화면 규칙 (서버 6bbeca4, 12-04). 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { FeedEvent } from '../src/api/types.ts';
import { viaFailure, viaStart } from '../src/lib/arrivedVia.ts';
import { hideFolded, mergeAfterPage } from '../src/lib/eventKinds.ts';

function ev(eventId: string, extra: Partial<FeedEvent> = {}): FeedEvent {
  return {
    eventId,
    cameraId: 'cam-1',
    type: 'LOITERING',
    typeCode: 1,
    classId: 0,
    occurredAt: '2026-12-04T01:50:00Z',
    description: null,
    localId: null,
    personName: null,
    clip: null,
    snapshotUrl: null,
    unread: false,
    companions: [],
    ...extra,
  };
}

describe('hideFolded — 피드·사람별 목록에서 접힌 이동을 뺀다', () => {
  test('foldedInto 만으로는 빼지 않는다 — 부모 카드(arrivedVia)가 목록에 있을 때만 (검토 M1)', () => {
    const items = [ev('a'), ev('b', { type: 'TRANSIT', foldedInto: 'a' })];
    assert.deepEqual(hideFolded(items).map((e) => e.eventId), ['a', 'b']);
    const withParent = [ev('a', { arrivedVia: { eventId: 'b', occurredAt: '2026-12-04T01:49:58Z' } }), ev('b', { type: 'TRANSIT', foldedInto: 'a' })];
    assert.deepEqual(hideFolded(withParent).map((e) => e.eventId), ['a']);
  });

  test('사람별 목록 혼합 쌍: 이 사람의 SETTLED(부모는 다른 사람·미상이라 목록에 없음) + 옛 서버 foldedInto → 보인다', () => {
    const items = [ev('mine-settled', { type: 'TRANSIT', foldedInto: 'other-started' }), ev('older')];
    assert.deepEqual(hideFolded(items).map((e) => e.eventId), ['mine-settled', 'older']);
  });

  test('한 페이지가 전부 혼합 쌍이어도 비지 않는다 ("더 보기" 가 같은 페이지를 반복하지 않게)', () => {
    const page = [1, 2, 3].map((n) => ev(`s${n}`, { type: 'TRANSIT', foldedInto: `x${n}` }));
    assert.equal(hideFolded(page).length, 3);
  });

  test('mergeAfterPage 로 남은 옛 SETTLED(접히기 전에 받음)는 새 페이지의 부모 카드가 가리키면 빠진다', () => {
    const loaded = [ev('settled', { type: 'TRANSIT', occurredAt: '2026-12-04T01:49:58Z' }), ev('old', { occurredAt: '2026-12-04T01:00:00Z' })];
    // 새 첫 페이지가 체류 시작에서 끝남(가득 참) → 그보다 옛 SETTLED 는 페이지 밖이라 병합에서 그대로 이어 붙는다
    const page = [ev('start', { occurredAt: '2026-12-04T01:50:00Z', arrivedVia: { eventId: 'settled', occurredAt: '2026-12-04T01:49:58Z' } })];
    const merged = mergeAfterPage(page, loaded);
    assert.ok(merged.some((e) => e.eventId === 'settled'), '병합만으로는 남는다');
    assert.deepEqual(hideFolded(merged).map((e) => e.eventId), ['start', 'old']);
  });

  test('다른 카드의 arrivedVia 가 가리키는 옛 항목(접히기 전에 받은 SETTLED)도 뺀다', () => {
    const items = [ev('start', { arrivedVia: { eventId: 'settled', occurredAt: '2026-12-04T01:49:58Z' } }), ev('settled', { type: 'TRANSIT' })];
    assert.deepEqual(hideFolded(items).map((e) => e.eventId), ['start']);
  });

  test('옛 서버(필드 없음)·접기 없음이면 그대로', () => {
    const items = [ev('a'), ev('b', { type: 'TRANSIT' }), ev('c', { arrivedVia: null, foldedInto: null })];
    assert.deepEqual(hideFolded(items).map((e) => e.eventId), ['a', 'b', 'c']);
  });
});

describe('도착 전 이동 장면 상태 (EventDialog, lib/arrivedVia.ts)', () => {
  const ready = { status: 'ready' as const, event: ev('settled', { type: 'TRANSIT' }) };

  test('viaStart: 처음·오류 뒤 재시도 = 불러오는 중, 만료 재조회 = 보던 장면 유지', () => {
    assert.deepEqual(viaStart({ status: 'loading' }, false), { status: 'loading' });
    assert.deepEqual(viaStart({ status: 'error', message: 'x' }, true), { status: 'loading' });
    assert.equal(viaStart(ready, true), ready);
    assert.deepEqual(viaStart(ready, false), { status: 'loading' });
  });

  test('viaFailure: 404 = 찾을 수 없음, 401 = 그대로(로그인 화면), 그 밖 = 오류 + 다시 시도', () => {
    assert.deepEqual(viaFailure(404, 'm'), { status: 'notFound' });
    assert.equal(viaFailure(401, 'm'), null);
    assert.deepEqual(viaFailure(500, '서버 오류'), { status: 'error', message: '서버 오류' });
    assert.deepEqual(viaFailure(null, '네트워크'), { status: 'error', message: '네트워크' });
  });
});
