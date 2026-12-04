// 원형 아바타 보일 부분 계산 테스트 (12-04). 실행: npm run test
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  clampView,
  cropFromView,
  defaultView,
  keyStep,
  maxZoom,
  overlayPath,
  circleOf,
  pinchZoom,
  wheelZoom,
  MAX_ZOOM,
  moveBy,
  sameView,
  stageSize,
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

describe('maxZoom — 서버 하한(짧은 변 0.05)을 지키는 확대 상한', () => {
  test('보통 사진은 6×', () => {
    assert.equal(maxZoom(TALL), MAX_ZOOM);
    assert.equal(maxZoom(WIDE), MAX_ZOOM);
  });

  test('아주 길쭉한 사진은 더 낮게 — 상한에서도 저장 값이 서버 검증을 통과', () => {
    const veryTall = 100 / 600;
    assert.ok(maxZoom(veryTall) < MAX_ZOOM);
    const c = cropFromView({ cx: 0.5, cy: 0.5, zoom: 99 }, veryTall);
    assert.ok(validCrop(c), JSON.stringify(c));
  });
});

describe('cropFromView 반올림 뒤에도 사진 안 (서버 400 방지)', () => {
  test('여러 위치·확대·비율에서 언제나 validCrop 통과, x+w ≤ 1, y+h ≤ 1', () => {
    for (const aspect of [TALL, WIDE, 1, 3 / 7, 16 / 9, 0.31]) {
      for (const zoom of [1, 1.37, 2.9, 6]) {
        for (const cx of [0, 0.33335, 0.5, 0.77777, 1]) {
          for (const cy of [0, 0.16665, 0.5, 0.99999, 1]) {
            const c = cropFromView({ cx, cy, zoom }, aspect);
            assert.ok(validCrop(c), `${aspect} ${zoom} ${cx} ${cy} → ${JSON.stringify(c)}`);
            assert.ok(c.x + c.w <= 1 + 1e-9 && c.y + c.h <= 1 + 1e-9);
          }
        }
      }
    }
  });
});

describe('wheelZoom·pinchZoom', () => {
  test('휠 위로(음수) = 확대, 아래로 = 축소, 줄 단위도 같은 방향', () => {
    assert.ok(wheelZoom(2, -100) > 2);
    assert.ok(wheelZoom(2, 100) < 2);
    assert.ok(wheelZoom(2, -3, 1) > 2);
  });

  test('핀치: 손가락 거리 비율만큼, 이상한 거리면 그대로', () => {
    close(pinchZoom(2, 100, 150), 3);
    assert.equal(pinchZoom(2, 0, 150), 2);
    assert.equal(pinchZoom(2, 100, Number.NaN), 2);
  });
});

describe('overlayPath·circleOf — 편집기 겹침 그림', () => {
  test('바깥 사각형 + 원(두 반원 호) 경로, 원은 보기 영역과 같은 크기', () => {
    const v = { cx: 0.5, cy: 0.5, zoom: 2 };
    const path = overlayPath(v, TALL);
    assert.ok(path.startsWith('M0 0H1V1H0Z M'));
    assert.equal((path.match(/A/g) ?? []).length, 2);
    const c = circleOf(v, TALL);
    const crop = cropFromView(v, TALL);
    close(c.rx * 2, crop.w);
    close(c.ry * 2, crop.h);
  });
});

describe('stageSize — 편집 무대 표시 크기 (검토 S4)', () => {
  test('작은 세로 원본(80×200)도 목표 높이까지 키운다', () => {
    assert.deepEqual(stageSize(80 / 200, 600, 440), { width: 176, height: 440 });
  });

  test('폭을 넘으면 폭에 맞추고 비율 유지', () => {
    assert.deepEqual(stageSize(16 / 9, 320, 440), { width: 320, height: 180 });
  });

  test('이상한 값 → null (속성 없이 원본 크기)', () => {
    assert.equal(stageSize(Number.NaN, 320, 440), null);
    assert.equal(stageSize(1, 0, 440), null);
  });
});

describe('validCrop 하한 — 서버와 같은 1e-6 여유 (검토 N3)', () => {
  test('0.05 바로 아래(부동소수 오차)는 통과, 확실히 작으면 거절', () => {
    assert.ok(validCrop({ x: 0, y: 0, w: 0.05 - 1e-9, h: 0.5 }));
    assert.equal(validCrop({ x: 0, y: 0, w: 0.0499, h: 0.5 }), null);
  });
});
