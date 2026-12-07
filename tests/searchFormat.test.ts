// 검색 화면 순수 함수 테스트. 실행: npm run test (node:test + Node 내장 TS type stripping, Node 22.18 이상)
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  codePointLength,
  describeInterpreted,
  hoursLabel,
  josaEuro,
  periodLabel,
  placeLabel,
  placesLabel,
  queryProblem,
  subjectsLabel,
  textLength,
  textProblem,
  typesLabel,
} from '../src/lib/searchFormat.ts';
import type { SearchInterpreted, SearchPlace } from '../src/api/types.ts';

/** 기준 시각: 2026-11-30 15:00 KST */
const NOW = Date.parse('2026-11-30T15:00:00+09:00');

describe('queryProblem / codePointLength', () => {
  test('빈 질의: 공백·NBSP·전각 공백만', () => {
    assert.equal(queryProblem(''), 'empty');
    assert.equal(queryProblem('   '), 'empty');
    assert.equal(queryProblem(' 　\t'), 'empty');
    assert.equal(queryProblem(' 어제 '), null);
  });

  test('길이는 code point 기준 — 이모지 200개는 통과, 201개는 초과', () => {
    const emoji = '😀';
    assert.equal(codePointLength(emoji), 1);
    assert.equal(emoji.length, 2); // UTF-16 으로는 2 (HTML maxLength 를 쓰지 않는 이유)
    assert.equal(queryProblem(emoji.repeat(200)), null);
    assert.equal(queryProblem(emoji.repeat(201)), 'tooLong');
    assert.equal(queryProblem('가'.repeat(200)), null);
    assert.equal(queryProblem('가'.repeat(201)), 'tooLong');
  });
});

describe('textProblem (직접 고친 설명 — 상한 200 code point)', () => {
  test('빈 문장: 빈칸·공백만', () => {
    assert.equal(textProblem('', 200), 'empty');
    assert.equal(textProblem(' 　\n\t', 200), 'empty');
  });

  test('경계: 200 통과, 201 초과', () => {
    assert.equal(textProblem('가'.repeat(200), 200), null);
    assert.equal(textProblem('가'.repeat(201), 200), 'tooLong');
  });

  test('이모지는 1자로 센다 (UTF-16 400 단위도 200자)', () => {
    assert.equal(textProblem('😀'.repeat(200), 200), null);
    assert.equal(textProblem('😀'.repeat(201), 200), 'tooLong');
  });

  test('앞뒤 공백은 세지 않는다 — 199자 + 공백은 통과, 가운데 공백은 센다', () => {
    assert.equal(textProblem(`  ${'가'.repeat(199)}   `, 200), null);
    assert.equal(textProblem(` ${'가'.repeat(200)}\n`, 200), null);
    assert.equal(textProblem(`${'가'.repeat(100)} ${'가'.repeat(100)}`, 200), 'tooLong');
  });

  test('NFC 로 센다 — 조합형(NFD) 한글 200자 붙여넣기도 200자 (검토 S2)', () => {
    const nfd = '가'.repeat(200).normalize('NFD');
    assert.equal(codePointLength(nfd), 400); // 정규화 없이 세면 "400/200"
    assert.equal(textLength(nfd), 200);
    assert.equal(textProblem(nfd, 200), null);
    assert.equal(textProblem(`${nfd}가`, 200), 'tooLong');
    assert.equal(queryProblem(nfd), null);
  });

  test('상한은 인자로 — queryProblem 은 같은 규칙에 검색 상한', () => {
    assert.equal(textProblem('가나다', 2), 'tooLong');
    assert.equal(queryProblem(`${'가'.repeat(200)} `), null);
  });
});

