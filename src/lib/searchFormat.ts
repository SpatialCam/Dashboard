/**
 * 검색 화면의 순수 함수: 검색어 검사, 서버 해석(interpreted) → 사람이 읽는 문구.
 *
 * 종류·주체 이름은 lib/eventKinds.ts 한 곳에서 가져온다(카드와 같은 이름). `npm run test` 는 tests/resolve-ts.mjs hook 으로
 * 확장자 없는 상대 import 를 풀어 번들러 없이도 이 import 를 읽는다.
 *
 * 시각은 서버가 해석한 기준(Asia/Seoul)으로 보여 준다. 한국은 일광 절약 시간이 없어 UTC+9 고정으로 계산한다
 * (Intl 시간대 데이터에 기대지 않아 결과가 실행 환경과 무관하다).
 */
import type { SearchInterpreted, SearchPlace } from '../api/types';
import { eventTypeLabel, searchSubjectLabel } from './eventKinds';

/** 서버 상한 (rag_design 11절: 1~200 code point). */
export const MAX_QUERY_LENGTH = 200;
/** 이 길이부터 남은 글자 수를 보여 준다. */
export const QUERY_COUNTER_FROM = 180;

/** 글자 수 = code point 수 (서버와 같은 기준). HTML maxLength 는 UTF-16 단위라 이모지를 2자로 센다. */
export function codePointLength(s: string): number {
  return [...s].length;
}

/**
 * 서버가 세는 글자 수에 가깝게: NFC 정규화 → 앞뒤 공백 제거 → code point 수. 서버 TextNormalizer 도 NFC 뒤 센다 —
 * 조합형(NFD) 한글을 붙여 넣으면 정규화 없이 세는 쪽만 글자 수가 2~3배가 된다("가" = ㄱ+ㅏ 2 code point).
 * 보이지 않는 글자 제거·공백 통일까지는 하지 않는다(그만큼은 서버가 더 짧게 센다 → 화면이 막지 않은 것을 서버가 막는 일은 없다).
 * 보내는 값은 정규화하지 않는다 — 정규화는 서버가 한다.
 */
export function textLength(text: string): number {
  return codePointLength(text.normalize('NFC').trim());
}

export type TextProblem = 'empty' | 'tooLong';
export type QueryProblem = TextProblem;

/**
 * 1~max code point 문장의 보내기 전 검사 (검색어·직접 고친 설명). 빈 문장 = 공백만(NBSP·전각 공백 포함 — JS 의 \s).
 * 길이는 textLength(NFC, 앞뒤 공백 제외 — 보내기 전에 trim 하므로 199자 + 뒤 공백이 막히지 않게). 서버 정규화와 완전히
 * 같지는 않으므로 서버 400 도 화면이 따로 받는다.
 */
export function textProblem(text: string, max: number): TextProblem | null {
  if (/^\s*$/u.test(text)) return 'empty';
  if (textLength(text) > max) return 'tooLong';
  return null;
}

/** 검색어 검사 (textProblem, 상한 MAX_QUERY_LENGTH). */
export function queryProblem(query: string): QueryProblem | null {
  return textProblem(query, MAX_QUERY_LENGTH);
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const KST_OFFSET_MS = 9 * HOUR_MS;

interface KstParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 1970-01-01(KST) 부터의 날짜 번호 — 날짜 차이 계산용 */
  dayNumber: number;
}

function kst(ms: number): KstParts {
  const d = new Date(ms + KST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    dayNumber: Math.floor((ms + KST_OFFSET_MS) / DAY_MS),
  };
}

function isKstMidnight(ms: number): boolean {
  return (ms + KST_OFFSET_MS) % DAY_MS === 0;
}

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** "11월 29일" — 올해가 아니면 연도를 붙인다. */
function dateLabel(p: KstParts, now: KstParts): string {
  const md = `${p.month}월 ${p.day}일`;
  return p.year === now.year ? md : `${p.year}년 ${md}`;
}

/** 오늘·어제만 덧붙인다 (그 밖은 날짜로 충분). */
function relativeDay(p: KstParts, now: KstParts): string {
  const diff = now.dayNumber - p.dayNumber;
  if (diff === 0) return '(오늘)';
  if (diff === 1) return '(어제)';
  return '';
}

