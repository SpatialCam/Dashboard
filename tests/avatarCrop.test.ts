// 원형 아바타 보일 부분 계산 테스트 (12-04). 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  clampView,
  cropFromView,
  defaultView,
  keyStep,
  MAX_ZOOM,
  moveBy,
  sameView,
  toViewBox,
  validCrop,
  viewFromCrop,
  zoomTo,
} from '../src/lib/avatarCrop.ts';

/** 세로로 긴 전신 사진 (W 200 × H 500) */
const TALL = 200 / 500;
/** 가로로 긴 장면 (W 1600 × H 900) */
const WIDE = 1600 / 900;

function close(a: number, b: number, eps = 1e-3) {
  assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
}

describe('cropFromView — 픽셀로 정사각형, 사진 안', () => {
  test('세로 사진 기본 보기 = 위쪽 가운데, 너비 전체 정사각형', () => {
    const c = cropFromView(defaultView(TALL), TALL);
    assert.deepEqual(c, { x: 0, y: 0, w: 1, h: 0.4 });
    close(c.w * 200, c.h * 500); // 픽셀 정사각
  });

  test('가로 사진 확대 2: 높이의 절반이 지름, 정사각 유지', () => {
    const c = cropFromView({ cx: 0.5, cy: 0.5, zoom: 2 }, WIDE);
    close(c.h, 0.5);
    close((c.w * 1600) / (c.h * 900), 1); // 소수 4자리 반올림이라 픽셀로는 0.1 px 안쪽 차이
    close(c.x + c.w / 2, 0.5);
  });

  test('사진 밖으로 나가는 중심은 안쪽으로', () => {
    const c = cropFromView({ cx: 1, cy: 1, zoom: 2 }, TALL);
    close(c.x + c.w, 1);
    close(c.y + c.h, 1);
  });
});

describe('clampView', () => {
  test('확대는 1–6', () => {
    assert.equal(clampView({ cx: 0.5, cy: 0.5, zoom: 0.2 }, TALL).zoom, 1);
    assert.equal(clampView({ cx: 0.5, cy: 0.5, zoom: 99 }, TALL).zoom, MAX_ZOOM);
  });

  test('NaN·잘못된 aspect 도 안전한 값으로', () => {
    const v = clampView({ cx: Number.NaN, cy: Number.NaN, zoom: Number.NaN }, Number.NaN);
    assert.deepEqual(v, { cx: 0.5, cy: 0.5, zoom: 1 });
  });
});

describe('viewFromCrop ↔ cropFromView 왕복', () => {
  test('저장한 사각형을 다시 열면 같은 영역', () => {
    const view = { cx: 0.4, cy: 0.3, zoom: 2.5 };
    const back = viewFromCrop(cropFromView(view, TALL), TALL);
    close(back.cx, view.cx);
    close(back.cy, view.cy);
    close(back.zoom, view.zoom, 1e-2);
  });
});

describe('moveBy·zoomTo·keyStep', () => {
  test('이동은 사진 안에서 멈춘다', () => {
    const v = moveBy(defaultView(TALL), 0, 10, TALL);
    const c = cropFromView(v, TALL);
    close(c.y + c.h, 1);
  });

  test('확대는 중심을 유지(가장자리 아니면)', () => {
    const v = zoomTo({ cx: 0.5, cy: 0.5, zoom: 1 }, 3, TALL);
    assert.equal(v.zoom, 3);
    close(v.cx, 0.5);
    close(v.cy, 0.5);
  });

  test('키보드 한 번 = 지름의 5 %, Shift 25 % — 확대할수록 잘게', () => {
    const s1 = keyStep({ cx: 0.5, cy: 0.5, zoom: 1 }, TALL, false);
    const s2 = keyStep({ cx: 0.5, cy: 0.5, zoom: 2 }, TALL, false);
    close(s1.dx, 0.05);
    close(s2.dx, 0.025);
    close(keyStep({ cx: 0.5, cy: 0.5, zoom: 1 }, TALL, true).dx, 0.25);
  });

  test('sameView', () => {
    assert.equal(sameView(defaultView(TALL), defaultView(TALL)), true);
    assert.equal(sameView(defaultView(TALL), zoomTo(defaultView(TALL), 2, TALL)), false);
  });
});

describe('validCrop — 서버 값 그리기 전 안전장치 (서버 검증 규칙과 같음)', () => {
  test('범위 안 → 그대로', () => {
    assert.deepEqual(validCrop({ x: 0, y: 0.1, w: 1, h: 0.4 }), { x: 0, y: 0.1, w: 1, h: 0.4 });
  });

  test('null·숫자 아님·음수·너무 작음·밖으로 넘침 → null', () => {
    assert.equal(validCrop(null), null);
    assert.equal(validCrop(undefined), null);
    assert.equal(validCrop({ x: '0', y: 0, w: 1, h: 1 }), null);
    assert.equal(validCrop({ x: -0.1, y: 0, w: 0.5, h: 0.5 }), null);
    assert.equal(validCrop({ x: 0, y: 0, w: 0.01, h: 0.5 }), null);
    assert.equal(validCrop({ x: 0.6, y: 0, w: 0.5, h: 0.5 }), null);
    assert.equal(validCrop({ x: 0, y: 0, w: Number.NaN, h: 0.5 }), null);
  });

  test('toViewBox', () => {
    assert.equal(toViewBox({ x: 0, y: 0.1, w: 1, h: 0.4 }), '0 0.1 1 0.4');
  });
});
