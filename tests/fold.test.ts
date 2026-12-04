// 같은 도착의 "이동해 멈춤" + "오래 머무름" 접기 화면 규칙 (서버 6bbeca4, 12-04). 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { FeedEvent } from '../src/api/types.ts';
import { hideFolded } from '../src/lib/eventKinds.ts';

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
  test('foldedInto 가 있는 항목은 그리지 않는다 (event.updated 로 받은 접힌 SETTLED 포함)', () => {
    const items = [ev('a'), ev('b', { type: 'TRANSIT', foldedInto: 'a' })];
    assert.deepEqual(hideFolded(items).map((e) => e.eventId), ['a']);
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
