import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type HlsType from 'hls.js/light';
import { notifyUnauthorized } from '../api/client';
import { authApi } from '../api/endpoints';
import type { Recording } from '../api/types';
import { isStatus } from '../lib/errors';
import {
  choosePlayer,
  clampToStay,
  formatClock,
  fullscreenMode,
  LIVE_SYNC_SEGMENTS,
  leaveMomentSec,
  needsReload,
  reachedOut,
  recordingNote,
  recordingStart,
  resumeAfterReload,
  SEEK_STEP_SEC,
  stayPosition,
  stayTime,
  stayTotal,
  stayValueText,
  type FullscreenMode,
} from '../lib/recording';

interface Props {
  rec: Recording;
  /** 자리 떠남(ENDED) 카드 — 처음부터 재생 + [떠나는 순간] */
  leaving: boolean;
  /** 이벤트 클립으로 돌아가기 (클립이 있을 때만) */
  onFallback: (() => void) | null;
  /** 처음 그릴 때 첫 이동 버튼으로 포커스 ([체류 전체 영상으로] 로 돌아온 경우 — 누른 버튼이 사라지므로) */
  autoFocus?: boolean;
}

type Status = { kind: 'playing' } | { kind: 'error' } | { kind: 'unsupported' };

/** Safari 기본 재생의 라이브 끝 근처 = 탐색 가능 구간 끝 − 이만큼 (초) */
const NATIVE_LIVE_BACKOFF_SEC = 3;

/**
 * 체류 전체 녹화 재생 (사용자 결정 12-04, lib/recording.ts). 유튜브 실시간처럼 하나의 영상으로 — 진행 중이면 라이브.
 * - MSE(MediaSource·ManagedMediaSource)가 있으면 hls.js light 를 이 영상을 열 때만 동적 import(별도 청크),
 *   enableWorker:false(CSP worker-src 불필요 — 변환은 메인 스레드), liveSyncDurationCount 2. MSE 의 blob: 은 서버 CSP
 *   media-src 에 있다. MSE 가 없을 때만(옛 iOS) 기본 HLS(video.src = 같은 출처 m3u8, 쿠키) — 12-05 사용자 결정.
 * - 끝난 체류는 inSec 에서 시작해 outSec 에서 멈춘다(timeupdate 감시). 멈춘 뒤 다시 재생하면 inSec 부터.
 * - 진행 중이면 재생 목록에 EXT-X-START 가 있어도 라이브 끝에서 시작한다(검토 M1): hls.js 는 첫 LEVEL_LOADED 에서
 *   liveSyncPosition 으로 startLoad, 기본 재생은 loadedmetadata 에서 seekable 끝 − 3 s.
 * - 메타데이터 전에 누른 이동([떠나는 순간] 등)은 시작 위치보다 우선한다.
 * - 대화상자를 닫으면(언마운트)·오류 화면으로 바뀌면 hls.destroy() + video src 정리 — 조각 요청이 남지 않게.
 * - 401(세션 만료)은 다른 API 요청과 같은 로그인 화면 경로로. 기본 재생은 오류 원인을 알 수 없어 /api/auth/me 로 확인한다.
 * - 재조회로 rec 가 바뀌면 needsReload 일 때만 다시 불러오고, 위치는 resumeAfterReload 로 이어 간다.
 * - 끝난 체류는 기본 controls 를 끄고 체류 구간(in–out) 기준의 자체 컨트롤을 그린다(12-05 사용자 결정 — 재생 목록은
 *   10 s 조각을 이은 것이라 체류보다 길어, 기본 막대는 "41초인데 31초까지만 재생" 으로 보였다). 진행 중(live)은 기본
 *   controls 그대로. 둘은 같은 상자·같은 video 요소를 쓰므로 live → 끝남 전환에서 영상이 다시 만들어지지 않는다.
 *   막대는 input[type=range](기본 slider — 모바일 화면 낭독기의 증감 제스처는 ARIA 슬라이더에 전달되지 않는다),
 *   채움은 SVG rect 의 width 속성(CSP: style 속성 없음). 전체 화면은 상자째(자체 컨트롤 유지), iPhone 은 기본 플레이어.
 */
