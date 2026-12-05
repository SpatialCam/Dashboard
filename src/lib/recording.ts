import type { Recording } from '../api/types';

/*
 * 체류 전체 녹화(HLS) 재생 규칙 (사용자 결정 12-04, 서버 078c800) — React·DOM·hls.js 없이 시험한다.
 *
 * - 서버가 같은 출처에서 재생 목록·조각을 프록시한다(쿠키 인증, 상대 URI) → CSP connect-src·CORS 변경 없음, media-src 에 blob: 만.
 * - MSE(MediaSource·ManagedMediaSource)가 있으면 hls.js light 를 동적 import(enableWorker:false), 없을 때만 기본 HLS
 *   (video.src = m3u8). 12-05 사용자 결정 — Chrome 158 이 canPlayType 에 "maybe" 를 주는데 그 기본 재생은 live 에서
 *   seekable 을 주지 않아 [처음부터 보기]가 안 됐다(verify1204 실측). hls.js 공식 권장 순서.
 * - 끝난 체류: inSec 에서 시작, outSec 에서 멈춤. 진행 중(live): 라이브 끝 근처에서 재생, [처음부터 보기] 로 inSec.
 * - 자리 떠남(ENDED) 카드: 처음(inSec)부터 + [떠나는 순간](outSec − LEAVE_LEAD_SEC).
 */

export type PlayerKind = 'native' | 'hlsjs' | 'none';

/**
 * 재생 방식 고르기 (12-05 사용자 결정: hls.js 우선).
 * - hlsSupported = Hls.isSupported() 결과. MSE 가 없으면 hls.js 청크를 받지 않고 false 로 부른다.
 * - canPlayNative = video.canPlayType('application/vnd.apple.mpegurl') ("" | "maybe" | "probably").
 * hls.js 가 되면 hls.js(Chrome·Edge·Firefox·맥 Safari·iOS 17.1+ ManagedMediaSource), 안 되면 기본 재생(MSE 없는 옛 iOS),
 * 둘 다 안 되면 none.
 */
export function choosePlayer(hlsSupported: boolean, canPlayNative: string): PlayerKind {
  if (hlsSupported) return 'hlsjs';
  return canPlayNative === 'probably' || canPlayNative === 'maybe' ? 'native' : 'none';
}

/**
 * 라이브 재생 지연 = 조각 몇 개 뒤 (hls.js liveSyncDurationCount, 기본 3). 10 s 조각이라 2 → 약 20 s (12-05 사용자 결정).
 * 1 은 조각이 조금만 늦어도 멈춘다. 기본 재생(옛 iOS)에는 적용되지 않는다.
 */
export const LIVE_SYNC_SEGMENTS = 2;

/**
 * 재생 목록 주소는 같은 출처의 서버 경로만 받는다 — 절대 URL·다른 출처·프로토콜 상대(//) 는 쓰지 않는다.
 * event_id = "<camera_id>-<숫자>-<숫자>", camera_id 는 [A-Za-z0-9._:-] (서버 검토 12-04) → 퍼센트 인코딩 여부와 관계없이
 * 받을 문자 집합으로 좁히고, 경로를 벗어날 수 있는 "."·".." 세그먼트와 인코딩된 / \ . (%2F %5C %2E)는 거부한다.
 */
const HLS_PATH = /^\/api\/events\/([A-Za-z0-9._:~%-]+)\/hls\/index\.m3u8$/;

export function validHlsPath(path: string): boolean {
  const m = HLS_PATH.exec(path);
  if (!m) return false;
  const id = m[1] ?? '';
  return id !== '.' && id !== '..' && !/%(2f|5c|2e)/i.test(id);
}

/**
 * 서버 값 → 쓸 수 있는 녹화 또는 null(지금처럼 이벤트 클립). 이상한 값은 버린다.
 * inSec ≥ 0, live 가 아니면 outSec > inSec, live 면 outSec 은 무시(null).
 */
export function validRecording(raw: unknown): Recording | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.hls !== 'string' || !validHlsPath(r.hls)) return null;
  if (typeof r.live !== 'boolean') return null;
  if (typeof r.inSec !== 'number' || !Number.isFinite(r.inSec) || r.inSec < 0) return null;
  if (r.live) return { hls: r.hls, live: true, inSec: r.inSec, outSec: null };
  if (typeof r.outSec !== 'number' || !Number.isFinite(r.outSec) || r.outSec <= r.inSec) return null;
  return { hls: r.hls, live: false, inSec: r.inSec, outSec: r.outSec };
}

/**
 * 체류 대표 사진 링크 (서버 recording.posterUrl — 같은 체류 STARTED 클립의 keyframe, 12-05). 쓸 수 있는 녹화일 때만,
 * 빈 값·문자열이 아닌 값·필드 없음(옛 서버)은 null → 카드는 "미리보기 없음". clip.keyframeUrl 과 같은 서명 링크(10분)라
 * 같은 방식으로 다룬다 — useSignedSrc 를 거쳐 img 로만, 만료되면 목록 재조회.
 */
