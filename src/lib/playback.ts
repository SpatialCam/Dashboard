import type { Clip } from '../api/types';

/*
 * 클립 재생 시작 위치 (사용자 결정 12-04: "이벤트 몇 초 전부터 재생").
 *
 * 엣지 클립 병합(D)으로 판정 시각이 가까운 이벤트 여러 개가 클립 하나를 함께 쓴다 — 클립 창은 합집합이라
 * 클립 맨 앞이 그 이벤트의 앞부분이 아닐 수 있다. 그래서 이벤트마다 "자기 창 시작"(그 이벤트 순간 − 자기 PRE:
 * 체류 STARTED 3 s, 그 밖 8 s)부터 재생한다. 앞부분은 되감아 볼 수 있다.
 *
 * - 서버가 그 값을 `clip.playFromSec`(클립 시작으로부터 초)로 준다. 서버가 이벤트 종류·체류 phase 와 서버 설정 PRE 로
 *   계산한다(proto 변경 없음 — 12-04 결정). 그래서 PRE 값은 화면에 두지 않는다.
 * - 값이 없거나(옛 서버·옛 엣지) 숫자가 아니면 지금 규칙 = 감지 순간(`eventTime − startTime`)으로 후퇴한다.
 *   서버는 병합으로 연결된 이벤트에도 `eventTime` 을 그 이벤트 자기 시각으로 준다(VM 서버 2742198) → 후퇴해도 자기 순간이다.
 * - "감지 시점으로" 버튼은 언제나 감지 순간으로 간다.
 */

type ClipTimes = Pick<Clip, 'startTime' | 'eventTime' | 'playFromSec'>;

/** 감지 순간 = eventTime − startTime (초). 계산이 안 되거나 0 이하(클립 맨 앞)면 null — 따로 이동할 곳이 없다. */
export function eventMomentSec(clip: ClipTimes): number | null {
  const sec = (Date.parse(clip.eventTime) - Date.parse(clip.startTime)) / 1000;
  return Number.isFinite(sec) && sec > 0 ? sec : null;
}

/** 영상 길이를 알면 그 안(< 길이)일 때만 이동한다. 길이를 모르면(메타데이터 전·무한) 막지 않는다. */
function insideClip(sec: number, durationSec: number): boolean {
  return !Number.isFinite(durationSec) || sec < durationSec;
}

/**
 * 재생 시작 위치(초). null = 이동하지 않음(클립 맨 앞부터).
 * - `playFromSec` 가 유한한 숫자면 0 아래는 0 으로 올린다(창 시작이 클립보다 앞 — 링이 덜 찼거나 truncated).
 *   길이 이상이면 이동하지 않는다: 끝으로 보내면 마지막 프레임에 멈춘 화면만 보이므로 맨 앞이 낫다.
 * - 아니면 감지 순간(`eventMomentSec`), 길이 안일 때만.
 */
export function playbackStart(clip: ClipTimes, durationSec: number = Number.NaN): number | null {
  const from = clip.playFromSec;
  if (typeof from === 'number' && Number.isFinite(from)) {
    const sec = Math.max(0, from);
    return insideClip(sec, durationSec) ? sec : null;
  }
  const moment = eventMomentSec(clip);
  return moment !== null && insideClip(moment, durationSec) ? moment : null;
}

/** 초 표시: 정수에 가까우면 정수("8"), 아니면 소수 한 자리("3.5"). */
export function formatSec(sec: number): string {
  const tenths = Math.round(sec * 10) / 10;
  return Number.isInteger(tenths) ? String(tenths) : tenths.toFixed(1);
}

/** 감지 순간과 시작 위치가 이만큼 안이면 같은 곳으로 본다 (표시 반올림 0.1 s 의 절반). */
const SAME_SPOT_SEC = 0.05;

/**
 * "감지 시점으로" 버튼이 갈 곳 = 감지 순간, 단 영상 길이를 알면 그 안일 때만(잘린 클립에서 버튼이 아무 일도 안 하지 않게).
 * null 이면 버튼을 숨긴다.
 */
export function eventSeekTarget(clip: ClipTimes, durationSec: number = Number.NaN): number | null {
  const moment = eventMomentSec(clip);
  return moment !== null && insideClip(moment, durationSec) ? moment : null;
}

/**
 * iOS Safari 는 loadedmetadata 때의 currentTime 이동을 무시할 수 있다(검토 P2) → 처음 재생할 때 한 번만 다시 이동할지.
 * 아직 맨 앞(0.05 s 미만)에 있을 때만 — 사용자가 직접 옮긴 위치(앞부분 되감기 등)는 건드리지 않는다.
 * 0.5 s 안쪽 시작점은 차이가 작아 다시 이동하지 않는다.
 */
export function shouldRetrySeek(currentTimeSec: number, startSec: number | null): boolean {
  return startSec !== null && startSec > 0.5 && currentTimeSec < 0.05;
}

/**
 * 영상 아래 안내 문구. 이동이 없고 감지 순간도 모르면 null(문구 없음).
 * 영상 길이를 알면(loadedmetadata 뒤) 실제 이동과 같은 규칙으로 다시 계산한다 — 잘린 클립에서 문구와 재생 위치가 어긋나지 않게(검토 P1).
 * 감지 순간이 영상 밖이면 감지 순간을 모르는 것으로 본다.
 * - 시작 위치가 감지 순간보다 앞: "감지 N초 전부터 재생합니다." (보통 — 시작 위치가 0 이어도 같다)
 * - 시작 위치 = 감지 순간(옛 서버 후퇴): "감지 시점(N초)부터 재생합니다." (지금까지의 문구)
 * - 감지 순간을 모르거나 시작 위치가 그보다 뒤: "N초 지점부터 재생합니다."
 */
/** 이벤트 순간을 부르는 말 — 보통은 "감지", 체류 끝(자리 떠남)은 "떠나기 N초 전" · "떠난 시점" (12-04) */
export interface MomentWords {
  before: string;
  at: string;
}

export const DETECT_WORDS: MomentWords = { before: '감지', at: '감지 시점' };
export const LEAVE_WORDS: MomentWords = { before: '떠나기', at: '떠난 시점' };

export function playbackNote(
  clip: ClipTimes,
  durationSec: number = Number.NaN,
  words: MomentWords = DETECT_WORDS,
): string | null {
  const start = playbackStart(clip, durationSec);
  const moment = eventSeekTarget(clip, durationSec);
  if (moment !== null) {
    const from = start ?? 0;
    if (moment - from > SAME_SPOT_SEC) return `${words.before} ${formatSec(moment - from)}초 전부터 재생합니다.`;
    if (from - moment <= SAME_SPOT_SEC) return `${words.at}(${formatSec(moment)}초)부터 재생합니다.`;
    // 시작 위치가 감지 순간보다 뒤(있어서는 안 되는 값) — 사실대로 위치만 말한다
    return `${formatSec(from)}초 지점부터 재생합니다.`;
  }
  return start !== null && start > 0 ? `${formatSec(start)}초 지점부터 재생합니다.` : null;
}