export function RecordingPlayer({ rec, leaving, onFallback, autoFocus = false }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const firstActionRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const fallbackRef = useRef<HTMLButtonElement>(null);
  /** 최신 녹화 값 — 멈춤 판단·버튼이 재조회 결과(live·outSec 변화)를 따르게 */
  const recRef = useRef(rec);
  recRef.current = rec;
  const [status, setStatus] = useState<Status>({ kind: 'playing' });
  /** 자체 컨트롤(끝난 체류): 전체 화면 대상 상자, 영상을 누른 뒤 포커스를 둘 재생 버튼 */
  const boxRef = useRef<HTMLDivElement>(null);
  const playButtonRef = useRef<HTMLButtonElement>(null);
  /** 막대를 끄는 동안에는 timeupdate 가 막대 위치를 되돌리지 않게 */
  const scrubbing = useRef(false);
  const [playing, setPlaying] = useState(false);
  /** 체류 구간 안 위치(초, 0 = inSec) */
  const [pos, setPos] = useState(0);
  const [muted, setMuted] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [fsMode] = useState<FullscreenMode>(() =>
    fullscreenMode(
      document.fullscreenEnabled === true && typeof document.documentElement.requestFullscreen === 'function',
      'webkitEnterFullscreen' in HTMLVideoElement.prototype,
    ),
  );
  /** 다시 시도·다시 불러오기 신호 */
  const [attempt, setAttempt] = useState(0);
  /** 다시 불러올 때 이어 갈 위치(null = 처음 규칙)와 자동 재생 */
  const resumeAt = useRef<number | null>(null);
  const resumePlay = useRef(false);
  /** 메타데이터 전에 누른 이동 — 시작 위치보다 우선 */
  const pendingSeek = useRef<number | null>(null);
  /** 플레이어를 만들 때 쓴 녹화 값 — 재조회 결과와 비교한다 */
  const [loaded, setLoaded] = useState(rec);
  if (loaded !== rec && needsReload(loaded, rec)) {
    // 렌더 중 상태 맞추기(React 권장 방식): 재생 목록을 다시 불러오고 지금 위치에서 이어 간다
    const v = videoRef.current;
    const resume = resumeAfterReload(rec, v ? v.currentTime : Number.NaN, !!v && !v.paused);
    resumeAt.current = resume.at;
    resumePlay.current = resume.play;
    setLoaded(rec);
    setStatus({ kind: 'playing' });
    setAttempt((n) => n + 1);
  }
  const src = rec.hls;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    /** 함수 선언 안에서도 null 이 아님을 유지 */
    const video: HTMLVideoElement = el;
    let cancelled = false;
    let hls: HlsType | null = null;

    const live = recRef.current.live;
    const start = resumeAt.current ?? recordingStart(recRef.current);
    const autoplay = resumePlay.current;
    resumeAt.current = null;
    resumePlay.current = false;
    pendingSeek.current = null;
    const canPlayNative = video.canPlayType('application/vnd.apple.mpegurl');
    /** 기본 재생으로 정해졌는가 (hls.js 를 쓸 수 없을 때만 — 12-05 사용자 결정) */
    let native = false;

    /** 플레이어를 내리고 영상 요소를 비운다 (오류 화면에는 video 가 없어 effect 정리가 돌지 않는다 — 검토 S1) */
    function teardown() {
      video.removeEventListener('loadedmetadata', onMetadata);
      video.removeEventListener('error', onNativeError);
      hls?.destroy();
      hls = null;
      hlsRef.current = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    function fail() {
      if (cancelled) return;
      teardown();
      setStatus({ kind: 'error' });
    }
    function expired() {
      if (cancelled) return;
      teardown();
      setStatus({ kind: 'error' });
      notifyUnauthorized();
    }

    function onMetadata() {
      // 시작 위치: 먼저 누른 이동 > (Safari) 처음 규칙·라이브 끝. hls.js 는 startPosition·startLoad 로 이미 맞췄다
      const target = pendingSeek.current ?? (native ? (start ?? (live ? nativeLiveEdge(video) : null)) : null);
      pendingSeek.current = null;
      if (target !== null && Math.abs(video.currentTime - target) > 0.25) video.currentTime = target;
      if (autoplay) void video.play().catch(() => undefined);
    }
    function onNativeError() {
      if (cancelled) return;
      video.removeEventListener('error', onNativeError);
      // 기본 재생은 HTTP 상태를 알려 주지 않는다 — 세션이 살아 있는지 확인해 만료면 로그인 화면으로 (검토 S2)
      authApi.me().then(fail, (err: unknown) => (isStatus(err, 401) ? expired() : fail()));
    }

    /** hls.js 를 쓸 수 없을 때: 기본 재생 또는 지원 안 함 */
    function startWithout(kind: 'native' | 'none') {
      if (kind === 'none') {
        teardown();
        setStatus({ kind: 'unsupported' });
        return;
      }
      native = true;
      video.addEventListener('error', onNativeError);
      video.src = src;
    }

    video.addEventListener('loadedmetadata', onMetadata, { once: true });
    // MSE 가 없으면(옛 iOS) hls.js 청크를 받지 않는다. iOS 17.1+ 는 ManagedMediaSource 만 있고 hls.js 가 자동으로 쓴다
    const mse = typeof window.MediaSource === 'function' || 'ManagedMediaSource' in window;
    if (!mse) {
      const kind = choosePlayer(false, canPlayNative);
      startWithout(kind === 'hlsjs' ? 'none' : kind);
    } else {
      void import('hls.js/light').then(({ default: Hls }) => {
        if (cancelled) return;
        const kind = choosePlayer(Hls.isSupported(), canPlayNative);
        if (kind !== 'hlsjs') {
          startWithout(kind);
          return;
        }
        let recovered = false;
        const instance = new Hls({ enableWorker: false, startPosition: start ?? -1, liveSyncDurationCount: LIVE_SYNC_SEGMENTS });
        hls = instance;
        hlsRef.current = instance;
        instance.once(Hls.Events.LEVEL_LOADED, (_event, data) => {
          if (cancelled) return;
          const pending = pendingSeek.current;
          if (pending !== null) {
            instance.startLoad(pending);
          } else if (start === null && data.details.live) {
            // 진행 중: EXT-X-START 가 있어도 라이브 끝에서 (hls.js 는 startPosition -1 이면 EXT-X-START 를 먼저 따른다)
            const sync = instance.liveSyncPosition;
            if (sync !== null && Number.isFinite(sync)) instance.startLoad(sync);
          }
        });
        instance.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal || cancelled) return;
          if (data.response?.code === 401) {
            expired();
            return;
          }
          // 디코딩 오류는 한 번 복구를 시도한다(hls.js 권장). 그 밖(네트워크·404 등)은 오류 화면 → 다시 시도
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
            recovered = true;
            instance.recoverMediaError();
            return;
          }
          fail();
        });
        instance.loadSource(src);
        instance.attachMedia(video);
      }, () => {
        // 청크를 받지 못함(오프라인·배포 교체) — 다시 시도로 다시 받는다
        fail();
      });
    }

    return () => {
      cancelled = true;
      teardown();
    };
  }, [src, attempt]);

  // 처음 그릴 때 포커스 ([체류 전체 영상으로] 로 돌아온 경우)
  useEffect(() => {
    if (autoFocus) firstActionRef.current?.focus();
    // 처음 한 번만 — 이후 autoFocus 값이 바뀌어도 포커스를 옮기지 않는다
  }, []);

  // 재생 중 오류로 바뀌어 포커스가 사라졌으면(영상 요소가 빠져 body 로 떨어짐) 새로 보이는 버튼으로 (검토 S4)
  useEffect(() => {
    if (status.kind === 'playing') return;
    const active = document.activeElement;
    if (!active || active === document.body) (retryRef.current ?? fallbackRef.current)?.focus();
  }, [status.kind]);

  // 상자 전체 화면 상태 (자체 컨트롤의 버튼 모양)
  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement !== null && document.fullscreenElement === boxRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  /** 이동. 아래 버튼([처음부터] 등)은 이동하고 재생, 막대·키보드는 재생 상태를 그대로 둔다(play = false) */
  function seek(sec: number | null, play = true) {
    const v = videoRef.current;
    if (!v || sec === null) return;
    if (v.readyState < HTMLMediaElement.HAVE_METADATA) {
      // 메타데이터 전 — 시작 위치가 덮어쓰지 않게 기억해 두고 거기서 시작한다
      pendingSeek.current = sec;
      const h = hlsRef.current;
      if (h && h.levels.length > 0) h.startLoad(sec);
    } else {
      v.currentTime = sec;
    }
    if (play) void v.play().catch(() => undefined);
  }

  /** 자체 막대·키보드 이동 — 체류 구간 안 위치(초)로. 구간 밖 값은 가장자리로 */
  function seekStay(position: number) {
    const r = recRef.current;
    const target = stayTime(r, position);
    setPos(stayPosition(r, target));
    seek(target, false);
  }

  function nudge(delta: number) {
    const v = videoRef.current;
    if (v) seekStay(stayPosition(recRef.current, v.currentTime) + delta);
  }

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    // 목록 끝에서 저절로 끝나면(ended) paused 는 false 로 남는다 — 그때도 다시 재생
    if (v.paused || v.ended) void v.play().catch(() => undefined);
    else v.pause();
  }

  function toggleMute() {
    const v = videoRef.current;
    if (v) v.muted = !v.muted;
  }

  function toggleFullscreen() {
    const box = boxRef.current;
    const v = videoRef.current;
    if (!box || !v) return;
    if (fsMode === 'element') {
      if (document.fullscreenElement === box) void document.exitFullscreen().catch(() => undefined);
      else void box.requestFullscreen().catch(() => undefined);
    } else if (fsMode === 'video') {
      // iPhone: 기본 플레이어로 — 그 화면의 막대는 목록 전체 길이지만 구간 제한(onSeeking·onTimeUpdate)은 그대로 걸린다
      try {
        (v as HTMLVideoElement & { webkitEnterFullscreen?: () => void }).webkitEnterFullscreen?.();
      } catch {
        // 메타데이터 전에는 들어갈 수 없다(InvalidStateError) — 무시
      }
    }
  }

  /** 막대를 끄는 동안 표시 — 손을 떼면(막대 밖에서 떼도) 푼다 */
  function startScrub() {
    scrubbing.current = true;
    const end = () => {
      scrubbing.current = false;
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  /**
   * 자체 컨트롤 키보드 (끝난 체류만 — live 는 기본 controls 가 처리): Space·K 재생/일시정지, ←/→ 5 s, Home/End 처음/끝,
   * M 음소거, F 전체 화면. 버튼 위의 Space·Enter 는 그 버튼의 기본 동작. 막대에서는 ↑/↓·PageUp/PageDown 도 이동.
   */
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const r = recRef.current;
    if (r.live || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const onButton = e.target instanceof HTMLButtonElement;
    const onRange = e.target instanceof HTMLInputElement;
    switch (e.key) {
      case ' ':
      case 'k':
      case 'K':
        if (onButton && e.key === ' ') return;
        togglePlay();
        break;
      case 'ArrowLeft':
        nudge(-SEEK_STEP_SEC);
        break;
      case 'ArrowRight':
        nudge(SEEK_STEP_SEC);
        break;
      case 'ArrowDown':
      case 'ArrowUp':
        if (!onRange) return;
        nudge(e.key === 'ArrowUp' ? SEEK_STEP_SEC : -SEEK_STEP_SEC);
        break;
      case 'PageDown':
      case 'PageUp':
        if (!onRange) return;
        nudge(e.key === 'PageUp' ? 2 * SEEK_STEP_SEC : -2 * SEEK_STEP_SEC);
        break;
      case 'Home':
        seekStay(0);
        break;
      case 'End':
        seekStay(stayTotal(r) ?? 0);
        break;
      case 'm':
      case 'M':
        toggleMute();
        break;
      case 'f':
      case 'F':
        toggleFullscreen();
        break;
      default:
        return;
    }
    e.preventDefault();
  }

  /** 라이브 끝 근처 (hls.js 는 liveSyncPosition, Safari 는 seekable 끝 − 3 s) */
  function goLive() {
    const v = videoRef.current;
    if (!v) return;
    const sync = hlsRef.current?.liveSyncPosition;
    seek(typeof sync === 'number' && Number.isFinite(sync) ? sync : nativeLiveEdge(v));
  }

  function onTimeUpdate() {
    const v = videoRef.current;
    const r = recRef.current;
    if (!v) return;
    if (!v.paused && reachedOut(r, v.currentTime)) {
      v.pause();
      if (r.outSec !== null) v.currentTime = r.outSec;
    }
    if (!r.live && !scrubbing.current) setPos(stayPosition(r, v.currentTime));
  }

  function onPlay() {
    // 끝(outSec)에서 멈춘 뒤 다시 재생 → 처음(inSec)부터
    const v = videoRef.current;
    const r = recRef.current;
    if (v && reachedOut(r, v.currentTime)) v.currentTime = r.inSec;
    setPlaying(true);
  }

  function onSeeking() {
    // 끝난 체류는 구간 밖으로 탐색할 수 없다 — 자체 막대는 범위가 구간이지만 iPhone 전체 화면(기본 플레이어)·시스템 미디어
    // 조작·ended 뒤 재생(맨 앞으로 감)은 목록 전체를 움직인다. 영상이 없을 때(다시 불러오는 중)는 건드리지 않는다
    const v = videoRef.current;
    if (!v || v.readyState < HTMLMediaElement.HAVE_METADATA) return;
    const back = clampToStay(recRef.current, v.currentTime);
    if (back !== null) v.currentTime = back;
  }

  if (status.kind !== 'playing') {
    return (
      <div className="clip-note" role="status">
        <p>
          {status.kind === 'unsupported'
            ? '이 브라우저는 체류 전체 영상 재생을 지원하지 않습니다.'
            : '체류 전체 영상을 불러오지 못했습니다.'}
        </p>
        <div className="clip__bar">
          {status.kind === 'error' ? (
            <button
              ref={retryRef}
              type="button"
              className="btn btn--secondary btn--small"
              onClick={() => {
                // 영상 요소가 다시 그려진 뒤에 플레이어를 만든다(오류 화면에는 video 가 없다)
                setStatus({ kind: 'playing' });
                setAttempt((n) => n + 1);
              }}
            >
              다시 시도
            </button>
          ) : null}
          {onFallback ? (
            <button ref={fallbackRef} type="button" className="btn btn--ghost btn--small" onClick={onFallback}>
              이벤트 영상으로 보기
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const leave = leaving ? leaveMomentSec(rec) : null;
  /** 끝난 체류의 구간 길이 — null(진행 중)이면 기본 controls */
  const total = stayTotal(rec);
  const shownPos = total === null ? 0 : Math.min(pos, total);
  return (
    <div className="clip">
      {/* 진행 중·끝남이 같은 상자·같은 video 를 쓴다 — live → 끝남 전환에서 영상 요소가 다시 만들어지지 않게 */}
      <div ref={boxRef} className={total === null ? 'rp' : 'rp rp--own'} onKeyDown={onKeyDown}>
        <video
          ref={videoRef}
          className="clip__video"
          controls={rec.live}
          playsInline
          preload="metadata"
          aria-label={rec.live ? '체류 실시간 영상' : '체류 전체 영상'}
          onTimeUpdate={onTimeUpdate}
          onPlay={onPlay}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onSeeking={onSeeking}
          onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
          onWaiting={() => setWaiting(true)}
          onPlaying={() => setWaiting(false)}
          onCanPlay={() => setWaiting(false)}
          onEmptied={() => {
            setWaiting(false);
            setPlaying(false);
          }}
          onClick={
            total === null
              ? undefined
              : () => {
                  // 기본 controls 가 없으므로 영상을 누르면 재생/일시정지. 이어서 키보드(Space·←/→)를 쓸 수 있게 포커스를 상자 안으로
                  togglePlay();
                  playButtonRef.current?.focus({ preventScroll: true });
                }
          }
        >
          이 브라우저는 영상 재생을 지원하지 않습니다.
        </video>
        {total !== null && waiting ? (
          <span className="rp__wait" aria-hidden="true">
            <span className="spinner__dot" />
          </span>
        ) : null}
        {total !== null ? (
          <div className="rp__controls" role="group" aria-label="영상 조작">
            <button
              ref={playButtonRef}
              type="button"
              className="rp__btn"
              aria-label={playing ? '일시정지' : '재생'}
              onClick={togglePlay}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={playing ? 'M6 5h4v14H6zM14 5h4v14h-4z' : 'M8 5v14l11-7L8 5Z'} />
              </svg>
            </button>
            <span className="rp__seek">
              <svg className="rp__track" aria-hidden="true" focusable="false">
                <rect className="rp__track-bg" width="100%" height="100%" rx="2" />
                <rect className="rp__track-fill" width={`${((shownPos / (total || 1)) * 100).toFixed(2)}%`} height="100%" rx="2" />
              </svg>
              <input
                type="range"
                className="rp__range"
                min={0}
                max={total}
                step="any"
                value={shownPos}
                aria-label="재생 위치"
                aria-valuetext={stayValueText(shownPos, total)}
                onChange={(e) => seekStay(Number(e.currentTarget.value))}
                onPointerDown={startScrub}
              />
            </span>
            <span className="rp__time" aria-hidden="true">
              {formatClock(shownPos)} / {formatClock(total)}
            </span>
            <button type="button" className="rp__btn" aria-label="음소거" aria-pressed={muted} onClick={toggleMute}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path
                  d={
                    muted
                      ? 'M4 9v6h4l5 4V5L8 9H4ZM15.3 9.7l1.4-1.4 5 5-1.4 1.4-5-5ZM20.3 8.3l1.4 1.4-5 5-1.4-1.4 5-5Z'
                      : 'M4 9v6h4l5 4V5L8 9H4ZM16 8.5v7a4 4 0 0 0 0-7Z'
                  }
                />
              </svg>
            </button>
            {fsMode !== 'none' ? (
              <button
                type="button"
                className="rp__btn"
                aria-label={fullscreen ? '전체 화면 끝내기' : '전체 화면'}
                onClick={toggleFullscreen}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d={
                      fullscreen
                        ? 'M8 5h2v5H5V8h3V5Zm6 0h2v3h3v2h-5V5ZM5 14h5v5H8v-3H5v-2Zm9 0h5v2h-3v3h-2v-5Z'
                        : 'M5 5h5v2H7v3H5V5Zm9 0h5v5h-2V7h-3V5ZM5 14h2v3h3v2H5v-5Zm12 0h2v5h-5v-2h3v-3Z'
                    }
                  />
                </svg>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="clip__bar">
        <span className="muted">{recordingNote(rec, leaving)}</span>
        <span className="clip__actions">
          {rec.live ? (
            <>
              <button ref={firstActionRef} type="button" className="btn btn--ghost btn--small" onClick={() => seek(rec.inSec)}>
                처음부터 보기
              </button>
              <button type="button" className="btn btn--ghost btn--small" onClick={goLive}>
                실시간으로
              </button>
            </>
          ) : leave !== null ? (
            <button ref={firstActionRef} type="button" className="btn btn--ghost btn--small" onClick={() => seek(leave)}>
              떠나는 순간
            </button>
          ) : (
            <button ref={firstActionRef} type="button" className="btn btn--ghost btn--small" onClick={() => seek(rec.inSec)}>
              처음부터
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

/** Safari 기본 재생의 라이브 끝 근처. 탐색 구간을 모르면 null */
function nativeLiveEdge(v: HTMLVideoElement): number | null {
  if (v.seekable.length === 0) return null;
  return Math.max(0, v.seekable.end(v.seekable.length - 1) - NATIVE_LIVE_BACKOFF_SEC);
}
