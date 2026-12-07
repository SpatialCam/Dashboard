// 이벤트 삭제(DELETE /api/events/{id}, SSE event.deleted) 화면 규칙 + 요청 모양 + 신호 전달. 실행: npm run test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { ApiError } from '../src/api/client.ts';
import { eventApi } from '../src/api/endpoints.ts';
import type { FeedEvent, SearchItem } from '../src/api/types.ts';
import { deleteCascadeNote, deletedEventIds, deleteFailure, isDeletable, removeEvents } from '../src/lib/eventDelete.ts';
import { SIGNAL_NAMES, StreamClient, type Signal } from '../src/realtime/stream.ts';

function ev(eventId: string, extra: Partial<FeedEvent> = {}): FeedEvent {
  return {
    eventId,
    cameraId: 'cam-1',
    type: 'LOITERING',
    typeCode: 1,
    classId: 0,
    occurredAt: '2026-12-07T00:00:00Z',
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

describe('isDeletable — 종류 조건 한 곳', () => {
  test('체류·넘어짐·이동·모르는 종류는 삭제 버튼을 낸다', () => {
    for (const type of ['LOITERING', 'FALL', 'TRANSIT', 'UNRECOGNIZED']) assert.equal(isDeletable(type), true, type);
  });

  test('UNKNOWN_DETECTED 는 서버가 아직 409 → 버튼을 내지 않는다', () => {
    assert.equal(isDeletable('UNKNOWN_DETECTED'), false);
  });

  test('카드는 isDeletable 로만 버튼을 가른다 (종류 이름을 직접 비교하지 않음)', () => {
    const card = readFileSync(new URL('../src/components/EventCard.tsx', import.meta.url), 'utf8');
    assert.ok(card.includes('onDelete && isDeletable(e.type)'));
    assert.ok(!/UNKNOWN_DETECTED['"]\s*\?\s*undefined/.test(card));
  });
});

describe('deleteCascadeNote', () => {
  test('체류 카드는 함께 지워지는 카드를 알린다, 넘어짐·이동은 그 이벤트 하나만', () => {
    assert.ok((deleteCascadeNote({ type: 'LOITERING' }) ?? '').includes('함께 삭제'));
    assert.equal(deleteCascadeNote({ type: 'FALL' }), null);
    assert.equal(deleteCascadeNote({ type: 'TRANSIT' }), null);
  });
});

describe('deletedEventIds (SSE event.deleted data)', () => {
  test('eventIds 의 문자열만', () => {
    assert.deepEqual(deletedEventIds({ cameraId: 'cam-1', eventIds: ['a', 'b'] }), ['a', 'b']);
    assert.deepEqual(deletedEventIds({ eventIds: ['a', 1, null, '', 'b'] }), ['a', 'b']);
  });

  test('형식이 이상하면 빈 배열', () => {
    assert.deepEqual(deletedEventIds({}), []);
    assert.deepEqual(deletedEventIds({ eventIds: 'a' }), []);
    assert.deepEqual(deletedEventIds({ eventId: 'a' }), []);
  });
});

describe('removeEvents', () => {
  test('지워진 id 를 빼고 순서는 그대로, 모르는 id 는 무시', () => {
    const items = [ev('a'), ev('b'), ev('c')];
    assert.deepEqual(removeEvents(items, ['b', 'zzz']).map((x) => x.eventId), ['a', 'c']);
    assert.deepEqual(removeEvents(items, ['zzz']), items);
    assert.deepEqual(removeEvents(items, []), items);
  });

  test('체류의 시작·종료가 함께 지워진다 (eventIds 여러 개)', () => {
    const items = [ev('ended'), ev('other'), ev('started')];
    assert.deepEqual(removeEvents(items, ['started', 'ended', 'via']).map((x) => x.eventId), ['other']);
  });

  test('남은 카드가 지워진 이동 장면을 가리키면 arrivedVia 를 비운다, 다른 카드는 같은 객체 그대로', () => {
    const parent = ev('stay', { arrivedVia: { eventId: 'via', occurredAt: '2026-12-07T00:00:00Z' } });
    const other = ev('other', { arrivedVia: { eventId: 'via-2', occurredAt: '2026-12-07T00:00:00Z' } });
    const out = removeEvents([parent, other], ['via']);
    assert.equal(out[0]?.arrivedVia, null);
    assert.equal(out[0]?.eventId, 'stay');
    assert.equal(out[1], other);
  });

  test('검색 결과의 추가 필드는 그대로', () => {
    const items: SearchItem[] = [
      { ...ev('a'), score: 0.5, matchedBy: ['text'], episodeKey: 'k-a' },
      { ...ev('b'), score: 0.4, matchedBy: ['text'], episodeKey: 'k-b' },
    ];
    const out = removeEvents(items, ['a']);
    assert.equal(out.length, 1);
    assert.equal(out[0]?.episodeKey, 'k-b');
    assert.equal(out[0]?.score, 0.4);
  });

  test('created → deleted 를 순서대로: 다시 나타난 같은 id 도 다음 신호에서 빠진다 (지운 id 를 기억하지 않음)', () => {
    let items = removeEvents([ev('a'), ev('b')], ['a']);
    items = [ev('a'), ...items]; // 기기가 다시 보낸 이벤트 — event.created 뒤 재조회로 돌아옴
    assert.deepEqual(items.map((x) => x.eventId), ['a', 'b']);
    assert.deepEqual(removeEvents(items, ['a']).map((x) => x.eventId), ['b']);
  });
});

describe('deleteFailure', () => {
  test('404 = 이미 없음(카드를 뺀다), 409 = 아직 지울 수 없는 종류, 401 = 화면을 바꾸지 않음, 그 밖 = 창 안 오류', () => {
    assert.equal(deleteFailure(404), 'gone');
    assert.equal(deleteFailure(409), 'blocked');
    assert.equal(deleteFailure(401), 'none');
    assert.equal(deleteFailure(400), 'error');
    assert.equal(deleteFailure(403), 'error');
    assert.equal(deleteFailure(500), 'error');
    assert.equal(deleteFailure(null), 'error');
  });
});

describe('eventApi.remove 요청 모양', () => {
  const g = globalThis as unknown as { fetch: unknown; document: unknown };
  interface Call {
    url: string;
    method: string;
    headers: Record<string, string>;
    body: string | undefined;
  }

  function mockFetch(respond: () => Response): Call[] {
    const calls: Call[] = [];
    g.document = { cookie: 'XSRF-TOKEN=tok%2Bvalue' };
    g.fetch = async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
      calls.push({ url, method: init.method, headers: init.headers, body: init.body });
      return respond();
    };
    return calls;
  }

  test('DELETE /api/events/{eventId}, id 인코딩, CSRF 헤더, 본문 없음, 204 는 본문 없이 성공', async () => {
    const calls = mockFetch(() => new Response(null, { status: 204 }));
    assert.equal(await eventApi.remove('ev 1/2'), undefined);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, '/api/events/ev%201%2F2');
    assert.equal(calls[0]?.method, 'DELETE');
    assert.equal(calls[0]?.headers['X-XSRF-TOKEN'], 'tok+value');
    assert.equal(calls[0]?.body, undefined);
  });

  for (const status of [404, 409]) {
    test(`${status} → ApiError.status (화면이 deleteFailure 로 가른다)`, async () => {
      mockFetch(
        () =>
          new Response(JSON.stringify({ title: 'x', status, detail: 'd' }), {
            status,
            headers: { 'Content-Type': 'application/problem+json' },
          }),
      );
      let caught: unknown = null;
      try {
        await eventApi.remove('ev-1');
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof ApiError);
      assert.equal(caught.status, status);
    });
  }
});

describe('StreamClient — event.deleted', () => {
  test('신호 이름에 들어 있다', () => {
    assert.ok((SIGNAL_NAMES as readonly string[]).includes('event.deleted'));
  });

  test('EventSource 의 event.deleted 를 data(JSON)와 함께 화면에 전달한다', () => {
    class FakeSource {
      static readonly CLOSED = 2;
      static last: FakeSource | null = null;
      readyState = 0;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      listeners = new Map<string, (ev: { data: string }) => void>();
      constructor() {
        FakeSource.last = this;
      }
      addEventListener(name: string, fn: (ev: { data: string }) => void): void {
        this.listeners.set(name, fn);
      }
      close(): void {}
    }
    const g = globalThis as unknown as { EventSource: unknown; window: unknown };
    const saved = { EventSource: g.EventSource, window: g.window };
    g.EventSource = FakeSource;
    g.window = { setTimeout: () => 1, clearTimeout: () => undefined };
    try {
      const client = new StreamClient(async () => 'ok', () => undefined);
      const got: Signal[] = [];
      client.onSignal((s) => got.push(s));
      client.start();
      FakeSource.last?.listeners.get('event.deleted')?.({ data: '{"cameraId":"cam-1","eventIds":["a","b"]}' });
      assert.equal(got.length, 1);
      assert.equal(got[0]?.name, 'event.deleted');
      assert.deepEqual(deletedEventIds(got[0]?.data ?? {}), ['a', 'b']);
      client.stop();
    } finally {
      g.EventSource = saved.EventSource;
      g.window = saved.window;
    }
  });
});
