import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type { SnapshotCrop } from '../api/types';
import {
  circleOf,
  cropFromView,
  defaultView,
  keyStep,
  maxZoom,
  moveBy,
  overlayPath,
  pinchZoom,
  sameView,
  stageSize,
  validCrop,
  viewFromCrop,
  wheelZoom,
  zoomTo,
  type CropView,
} from '../lib/avatarCrop';
import { useSignedSrc } from '../lib/useSignedSrc';
import { Avatar } from './Avatar';

interface Props {
  url: string | null;
  /** 지금 저장된 영역 (없으면 기본 = 위쪽 가운데) */
  initial: SnapshotCrop | null | undefined;
  alt: string;
  busy: boolean;
  onExpired: () => void;
  /** null = 기본 보기로 (영역 지정 없음) */
  onSave: (crop: SnapshotCrop | null) => void;
  onCancel: () => void;
}

/**
 * 원형 아바타에 보일 부분 고르기 (사용자 결정 12-04, lib/avatarCrop.ts).
 * 원본 사진 위에 원(바깥 어둡게)을 겹쳐 그리고 — 겹침은 SVG viewBox 0 0 1 1, style 속성 없음 —
 * 드래그로 원 이동, 두 손가락 핀치·마우스 휠·확대 막대로 확대, 키보드(화살표·Shift·+/−)로 같은 조작.
 * 옆에 실제 크기 미리보기(목록 56 px·상세 72 px — 같은 Avatar 컴포넌트).
 */
