// R2 합쳐진 사진 API 의 요청 모양(경로·메서드·본문·CSRF 헤더) 시험 — fetch mock (검토 nit, 12-04).
// 실행: npm run test (tests/resolve-ts.mjs 가 src 의 확장자 없는 import 를 풀어 준다)
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ApiError } from '../src/api/client.ts';
import { eventApi, profileApi } from '../src/api/endpoints.ts';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

const PROFILE = {
  profileId: 'p/1',
  cameraId: 'cam-1',
  name: '아빠',
  snapshotUrl: null,
  localIds: [],
  version: 1,
  createdAt: '2026-12-04T00:00:00Z',
  updatedAt: '2026-12-04T00:00:00Z',
  snapshotPinned: true,
};

const g = globalThis as unknown as { fetch: unknown; document: unknown };

/** fetch 를 갈아 끼우고 호출을 기록한다. 응답은 respond 가 정한다. */
function mockFetch(respond: () => Response): Call[] {
  const calls: Call[] = [];
  g.document = { cookie: 'other=1; XSRF-TOKEN=tok%2Bvalue' };
  g.fetch = async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    return respond();
  };
  return calls;
}

function json(status: number, value: unknown, type = 'application/json'): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': type } });
}

describe('profileApi R2 요청 모양', () => {
  test('unknowns: GET, 경로의 id 는 인코딩, CSRF 헤더 없음', async () => {
    const calls = mockFetch(() => json(200, []));
    assert.deepEqual(await profileApi.unknowns('p/1'), []);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, '/api/profiles/p%2F1/unknowns');
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.headers['X-XSRF-TOKEN'], undefined);
  });

  test('detach: DELETE …/unknowns/{eventId}, 두 id 모두 인코딩, CSRF 헤더(쿠키 값 디코딩), 본문 없음', async () => {
    const calls = mockFetch(() => json(200, PROFILE));
    const result = await profileApi.detach('p/1', 'ev 1?');
    assert.equal(result.profileId, 'p/1');
    assert.equal(calls[0]?.url, '/api/profiles/p%2F1/unknowns/ev%201%3F');
    assert.equal(calls[0]?.method, 'DELETE');
    assert.equal(calls[0]?.headers['X-XSRF-TOKEN'], 'tok+value');
    assert.equal(calls[0]?.body, undefined);
  });

  test('pinSnapshot: PUT …/snapshot, 본문 {eventId}, JSON·CSRF 헤더', async () => {
    const calls = mockFetch(() => json(200, PROFILE));
    await profileApi.pinSnapshot('p/1', 'ev-9');
    assert.equal(calls[0]?.url, '/api/profiles/p%2F1/snapshot');
    assert.equal(calls[0]?.method, 'PUT');
    assert.equal(calls[0]?.body, JSON.stringify({ eventId: 'ev-9' }));
    assert.equal(calls[0]?.headers['Content-Type'], 'application/json');
    assert.equal(calls[0]?.headers['X-XSRF-TOKEN'], 'tok+value');
  });

  test('pinSnapshot + crop: 본문 {eventId, crop}, crop null 도 그대로 보낸다(기본 보기로)', async () => {
    const calls = mockFetch(() => json(200, PROFILE));
    const crop = { x: 0, y: 0.1, w: 1, h: 0.4 };
    await profileApi.pinSnapshot('p/1', 'ev-9', crop);
    assert.equal(calls[0]?.method, 'PUT');
    assert.equal(calls[0]?.body, JSON.stringify({ eventId: 'ev-9', crop }));
    await profileApi.pinSnapshot('p/1', 'ev-9', null);
    assert.equal(calls[1]?.body, JSON.stringify({ eventId: 'ev-9', crop: null }));
  });

  test('unpinSnapshot: DELETE …/snapshot, CSRF 헤더, 본문 없음', async () => {
    const calls = mockFetch(() => json(200, PROFILE));
    await profileApi.unpinSnapshot('p/1');
    assert.equal(calls[0]?.url, '/api/profiles/p%2F1/snapshot');
    assert.equal(calls[0]?.method, 'DELETE');
    assert.equal(calls[0]?.headers['X-XSRF-TOKEN'], 'tok+value');
    assert.equal(calls[0]?.body, undefined);
  });

  test('409 ProblemDetail → ApiError.type 으로 전달 (화면이 문구를 고르는 값)', async () => {
    mockFetch(() =>
      json(
        409,
        { type: 'urn:spatialcam:problem:last-candidate', title: 'Conflict', status: 409, detail: 'last candidate' },
        'application/problem+json',
      ),
    );
    let caught: unknown = null;
    try {
      await profileApi.detach('p/1', 'ev-1');
    } catch (err) {
      caught = err;
    }
    assert.ok(caught instanceof ApiError);
    assert.equal(caught.status, 409);
    assert.equal(caught.type, 'urn:spatialcam:problem:last-candidate');
    assert.equal(caught.detail, 'last candidate');
  });
});

describe('eventApi.get (서버 6bbeca4)', () => {
  test('GET /api/events/{eventId}, id 인코딩, CSRF 헤더 없음', async () => {
    const calls = mockFetch(() => json(200, { eventId: 'ev 1' }));
    const got = await eventApi.get('ev 1/2');
    assert.equal(got.eventId, 'ev 1');
    assert.equal(calls[0]?.url, '/api/events/ev%201%2F2');
    assert.equal(calls[0]?.method, 'GET');
    assert.equal(calls[0]?.headers['X-XSRF-TOKEN'], undefined);
  });
});
