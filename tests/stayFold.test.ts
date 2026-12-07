// 체류 카드 합치기 화면 규칙 (서버 1529794, 12-07 사용자 결정 — 한 체류의 "오래 머무름" + "자리 떠남" 을 ENDED 한 카드로).
// 실행: npm run test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import type { FeedEvent, SearchItem } from '../src/api/types.ts';
import { deleteConfirmText, removeEvents } from '../src/lib/eventDelete.ts';
import { formatShortDateTime } from '../src/lib/format.ts';
import {
  foldedCardFor,
  hideFolded,
  leavingDwell,
  loiteringLabel,
  mergeAfterPage,
  replaceEvent,
  stayStartLabel,
  stayStartOf,
} from '../src/lib/eventKinds.ts';

// 지역 시각으로 만든다 — 시험 기계의 시간대와 상관없이 "15:21" 이 나오게
const START = new Date(2026, 11, 7, 15, 21, 4).toISOString();
const END = new Date(2026, 11, 7, 15, 40, 0).toISOString();

function ev(eventId: string, extra: Partial<FeedEvent> = {}): FeedEvent {
  return {
    eventId,
    cameraId: 'cam-1',
    type: 'LOITERING',
    typeCode: 1,
    classId: 0,
    occurredAt: END,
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

const ended = (id: string, startId: string | null, extra: Partial<FeedEvent> = {}) =>
  ev(id, { phase: 'ENDED', dwellSec: 1136, stayStart: startId ? { eventId: startId, occurredAt: START } : null, ...extra });
const started = (id: string, extra: Partial<FeedEvent> = {}) => ev(id, { phase: 'STARTED', occurredAt: START, ...extra });

describe('stayStartOf — 자리 떠남에 접힌 체류 시작', () => {
  test('ENDED + stayStart → 그 값', () => {
    assert.deepEqual(stayStartOf(ended('e', 's')), { eventId: 's', occurredAt: START });
  });

  test('옛 서버(필드 없음)·null·빈 id·ENDED 가 아님 → null (지금처럼 두 장)', () => {
    assert.equal(stayStartOf(ev('e', { phase: 'ENDED' })), null);
    assert.equal(stayStartOf(ended('e', null)), null);
    assert.equal(stayStartOf(ev('e', { phase: 'ENDED', stayStart: { eventId: ' ', occurredAt: START } })), null);
    // STARTED·다른 종류에 잘못 실려 와도 쓰지 않는다
    assert.equal(stayStartOf(started('s', { stayStart: { eventId: 'x', occurredAt: START } })), null);
    assert.equal(stayStartOf(ev('f', { type: 'FALL', stayStart: { eventId: 'x', occurredAt: START } })), null);
  });
});

describe('종류 문구·머물기 시작 시각', () => {
  test('loiteringLabel: 접힌 떠남 / 떠남 / 시작·옛 서버 / 다른 종류', () => {
    assert.equal(loiteringLabel(ended('e', 's')), '오래 머물다 자리 떠남');
    assert.equal(loiteringLabel(ended('e', null)), '자리 떠남');
    assert.equal(loiteringLabel(started('s')), '오래 머무름');
    assert.equal(loiteringLabel(ev('old')), '오래 머무름');
    assert.equal(loiteringLabel(ev('f', { type: 'FALL' })), null);
  });

  test('stayStartLabel: 같은 날이면 "머물기 시작 HH:MM"', () => {
    assert.equal(stayStartLabel(ended('e', 's')), '머물기 시작 15:21');
    const morning = new Date(2026, 11, 7, 9, 5).toISOString();
    assert.equal(
      stayStartLabel(ended('e', null, { stayStart: { eventId: 's', occurredAt: morning } })),
      '머물기 시작 09:05',
    );
  });

  test('stayStartLabel: 자정을 넘긴 체류는 날짜까지', () => {
    const lateStart = new Date(2026, 11, 7, 23, 50).toISOString();
    const nextDay = new Date(2026, 11, 8, 0, 30).toISOString();
    const e = ended('e', null, { occurredAt: nextDay, stayStart: { eventId: 's', occurredAt: lateStart } });
    const label = stayStartLabel(e);
    assert.equal(label, `머물기 시작 ${formatShortDateTime(lateStart, new Date(nextDay))}`);
    assert.ok(label?.includes('7일'));
  });

  test('stayStartLabel: 접히지 않음·시각을 읽을 수 없음 → null (줄을 그리지 않는다)', () => {
    assert.equal(stayStartLabel(ended('e', null)), null);
    assert.equal(stayStartLabel(started('s')), null);
    assert.equal(stayStartLabel(ended('e', null, { stayStart: { eventId: 's', occurredAt: 'nope' } })), null);
  });
});

describe('hideFolded — 다른 카드의 stayStart 가 가리키는 체류 시작도 뺀다', () => {
  test('떠나기 전에 받은 STARTED 가 ENDED 와 한 목록에 남지 않는다', () => {
    const items = [ended('e', 's'), started('s'), ev('older', { type: 'FALL' })];
    assert.deepEqual(hideFolded(items).map((x) => x.eventId), ['e', 'older']);
  });

  test('재조회 병합(mergeAfterPage)으로 남은 옛 STARTED 도 빠진다', () => {
    const loaded = [started('s'), ev('old', { type: 'FALL', occurredAt: new Date(2026, 11, 7, 10, 0).toISOString() })];
    const page = [ended('e', 's')];
    const merged = mergeAfterPage(page, loaded);
    assert.ok(merged.some((x) => x.eventId === 's'), '병합만으로는 남는다');
    assert.deepEqual(hideFolded(merged).map((x) => x.eventId), ['e', 'old']);
  });

  test('ENDED 가 목록에 없으면(사람별 목록에서 ENDED 가 다른 사람 것 등) STARTED 는 보인다 — foldedInto 로는 숨기지 않는다', () => {
    const items = [started('s', { foldedInto: 'e' }), ev('older', { type: 'FALL' })];
    assert.deepEqual(hideFolded(items).map((x) => x.eventId), ['s', 'older']);
  });

  test('도착 접기(arrivedVia)와 같이 와도 둘 다 뺀다 — ENDED 가 STARTED 의 arrivedVia 를 물려받음', () => {
    const items = [
      ended('e', 's', { arrivedVia: { eventId: 't', occurredAt: START } }),
      started('s'),
      ev('t', { type: 'TRANSIT' }),
    ];
    assert.deepEqual(hideFolded(items).map((x) => x.eventId), ['e']);
  });

  test('옛 서버·FEED_FOLD_STAYS=false(stayStart 없음·null) → 두 장 그대로', () => {
    const items = [ev('e', { phase: 'ENDED' }), ended('e2', null), started('s')];
    assert.deepEqual(hideFolded(items).map((x) => x.eventId), ['e', 'e2', 's']);
  });

  test('자기 자신을 가리키는 이상한 값으로는 자기를 숨기지 않는다', () => {
    assert.deepEqual(hideFolded([ended('e', 'e')]).map((x) => x.eventId), ['e']);
  });
});

describe('foldedCardFor — 열어 둔 체류 시작이 접히면 대화상자를 떠남 카드로', () => {
  test('열어 둔 STARTED 가 빠지고 ENDED 의 stayStart 가 그것 → ENDED id', () => {
    assert.equal(foldedCardFor([ended('e', 's'), ev('x')], 's'), 'e');
  });

  test('아직 목록에 있거나·접힌 곳이 없거나·열린 것이 없으면 null', () => {
    assert.equal(foldedCardFor([ended('e', 's'), started('s')], 's'), null);
    assert.equal(foldedCardFor([ev('x')], 's'), null);
    assert.equal(foldedCardFor([ended('e', 's')], null), null);
    assert.equal(foldedCardFor([ended('e', 's')], 'e'), null);
  });
});

// 검색 결과의 체류 (서버 search_filters, 12-08): 대표가 ENDED + stayStart — 피드와 같은 EventCard·같은 규칙으로 그린다
describe('검색 결과의 접힌 자리 떠남 카드', () => {
  const asSearch = (e: FeedEvent): SearchItem => ({ ...e, score: 0.42, matchedBy: ['text'], episodeKey: 'cam-1:ep-7' });
  const feedCard = ended('e', 's', { arrivedVia: { eventId: 'v', occurredAt: START } });
  const searchCard = asSearch(feedCard);

  test('검색 항목도 피드 카드와 같은 문구 (종류·머물기 시작·머문 시간)', () => {
    assert.equal(loiteringLabel(searchCard), '오래 머물다 자리 떠남');
    assert.equal(loiteringLabel(searchCard), loiteringLabel(feedCard));
    assert.equal(stayStartLabel(searchCard), '머물기 시작 15:21');
    assert.equal(leavingDwell(searchCard), leavingDwell(feedCard));
    assert.deepEqual(stayStartOf(searchCard), { eventId: 's', occurredAt: START });
  });

  test('머무는 중(ENDED 없음 → 대표 STARTED)·스위치 off(stayStart 없음)는 지금 검색 카드 그대로', () => {
    assert.equal(loiteringLabel(asSearch(started('s'))), '오래 머무름');
    assert.equal(stayStartLabel(asSearch(started('s'))), null);
    assert.equal(loiteringLabel(asSearch(ended('e', null))), '자리 떠남');
  });

  test('검색 카드의 삭제 확인 문구는 피드 카드와 같다 (기존 문구 유지)', () => {
    assert.deepEqual(deleteConfirmText(searchCard), deleteConfirmText(feedCard));
    assert.deepEqual(deleteConfirmText(asSearch(ended('e', 's'))), {
      what: '이 이벤트의 영상·대표 사진·고친 설명이',
      notes: ['같은 체류의 ‘오래 머무름’·‘자리 떠남’ 카드도 함께 삭제됩니다.', '다른 이벤트와 함께 쓰는 영상은 그 이벤트에 남습니다.'],
    });
  });

  test('설명 고치기 응답(EventView)으로 바꿔도 접힘·검색 필드가 남고, 삭제 신호(ENDED·STARTED)로 카드가 빠진다', () => {
    const updated = ended('e', 's', { description: '고친 설명' });
    const [after] = replaceEvent([searchCard], updated);
    assert.equal(after?.description, '고친 설명');
    assert.equal(loiteringLabel(after!), '오래 머물다 자리 떠남');
    assert.equal(after?.episodeKey, 'cam-1:ep-7');
    assert.deepEqual(removeEvents([searchCard], ['e', 's']), []);
  });

  test('검색 화면은 같은 EventCard 로 그리고 따로 접지 않는다 (중복 구현 없음)', () => {
    const screen = readFileSync(new URL('../src/screens/SearchScreen.tsx', import.meta.url), 'utf8');
    assert.ok(/import \{ EventCard \} from '\.\.\/components\/EventCard'/.test(screen));
    assert.ok(/<EventCard\b/.test(screen));
    assert.ok(/<EventDeleteDialog\b/.test(screen));
    // 접힘 판단은 EventCard·eventKinds 몫 — 검색 결과에는 hideFolded 를 쓰지 않는다(서버가 이미 하나로 접어 보냄)
    assert.ok(!/hideFolded|stayStart/.test(screen));
  });
});