describe('hoursLabel', () => {
  test('연속 구간, 끝은 마지막 시 + 1', () => {
    assert.equal(hoursLabel([18, 19, 20, 21]), '18–22시');
  });
  test('23 이 끝이면 24시', () => {
    assert.equal(hoursLabel([20, 21, 22, 23]), '20–24시');
  });
  test('떨어진 구간', () => {
    assert.equal(hoursLabel([1, 2, 13, 14]), '1–3시, 13–15시');
  });
  test('정렬·중복·범위 밖 값 정리', () => {
    assert.equal(hoursLabel([21, 19, 20, 20, 24, -1]), '19–22시');
  });
  test('없음', () => {
    assert.equal(hoursLabel(null), null);
    assert.equal(hoursLabel([]), null);
  });
  test('자정을 넘는 시간대 (날짜 없는 "밤 12시" = [0, 23]) → 23–1시', () => {
    assert.equal(hoursLabel([0, 23]), '23–1시');
  });
  test('자정을 넘는 시간대 ("밤이나 새벽" = [0..5, 20..23]) → 20–6시', () => {
    assert.equal(hoursLabel([0, 1, 2, 3, 4, 5, 20, 21, 22, 23]), '20–6시');
  });
  test('자정을 넘는 구간 + 떨어진 구간 → 자정 구간은 맨 뒤', () => {
    assert.equal(hoursLabel([0, 1, 12, 13, 23]), '12–14시, 23–2시');
  });
  test('24시간 전부면 잇지 않는다', () => {
    assert.equal(hoursLabel(Array.from({ length: 24 }, (_, h) => h)), '0–24시');
  });
});

describe('periodLabel', () => {
  test('하루 (어제)', () => {
    assert.equal(periodLabel('2026-11-29T00:00:00+09:00', '2026-11-30T00:00:00+09:00', NOW), '11월 29일(어제)');
  });
  test('하루 (오늘)', () => {
    assert.equal(periodLabel('2026-11-30T00:00:00+09:00', '2026-12-01T00:00:00+09:00', NOW), '11월 30일(오늘)');
  });
  test('여러 날 — 끝은 제외 경계라 하루 앞 날짜', () => {
    assert.equal(periodLabel('2026-11-23T00:00:00+09:00', '2026-11-30T00:00:00+09:00', NOW), '11월 23일 ~ 11월 29일');
  });
  test('하루 + 시각 하나 — 같은 날 창', () => {
    assert.equal(periodLabel('2026-11-29T14:00:00+09:00', '2026-11-29T16:00:00+09:00', NOW), '11월 29일(어제) 14:00 ~ 16:00');
  });
  test('자정을 넘는 창 (어제 밤 12시 → 23:00 ~ 다음날 01:00)', () => {
    assert.equal(
      periodLabel('2026-11-29T23:00:00+09:00', '2026-11-30T01:00:00+09:00', NOW),
      '11월 29일(어제) 23:00 ~ 11월 30일 01:00',
    );
  });
  test('0시 (전날 23시부터)', () => {
    assert.equal(
      periodLabel('2026-11-28T23:00:00+09:00', '2026-11-29T01:00:00+09:00', NOW),
      '11월 28일 23:00 ~ 11월 29일 01:00',
    );
  });
  test('끝이 자정이면 24:00', () => {
    assert.equal(periodLabel('2026-11-29T23:00:00+09:00', '2026-11-30T00:00:00+09:00', NOW), '11월 29일(어제) 23:00 ~ 24:00');
  });
  test('UTC 로 와도 KST 로 해석 (2026-11-28T15:00Z = 11/29 00:00 KST)', () => {
    assert.equal(periodLabel('2026-11-28T15:00:00Z', '2026-11-29T15:00:00Z', NOW), '11월 29일(어제)');
  });
  test('작년이면 연도 표시', () => {
    assert.equal(periodLabel('2025-12-31T00:00:00+09:00', '2026-01-01T00:00:00+09:00', NOW), '2025년 12월 31일');
  });
  test('날짜 조건 없음', () => {
    assert.equal(periodLabel(null, null, NOW), null);
  });
  test('시작만 있음 → "이후"', () => {
    assert.equal(periodLabel('2026-11-29T00:00:00+09:00', null, NOW), '11월 29일 이후');
  });
  test('끝만 있음 → "까지" (끝은 제외 경계라 그 전날)', () => {
    assert.equal(periodLabel(null, '2026-11-30T00:00:00+09:00', NOW), '11월 29일까지');
  });
  test('"최근" (기준 −7일, 자정 경계 아님) → 시각까지', () => {
    assert.equal(
      periodLabel('2026-11-23T15:00:00+09:00', '2026-11-30T15:00:00+09:00', NOW),
      '11월 23일 15:00 ~ 11월 30일 15:00',
    );
  });
  test('잘못된 ISO 는 없는 것으로 본다', () => {
    assert.equal(periodLabel('not-a-date', 'also-bad', NOW), null);
    assert.equal(periodLabel('2026-11-29T00:00:00+09:00', 'bad', NOW), '11월 29일 이후');
  });
});