export function recordingPoster(raw: unknown): string | null {
  if (!validRecording(raw)) return null;
  const url = (raw as Record<string, unknown>).posterUrl;
  return typeof url === 'string' && url.trim() !== '' ? url : null;
}

/** [떠나는 순간] = 나가기 이만큼 전부터 (초) */
export const LEAVE_LEAD_SEC = 5;

/**
 * 처음 재생 위치(재생 목록 시간축, 초). null = 플레이어에 맡김(live: 라이브 끝 근처).
 * 끝난 체류는 언제나 inSec — 자리 떠남 카드도 "처음부터"(사용자 결정).
 */
export function recordingStart(rec: Recording): number | null {
  return rec.live ? null : rec.inSec;
}

/** [떠나는 순간] 이 갈 곳. 진행 중이거나 끝을 모르면 null(버튼 숨김). inSec 보다 앞으로는 가지 않는다 */
export function leaveMomentSec(rec: Recording): number | null {
  if (rec.live || rec.outSec === null) return null;
  return Math.max(rec.inSec, rec.outSec - LEAVE_LEAD_SEC);
}

/** outSec 에 닿았다고 보는 여유 (초) */
const OUT_EPS = 0.05;

/** 끝난 체류에서 재생이 outSec 에 닿았는가 (멈출 때). 진행 중이면 언제나 false */
export function reachedOut(rec: Recording, currentTime: number): boolean {
  return !rec.live && rec.outSec !== null && Number.isFinite(currentTime) && currentTime >= rec.outSec - OUT_EPS;
}

/**
 * 재생 목록을 다시 불러온 뒤 이어 갈 위치와 자동 재생 여부.
 * - 위치를 모르면(0·NaN) 처음 규칙(recordingStart)으로 — at null.
 * - 끝난 체류로 바뀌었는데 이미 outSec 이상을 보고 있었으면(라이브 끝을 보던 중) outSec 에 두고 멈춘다 —
 *   자동 재생하면 onPlay 가 "끝에서 다시 재생 = 처음부터" 로 보고 inSec 으로 되돌린다 (검토 S3).
 */
export function resumeAfterReload(next: Recording, currentTime: number, playing: boolean): { at: number | null; play: boolean } {
  if (!Number.isFinite(currentTime) || currentTime <= 0) return { at: null, play: playing };
  if (reachedOut(next, currentTime)) return { at: next.outSec, play: false };
  return { at: currentTime, play: playing };
}

/**
 * 재조회로 녹화 값이 바뀌었을 때 재생 목록을 다시 불러와야 하는가 (서버 검토 12-04):
 * - 재생 목록 주소가 바뀜
 * - 진행 중(live)이던 체류의 inSec 이 바뀜(드물게 창 시작이 앞당겨짐)
 * - 진행 중 ↔ 끝남(live 가 바뀜) — 끝(ENDLIST)과 멈출 위치를 확실히 반영. 끝남 → 진행 중은 드물다
 * 끝난 체류의 outSec 만 바뀌는 등 나머지는 다시 불러오지 않는다(멈춤 판단은 최신 값을 읽는다).
 * 다시 불러올 때 재생 위치는 resumeAfterReload 로 이어 간다(RecordingPlayer).
 */
export function needsReload(prev: Recording, next: Recording): boolean {
  if (prev.hls !== next.hls || prev.live !== next.live) return true;
  return prev.live && prev.inSec !== next.inSec;
}

/*
 * 끝난 체류의 자체 컨트롤 (12-05 사용자 결정 "(나) 자체 탐색 막대").
 * 재생 목록은 10 s 조각을 이은 것이라 체류(in–out)보다 길다(예: 목록 42 s, 체류 31 s). 기본 controls 는 목록 전체 길이를
 * 보여 "41초인데 31초까지만 재생된다" 로 보였다 — 서버는 조각 단위로만 자를 수 있다. 그래서 끝난 체류는 막대·시간을
 * 체류 구간 기준(0 = inSec, 끝 = outSec)으로 직접 그린다. 진행 중(live)과 이벤트 클립은 기본 controls 그대로.
 */

/** 체류 구간 길이(초). 진행 중이거나 끝을 모르면 null → 자체 컨트롤을 쓰지 않는다 */
export function stayTotal(rec: Recording): number | null {
  if (rec.live || rec.outSec === null) return null;
  return Math.max(0, rec.outSec - rec.inSec);
}

/** 영상 시각 → 체류 구간 안 위치(0 … 길이). 구간 밖·모르는 값은 가장자리로 */
export function stayPosition(rec: Recording, currentTime: number): number {
  const total = stayTotal(rec);
  if (total === null || !Number.isFinite(currentTime)) return 0;
  return Math.min(total, Math.max(0, currentTime - rec.inSec));
}

