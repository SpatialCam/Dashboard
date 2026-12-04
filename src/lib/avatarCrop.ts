import type { SnapshotCrop } from '../api/types';

/*
 * 대표 사진의 원형 아바타에 보일 부분 (사용자 결정 12-04 — 재동결 전 구현).
 *
 * 저장 값 = 정규화 사각형 {x, y, w, h} (0–1, 원본 이미지 너비·높이 기준). 화면이 **픽셀로 정사각형**(w·W = h·H)이
 * 되게 만들어 보내고, 원은 그 정사각형에 내접한다. 그릴 때는 원본 크기를 몰라도 된다:
 *   <svg viewBox="x y w h" preserveAspectRatio="none"><image width=1 height=1 preserveAspectRatio="none"/></svg>
 * → 픽셀로 정사각형인 영역이 정사각 칸에 왜곡 없이 들어간다. CSP·check-forbidden 이 style 속성을 막아서
 * CSS 변수·transform 으로는 위치·확대를 넣을 수 없다(후보 장면의 박스 겹치기와 같은 SVG 방식).
 *
 * 편집기 안에서는 "보기" = {cx, cy, zoom}(중심·확대)로 다루고 저장할 때 사각형으로 바꾼다.
 * zoom 1 = 짧은 변 전체가 원 지름, 상한 6×(사용자 결정). aspect = W / H.
 */

export interface CropView {
  /** 원 중심, 원본 너비 기준 0–1 */
  cx: number;
  /** 원 중심, 원본 높이 기준 0–1 */
  cy: number;
  /** 1 = 짧은 변 전체 … MAX_ZOOM */
  zoom: number;
}

export const MAX_ZOOM = 6;
/** 서버 검증 하한(계획 4절)과 같은 값 — 이보다 작은 사각형은 받지 않는다 */
const MIN_SIDE = 0.05;
const EPS = 1e-6;

