// 이벤트 카드 "함께:" 줄 순수 함수 테스트. 실행: npm run test (node:test + Node 내장 TS type stripping, Node 22.18 이상)
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Companion, FeedEvent } from '../src/api/types.ts';
import { companionsLabel, companionsLine } from '../src/lib/eventKinds.ts';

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