function parseIso(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * 기간 [from, to) → 문구.
 * - KST 자정~자정이면 날짜만: 하루 "11월 29일(어제)", 여러 날 "11월 23일 ~ 11월 29일"(to 는 제외 경계라 하루 앞 날짜).
 * - 자정이 아닌 창(하루 + 시각 하나, 자정을 넘는 밤 12시·밤 1–5시·한밤중 포함)이면 시각까지:
 *   같은 날 "11월 29일 13:00 ~ 15:00", 날을 넘으면 "11월 29일 23:00 ~ 11월 30일 01:00".
 */
export function periodLabel(fromIso: string | null, toIso: string | null, nowMs: number): string | null {
  const from = parseIso(fromIso);
  const to = parseIso(toIso);
  const now = kst(nowMs);
  if (from === null && to === null) return null;
  if (from !== null && to === null) return `${dateLabel(kst(from), now)} 이후`;
  if (from === null && to !== null) return `${dateLabel(kst(to - 1), now)}까지`;
  const f = kst(from as number);
  const t = kst(to as number);
  if (isKstMidnight(from as number) && isKstMidnight(to as number)) {
    const last = kst((to as number) - DAY_MS);
    if (last.dayNumber <= f.dayNumber) return `${dateLabel(f, now)}${relativeDay(f, now)}`;
    return `${dateLabel(f, now)} ~ ${dateLabel(last, now)}`;
  }
  const start = `${dateLabel(f, now)}${relativeDay(f, now)} ${two(f.hour)}:${two(f.minute)}`;
  // 끝이 자정이면 "24:00" 으로 같은 날에 붙인다 (예: 23:00 ~ 24:00)
  if (isKstMidnight(to as number) && t.dayNumber === f.dayNumber + 1) return `${start} ~ 24:00`;
  if (t.dayNumber === f.dayNumber) return `${start} ~ ${two(t.hour)}:${two(t.minute)}`;
  return `${start} ~ ${dateLabel(t, now)} ${two(t.hour)}:${two(t.minute)}`;
}

/**
 * KST 시 목록 → "18–22시", 떨어져 있으면 "1–3시, 13–15시". 끝은 마지막 시 + 1 (23 이 끝이면 24시).
 * 서버는 자정을 넘는 시간대를 0–23 안으로 접어서 준다(날짜 없는 "밤 12시" = [0, 23], "밤이나 새벽" = [0..5, 20..23])
 * → 23 과 0 이 둘 다 있으면 끝 구간과 첫 구간을 이어 "23–1시", "20–6시" 로 쓴다(24개 전부면 이을 것이 없다).
 */
export function hoursLabel(hours: readonly number[] | null | undefined): string | null {
  if (!hours || hours.length === 0) return null;
  const sorted = [...new Set(hours.filter((h) => Number.isInteger(h) && h >= 0 && h <= 23))].sort((a, b) => a - b);
  const first = sorted[0];
  if (first === undefined) return null;
  /** [시작, 끝) — 끝은 마지막 시 + 1 */
  const ranges: [number, number][] = [];
  let start = first;
  let prev = first;
  for (const h of sorted.slice(1)) {
    if (h === prev + 1) {
      prev = h;
      continue;
    }
    ranges.push([start, prev + 1]);
    start = h;
    prev = h;
  }
  ranges.push([start, prev + 1]);
  const head = ranges[0];
  const tail = ranges[ranges.length - 1];
  if (ranges.length > 1 && head && tail && head[0] === 0 && tail[1] === 24) {
    // 자정을 넘는 구간: [23,24) + [0,1) → 23–1시. 시각 순서상 늦은 구간이라 맨 뒤에 둔다
    ranges.shift();
    ranges.pop();
    ranges.push([tail[0], head[1]]);
  }
  return ranges.map(([s, e]) => `${s}–${e}시`).join(', ');
}

/** 받침 유무로 "으로"/"로" (ㄹ 받침은 "로"). 한글 음절로 끝나지 않으면 "(으)로". */
export function josaEuro(word: string): string {
  const last = [...word.trimEnd()].pop();
  if (!last) return '(으)로';
  const code = last.codePointAt(0) ?? 0;
  if (code < 0xac00 || code > 0xd7a3) return '(으)로';
  const jong = (code - 0xac00) % 28;
  return jong === 0 || jong === 8 ? '로' : '으로';
}

/**
 * 의미 문장으로 보여 줄 만한가: 글자·숫자(\p{L}\p{N})가 하나라도 있어야 한다. 서버는 "?" 같은 문장부호만 남은
 * 문장도 text 로 그대로 돌려주는데(검색은 하지 않고 noMatch), "‘?’(으)로 검색" 은 해석으로서 의미가 없다.
 * 서버 계약은 그대로 두고 표시만 생략한다.
 */
function meaningfulText(text: string | null | undefined): string {
  const t = (text ?? '').trim();
  return /[\p{L}\p{N}]/u.test(t) ? t : '';
}

/** 배열이 아니면(옛 서버 — 필드 없음·null) 빈 배열. */
function listOf<T>(value: readonly T[] | null | undefined): readonly T[] {
  return Array.isArray(value) ? value : [];
}

/** 같은 문구는 한 번만, 순서는 서버 순서. 서버는 여러 값을 ANY 로 건다 → "또는" 으로 잇는다. */
function anyOf(labels: readonly (string | null)[]): string | null {
  const unique = [...new Set(labels.filter((l): l is string => !!l))];
  return unique.length > 0 ? unique.join(' 또는 ') : null;
}

/** 위치 조건 하나 → "소파 위" · "TV 앞" · 관계 무관이면 이름만 ("식탁"). 이름이 비면 null(표시 생략). */
export function placeLabel(p: Pick<SearchPlace, 'name' | 'relation'> | null | undefined): string | null {
  const name = typeof p?.name === 'string' ? p.name.trim() : '';
  if (!name) return null;
  if (p?.relation === 'ON') return `${name} 위`;
  if (p?.relation === 'IN_FRONT') return `${name} 앞`;
  return name;
}

/** 종류 조건 → "넘어짐 또는 오래 머무름". 모르는 값은 생략, 남는 게 없으면 null. */
export function typesLabel(types: readonly string[] | null | undefined): string | null {
  return anyOf(listOf(types).map((t) => (typeof t === 'string' ? eventTypeLabel(t) : null)));
}

/** 주체 조건 → "고양이 또는 강아지". 모르는 값은 생략. */
export function subjectsLabel(subjects: readonly string[] | null | undefined): string | null {
  return anyOf(listOf(subjects).map((s) => (typeof s === 'string' ? searchSubjectLabel(s) : null)));
}

/** 위치 조건 → "소파 위 또는 TV 앞". */
export function placesLabel(places: readonly SearchPlace[] | null | undefined): string | null {
  return anyOf(listOf(places).map(placeLabel));
}

/**
 * 서버 해석 → 화면 한 줄의 조각들(" · " 로 잇는다). 예:
 * ["11월 29일(어제)", "18–22시", "넘어짐", "고양이", "소파 위", "‘넘어진 사람’으로 검색"]. 조건이 하나도 없으면 빈 배열.
 * 순서: 기간 · 시간대 · 사람 · 종류 · 주체 · 위치 · 의미 문장. 종류·주체·위치(12-08)는 옛 서버에 없으면 생략.
 * 의미 문장이 비고 조건만 있으면 "최근 이벤트에서 찾음"(필터만 질의 — 최신순).
 */
export function describeInterpreted(i: SearchInterpreted, nowMs: number): string[] {
  const parts: string[] = [];
  const period = periodLabel(i.from, i.to, nowMs);
  if (period) parts.push(period);
  const hours = hoursLabel(i.hours);
  if (hours) parts.push(hours);
  const people = (i.people ?? []).filter((p) => p.trim() !== '');
  if (people.length > 0) parts.push(people.join(', '));
  for (const label of [typesLabel(i.types), subjectsLabel(i.subjects), placesLabel(i.places)]) {
    if (label) parts.push(label);
  }
  const text = meaningfulText(i.text);
  if (text) parts.push(`‘${text}’${josaEuro(text)} 검색`);
  else if (parts.length > 0) parts.push('최근 이벤트에서 찾음');
  return parts;
}
