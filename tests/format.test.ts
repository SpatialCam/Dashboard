// 카드용 짧은 시각 테스트 (폰 2열, 12-04). 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { formatDateTime, formatShortDateTime } from '../src/lib/format.ts';

describe('formatShortDateTime', () => {
  const now = new Date(2026, 11, 4, 20, 0);

  test('올해면 연도 없이 — 전체 형식보다 짧고 연도 글자가 없다', () => {
    const iso = new Date(2026, 11, 4, 15, 21).toISOString();
    const short = formatShortDateTime(iso, now);
    assert.ok(!short.includes('2026'), short);
    assert.ok(short.includes('21'), short);
    assert.ok(short.length < formatDateTime(iso).length, `${short} / ${formatDateTime(iso)}`);
  });

  test('다른 해면 전체 형식 그대로', () => {
    const iso = new Date(2025, 11, 31, 23, 5).toISOString();
    assert.equal(formatShortDateTime(iso, now), formatDateTime(iso));
  });

  test('없음·해석 불가 → 빈 문자열', () => {
    assert.equal(formatShortDateTime(null, now), '');
    assert.equal(formatShortDateTime('nope', now), '');
  });
});
