import type { CandidateFrame, NormalizedBox, Unknown } from '../api/types';

/*
 * 후보 화면의 "비슷한 후보 선택" 버튼의 대상 고르기. pickSimilar = 제안 하나가 가리키는 후보(단방향),
 * similarGroups = 화면이 쓰는 양방향 이웃 묶음.
 *
 * 엣지는 재시작하면 로컬 id(unknown-0 …)를 처음부터 다시 붙인다 → 같은 카메라에 같은 localId 의 서로 다른 사람이
 * 여러 명 있을 수 있다. 그래서 localId 만으로 찾으면 엉뚱한 사람이 고를 수 있다.
 *
 * 서버의 제안 풀이 규칙(LocalIdResolution, 후보 제안 기준 = 그 후보의 감지 시각)을 그대로 따른다:
 *   같은 cameraId·localId 중 detectedAt ≤ 후보의 detectedAt + 5 s 인 최신 행 (detectedAt desc, 같으면 eventId desc).
 * 엣지는 그 시점 자기 갤러리에 있는 id 만 제안하므로, 대상은 같은 실행에서 이 후보보다 먼저(또는 같은 프레임에) 생긴 행이다.
 *
 * 목록(미할당 후보의 최신 N개) 밖의 행 때문에 틀리지 않는다: 목록 안에서 고른 행보다 더 최근인 미할당 행은 반드시 목록
 * 안에 있다. 그 최신 행이 이미 이름이 붙은 행이면 서버가 suggestion.name 을 채워 주므로 이 함수까지 오지 않는다.
 * 남는 한계: 대상 행이 삭제된 사람에 묶여 있으면 서버는 풀지 않고 localId 만 주는데, 이 함수는 그보다 오래된 다른 행을 고를
 * 수 있다(프론트에서는 구분 불가). → 서버 6-3 의 suggestion.targetEventId 가 오면 그것을 우선하고 이 함수는 fallback.
 */

/** 서버 LocalIdResolution.AS_OF_TOLERANCE_SECONDS 와 같은 값. */
export const AS_OF_TOLERANCE_MS = 5_000;

/** ISO-8601 시각 → [epoch ms, ms 아래 자릿수(나노초, 0~999999)]. 서버 시각은 마이크로초까지 올 수 있다. */
function instant(iso: string): [number, number] | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const frac = /\.(\d+)/.exec(iso)?.[1] ?? '';
  const sub = Number((frac.slice(3, 9) + '000000').slice(0, 6));
  return [ms, sub];
}

function compareInstant(a: [number, number], b: [number, number]): number {
  return a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1];
}

/**
 * u 의 제안("다른 후보와 비슷함")이 가리키는 후보. 이름 있는 제안·제안 없음·대상을 정할 수 없으면 null.
 *
 * - 서버 6-3 부터: suggestion.targetEventId 가 그 행이다. 목록(미할당 후보)에 없거나(이미 이름이 붙었거나 삭제된 사람에
 *   묶인 행, 목록 밖) 같은 카메라가 아니면 null. null 이면 대상 없음.
 * - targetEventId 를 모르는 구 서버(undefined)일 때만 아래 as-of 규칙으로 고른다.
 * 규칙상 대상이 u 자신이면 더 오래된 행으로 내려가지 않고 null (서버도 그 행을 가리킨다).
 */
export function pickSimilar(u: Unknown, list: readonly Unknown[]): Unknown | null {
  const s = u.suggestion;
  if (!s || s.name || !s.localId) return null;
  if (s.targetEventId !== undefined) {
    if (s.targetEventId === null || s.targetEventId === u.eventId) return null;
    const target = list.find((c) => c.eventId === s.targetEventId);
    return target && target.cameraId === u.cameraId ? target : null;
  }
  return pickByAsOf(u, s.localId, list);
}

/**
 * 후보마다 "비슷한 후보 선택" 버튼으로 같이 고를 후보들 (eventId → 목록 순서의 후보 배열, 자기 자신 제외).
 *
 * 제안은 단방향이다: 엣지는 새 후보를 그때 자기 갤러리(먼저 생긴 사람들)와만 비교하므로 pickSimilar 는 항상 더 오래된
 * 후보를 가리킨다. 그것만 쓰면 오래된 A 에서 눌렀을 때 A 를 가리키는 나중 후보 B 가 빠진다(12-03 사용자 제보). 그래서
 * 바로 이웃만 양방향으로 묶는다(사용자 결정 12-03 (가)): u 가 가리키는 후보 + u 를 가리키는 후보(같은 카메라 — pickSimilar
 * 가 이미 보장). 사슬을 더 따라가지 않는다 — 이 점수들은 엣지가 "같은 사람" 으로 보지 않은 값이라 건너 건너 가면 다른 사람이
 * 섞이기 쉽다.
 *
 * u 를 가리키는 후보는 u 보다 나중에 감지된 미할당 후보라, u 가 목록(최신 미할당 N개) 안에 있으면 그것들도 목록 안에 있다.
 * pickSimilar 를 후보마다 한 번씩만 부른다 (화면이 카드마다 다시 계산하지 않게).
 */
