import { useEffect, useRef, useState } from 'react';
import type HlsType from 'hls.js/light';
import type { Recording } from '../api/types';
import { choosePlayer, leaveMomentSec, needsReload, reachedOut, recordingNote, recordingStart } from '../lib/recording';

interface Props {
  rec: Recording;
  /** 자리 떠남(ENDED) 카드 — 처음부터 재생 + [떠나는 순간] */
  leaving: boolean;
  /** 이벤트 클립으로 돌아가기 (클립이 있을 때만) */
  onFallback: (() => void) | null;
}

type Status = { kind: 'playing' } | { kind: 'error' } | { kind: 'unsupported' };

/**
 * 체류 전체 녹화 재생 (사용자 결정 12-04, lib/recording.ts). 유튜브 실시간처럼 하나의 영상으로 — 진행 중이면 라이브.
 * - Safari: 기본 HLS(video.src = 같은 출처 m3u8, 쿠키). 그 밖: hls.js light 를 이 영상을 열 때만 동적 import(별도 청크),
 *   enableWorker:false(CSP worker-src 불필요 — 변환은 메인 스레드), MSE 의 blob: 은 서버 CSP media-src 에 있다.
 * - 끝난 체류는 inSec 에서 시작해 outSec 에서 멈춘다(timeupdate 감시). 멈춘 뒤 다시 재생하면 inSec 부터.
 * - 대화상자를 닫으면(언마운트) hls.destroy() + video src 정리 — 조각 요청이 남지 않게.
 * - 재조회로 rec 가 바뀌어도(live → 끝남, outSec 갱신) 재생 목록 주소가 같으면 플레이어를 다시 만들지 않는다.
 */
export function RecordingPlayer({ rec, leaving, onFallback }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  /** 최신 녹화 값 — 멈춤 판단·버튼이 재조회 결과(live·outSec 변화)를 따르게 */
  const recRef = useRef(rec);
  recRef.current = rec;
  const [status, setStatus] = useState<Status>({ kind: 'playing' });
  /** 다시 시도·다시 불러오기 신호 */
  const [attempt, setAttempt] = useState(0);
  /** 다시 불러올 때 이어 갈 재생 위치 (null = 처음 규칙: recordingStart)와, 재생 중이었으면 이어서 재생 */
  const resumeAt = useRef<number | null>(null);
  const resumePlay = useRef(false);
  /** 플레이어를 만들 때 쓴 녹화 값 — 재조회 결과와 비교한다 */
  const [loaded, setLoaded] = useState(rec);
  if (loaded !== rec && needsReload(loaded, rec)) {
    // 렌더 중 상태 맞추기(React 권장 방식): 재생 목록을 다시 불러오고 지금 위치에서 이어 간다
    const v = videoRef.current;
    resumeAt.current = v && Number.isFinite(v.currentTime) && v.currentTime > 0 ? v.currentTime : null;
    resumePlay.current = !!v && !v.paused;
    setLoaded(rec);
    setStatus({ kind: 'playing' });
    setAttempt((n) => n + 1);
  }
  const src = rec.hls;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;
    let hls: HlsType | null = null;

    const start = resumeAt.current ?? recordingStart(recRef.current);
    const autoplay = resumePlay.current;
    resumeAt.current = null;
    resumePlay.current = false;
    const native = choosePlayer(video.canPlayType('application/vnd.apple.mpegurl'), false) === 'native';

    function onNativeMetadata() {
      const v = videoRef.current;
      if (!v) return;
      if (start !== null) v.currentTime = start;
      if (autoplay) void v.play().catch(() => undefined);
    }
    function onNativeError() {
      if (!cancelled) setStatus({ kind: 'error' });
    }

    if (native) {
      video.addEventListener('loadedmetadata', onNativeMetadata, { once: true });
      video.addEventListener('error', onNativeError);
      video.src = src;
    } else {
      void import('hls.js/light').then(({ default: Hls }) => {
        if (cancelled) return;
        if (choosePlayer('', Hls.isSupported()) !== 'hlsjs') {
          setStatus({ kind: 'unsupported' });
          return;
        }
        let recovered = false;
        hls = new Hls({ enableWorker: false, startPosition: start ?? -1 });
        hlsRef.current = hls;
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal || cancelled) return;
          // 디코딩 오류는 한 번 복구를 시도한다(hls.js 권장). 그 밖(네트워크·401·404 등)은 오류 화면 → 다시 시도
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
            recovered = true;
            hls?.recoverMediaError();
            return;
          }
          setStatus({ kind: 'error' });
        });
        if (autoplay) {
          hls.once(Hls.Events.MANIFEST_PARSED, () => {
            if (!cancelled) void video.play().catch(() => undefined);
          });
        }
        hls.loadSource(src);
        hls.attachMedia(video);
      }, () => {
        // 청크를 받지 못함(오프라인·배포 교체) — 다시 시도로 다시 받는다
        if (!cancelled) setStatus({ kind: 'error' });
      });
    }

    return () => {
      cancelled = true;
      video.removeEventListener('loadedmetadata', onNativeMetadata);
      video.removeEventListener('error', onNativeError);
      hls?.destroy();
      hlsRef.current = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [src, attempt]);

  function seek(sec: number | null) {
    const v = videoRef.current;
    if (!v || sec === null) return;
    v.currentTime = sec;
    void v.play().catch(() => undefined);
  }

  /** 라이브 끝 근처 (hls.js 는 liveSyncPosition, Safari 는 seekable 끝 − 3 s) */
  function goLive() {
    const v = videoRef.current;
    if (!v) return;
    const sync = hlsRef.current?.liveSyncPosition;
    if (typeof sync === 'number' && Number.isFinite(sync)) seek(sync);
    else if (v.seekable.length > 0) seek(Math.max(0, v.seekable.end(v.seekable.length - 1) - 3));
  }

  function onTimeUpdate() {
    const v = videoRef.current;
    const r = recRef.current;
    if (!v || v.paused || !reachedOut(r, v.currentTime)) return;
    v.pause();
    if (r.outSec !== null) v.currentTime = r.outSec;
  }

  function onPlay() {
    // 끝(outSec)에서 멈춘 뒤 다시 재생 → 처음(inSec)부터
    const v = videoRef.current;
    const r = recRef.current;
    if (v && reachedOut(r, v.currentTime)) v.currentTime = r.inSec;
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
            <button type="button" className="btn btn--ghost btn--small" onClick={onFallback}>
              이벤트 영상으로 보기
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const leave = leaving ? leaveMomentSec(rec) : null;
  return (
    <div className="clip">
      <video
        ref={videoRef}
        className="clip__video"
        controls
        playsInline
        preload="metadata"
        aria-label={rec.live ? '체류 실시간 영상' : '체류 전체 영상'}
        onTimeUpdate={onTimeUpdate}
        onPlay={onPlay}
      >
        이 브라우저는 영상 재생을 지원하지 않습니다.
      </video>
      <div className="clip__bar">
        <span className="muted">{recordingNote(rec, leaving)}</span>
        <span className="clip__actions">
          {rec.live ? (
            <>
              <button type="button" className="btn btn--ghost btn--small" onClick={() => seek(rec.inSec)}>
                처음부터 보기
              </button>
              <button type="button" className="btn btn--ghost btn--small" onClick={goLive}>
                실시간으로
              </button>
            </>
          ) : leave !== null ? (
            <button type="button" className="btn btn--ghost btn--small" onClick={() => seek(leave)}>
              떠나는 순간
            </button>
          ) : (
            <button type="button" className="btn btn--ghost btn--small" onClick={() => seek(rec.inSec)}>
              처음부터
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
