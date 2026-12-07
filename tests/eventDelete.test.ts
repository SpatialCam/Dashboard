// 이벤트 삭제(DELETE /api/events/{id}, SSE event.deleted) 화면 규칙 + 요청 모양 + 신호 전달. 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ApiError, NetworkError } from '../src/api/client.ts';
import { eventApi } from '../src/api/endpoints.ts';
import type { FeedEvent, SearchItem } from '../src/api/types.ts';
import {
  DELETE_SHARED_NOTE,
  deleteCascadeNote,
  deletedEventIds,
  deleteFailure,
  dialogsAfterDelete,
  EVENT_DELETE_BLOCKED,
  EVENT_DELETE_GONE,
  EVENT_DELETED,
  isDeletable,
  removeEvents,
  requestDelete,
} from '../src/lib/eventDelete.ts';
import { hideFolded, mergeEvents } from '../src/lib/eventKinds.ts';
import { createListGuard } from '../src/lib/listGuard.ts';
import { createSingleFlight } from '../src/lib/singleFlight.ts';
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
});

describe('deleteCascadeNote', () => {
  const via = { eventId: 'via', occurredAt: '2026-12-07T00:00:00Z' };

  test('체류 카드는 같은 체류의 카드가 함께 지워진다고 알린다', () => {
    const note = deleteCascadeNote({ type: 'LOITERING', arrivedVia: null }) ?? '';
    assert.ok(note.includes('함께 삭제'));
    assert.ok(!note.includes('이동 장면'), '접힌 도착이 없으면 이동 장면을 말하지 않는다');
    assert.ok(!(deleteCascadeNote({ type: 'LOITERING' }) ?? '').includes('이동 장면'), 'arrivedVia 필드가 없는 옛 서버');
  });

  test('도착이 접혀 있을 때만(arrivedVia) 도착 전 이동 장면을 언급한다', () => {
    assert.ok((deleteCascadeNote({ type: 'LOITERING', arrivedVia: via }) ?? '').includes('도착 전 이동 장면'));
  });

  test('넘어짐·이동은 그 이벤트 하나만 → null', () => {
    assert.equal(deleteCascadeNote({ type: 'FALL', arrivedVia: null }), null);
    assert.equal(deleteCascadeNote({ type: 'TRANSIT', arrivedVia: via }), null);
  });

  test('같이 쓰는 영상은 남는다는 문장이 있다', () => {
    assert.ok(DELETE_SHARED_NOTE.includes('남습니다'));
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

describe('dialogsAfterDelete — event.deleted 를 받았을 때 닫을 창', () => {
  test('보고 있던 카드 대화상자가 지워졌으면 닫고 한 번 알린다', () => {
    assert.deepEqual(dialogsAfterDelete({ openId: 'a', editingId: null }, ['a', 'b']), {
      closeOpen: true,
      closeEditing: false,
      notify: true,
    });
  });

  test('설명 고치기 중인 이벤트가 지워졌으면 닫고 알린다', () => {
    assert.deepEqual(dialogsAfterDelete({ openId: null, editingId: 'b' }, ['a', 'b']), {
      closeOpen: false,
      closeEditing: true,
      notify: true,
    });
  });

  test('관계없는 id·빈 목록·아무것도 안 열림 → 그대로, 알림 없음', () => {
    const none = { closeOpen: false, closeEditing: false, notify: false };
    assert.deepEqual(dialogsAfterDelete({ openId: 'a', editingId: 'b' }, ['x']), none);
    assert.deepEqual(dialogsAfterDelete({ openId: 'a', editingId: 'b' }, []), none);
    assert.deepEqual(dialogsAfterDelete({ openId: null, editingId: null }, ['a']), none);
  });
});

describe('createListGuard — 목록 요청과 삭제의 경합', () => {
  test('삭제 뒤에 도착한 먼저 시작된 재조회는 버린다, 그 뒤 새 재조회는 쓴다', () => {
    const guard = createListGuard();
    const before = guard.startRefresh();
    assert.equal(guard.isCurrent(before), true);
    guard.noteDeleted(['x']);
    assert.equal(guard.isCurrent(before), false);
    const after = guard.startRefresh();
    assert.equal(guard.isCurrent(after), true);
  });

  test('새 재조회·invalidate 도 이전 재조회를 버린다 (설명 저장 뒤)', () => {
    const guard = createListGuard();
    const first = guard.startRefresh();
    const second = guard.startRefresh();
    assert.equal(guard.isCurrent(first), false);
    guard.invalidate();
    assert.equal(guard.isCurrent(second), false);
  });

  test('S1: 더 보기 진행 중에 지워진 카드는 삭제 전 스냅샷 응답으로 되살아나지 않고, 한 번 더 재조회하라고 알린다', () => {
    const guard = createListGuard();
    let items = [ev('a', { occurredAt: '2026-12-07T03:00:00Z' })];
    const token = guard.startMore(); // 다음 페이지(x 포함) 요청 중
    // 다른 탭이 x 를 지움 — x 는 아직 화면에 없다
    guard.noteDeleted(['x']);
    items = hideFolded(removeEvents(items, ['x']));
    // 삭제 전 스냅샷인 더 보기 응답 도착
    const more = [ev('x', { occurredAt: '2026-12-07T02:00:00Z' }), ev('b', { occurredAt: '2026-12-07T01:00:00Z' })];
    const { items: fresh, stale } = guard.finishMore(token, more);
    guard.endMore(token);
    items = hideFolded(mergeEvents(items, fresh));
    assert.deepEqual(items.map((e) => e.eventId), ['a', 'b']);
    assert.equal(stale, true);
  });

  test('더 보기 중 삭제가 없었으면 응답 그대로, stale 아님', () => {
    const guard = createListGuard();
    const token = guard.startMore();
    const more = [ev('x'), ev('b')];
    const result = guard.finishMore(token, more);
    assert.deepEqual(result.items, more);
    assert.equal(result.stale, false);
  });

  test('끝난 더 보기에는 적지 않는다, 다음 더 보기는 깨끗하게 시작한다', () => {
    const guard = createListGuard();
    const done = guard.startMore();
    guard.endMore(done);
    guard.noteDeleted(['x']);
    assert.equal(done.deleted.size, 0);
    const next = guard.startMore();
    assert.equal(guard.finishMore(next, [ev('x')]).stale, false);
  });

  test('created → deleted 를 순서대로: 지운 id 를 기억하지 않아 다시 온 카드가 보이고, 다음 삭제 신호에서 빠진다', () => {
    const guard = createListGuard();
    let items = [ev('a'), ev('b')];
    // 1) 삭제
    guard.noteDeleted(['a']);
    items = removeEvents(items, ['a']);
    // 2) 기기가 다시 보냄 → event.created → 재조회 응답에 a 가 다시 있다
    const r1 = guard.startRefresh();
    assert.equal(guard.isCurrent(r1), true);
    items = [ev('a'), ev('b')];
    assert.deepEqual(items.map((e) => e.eventId), ['a', 'b']);
    // 3) 약 60초 뒤 event.deleted — 진행 중이던 재조회(a 포함)는 버리고 카드를 뺀다
    const r2 = guard.startRefresh();
    guard.noteDeleted(['a']);
    items = removeEvents(items, ['a']);
    assert.equal(guard.isCurrent(r2), false);
    assert.deepEqual(items.map((e) => e.eventId), ['b']);
  });
});

describe('requestDelete — 확인 창 [삭제] 의 결과', () => {
  test('204 → 닫고 성공 토스트', async () => {
    const calls: string[] = [];
    const result = await requestDelete(async (id) => void calls.push(id), 'ev-1');
    assert.deepEqual(result, { kind: 'done', message: EVENT_DELETED, tone: 'success' });
    assert.deepEqual(calls, ['ev-1']);
  });

  test('404 → 닫고 카드를 뺀다(이미 없음)', async () => {
    const result = await requestDelete(async () => Promise.reject(new ApiError(404, 'x')), 'ev-1');
    assert.deepEqual(result, { kind: 'done', message: EVENT_DELETE_GONE, tone: 'error' });
  });

  test('409 → 창 안에 안내, 다시 눌러도 같다', async () => {
    const result = await requestDelete(async () => Promise.reject(new ApiError(409, 'x')), 'ev-1');
    assert.deepEqual(result, { kind: 'form', message: EVENT_DELETE_BLOCKED, retry: false });
  });

  test('네트워크·5xx → 창 안에 오류, 다시 누를 수 있다. 서버 detail 은 보여 주지 않는다', async () => {
    const network = await requestDelete(async () => Promise.reject(new NetworkError()), 'ev-1');
    assert.equal(network.kind, 'form');
    assert.equal(network.kind === 'form' && network.retry, true);
    for (const status of [400, 500]) {
      const result = await requestDelete(async () => Promise.reject(new ApiError(status, 'secret detail')), 'ev-1');
      assert.equal(result.kind, 'form');
      assert.ok(result.kind === 'form' && result.retry && !result.message.includes('secret'), String(status));
    }
  });

  test('401 → 아무것도 하지 않는다 (로그인 화면으로 가는 중)', async () => {
    assert.deepEqual(await requestDelete(async () => Promise.reject(new ApiError(401, null)), 'ev-1'), { kind: 'none' });
  });

  test('연타: 확인 창의 잠금(single flight) 안에서 DELETE 는 1건', async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    const remove = () =>
      new Promise<void>((resolve) => {
        calls++;
        release = resolve;
      });
    const flight = createSingleFlight();
    const first = flight.run(() => requestDelete(remove, 'ev-1'));
    const second = flight.run(() => requestDelete(remove, 'ev-1'));
    release();
    assert.equal(await first, true);
    assert.equal(await second, false);
    assert.equal(calls, 1);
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

  test('403(CSRF 토큰 만료) → me 로 토큰을 새로 받고 DELETE 를 1회 다시 보낸다', async () => {
    let n = 0;
    const calls = mockFetch(() => (++n === 1 ? new Response(null, { status: 403 }) : new Response(null, { status: 204 })));
    // me 호출은 method 없이 나간다 → mock 의 두 번째 호출
    const urls: string[] = [];
    const inner = g.fetch as (url: string, init: { method: string; headers: Record<string, string> }) => Promise<Response>;
    g.fetch = async (url: string, init: { method: string; headers: Record<string, string> }) => {
      urls.push(url);
      if (url === '/api/auth/me') return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
      return inner(url, init);
    };
    assert.equal(await eventApi.remove('ev-1'), undefined);
    assert.deepEqual(urls, ['/api/events/ev-1', '/api/auth/me', '/api/events/ev-1']);
    assert.equal(calls.length, 2);
    assert.equal(calls[1]?.method, 'DELETE');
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
