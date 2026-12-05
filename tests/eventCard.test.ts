// 이벤트 카드 "함께:" 줄 순수 함수 테스트. 실행: npm run test (node:test + Node 내장 TS type stripping, Node 22.18 이상)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import type { Companion, FeedEvent, SearchItem } from '../src/api/types.ts';
import {
  cardMedia,
  cardThumb,
  companionsLabel,
  companionsLine,
  isTaggable,
  removeEvent,
  replaceEvent,
  tagUnchanged,
} from '../src/lib/eventKinds.ts';

type LineInput = Pick<FeedEvent, 'type' | 'description' | 'companions'>;

const DAD: Companion = { classId: 0, localId: 'unknown-1', profileId: 'p-dad', personName: '아빠' };
const STRANGER: Companion = { classId: 0, localId: 'unknown-2', profileId: null, personName: null };
const UNRESOLVED: Companion = { classId: 0, localId: null, profileId: null, personName: null };
const DOG: Companion = { classId: 16, localId: null, profileId: null, personName: null };

function ev(type: string, description: string | null, companions: Companion[]): LineInput {
  return { type, description, companions };
}

describe('companionsLabel', () => {
  test('등록 이름은 하나씩, 이름 모르는 사람(미등록·미해석)은 한 묶음, 동물은 종류별 — 서버 순서 유지', () => {
    assert.equal(companionsLabel({ companions: [DAD, STRANGER, UNRESOLVED, DOG] }), '아빠, 미등록 사람 2명, 강아지');
  });

  test('동반 없음 → null', () => {
    assert.equal(companionsLabel({ companions: [] }), null);
  });
});

describe('companionsLine (사용자 결정 B)', () => {
  const sentence = '엄마가 소파 위에서 한자리에 머물렀다. 아빠, 강아지와 함께 있었다.';

  test('렌더러 문장이 있으면 숨김 — LOITERING·FALL·TRANSIT', () => {
    for (const type of ['LOITERING', 'FALL', 'TRANSIT']) {
      assert.equal(companionsLine(ev(type, sentence, [DAD, DOG])), null, type);
    }
  });

  test('description null(렌더 실패) → 지금처럼 보여 줌', () => {
    assert.equal(companionsLine(ev('FALL', null, [DAD, DOG])), '아빠, 강아지');
  });

  test('빈 문자열·공백만인 description 은 문장 없음으로 본다', () => {
    assert.equal(companionsLine(ev('LOITERING', '', [DAD])), '아빠');
    assert.equal(companionsLine(ev('LOITERING', '  ', [DAD])), '아빠');
  });

  test('UNKNOWN_DETECTED 고정 문구는 동반을 담지 않으므로 보여 줌', () => {
    assert.equal(companionsLine(ev('UNKNOWN_DETECTED', '등록되지 않은 사람이 감지되었다.', [DAD])), '아빠');
  });

  test('그 밖의 종류(UNRECOGNIZED)는 description 이 와도 보여 줌', () => {
    assert.equal(companionsLine(ev('UNRECOGNIZED', '무언가', [STRANGER])), '미등록 사람');
  });

  test('동반 없음 → 문장 유무와 무관하게 null', () => {
    assert.equal(companionsLine(ev('FALL', null, [])), null);
    assert.equal(companionsLine(ev('FALL', sentence, [])), null);
    assert.equal(companionsLine(ev('UNKNOWN_DETECTED', '등록되지 않은 사람이 감지되었다.', [])), null);
  });
});

describe('설명 고치기 (서버 6-3 D)', () => {
  test('고칠 수 있는 종류 = 서버 TAGGABLE (오래 머무름·넘어짐·이동)', () => {
    assert.equal(isTaggable('LOITERING'), true);
    assert.equal(isTaggable('FALL'), true);
    assert.equal(isTaggable('TRANSIT'), true);
    assert.equal(isTaggable('UNKNOWN_DETECTED'), false);
    assert.equal(isTaggable('UNRECOGNIZED'), false);
  });

  test('바뀐 게 없으면(앞뒤 공백만 다름) 요청하지 않는다', () => {
    assert.equal(tagUnchanged('거실에서 넘어졌다.', '거실에서 넘어졌다.'), true);
    assert.equal(tagUnchanged('  거실에서 넘어졌다.\n', '거실에서 넘어졌다.'), true);
    assert.equal(tagUnchanged('거실에서 넘어졌다', '거실에서 넘어졌다.'), false);
  });

  test('설명이 없던(null) 이벤트: 빈칸이면 그대로, 글을 쓰면 바뀜', () => {
    assert.equal(tagUnchanged('', null), true);
    assert.equal(tagUnchanged('   ', null), true);
    assert.equal(tagUnchanged('엄마가 소파에 앉아 있었다.', null), false);
  });
});