/** 체류 구간 안 위치 → 영상 시각. 구간 밖으로는 가지 않는다 */
export function stayTime(rec: Recording, position: number): number {
  const total = stayTotal(rec) ?? 0;
  const p = Number.isFinite(position) ? Math.min(total, Math.max(0, position)) : 0;
  return rec.inSec + p;
}

/** 구간 밖이라고 보는 여유(초) — 탐색 직후 값이 조금 어긋나는 것으로 되돌리지 않게 */
const STAY_EDGE_EPS = 0.3;

/**
 * 영상 위치가 체류 구간을 벗어났으면 되돌릴 시각, 안이면 null. 진행 중이면 언제나 null.
 * 자체 막대는 구간 밖으로 갈 수 없지만, iPhone 전체 화면(기본 플레이어)·시스템 미디어 조작은 목록 전체를 탐색할 수 있다.
 */
export function clampToStay(rec: Recording, currentTime: number): number | null {
  if (rec.live || rec.outSec === null || !Number.isFinite(currentTime)) return null;
  if (currentTime < rec.inSec - STAY_EDGE_EPS) return rec.inSec;
  if (currentTime > rec.outSec + STAY_EDGE_EPS) return rec.outSec;
  return null;
}

/** ←/→ 한 번에 이동하는 초 */
export const SEEK_STEP_SEC = 5;

/** 시계 표기 "0:12" · "12:05" · "1:02:03" (막대 옆 경과/전체) */
export function formatClock(sec: number): string {
  const t = Number.isFinite(sec) ? Math.max(0, Math.floor(sec)) : 0;
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * 막대 옆·화면 낭독기에 쓰는 초 단위 값. 전체 길이는 아래 안내문(recordingNote → formatLength)과 같은 반올림 —
 * 30.733 s 를 한쪽은 "0:30", 다른 쪽은 "31초" 로 적지 않게(verify1204 화면 확인 12-05). 현재 위치는 내림(시계처럼),
 * 다만 끝에 닿으면 전체와 같은 값("0:31 / 0:31").
 */
export function stayDisplaySeconds(position: number, total: number): { elapsed: number; total: number } {
  const whole = Math.max(0, Math.round(Number.isFinite(total) ? total : 0));
  const p = Number.isFinite(position) ? Math.max(0, position) : 0;
  const atEnd = p >= total - OUT_EPS;
  return { elapsed: atEnd ? whole : Math.min(whole, Math.floor(p)), total: whole };
}

/** 막대 옆 경과/전체 ("0:12 / 0:31") */
export function stayClock(position: number, total: number): string {
  const d = stayDisplaySeconds(position, total);
  return `${formatClock(d.elapsed)} / ${formatClock(d.total)}`;
}

/** 화면 낭독기가 읽는 막대 값 ("12초 / 31초") */
export function stayValueText(position: number, total: number): string {
  const d = stayDisplaySeconds(position, total);
  return `${formatLength(d.elapsed)} / ${formatLength(d.total)}`;
}

export type FullscreenMode = 'element' | 'video' | 'none';

/**
 * 전체 화면 방식.
 * - element: 플레이어 상자(영상 + 자체 컨트롤)를 전체 화면으로 — 막대가 그대로 체류 구간 기준(데스크톱·Android·iPadOS).
 * - video: 요소 전체 화면이 없는 iPhone Safari — video.webkitEnterFullscreen(기본 플레이어). 그 화면의 막대는 목록 전체
 *   길이를 보이지만 구간 제한(outSec 정지·clampToStay)은 유지된다. 폰이 주 사용 환경이라 전체 화면을 남긴다(12-05 사용자
 *   결정 (가) — 버튼을 숨기려면 IPHONE_NATIVE_FULLSCREEN 을 false 로).
 * - none: 둘 다 없음 → 버튼 숨김.
 */
export const IPHONE_NATIVE_FULLSCREEN = true;

export function fullscreenMode(elementFullscreen: boolean, videoFullscreen: boolean): FullscreenMode {
  if (elementFullscreen) return 'element';
  return videoFullscreen && IPHONE_NATIVE_FULLSCREEN ? 'video' : 'none';
}

/** 영상 아래 안내 문구 */
export function recordingNote(rec: Recording, leaving: boolean): string {
  if (rec.live) return '지금 머무는 중인 실시간 영상입니다. 처음부터 보려면 ‘처음부터 보기’를 누르세요.';
  const total = rec.outSec === null ? null : Math.max(0, rec.outSec - rec.inSec);
  const length = total === null ? '' : ` (${formatLength(total)})`;
  return leaving ? `머문 시간 전체 영상${length}을 처음부터 재생합니다.` : `머문 시간 전체 영상${length}입니다.`;
}

export function formatLength(sec: number): string {
  const t = Math.max(0, Math.round(sec));
  if (t < 60) return `${t}초`;
  const m = Math.floor(t / 60);
  const s = t % 60;
  return s === 0 ? `${m}분` : `${m}분 ${s}초`;
}