export function similarGroups(list: readonly Unknown[]): Map<string, Unknown[]> {
  const linked = new Map<string, Set<string>>(list.map((u) => [u.eventId, new Set<string>()]));
  for (const u of list) {
    const target = pickSimilar(u, list);
    if (!target) continue;
    linked.get(u.eventId)?.add(target.eventId);
    linked.get(target.eventId)?.add(u.eventId);
  }
  const groups = new Map<string, Unknown[]>();
  for (const u of list) {
    const ids = linked.get(u.eventId);
    groups.set(u.eventId, ids && ids.size > 0 ? list.filter((c) => ids.has(c.eventId)) : []);
  }
  return groups;
}

/** 구 서버 fallback: 서버 LocalIdResolution 과 같은 규칙으로 직접 고른다. */
function pickByAsOf(u: Unknown, localId: string, list: readonly Unknown[]): Unknown | null {
  const base = instant(u.detectedAt);
  if (!base) return null;
  const limit: [number, number] = [base[0] + AS_OF_TOLERANCE_MS, base[1]];

  let best: Unknown | null = null;
  let bestAt: [number, number] | null = null;
  for (const c of list) {
    if (c.cameraId !== u.cameraId || c.localId !== localId) continue;
    const at = instant(c.detectedAt);
    if (!at || compareInstant(at, limit) > 0) continue;
    const order = bestAt ? compareInstant(at, bestAt) : 1;
    if (!best || order > 0 || (order === 0 && c.eventId > best.eventId)) {
      best = c;
      bestAt = at;
    }
  }
  return best && best.eventId !== u.eventId ? best : null;
}

/**
 * 장면 위에 그릴 박스 (서버 A-2 box, 0–1). 서버가 이미 자르고 반올림하지만, 응답을 그대로 믿지 않고 숫자가 아니거나 크기가
 * 없거나 그림 밖이면 null(박스 없이 장면만), 살짝 넘치면 그림 안으로 자른다.
 */
export function sceneBox(box: NormalizedBox | null | undefined): NormalizedBox | null {
  if (!box) return null;
  const { x, y, w, h } = box;
  if (![x, y, w, h].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  const x1 = Math.min(1, x + w);
  const y1 = Math.min(1, y + h);
  if (x1 <= x0 || y1 <= y0) return null;
  // 넘친 축만 다시 계산한다 — 안 넘친 값은 그대로 둬 부동소수 잡음(0.30000000000000004)을 만들지 않는다
  return {
    x: x0,
    y: y0,
    w: x0 === x && x1 === x + w ? w : x1 - x0,
    h: y0 === y && y1 === y + h ? h : y1 - y0,
  };
}

/**
 * 장면이 후보 사진보다 얼마나 앞·뒤인지 대략값 ("약 1초 전", "약 1분 뒤"). |offsetSec| < 1 이거나 값이 없으면(옛 서버) null.
 * offsetSec = 대표 프레임 사진 시각 − 후보 사진 시각(초). 서버 S6(judged_wall_ms) 부터 판정 시각 기준이라 엣지의 이벤트 시각
 * 앞당김(최대 3.5 s) 오차가 없다(사용자 결정 (가), 12-04 — 12-03 의 "쓰지 않는다" 를 바꿈).
 * 반올림: 60 s 미만은 초, 그 이상은 분, 3600 s 이상은 시간 단위로 반올림. 반올림해 다음 단위에 닿으면 그 단위로
 * (59.6 s → "약 1분"). 부호: 음수 = 후보 사진보다 앞(전), 양수 = 뒤.
 */
export function sceneOffsetLabel(offsetSec: number | null | undefined): string | null {
  if (typeof offsetSec !== 'number' || !Number.isFinite(offsetSec)) return null;
  const abs = Math.abs(offsetSec);
  if (abs < 1) return null;
  const dir = offsetSec < 0 ? '전' : '뒤';
  const sec = Math.round(abs);
  if (sec < 60) return `약 ${sec}초 ${dir}`;
  const min = Math.round(abs / 60);
  if (min < 60) return `약 ${min}분 ${dir}`;
  return `약 ${Math.round(abs / 3600)}시간 ${dir}`;
}

/**
 * 장면 아래 문구. 시간 차가 1 s 이상이면 "약 N초 전 장면", 아니면(또는 옛 서버라 값이 없으면) "장면 전체".
 * local-id 는 같은 track 이 아니라 같은 로컬 id 를 이은 것이라 "같은 사람으로 추정" 으로 약하게 말한다.
 */
export function sceneCaption(frame: Pick<CandidateFrame, 'match' | 'offsetSec'>): string {
  const offset = sceneOffsetLabel(frame.offsetSec);
  const head = offset ? `${offset} 장면` : '장면 전체';
  return frame.match === 'track' ? head : `${head} · 같은 사람으로 추정`;
}

const RANDOM_LOCAL_ID =/^unknown-([0-9a-f]{16})$/i;

/**
 * 화면 표시용 로컬 id. 새 엣지는 unknown-<16 hex>(64비트 무작위)라 길다 → 앞 6자리로 줄인다(unknown-3f9a0c).
 * 옛 unknown-N 과 그 밖의 값은 그대로. 표시 전용 — 비교·요청에는 원래 값을 쓴다.
 */
export function shortLocalId(localId: string): string {
  const m = RANDOM_LOCAL_ID.exec(localId);
  return m?.[1] ? `unknown-${m[1].slice(0, 6)}` : localId;
}