describe('설명 수정 응답으로 목록 갱신', () => {
  function feedEvent(eventId: string, description: string | null): FeedEvent {
    return {
      eventId,
      cameraId: 'cam-1',
      type: 'FALL',
      typeCode: 2,
      classId: 0,
      occurredAt: '2026-12-02T10:00:00+09:00',
      description,
      localId: null,
      personName: null,
      clip: null,
      snapshotUrl: null,
      unread: false,
      companions: [],
    };
  }
  function searchItem(eventId: string, description: string, score: number): SearchItem {
    return { ...feedEvent(eventId, description), score, matchedBy: ['text'], episodeKey: `ep-${eventId}` };
  }

  test('검색 결과: 이벤트 필드만 덮고 score·matchedBy·episodeKey·순서는 그대로', () => {
    const items = [searchItem('a', '옛 문장 A', 0.9), searchItem('b', '옛 문장 B', 0.8)];
    const out = replaceEvent(items, feedEvent('b', '새 문장'));
    assert.deepEqual(
      out.map((x) => [x.eventId, x.description, x.score, x.matchedBy, x.episodeKey]),
      [
        ['a', '옛 문장 A', 0.9, ['text'], 'ep-a'],
        ['b', '새 문장', 0.8, ['text'], 'ep-b'],
      ],
    );
    assert.equal(out[0], items[0]); // 다른 항목은 같은 객체(다시 그리지 않게)
  });

  test('없는 id 면 그대로, 404 는 그 항목만 뺀다', () => {
    const items = [feedEvent('a', 'A'), feedEvent('b', 'B')];
    assert.deepEqual(replaceEvent(items, feedEvent('z', 'Z')), items);
    assert.deepEqual(removeEvent(items, 'a').map((x) => x.eventId), ['b']);
    assert.deepEqual(removeEvent(items, 'z').map((x) => x.eventId), ['a', 'b']);
  });
});