describe('josaEuro', () => {
  test('받침 있음 → 으로, 없음 → 로, ㄹ 받침 → 로', () => {
    assert.equal(josaEuro('넘어진 사람'), '으로');
    assert.equal(josaEuro('강아지'), '로');
    assert.equal(josaEuro('거실'), '로');
  });
  test('한글로 끝나지 않으면 (으)로', () => {
    assert.equal(josaEuro('TV'), '(으)로');
    assert.equal(josaEuro(''), '(으)로');
  });
});

describe('describeInterpreted', () => {
  test('어제 저녁 넘어진 사람', () => {
    const parts = describeInterpreted(
      {
        from: '2026-11-29T00:00:00+09:00',
        to: '2026-11-30T00:00:00+09:00',
        hours: [18, 19, 20, 21],
        people: [],
        text: '넘어진 사람',
      },
      NOW,
    );
    assert.deepEqual(parts, ['11월 29일(어제)', '18–22시', '‘넘어진 사람’으로 검색']);
  });
  test('필터만 질의 (오늘) → 최근 이벤트', () => {
    const parts = describeInterpreted(
      { from: '2026-11-30T00:00:00+09:00', to: '2026-12-01T00:00:00+09:00', hours: null, people: [], text: '' },
      NOW,
    );
    assert.deepEqual(parts, ['11월 30일(오늘)', '최근 이벤트에서 찾음']);
  });
  test('의미 문장만', () => {
    assert.deepEqual(
      describeInterpreted({ from: null, to: null, hours: null, people: [], text: '강아지랑 있던 사람' }, NOW),
      ['‘강아지랑 있던 사람’으로 검색'],
    );
  });
  test('사람 조건 (6-3 이후)', () => {
    assert.deepEqual(
      describeInterpreted({ from: null, to: null, hours: null, people: ['엄마'], text: '' }, NOW),
      ['엄마', '최근 이벤트에서 찾음'],
    );
  });
  test('날짜 없는 "밤 12시 넘어진 사람" → 23–1시', () => {
    assert.deepEqual(
      describeInterpreted({ from: null, to: null, hours: [0, 23], people: [], text: '넘어진 사람' }, NOW),
      ['23–1시', '‘넘어진 사람’으로 검색'],
    );
  });
  test('문장부호만 남은 text ("?" — 서버는 그대로 돌려줌) → 의미 문장 표시 생략', () => {
    assert.deepEqual(describeInterpreted({ from: null, to: null, hours: null, people: [], text: '?' }, NOW), []);
    assert.deepEqual(describeInterpreted({ from: null, to: null, hours: null, people: [], text: ' ...!? ' }, NOW), []);
  });
  test('문장부호만 + 날짜 조건 → 필터만 질의처럼', () => {
    assert.deepEqual(
      describeInterpreted(
        { from: '2026-11-29T00:00:00+09:00', to: '2026-11-30T00:00:00+09:00', hours: null, people: [], text: '?' },
        NOW,
      ),
      ['11월 29일(어제)', '최근 이벤트에서 찾음'],
    );
  });
  test('숫자만 있어도 의미 문장으로 본다', () => {
    assert.deepEqual(
      describeInterpreted({ from: null, to: null, hours: null, people: [], text: '3번' }, NOW),
      ['‘3번’으로 검색'],
    );
  });
  test('조건 없음 ("?") → 빈 배열', () => {
    assert.deepEqual(describeInterpreted({ from: null, to: null, hours: null, people: [], text: '' }, NOW), []);
  });
});

