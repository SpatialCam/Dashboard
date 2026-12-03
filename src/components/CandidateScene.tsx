import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { unknownApi } from '../api/endpoints';
import type { CandidateFrame } from '../api/types';
import { sceneBox, sceneCaption } from '../lib/candidates';
import { useSignedSrc } from '../lib/useSignedSrc';

type State =
  | { status: 'loading' }
  /** 404(장면 없음·지워진 후보·남의 것 — 구분 없음) 또는 링크 서명 실패 → 이 칸을 그리지 않는다 */
  | { status: 'none' }
  | { status: 'error' }
  | { status: 'ready'; frame: CandidateFrame & { keyframeUrl: string } };

/**
 * 후보 크게 보기의 "장면 전체" 칸 (서버 A-2 GET /api/unknowns/{eventId}/frame). 열 때 한 번만 부른다 — 목록 비용은 그대로.
 * 이미 있는 이벤트 대표 프레임을 가리킬 뿐이라 새로 저장되는 얼굴 데이터는 없다. 링크가 만료되면 한 번 다시 받는다.
 */
export function CandidateScene({ eventId }: { eventId: string }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  /** 서명 링크 만료 → 다시 받기 */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    unknownApi.frame(eventId, ctrl.signal).then(
      (frame) => {
        if (ctrl.signal.aborted) return;
        setState(frame.keyframeUrl ? { status: 'ready', frame: { ...frame, keyframeUrl: frame.keyframeUrl } } : { status: 'none' });
      },
      (err: unknown) => {
        if (ctrl.signal.aborted) return;
        setState(err instanceof ApiError && err.status === 404 ? { status: 'none' } : { status: 'error' });
      },
    );
    return () => ctrl.abort();
  }, [eventId, attempt]);

  if (state.status === 'none') return null;
  if (state.status === 'loading' || state.status === 'error') {
    return (
      <p className="photo-view__caption muted" role="status">
        {state.status === 'loading' ? '장면을 불러오는 중…' : '장면을 불러오지 못했습니다.'}
      </p>
    );
  }
  return <SceneFigure frame={state.frame} onExpired={() => setAttempt((n) => n + 1)} />;
}

function SceneFigure({ frame, onExpired }: { frame: CandidateFrame; onExpired: () => void }) {
  const { src, onError, onLoad } = useSignedSrc(frame.keyframeUrl, onExpired);
  const box = sceneBox(frame.box);
  if (!src) return null; // 다시 받아도 실패하면 장면 없이 사람 사진만 둔다
  return (
    <figure className="photo-view">
      {/* 박스는 이미지와 같은 크기의 SVG(0–1 좌표, 비율 무시)로 겹친다 — CSP 상 style 속성을 쓰지 않는다 */}
      <span className="scene">
        <img
          className="photo-view__img scene__img"
          src={src}
          alt={box ? '후보가 찍힌 장면 전체, 그 사람을 사각형으로 표시' : '후보가 찍힌 장면 전체'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={onError}
          onLoad={onLoad}
        />
        {box ? (
          <svg className="scene__overlay" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
            {['scene__halo', 'scene__box'].map((cls) => (
              <rect key={cls} className={cls} x={box.x} y={box.y} width={box.w} height={box.h} vectorEffect="non-scaling-stroke" />
            ))}
          </svg>
        ) : null}
      </span>
      <figcaption className="photo-view__caption muted">{sceneCaption(frame.match)}</figcaption>
    </figure>
  );
}