describe('cardThumb — 그리드 카드 썸네일 (D2)', () => {
  const clip = (keyframeUrl: string | null) => ({
    url: 'https://x/clip.mp4',
    contentType: 'video/mp4',
    startTime: '2026-12-04T01:00:00Z',
    eventTime: '2026-12-04T01:00:03Z',
    keyframeUrl,
  });

  test('영상이 있으면 대표 프레임을 16:9 로 자른다', () => {
    assert.deepEqual(cardThumb({ type: 'FALL', clip: clip('https://x/k.jpg'), snapshotUrl: null }), {
      url: 'https://x/k.jpg',
      fit: 'cover',
      emptyLabel: '미리보기 없음',
    });
    assert.equal(cardThumb({ type: 'TRANSIT', clip: clip(null), snapshotUrl: null }).url, null);
  });

  test('처음 보는 사람 사진은 영상 카드와 같은 16:9 칸에 위쪽 맞춤(머리 쪽), 없으면 "사진 도착 전"', () => {
    assert.deepEqual(cardThumb({ type: 'UNKNOWN_DETECTED', clip: null, snapshotUrl: 'https://x/s.jpg' }), {
      url: 'https://x/s.jpg',
      fit: 'top',
      emptyLabel: '사진 도착 전',
    });
    assert.equal(cardThumb({ type: 'UNKNOWN_DETECTED', clip: null, snapshotUrl: null }).emptyLabel, '사진 도착 전');
  });

  test('영상 종류인데 클립이 아직 없으면 "영상 도착 전"', () => {
    assert.deepEqual(cardThumb({ type: 'LOITERING', clip: null, snapshotUrl: null }), {
      url: null,
      fit: 'cover',
      emptyLabel: '영상 도착 전',
    });
    assert.equal(cardThumb({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: null }).emptyLabel, '영상 도착 전');
  });

  const HLS = '/api/events/cam-1-1-2/hls/index.m3u8';
  const endedRec = { hls: HLS, live: false, inSec: 3.568, outSec: 34.301 };
  const liveRec = { hls: HLS, live: true, inSec: 3.568, outSec: null };

  test('클립이 없어도 체류 녹화가 있으면 "영상 도착 전" 이 아니다 (조각 녹화가 덮은 자리 떠남, 12-05)', () => {
    assert.deepEqual(cardThumb({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: endedRec }), {
      url: null,
      fit: 'cover',
      emptyLabel: '미리보기 없음',
    });
    assert.equal(cardThumb({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: liveRec }).emptyLabel, '실시간 영상');
  });

  test('녹화에 대표 사진(recording.posterUrl — 같은 체류 STARTED 의 서명 링크)이 있으면 그 사진, 없거나 빈 값이면 자리 표시', () => {
    const withKey = { ...endedRec, posterUrl: 'https://x/started-k.jpg?X-Amz-Expires=600' };
    assert.deepEqual(cardThumb({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: withKey }), {
      url: 'https://x/started-k.jpg?X-Amz-Expires=600',
      fit: 'cover',
      emptyLabel: '미리보기 없음',
    });
    // 진행 중인 체류(STARTED 카드)도 같은 값, 자리 표시 문구만 다르다
    assert.deepEqual(cardThumb({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: { ...liveRec, posterUrl: 'https://x/p.jpg' } }), {
      url: 'https://x/p.jpg',
      fit: 'cover',
      emptyLabel: '실시간 영상',
    });
    for (const posterUrl of [null, '', '  ']) {
      assert.equal(cardThumb({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: { ...endedRec, posterUrl } }).url, null);
    }
    // 취소된 이름(keyframeUrl)은 읽지 않는다
    assert.equal(
      cardThumb({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: { ...endedRec, keyframeUrl: 'https://x/old.jpg' } as never }).url,
      null,
    );
    // 클립의 대표 프레임이 먼저, 쓸 수 없는 녹화의 사진은 쓰지 않는다
    assert.equal(
      cardThumb({ type: 'LOITERING', clip: clip('https://x/k.jpg'), snapshotUrl: null, recording: withKey }).url,
      'https://x/k.jpg',
    );
    const bad = { hls: '//evil.example/index.m3u8', live: false, inSec: 0, outSec: 10, posterUrl: 'https://x/z.jpg' };
    assert.equal(cardThumb({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: bad }).url, null);
  });

  test('클립이 있으면 녹화가 있어도 클립의 대표 프레임', () => {
    assert.equal(
      cardThumb({ type: 'LOITERING', clip: clip('https://x/k.jpg'), snapshotUrl: null, recording: endedRec }).url,
      'https://x/k.jpg',
    );
  });

  test('쓸 수 없는 recording 값은 없는 것으로 본다', () => {
    const bad = { hls: 'https://evil.example/index.m3u8', live: false, inSec: 0, outSec: 10 };
    assert.equal(cardThumb({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: bad }).emptyLabel, '영상 도착 전');
    assert.equal(cardMedia({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: bad }), null);
  });

  test('배지: 클립 또는 끝난 녹화 → 영상, 진행 중 녹화 → 실시간(클립이 있어도), 사진은 도착했을 때만', () => {
    assert.equal(cardMedia({ type: 'FALL', clip: clip(null), snapshotUrl: null }), 'video');
    assert.equal(cardMedia({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: endedRec }), 'video');
    assert.equal(cardMedia({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: liveRec }), 'live');
    assert.equal(cardMedia({ type: 'LOITERING', clip: clip('https://x/k.jpg'), snapshotUrl: null, recording: liveRec }), 'live');
    assert.equal(cardMedia({ type: 'LOITERING', clip: null, snapshotUrl: null, recording: null }), null);
    assert.equal(cardMedia({ type: 'LOITERING', clip: null, snapshotUrl: null }), null);
    assert.equal(cardMedia({ type: 'UNKNOWN_DETECTED', clip: null, snapshotUrl: 'https://x/s.jpg' }), 'photo');
    assert.equal(cardMedia({ type: 'UNKNOWN_DETECTED', clip: null, snapshotUrl: null }), null);
  });

  test('카드는 배지를 cardMedia 로 고른다 (clip 만 보지 않음)', () => {
    const card = readFileSync(new URL('../src/components/EventCard.tsx', import.meta.url), 'utf8');
    assert.ok(card.includes('const media = cardMedia(e);'));
    assert.ok(card.includes("{media === 'live' ? '실시간' : '영상'}"));
  });
});