/** 보기 → 정규화 정사각형의 너비·높이 (픽셀 정사각: w·aspect = h) */
function sides(zoom: number, aspect: number): { w: number; h: number } {
  const shortSide = Math.min(1, 1 / aspect); // 짧은 변을 너비 기준으로 (W ≥ H 이면 H/W)
  const w = shortSide / zoom;
  return { w, h: w * aspect };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function safeAspect(aspect: number): number {
  return Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
}

/**
 * 이 사진에서 허용하는 최대 확대. 기본 6× 이지만, 아주 길쭉한 사진은 정사각형의 짧은 정규화 변이
 * 서버 하한 0.05 아래로 내려가지 않게 더 낮춘다 (짧은 정규화 변 = min(a, 1/a) / zoom).
 */
export function maxZoom(aspect: number): number {
  const a = safeAspect(aspect);
  return Math.max(1, Math.min(MAX_ZOOM, Math.min(a, 1 / a) / MIN_SIDE));
}

/** 확대를 1–6 으로, 원이 사진 밖으로 나가지 않게 중심을 맞춘다. aspect 가 이상하면 1(정사각)로 본다. */
export function clampView(view: CropView, aspect: number): CropView {
  const a = safeAspect(aspect);
  const zoom = clamp(Number.isFinite(view.zoom) ? view.zoom : 1, 1, maxZoom(a));
  const { w, h } = sides(zoom, a);
  const cx = clamp(Number.isFinite(view.cx) ? view.cx : 0.5, w / 2, 1 - w / 2);
  const cy = clamp(Number.isFinite(view.cy) ? view.cy : 0.5, h / 2, 1 - h / 2);
  return { cx, cy, zoom };
}

/** 기본 보기 = 위쪽 가운데, 확대 1 (영역을 고르지 않은 아바타의 object-position 50% 0 과 같은 모습) */
export function defaultView(aspect: number): CropView {
  return clampView({ cx: 0.5, cy: 0, zoom: 1 }, aspect);
}

/** 보기 → 저장할 사각형 (소수 4자리). 반올림 뒤에도 x+w ≤ 1, y+h ≤ 1 이 되게 위치를 다시 맞춘다(서버 검증 400 방지). */
export function cropFromView(view: CropView, aspect: number): SnapshotCrop {
  const a = safeAspect(aspect);
  const v = clampView(view, a);
  const sz = sides(v.zoom, a);
  const round = (n: number) => Math.round(n * 10000) / 10000;
  const w = Math.min(1, round(sz.w));
  const h = Math.min(1, round(sz.h));
  const x = clamp(round(v.cx - sz.w / 2), 0, round(1 - w));
  const y = clamp(round(v.cy - sz.h / 2), 0, round(1 - h));
  return { x, y, w, h };
}

/** 저장된 사각형 → 보기 (편집기를 열 때). 확대는 너비로 계산하고 clampView 로 맞춘다. */
export function viewFromCrop(crop: SnapshotCrop, aspect: number): CropView {
  const a = safeAspect(aspect);
  const shortSide = Math.min(1, 1 / a);
  return clampView({ cx: crop.x + crop.w / 2, cy: crop.y + crop.h / 2, zoom: shortSide / crop.w }, a);
}

/** 이동 (원본 너비·높이 기준 정규화 거리) */
export function moveBy(view: CropView, dx: number, dy: number, aspect: number): CropView {
  return clampView({ ...view, cx: view.cx + dx, cy: view.cy + dy }, aspect);
}

/** 확대 (중심 유지) */
export function zoomTo(view: CropView, zoom: number, aspect: number): CropView {
  return clampView({ ...view, zoom }, aspect);
}

/** 키보드 이동 한 번 = 원 지름의 5 % (Shift 25 %) — 확대할수록 잘게 움직인다 */
export function keyStep(view: CropView, aspect: number, big: boolean): { dx: number; dy: number } {
  const a = safeAspect(aspect);
  const { w, h } = sides(clamp(view.zoom, 1, maxZoom(a)), a);
  const f = big ? 0.25 : 0.05;
  return { dx: w * f, dy: h * f };
}

/** 두 보기가 같은 영역인가 (저장 버튼 활성·"기본으로" 판단) */
export function sameView(a: CropView, b: CropView): boolean {
  return Math.abs(a.cx - b.cx) < 1e-4 && Math.abs(a.cy - b.cy) < 1e-4 && Math.abs(a.zoom - b.zoom) < 1e-3;
}

/**
 * 서버가 준 값 → 그려도 되는 사각형 또는 null(기본 보기). 그리는 쪽의 안전장치 — 숫자·범위가 이상하면 쓰지 않는다.
 * 서버 검증(계획 4절)과 같은 규칙: 유한, x,y ≥ 0, w,h ≥ 0.05, x+w ≤ 1, y+h ≤ 1 (여유 1e-6).
 */
export function validCrop(raw: unknown): SnapshotCrop | null {
  if (!raw || typeof raw !== 'object') return null;
  const { x, y, w, h } = raw as Record<string, unknown>;
  if (![x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  const c = { x, y, w, h } as SnapshotCrop;
  if (c.x < -EPS || c.y < -EPS || c.w < MIN_SIDE - EPS || c.h < MIN_SIDE - EPS) return null;
  if (c.x + c.w > 1 + EPS || c.y + c.h > 1 + EPS) return null;
  return c;
}

/**
 * 편집 무대(원본 사진) 표시 크기 px — 원본 비율 그대로, 높이 maxHeight 를 목표로 하되 폭 maxWidth 를 넘지 않게.
 * 원본이 작은 사진(예 80×200)도 키워서 보여 준다(검토 S4). 크기는 img 의 width·height 속성으로 준다(style 아님 — CSP).
 * 값이 이상하면 null(속성 없이 원본 크기).
 */
export function stageSize(aspect: number, maxWidth: number, maxHeight: number): { width: number; height: number } | null {
  if (!(Number.isFinite(aspect) && aspect > 0 && maxWidth > 0 && maxHeight > 0)) return null;
  let height = maxHeight;
  let width = height * aspect;
  if (width > maxWidth) {
    width = maxWidth;
    height = width / aspect;
  }
  // 내림: CSS max-height(같은 목표값)보다 0.5 px 커져 세로만 눌리는 일이 없게
  return { width: Math.max(1, Math.floor(width)), height: Math.max(1, Math.floor(height)) };
}

/** SVG viewBox 문자열 */
export function toViewBox(crop: SnapshotCrop): string {
  return `${crop.x} ${crop.y} ${crop.w} ${crop.h}`;
}

/** 마우스 휠 한 번 → 새 확대 (위로 굴리면 확대). deltaMode 1(줄 단위)은 16 px 로 본다. clampView 가 상한을 맞춘다. */
export function wheelZoom(zoom: number, deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return zoom * Math.exp(-px / 500);
}

/** 두 손가락 핀치 → 새 확대 (시작 거리 대비 지금 거리) */
export function pinchZoom(startZoom: number, startDistance: number, distance: number): number {
  if (!(startDistance > 0) || !(distance > 0)) return startZoom;
  return startZoom * (distance / startDistance);
}

/**
 * 편집기 겹침 그림(viewBox 0 0 1 1, preserveAspectRatio none)의 "원 바깥 어둡게" 경로 — 사진 전체 사각형에서
 * 원(정규화 좌표로는 타원, 픽셀로는 원)을 evenodd 로 뚫는다. mask·id 없이 그려서 겹침 SVG 가 여러 개여도 충돌이 없다.
 */
export function overlayPath(view: CropView, aspect: number): string {
  const a = safeAspect(aspect);
  const v = clampView(view, a);
  const { w, h } = sides(v.zoom, a);
  const rx = w / 2;
  const ry = h / 2;
  const f = (n: number) => Number(n.toFixed(5));
  return (
    `M0 0H1V1H0Z M${f(v.cx - rx)} ${f(v.cy)}` +
    `A${f(rx)} ${f(ry)} 0 1 0 ${f(v.cx + rx)} ${f(v.cy)}` +
    `A${f(rx)} ${f(ry)} 0 1 0 ${f(v.cx - rx)} ${f(v.cy)}Z`
  );
}

/** 원 테두리(같은 겹침 SVG 안의 ellipse) 값 */
export function circleOf(view: CropView, aspect: number): { cx: number; cy: number; rx: number; ry: number } {
  const a = safeAspect(aspect);
  const v = clampView(view, a);
  const { w, h } = sides(v.zoom, a);
  return { cx: v.cx, cy: v.cy, rx: w / 2, ry: h / 2 };
}
