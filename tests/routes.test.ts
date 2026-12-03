// 등록된 사람 상세 경로(#/profiles/<id>)·사람별 목록 합치기 순수 함수 테스트. 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { FeedEvent } from '../src/api/types.ts';
import { eventTime, mergeAfterPage, mergeEvents, nextPageCursor, setCursor } from '../src/lib/eventKinds.ts';
import { MAX_PROFILE_ID_LENGTH, parseProfileRoute, profileRoute } from '../src/lib/routes.ts';

describe('parseProfileRoute / profileRoute', () => {
  test('보통 id 는 그대로 왕복', () => {
    assert.equal(profileRoute('4f1c2a9e-0000-4000-8000-000000000001'), 'profiles/4f1c2a9e-0000-4000-8000-000000000001');
    assert.equal(parseProfileRoute('profiles/4f1c2a9e-0000-4000-8000-000000000001'), '4f1c2a9e-0000-4000-8000-000000000001');
  });

  test('특수문자 id 는 인코딩해 왕복 (/·?·#·공백·한글)', () => {
    for (const id of ['a/b', 'a?b', 'a#b', 'a b', '아빠']) {
      const route = profileRoute(id);
      assert.equal(route.slice('profiles/'.length).includes('/'), false);
      assert.equal(parseProfileRoute(route), id);
    }
  });

  test('목록·다른 화면은 null', () => {
    for (const route of ['profiles', 'profiles/', 'candidates', 'events', '', 'profilesX/1', 'x/profiles/1']) {
      assert.equal(parseProfileRoute(route), null, route);
    }
  });

  test('서버가 400 으로 거절할 값·하위 경로·깨진 인코딩은 null', () => {
    assert.equal(parseProfileRoute('profiles/%20%20'), null); // 공백만
    assert.equal(parseProfileRoute('profiles/a/b'), null);
    assert.equal(parseProfileRoute('profiles/%E0%A4%A'), null); // 깨진 퍼센트 인코딩
    assert.equal(parseProfileRoute(`profiles/${'a'.repeat(MAX_PROFILE_ID_LENGTH)}`), 'a'.repeat(MAX_PROFILE_ID_LENGTH));
    assert.equal(parseProfileRoute(`profiles/${'a'.repeat(MAX_PROFILE_ID_LENGTH + 1)}`), null);
  });
});

function ev(eventId: string, occurredAt: string, description: string | null = null): FeedEvent {
  return {
    eventId,
    cameraId: 'cam-1',
    type: 'LOITERING',
    typeCode: 2,
    classId: 0,
    occurredAt,
    description,
    localId: 'unknown-1',
    personName: '아빠',
    clip: null,
    snapshotUrl: null,
    unread: false,
    companions: [],
  };
}

describe('mergeEvents', () => {
  test('중복 id 는 앞(새로 받은) 목록 것을 쓰고 최신순으로 정렬', () => {
    const fresh = [ev('b', '2026-12-03T05:00:00Z', '새 문장')];
    const older = [ev('a', '2026-12-03T06:00:00Z'), ev('b', '2026-12-03T05:00:00Z', '옛 문장'), ev('c', '2026-12-03T04:00:00Z')];
    const merged = mergeEvents(fresh, older);
    assert.deepEqual(
      merged.map((e) => e.eventId),
      ['a', 'b', 'c'],
    );
    assert.equal(merged.find((e) => e.eventId === 'b')?.description, '새 문장');
  });

  test('같은 밀리초끼리는 넘긴 순서(서버 순서)를 그대로 둔다 — event_id 를 화면에서 다시 비교하지 않음', () => {
    const t = '2026-12-04T01:00:00.123Z';
    const page = [ev('z', t), ev('B', t)];
    const more = [ev('a', t), ev('y', '2026-12-04T00:59:59Z')];
    assert.deepEqual(
      mergeEvents(page, more).map((e) => e.eventId),
      ['z', 'B', 'a', 'y'],
    );
  });

  test('읽을 수 없는 시각은 맨 뒤', () => {
    assert.equal(eventTime(ev('x', 'not-a-date')), 0);
    const merged = mergeEvents([ev('x', 'not-a-date')], [ev('y', '2026-12-03T04:00:00Z')]);
    assert.deepEqual(
      merged.map((e) => e.eventId),
      ['y', 'x'],
    );
  });
});

describe('복합 cursor (서버 7f42860: before + beforeId)', () => {
  const t = '2026-12-04T01:00:00.123Z';

  test('nextPageCursor = 마지막 항목의 (occurredAt, eventId), 빈 목록·빈 값은 null', () => {
    assert.deepEqual(nextPageCursor([ev('n', '2026-12-04T02:00:00Z'), ev('m', t)]), { before: t, beforeId: 'm' });
    assert.equal(nextPageCursor([]), null);
    assert.equal(nextPageCursor([ev('', t)]), null);
    assert.equal(nextPageCursor([ev('x', '')]), null);
  });

  test('mergeAfterPage — 페이지 마지막과 같은 밀리초인 받은 항목도 남긴다 (전에는 빠짐)', () => {
    // 서버 순서: n, p1, p2(t) | a(t), b(t), o — 재조회 페이지가 p2 에서 끝남
    const page = [ev('n', '2026-12-04T02:00:00Z'), ev('p1', t), ev('p2', t)];
    const loaded = [ev('n', '2026-12-04T02:00:00Z'), ev('p1', t), ev('p2', t), ev('a', t), ev('b', t), ev('o', '2026-12-04T00:00:00Z')];
    assert.deepEqual(
      mergeAfterPage(page, loaded).map((e) => e.eventId),
      ['n', 'p1', 'p2', 'a', 'b', 'o'],
    );
  });

  test('mergeAfterPage — 페이지보다 새로운 옛 항목(지워짐 등)은 다시 붙이지 않는다', () => {
    const page = [ev('p1', t)];
    const loaded = [ev('gone', '2026-12-04T03:00:00Z'), ev('p1', t), ev('o', '2026-12-04T00:00:00Z')];
    assert.deepEqual(
      mergeAfterPage(page, loaded).map((e) => e.eventId),
      ['p1', 'o'],
    );
  });
});

describe('setCursor — before·beforeId 는 둘 다 있거나 둘 다 없음 (서버: beforeId 만·빈 값은 400)', () => {
  const keys = (cursor: Parameters<typeof setCursor>[1]) => {
    const q = new URLSearchParams({ limit: '50' });
    setCursor(q, cursor);
    return [q.get('before'), q.get('beforeId')];
  };

  test('둘 다 있으면 둘 다 싣는다(값은 그대로)', () => {
    assert.deepEqual(keys({ before: '2026-12-04T01:00:00.123Z', beforeId: 'ev-1' }), ['2026-12-04T01:00:00.123Z', 'ev-1']);
  });

  test('cursor 없음·한쪽 빈 값·공백만 있으면 둘 다 뺀다', () => {
    for (const cursor of [
      null,
      { before: '2026-12-04T01:00:00Z', beforeId: '' },
      { before: '2026-12-04T01:00:00Z', beforeId: '   ' },
      { before: '', beforeId: 'ev-1' },
      { before: ' \t', beforeId: 'ev-1' },
    ]) {
      assert.deepEqual(keys(cursor), [null, null], JSON.stringify(cursor));
    }
  });

  test('nextPageCursor 도 공백만 있는 id 는 null', () => {
    assert.equal(nextPageCursor([ev('  ', '2026-12-04T01:00:00Z')]), null);
  });
});
