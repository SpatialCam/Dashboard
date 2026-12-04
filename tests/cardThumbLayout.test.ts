// 이벤트 카드 썸네일 칸 고정 시험 (12-04 폰 확인: 처음 보는 사람 사진이 세로 전신 그대로 늘어난 회귀).
// DOM 없이 소스를 읽어 단언한다 — 칸 크기를 정하는 CSS 와, 칸 안에 들어가는 마크업 클래스. 실행: npm run test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const css = source('../src/styles.css');
const card = source('../src/components/EventCard.tsx');

/** 선택자 하나로 시작하는 첫 규칙 본문 (미디어 쿼리 밖, 줄 맨 앞에서 시작하는 것) */
function rule(selector: string): string {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `${selector} 규칙이 있어야 한다`);
  return css.slice(at, css.indexOf('}', at));
}

describe('썸네일 칸 = 언제나 16:9, 내용이 크기를 바꾸지 못한다', () => {
  test('.evc__media: 16:9 + overflow hidden (aspect-ratio 의 자동 최소 높이를 끈다)', () => {
    const media = rule('.evc__media');
    assert.ok(/aspect-ratio:\s*16\s*\/\s*9/.test(media));
    assert.ok(/overflow:\s*hidden/.test(media));
    assert.ok(/position:\s*relative/.test(media));
  });

  test('사진과 자리 표시는 칸에 절대 위치로 채운다', () => {
    const fill = rule('.evc__img,\n.evc__placeholder');
    assert.ok(/position:\s*absolute/.test(fill));
    assert.ok(/inset:\s*0/.test(fill));
    assert.ok(/object-fit:\s*cover/.test(rule('.evc__img')));
    assert.ok(/object-position:\s*50%\s+0/.test(rule('.evc__img--top')));
  });

  test('예전 contain(세로 사진을 그대로 두던 규칙)은 없다', () => {
    assert.ok(!css.includes('evc__img--contain'));
    assert.ok(!card.includes('evc__img--contain'));
  });
});

describe('CardThumbnail 마크업: 세 종류 모두 같은 칸 안의 정해진 클래스', () => {
  const thumb = card.slice(card.indexOf('function CardThumbnail'), card.indexOf('\n}\n', card.indexOf('function CardThumbnail')));

  test('자리 표시(미리보기 없음·도착 전) = evc__placeholder', () => {
    assert.ok(thumb.includes('className="evc__placeholder"'));
  });

  test('영상 프레임 = evc__img, 처음 보는 사람 사진 = evc__img evc__img--top', () => {
    assert.ok(thumb.includes("thumb.fit === 'top' ? 'evc__img evc__img--top' : 'evc__img'"));
  });

  test('썸네일은 .evc__media 안에서만 그린다', () => {
    const media = card.indexOf('<span className="evc__media">');
    const thumbAt = card.indexOf('<CardThumbnail');
    const body = card.indexOf('<span className="evc__body">');
    assert.ok(media >= 0 && body > media);
    assert.ok(thumbAt > media && thumbAt < body, '썸네일은 evc__media 와 evc__body 사이(칸 안)에');
    assert.equal(card.indexOf('<CardThumbnail', thumbAt + 1), -1, '썸네일을 그리는 곳은 한 군데');
  });
});
