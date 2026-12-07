// 이벤트 삭제(DELETE /api/events/{id}, SSE event.deleted) 화면 규칙 + 요청 모양 + 신호 전달. 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ApiError, NetworkError } from '../src/api/client.ts';
import { eventApi } from '../src/api/endpoints.ts';
import type { FeedEvent, SearchItem, Unknown } from '../src/api/types.ts';
import { pickSimilar, similarGroups } from '../src/lib/candidates.ts';
import {
  DETACH_NO_PHOTO_NOTE,
  PHOTO_DONE,
  photoDoneMessage,
  photoFailure,
  pinAction,
  PROBLEM_SNAPSHOT_UNAVAILABLE,
} from '../src/lib/profilePhotos.ts';
import {
  DELETE_SHARED_NOTE,
  deleteCascadeNote,
  deleteConfirmText,
  deletedEventIds,
  deleteFailure,
  DETECTION_CANDIDATE_NOTE,
  DETECTION_MERGED_NOTE,
  detectionNote,
  dialogsAfterDelete,
  withoutEventIds,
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

  test('처음 보는 사람 감지(UNKNOWN_DETECTED)도 버튼을 낸다 — 서버 b994f81 부터', () => {
    assert.equal(isDeletable('UNKNOWN_DETECTED'), true);
  });
});

describe('감지 카드 확인 창 문구', () => {
  const detected = { type: 'UNKNOWN_DETECTED', arrivedVia: null };

  test('이름 없는 감지 → 후보에서 사라지고, 다시 처음 보는 사람으로 인식된다 (서버 ① — "한동안 안 나옴" 이 아니다)', () => {
    assert.equal(detectionNote({ ...detected, personName: null }), DETECTION_CANDIDATE_NOTE);
    assert.equal(detectionNote({ ...detected, personName: '' }), DETECTION_CANDIDATE_NOTE);
    assert.ok(DETECTION_CANDIDATE_NOTE.includes('후보'));
    assert.ok(DETECTION_CANDIDATE_NOTE.includes('다시 처음 보는 사람으로 인식합니다'));
    assert.ok(!DETECTION_CANDIDATE_NOTE.includes('한동안'), '옛 문구(후보에 한동안 다시 안 나옴)는 이제 사실과 반대');
  });

  test('이미 사람에 합쳐진 감지(이름이 풀림) → 남은 사진으로 다시 만들고, 마지막 감지면 사람을 지워야 지워진다 (서버 ②)', () => {
    assert.equal(detectionNote({ ...detected, personName: '엄마' }), DETECTION_MERGED_NOTE);
    // 마지막 감지인지 화면은 모른다 → 두 경우를 한 문장에
    assert.ok(DETECTION_MERGED_NOTE.includes('남은 사진으로 다시'));
    assert.ok(DETECTION_MERGED_NOTE.includes('마지막 감지였다면'));
    assert.ok(DETECTION_MERGED_NOTE.includes('이 사람을 알아보는 데 쓰인 정보는 사람을 지워야 지워집니다.'));
  });

  test('본문: 합쳐진 감지도 얼굴 사진이 지워진다고 말하고 그 문구 하나만 붙인다', () => {
    const text = deleteConfirmText({ ...detected, personName: '엄마' });
    assert.ok(text.what.includes('얼굴 사진'));
    assert.deepEqual(text.notes, [DETECTION_MERGED_NOTE]);
  });

  test('다른 종류에는 붙지 않는다', () => {
    assert.equal(detectionNote({ type: 'FALL', personName: '엄마' }), null);
    assert.equal(detectionNote({ type: 'LOITERING', personName: null }), null);
  });

  test('본문: 감지는 얼굴 사진이 지워진다고 말하고 영상 안내는 붙이지 않는다', () => {
    const text = deleteConfirmText({ ...detected, personName: null });
    assert.ok(text.what.includes('얼굴 사진'));
    assert.deepEqual(text.notes, [DETECTION_CANDIDATE_NOTE]);
  });

  test('본문: 그 밖의 종류는 지금까지와 같다 (체류는 함께 지워지는 카드 + 같이 쓰는 영상)', () => {
    const fall = deleteConfirmText({ type: 'FALL', arrivedVia: null, personName: '엄마' });
    assert.ok(fall.what.includes('영상'));
    assert.deepEqual(fall.notes, [DELETE_SHARED_NOTE]);
    const stay = deleteConfirmText({ type: 'LOITERING', arrivedVia: null, personName: null });
    assert.equal(stay.notes.length, 2);
    assert.ok((stay.notes[0] ?? '').includes('함께 삭제'));
    assert.equal(stay.notes[1], DELETE_SHARED_NOTE);
  });
});

describe('event.deleted → 후보 화면·합쳐진 사진', () => {
  const cand = (eventId: string, suggestion: Unknown['suggestion'] = null): Unknown => ({
    eventId,
    cameraId: 'cam-1',
    localId: `local-${eventId}`,
    detectedAt: '2026-12-07T00:00:00Z',
    snapshotUrl: null,
    suggestion,
  });

  test('지워진 감지의 후보 카드를 뺀다', () => {
    const list = [cand('a'), cand('b'), cand('c')];
    assert.deepEqual(withoutEventIds(list, ['b']).map((u) => u.eventId), ['a', 'c']);
    assert.deepEqual(withoutEventIds(list, new Set(['a', 'c'])).map((u) => u.eventId), ['b']);
  });

  test('모르는 id·빈 목록이면 받은 배열 그대로 (다시 그리지 않는다)', () => {
    const list = [cand('a')];
    assert.equal(withoutEventIds(list, ['stay-1', 'fall-2']), list);
    assert.equal(withoutEventIds(list, []), list);
  });

  test('"혹시 이 사람?" 제안이 지워진 후보를 가리키면 무시한다', () => {
    const to = (target: string) => ({ profileId: 'x', name: null, localId: 'local-a', score: 0.6, targetEventId: target });
    const list = [cand('b', to('a')), cand('a')];
    assert.equal(pickSimilar(list[0]!, list)?.eventId, 'a');
    const after = withoutEventIds(list, ['a']);
    assert.equal(pickSimilar(after[0]!, after), null);
    assert.deepEqual(similarGroups(after).get('b'), []);
  });

  test('합쳐진 사진: 사진 없는 항목은 대표로 고를 수 없고(버튼 없음·409 문구), 빼도 후보로 돌아온다고 말하지 않는다', () => {
    assert.equal(pinAction({ representative: false, snapshotUrl: null }, false).kind, 'note');
    assert.equal(photoFailure('pin', 409, 3, PROBLEM_SNAPSHOT_UNAVAILABLE)?.close, false);
    assert.ok(DETACH_NO_PHOTO_NOTE.includes('돌아오지 않습니다'));
    assert.ok(!photoDoneMessage('detach', { snapshotUrl: null }).includes('후보'));
    assert.equal(photoDoneMessage('detach', { snapshotUrl: 'https://x/s.jpg' }), PHOTO_DONE.detach);
    assert.equal(photoDoneMessage('pin', { snapshotUrl: null }), PHOTO_DONE.pin);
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

  test('409 → 창 안에 "지금은 지울 수 없음", 다시 누를 수 있다 (합쳐지는 중이었으면 다시 보내면 된다)', async () => {
    const result = await requestDelete(async () => Promise.reject(new ApiError(409, 'x')), 'ev-1');
    assert.deepEqual(result, { kind: 'form', message: EVENT_DELETE_BLOCKED, retry: true });
    assert.ok(EVENT_DELETE_BLOCKED.includes('다시 시도'));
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