export function AvatarCropEditor({ url, initial, alt, busy, onExpired, onSave, onCancel }: Props) {
  const { src, onError, onLoad } = useSignedSrc(url, onExpired);
  const mainRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  /** 무대 요소 (휠 리스너를 다시 달기 위한 상태 — 서명 링크가 바뀌어 무대가 다시 마운트돼도 리스너가 따라간다, 재검토 nit 4) */
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const attachStage = useCallback((el: HTMLDivElement | null) => {
    stageRef.current = el;
    setStageEl(el);
  }, []);
  const imgRef = useRef<HTMLImageElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  /** 무대 표시 크기 (img width·height 속성) — 작은 원본도 키운다 (검토 S4) */
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  /** 원본 너비 / 높이 — 사진을 불러오기 전에는 null (조작·저장 불가) */
  const [aspect, setAspect] = useState<number | null>(null);
  const [view, setView] = useState<CropView | null>(null);
  /** 처음 열 때의 보기 — 바뀐 게 없으면 저장 버튼을 끈다 */
  const startRef = useRef<CropView | null>(null);
  /** 화면에 닿아 있는 포인터들 (핀치 계산) */
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  /** 핀치 시작 거리와 시작 확대 — 확대는 첫 갱신 때 마지막으로 그려진 보기에서 읽는다(재검토 nit 3) */
  const pinch = useRef<{ distance: number; zoom: number | null } | null>(null);
  /** 마지막으로 화면에 반영된 보기 (커밋 뒤 갱신 — 렌더 중에 ref 를 쓰지 않는다) */
  const committedView = useRef<CropView | null>(null);
  useLayoutEffect(() => {
    committedView.current = view;
  });
  const hintId = useId();
  const zoomId = useId();

  function adopt(img: HTMLImageElement) {
    if (aspect !== null || !(img.naturalWidth > 0 && img.naturalHeight > 0)) return;
    const a = img.naturalWidth / img.naturalHeight;
    const saved = validCrop(initial);
    const start = saved ? viewFromCrop(saved, a) : defaultView(a);
    startRef.current = start;
    setAspect(a);
    setView(start);
  }

  // 무대 크기: 높이 min(56vh, 440 px) 목표, 편집 칸 폭 안. 창 크기가 바뀌면 다시 (좌표는 화면 rect 기준이라 영향 없음).
  // 그리기 전에 재서 원본 크기로 잠깐 그려지지 않게 layout effect (재검토 nit 1)
  useLayoutEffect(() => {
    if (aspect === null) return;
    const a = aspect;
    function measure() {
      const width = mainRef.current?.clientWidth ?? 0;
      setBox(stageSize(a, width, Math.min(window.innerHeight * 0.56, 440)));
    }
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [aspect]);

  // 포커스 (검토 S2): 같은 대화상자에서 단계만 바뀌어 누른 버튼이 사라지므로, 열 때 취소 버튼에 두고
  // 사진이 준비되면 무대로 옮긴다(그사이 사용자가 다른 곳으로 옮겼으면 그대로)
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  // 캐시에서 이미 다 받은 사진은 load 가 먼저 끝났을 수 있다
  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete) adopt(img);
  });

  // 휠 확대: React 의 onWheel 은 passive 라 페이지(대화상자) 스크롤을 막을 수 없어 직접 단다.
  // 이벤트가 렌더보다 빨리 와도 잃지 않게 함수형 갱신(검토 S3), 저장 중에는 무시(N5)
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    const stage = stageEl;
    if (!stage || aspect === null) return;
    const a = aspect;
    function onWheel(ev: WheelEvent) {
      ev.preventDefault();
      if (busyRef.current) return;
      const { deltaY, deltaMode } = ev;
      setView((v) => (v ? zoomTo(v, wheelZoom(v.zoom, deltaY, deltaMode), a) : v));
    }
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [stageEl, aspect]);

  const ready = aspect !== null && view !== null;

  useEffect(() => {
    if (!ready) return;
    const active = document.activeElement;
    if (!active || active === document.body || active === cancelRef.current) stageRef.current?.focus();
  }, [ready]);

  function onPointerDown(ev: PointerEvent<HTMLDivElement>) {
    // 주 버튼(왼쪽·손가락·펜)만 — 오른쪽 클릭 메뉴 등으로 잡힌 포인터가 남지 않게 (N7)
    if (!ready || busy || ev.button !== 0) return;
    ev.currentTarget.setPointerCapture(ev.pointerId);
    pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    pinch.current = null;
  }

  function onPointerMove(ev: PointerEvent<HTMLDivElement>) {
    const prev = pointers.current.get(ev.pointerId);
    if (!prev || !ready) return;
    const next = { x: ev.clientX, y: ev.clientY };
    // 위치는 저장 중에도 따라가 둔다 — 저장이 끝난 뒤 첫 이동이 그동안 쌓인 거리만큼 튀지 않게 (재검토 nit 2)
    pointers.current.set(ev.pointerId, next);
    if (busy) {
      pinch.current = null;
      return;
    }
    const a = aspect;
    const rect = ev.currentTarget.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return;
    if (pointers.current.size >= 2) {
      const [p1, p2] = [...pointers.current.values()];
      if (!p1 || !p2) return;
      const distance = Math.hypot(p1.x - p2.x, p1.y - p2.y);
      if (!pinch.current) {
        pinch.current = { distance, zoom: null };
        return;
      }
      // 시작 확대는 첫 갱신 때 마지막으로 그려진 보기에서 읽는다 — updater 안에서 ref 를 바꾸지 않는다(재검토 nit)
      if (pinch.current.zoom === null) pinch.current.zoom = committedView.current?.zoom ?? view.zoom;
      const zoom = pinchZoom(pinch.current.zoom, pinch.current.distance, distance);
      setView((v) => (v ? zoomTo(v, zoom, a) : v));
      return;
    }
    // 한 손가락·마우스: 원이 손가락을 따라간다 (사진 표시 크기 기준 정규화 거리).
    // 한 렌더 사이에 move 가 여러 번 와도 이동량을 잃지 않게 함수형 갱신 (검토 S3)
    const dx = (next.x - prev.x) / rect.width;
    const dy = (next.y - prev.y) / rect.height;
    setView((v) => (v ? moveBy(v, dx, dy, a) : v));
  }

  function onPointerEnd(ev: PointerEvent<HTMLDivElement>) {
    pointers.current.delete(ev.pointerId);
    pinch.current = null;
  }

  function onKeyDown(ev: KeyboardEvent<HTMLDivElement>) {
    if (!ready || busy) return;
    const step = keyStep(view, aspect, ev.shiftKey);
    let next: CropView | null = null;
    if (ev.key === 'ArrowLeft') next = moveBy(view, -step.dx, 0, aspect);
    else if (ev.key === 'ArrowRight') next = moveBy(view, step.dx, 0, aspect);
    else if (ev.key === 'ArrowUp') next = moveBy(view, 0, -step.dy, aspect);
    else if (ev.key === 'ArrowDown') next = moveBy(view, 0, step.dy, aspect);
    else if (ev.key === '+' || ev.key === '=') next = zoomTo(view, view.zoom * 1.15, aspect);
    else if (ev.key === '-' || ev.key === '_') next = zoomTo(view, view.zoom / 1.15, aspect);
    if (next) {
      ev.preventDefault();
      setView(next);
    }
  }

  const crop = ready ? cropFromView(view, aspect) : null;
  const circle = ready ? circleOf(view, aspect) : null;
  const isDefault = ready && sameView(view, defaultView(aspect));
  const changed = ready && startRef.current !== null && !sameView(view, startRef.current);

  return (
    <div className="crop">
      <div ref={mainRef} className="crop__main">
        {src ? (
          <div
            ref={attachStage}
            className={ready ? 'crop__stage crop__stage--ready' : 'crop__stage'}
            tabIndex={ready ? 0 : -1}
            role="group"
            aria-label="원 위치 — 화살표로 옮기기"
            aria-describedby={hintId}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onLostPointerCapture={onPointerEnd}
            onKeyDown={onKeyDown}
          >
            <img
              ref={imgRef}
              className="crop__img"
              src={src}
              alt={alt}
              width={box?.width}
              height={box?.height}
              draggable={false}
              referrerPolicy="no-referrer"
              onError={onError}
              onLoad={(ev) => {
                onLoad();
                adopt(ev.currentTarget);
              }}
            />
            {circle ? (
              <svg className="crop__overlay" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
                <path className="crop__shade" d={overlayPath(view!, aspect!)} fillRule="evenodd" />
                <ellipse className="crop__ring" cx={circle.cx} cy={circle.cy} rx={circle.rx} ry={circle.ry} />
              </svg>
            ) : null}
          </div>
        ) : (
          <p className="dialog__text">사진을 불러오지 못했습니다. 창을 닫고 다시 열어 주세요.</p>
        )}
        <p id={hintId} className="crop__hint muted">
          사진을 끌어 원을 옮기고, 두 손가락·마우스 휠·아래 막대로 확대합니다. 키보드: 화살표로 옮기기(Shift 는 크게), + / − 로
          확대.
        </p>
        <div className="crop__zoom">
          <label htmlFor={zoomId}>확대</label>
          <input
            id={zoomId}
            type="range"
            min={1}
            max={ready ? maxZoom(aspect) : 1}
            step={0.05}
            value={ready ? view.zoom : 1}
            aria-valuetext={ready ? `${view.zoom.toFixed(1)}배` : undefined}
            disabled={!ready || busy}
            onChange={(ev) => {
              if (ready) setView(zoomTo(view, Number(ev.currentTarget.value), aspect));
            }}
          />
          <span className="crop__zoom-value mono" aria-hidden="true">
            {ready ? `${view.zoom.toFixed(1)}×` : ''}
          </span>
        </div>
      </div>
      <div className="crop__previews" aria-label="미리보기">
        <figure className="crop__preview">
          <Avatar url={url} crop={crop} alt={`${alt} 목록 미리보기`} className="person__thumb" onExpired={onExpired} />
          <figcaption className="muted">목록</figcaption>
        </figure>
        <figure className="crop__preview">
          <Avatar url={url} crop={crop} alt={`${alt} 상세 미리보기`} className="person-head__thumb" onExpired={onExpired} />
          <figcaption className="muted">상세</figcaption>
        </figure>
      </div>
      <div className="dialog__actions crop__actions">
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => ready && setView(defaultView(aspect))}
          disabled={!ready || busy || isDefault}
        >
          기본(위쪽 가운데)으로
        </button>
        <button ref={cancelRef} type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
          취소
        </button>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => onSave(isDefault ? null : crop)}
          disabled={!ready || busy || !changed}
          aria-busy={busy || undefined}
        >
          {busy ? '저장하는 중…' : '저장'}
        </button>
      </div>
    </div>
  );
}