// 검색 조건 필터 (서버 search_filters, 12-08): interpreted.types·subjects·places
const SOFA_ON: SearchPlace = { classId: 57, name: '소파', relation: 'ON' };
const TV_FRONT: SearchPlace = { classId: 62, name: 'TV', relation: 'IN_FRONT' };
const TABLE_ANY: SearchPlace = { classId: 60, name: '식탁', relation: null };
const BASE: SearchInterpreted = { from: null, to: null, hours: null, people: [], text: '' };

describe('검색 조건 필터 문구 (종류·대상·위치)', () => {
  test('종류: 카드와 같은 한국어 이름, 여러 개는 "또는"', () => {
    assert.equal(typesLabel(['FALL']), '넘어짐');
    assert.equal(typesLabel(['LOITERING']), '오래 머무름');
    assert.equal(typesLabel(['TRANSIT', 'UNKNOWN_DETECTED']), '이동 또는 처음 보는 사람');
  });

  test('대상: 사람·고양이·강아지', () => {
    assert.equal(subjectsLabel(['person']), '사람');
    assert.equal(subjectsLabel(['cat', 'dog']), '고양이 또는 강아지');
  });

  test('위치: "소파 위" · "TV 앞" · 관계 무관이면 이름만', () => {
    assert.equal(placeLabel(SOFA_ON), '소파 위');
    assert.equal(placeLabel(TV_FRONT), 'TV 앞');
    assert.equal(placeLabel(TABLE_ANY), '식탁');
    assert.equal(placesLabel([SOFA_ON, TV_FRONT]), '소파 위 또는 TV 앞');
  });

  test('모르는 값·빈 이름·중복은 생략, 남는 게 없으면 null', () => {
    assert.equal(typesLabel(['FALL', 'SOMETHING_NEW', 'FALL']), '넘어짐');
    assert.equal(typesLabel(['SOMETHING_NEW']), null);
    assert.equal(subjectsLabel(['bird']), null);
    assert.equal(placeLabel({ name: '  ', relation: 'ON' }), null);
    assert.equal(placesLabel([{ classId: 57, name: '', relation: 'ON' }]), null);
    assert.equal(typesLabel([]), null);
  });

  test('describeInterpreted: 사람 뒤·의미 문장 앞에 종류 · 대상 · 위치 순서', () => {
    assert.deepEqual(
      describeInterpreted(
        {
          ...BASE,
          from: '2026-11-29T00:00:00+09:00',
          to: '2026-11-30T00:00:00+09:00',
          people: ['엄마'],
          text: '모르는 사람',
          types: ['FALL'],
          subjects: ['person'],
          places: [SOFA_ON],
        },
        NOW,
      ),
      ['11월 29일(어제)', '엄마', '넘어짐', '사람', '소파 위', '‘모르는 사람’으로 검색'],
    );
  });

  test('조건만 있고 의미 문장이 비면 "최근 이벤트에서 찾음" (필터만 질의)', () => {
    assert.deepEqual(
      describeInterpreted({ ...BASE, types: ['LOITERING'], subjects: ['cat'], places: [TV_FRONT] }, NOW),
      ['오래 머무름', '고양이', 'TV 앞', '최근 이벤트에서 찾음'],
    );
  });

  test('옛 서버: 세 필드가 없거나 null 이면 [] 처럼 — 지금 문구 그대로', () => {
    // 옛 서버 응답 그대로(필드 없음)
    assert.deepEqual(describeInterpreted({ ...BASE, text: '넘어진 사람' }, NOW), ['‘넘어진 사람’으로 검색']);
    assert.deepEqual(
      describeInterpreted({ ...BASE, text: '넘어진 사람', types: null, subjects: null, places: null }, NOW),
      ['‘넘어진 사람’으로 검색'],
    );
    assert.deepEqual(describeInterpreted({ ...BASE, types: [], subjects: [], places: [] }, NOW), []);
    // 형식이 어긋난 값(배열이 아님)도 던지지 않고 생략
    const odd = { ...BASE, types: 'FALL', places: {} } as unknown as SearchInterpreted;
    assert.deepEqual(describeInterpreted(odd, NOW), []);
  });
});
