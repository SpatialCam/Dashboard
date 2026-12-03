// 등록된 사람 상세 경로(#/profiles/<id>)·사람별 목록 합치기 순수 함수 테스트. 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { FeedEvent } from '../src/api/types.ts';
import { eventTime, mergeEvents } from '../src/lib/eventKinds.ts';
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

  test('읽을 수 없는 시각은 맨 뒤', () => {
    assert.equal(eventTime(ev('x', 'not-a-date')), 0);
    const merged = mergeEvents([ev('x', 'not-a-date')], [ev('y', '2026-12-03T04:00:00Z')]);
    assert.deepEqual(
      merged.map((e) => e.eventId),
      ['y', 'x'],
    );
  });
});
