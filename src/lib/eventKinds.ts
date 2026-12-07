import type { FeedEvent, PageCursor } from '../api/types';
import { formatShortDateTime } from './format';
import { recordingPoster, validRecording } from './recording';

/*
 * 이벤트 종류·대상 클래스의 화면 표기 (EventCard 와 테스트가 같이 쓴다).
 *
 * 영상 유무: 엣지는 넘어짐·오래 머무름(시작·끝)·이동만 클립을 올리고, 처음 보는 사람(UnknownDetected)은
 * 스냅샷 사진만 보낸다 (Docs design/edge/clip_upload_design.md ⑤ CLIP_EVENT_TYPES). 서버 6-3 부터 그 사진이
 * EventView.snapshotUrl 로 온다.
 */
const PHOTO_ONLY_TYPES: ReadonlySet<string> = new Set(['UNKNOWN_DETECTED']);

/**
 * 체류 끝(자리 떠남) — 사용자 결정 12-04: 체류 시작·끝이 모두 "오래 머무름" 이라 떠나는 장면이 "감지 시점" 으로 보여 헷갈렸다.
 * 서버 phase 가 "ENDED" 일 때만 참. 필드가 없으면(옛 서버) 거짓 = 지금처럼. 설명 문장으로 짐작하지 않는다(사용자가 고칠 수 있음).
 */
export function isLeaving(e: Pick<FeedEvent, 'type' | 'phase'>): boolean {
  return e.type === 'LOITERING' && e.phase === 'ENDED';
}

/** 머문 시간 문구 ("40초" · "12분" · "1시간 5분" · "2시간"). 모르거나 이상한 값이면 null — 화면은 아무것도 적지 않는다. */
export function formatDwell(sec: number | null | undefined): string | null {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return null;
  if (sec < 60) return `${Math.max(1, Math.round(sec))}초`;
  const minutes = Math.round(sec / 60);
  if (minutes < 60) return `${minutes}분`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
}

/**
 * 체류 카드 합치기 (서버 1529794, 12-07 사용자 결정): 이 자리 떠남 카드에 접힌 같은 체류의 시작(STARTED). 떠남이 아니거나
 * 값이 없거나(옛 서버·FEED_FOLD_STAYS=false·접히지 않은 체류) eventId 가 비었으면 null — 화면은 지금처럼(두 장).
 */
export function stayStartOf(
  e: Pick<FeedEvent, 'type' | 'phase' | 'stayStart'>,
): { eventId: string; occurredAt: string } | null {
  if (!isLeaving(e)) return null;
  const s = e.stayStart;
  if (!s || typeof s.eventId !== 'string' || s.eventId.trim() === '') return null;
  return { eventId: s.eventId, occurredAt: typeof s.occurredAt === 'string' ? s.occurredAt : '' };
}

/**
 * 체류(LOITERING) 카드의 종류 문구: 시작이 접힌 떠남 → "오래 머물다 자리 떠남", 떠남 → "자리 떠남", 그 밖(시작·옛 서버) →
 * "오래 머무름". 다른 종류는 null(EventCard 가 정한다).
 */
export function loiteringLabel(e: Pick<FeedEvent, 'type' | 'phase' | 'stayStart'>): string | null {
  if (e.type !== 'LOITERING') return null;
  if (!isLeaving(e)) return eventTypeLabel('LOITERING');
  return stayStartOf(e) ? '오래 머물다 자리 떠남' : '자리 떠남';
}

/**
 * 접힌 떠남 카드·대화상자의 "머물기 시작 15:21". 떠난 날과 시작한 날이 다르면(자정을 넘긴 체류) 날짜까지("머물기 시작 12월 7일
 * 오후 11:50"). 시각을 읽을 수 없거나 접히지 않았으면 null.
 */
export function stayStartLabel(e: Pick<FeedEvent, 'type' | 'phase' | 'stayStart' | 'occurredAt'>): string | null {
  const s = stayStartOf(e);
  if (!s) return null;
  const start = new Date(s.occurredAt);
  if (!s.occurredAt || Number.isNaN(start.getTime())) return null;
  const end = new Date(e.occurredAt);
  const sameDay = !Number.isNaN(end.getTime()) && start.toDateString() === end.toDateString();
  const when = sameDay
    ? `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`
    : formatShortDateTime(s.occurredAt, end);
  return `머물기 시작 ${when}`;
}

/** 자리 떠남 카드·대화상자에 보일 머문 시간 ("12분 머묾"). 떠남이 아니거나 값이 없으면 null. */
export function leavingDwell(e: Pick<FeedEvent, 'type' | 'phase' | 'dwellSec'>): string | null {
  if (!isLeaving(e)) return null;
  const d = formatDwell(e.dwellSec);
  return d ? `${d} 머묾` : null;
}

/**
 * 서버 type 이름 → 종류 이름 — **여기 한 곳** (카드 머리줄 EventCard, 검색 "검색 조건" 줄 searchFormat 이 같이 쓴다).
 * 체류(LOITERING)는 종류 이름 "오래 머무름" 이고, 카드의 단계별 문구(자리 떠남 등)는 loiteringLabel 이 정한다.
 * 모르는 종류는 null (카드는 "기타 이벤트 (code)", 검색 조건 줄은 생략).
 */
const TYPE_LABELS: ReadonlyMap<string, string> = new Map([
  ['FALL', '넘어짐'],
  ['LOITERING', '오래 머무름'],
  ['TRANSIT', '이동'],
  ['UNKNOWN_DETECTED', '처음 보는 사람'],
]);

export function eventTypeLabel(type: string): string | null {
  return TYPE_LABELS.get(type) ?? null;
}

/** 이 종류는 영상이 오지 않는다 (clip 이 null 이어도 "도착 대기" 가 아니다). */
export function isPhotoOnly(type: string): boolean {
  return PHOTO_ONLY_TYPES.has(type);
}

/** 그리드 카드 썸네일 (12-04, 사용자 요청 D2): 어떤 링크를 어떻게 보여 주고, 없을 때 무엇이라 적는가. */
export interface CardThumb {
  /** 서명 링크 (useSignedSrc 를 거친다). 없으면 null → 자리 표시 */
  url: string | null;
  /**
   * cover = 16:9 칸을 가운데 맞춰 채움(장면 프레임). top = 같은 16:9 칸을 위쪽 맞춰 채움 — 처음 보는 사람 사진은 사람 박스
   * 전체(세로 전신)라 위쪽 띠에 머리·어깨가 온다. 사용자 요청 12-04: 영상 카드와 같은 크기로 고정, 얼굴 쪽을 보이게
   * (예전 contain 은 좌우가 비어 얼굴이 작았다). 원형 아바타의 위쪽 맞춤과 같은 규칙.
   */
  fit: 'cover' | 'top';
  /** 링크가 없을 때 자리 표시 문구 */
  emptyLabel: string;
}

/**
 * 영상이 있으면 그 대표 프레임(clip.keyframeUrl — 펼친 영상의 poster 와 같은 객체), 처음 보는 사람은 스냅샷 사진.
 * 클립이 없어도 체류 전체 녹화(recording)가 있으면 영상은 있는 것이다 — 조각 녹화가 덮은 체류 끝(자리 떠남)은
 * clip 이 null 이고 recording 만 온다(12-05, 엣지 조각 녹화). 녹화에는 대표 프레임이 없어 자리 표시에 "미리보기 없음",
 * 진행 중이면 "실시간 영상". 클립도 녹화도 없을 때만 "영상 도착 전"(피드는 도착 신호로 다시 받아 자동으로 채워진다).
 */
export function cardThumb(e: Pick<FeedEvent, 'type' | 'clip' | 'snapshotUrl' | 'recording'>): CardThumb {
  if (e.clip) return { url: e.clip.keyframeUrl, fit: 'cover', emptyLabel: '미리보기 없음' };
  const rec = validRecording(e.recording);
  // 서버가 체류 대표 사진(recording.posterUrl — 같은 체류 STARTED 의 사진)을 주면 그것으로, 없으면(옛 서버·null) 자리 표시
  if (rec) return { url: recordingPoster(e.recording), fit: 'cover', emptyLabel: rec.live ? '실시간 영상' : '미리보기 없음' };
  if (isPhotoOnly(e.type)) return { url: e.snapshotUrl, fit: 'top', emptyLabel: '사진 도착 전' };
  return { url: null, fit: 'cover', emptyLabel: '영상 도착 전' };
}

/** 카드 썸네일 오른쪽 위 배지: 영상 · 실시간(진행 중인 체류 녹화) · 사진 · 없음 */
export type CardMedia = 'video' | 'live' | 'photo' | null;

/**
 * 배지는 "눌렀을 때 무엇이 열리는가" 를 따른다.
 * - 진행 중인 체류 녹화가 있으면 "실시간" — 클립이 함께 있어도 대화상자는 녹화(라이브)로 열린다.
 * - 클립이 있거나 끝난 체류 녹화가 있으면 "영상" (clip 만 보면 조각 녹화가 덮은 카드가 영상 없음으로 보였다 — 12-05).
 * - 처음 보는 사람은 사진이 도착했을 때만 "사진".
 * 쓸 수 없는 recording 값(validRecording 이 버림)은 없는 것으로 본다 — 대화상자와 같은 규칙.
 */
export function cardMedia(e: Pick<FeedEvent, 'type' | 'clip' | 'snapshotUrl' | 'recording'>): CardMedia {
  const rec = validRecording(e.recording);
  if (rec?.live) return 'live';
  if (e.clip || rec) return 'video';
  return isPhotoOnly(e.type) && e.snapshotUrl ? 'photo' : null;
}

/** COCO person. 엣지 Re-ID·서버 이름 풀이는 사람만 한다. */
export const CLASS_PERSON = 0;
const CLASS_CAT = 15;
const CLASS_DOG = 16;

/** 사람이 아닌 대상의 종류 이름과 셀 단위 (엣지 판정 대상: COCO 15 고양이, 16 개). */
export function nonPersonKind(classId: number): { name: string; unit: string } {
  switch (classId) {
    case CLASS_CAT:
      return { name: '고양이', unit: '마리' };
    case CLASS_DOG:
      return { name: '강아지', unit: '마리' };
    default:
      return { name: '기타 대상', unit: '개' };
  }
}

/**
 * 검색 해석의 주체 조건(서버 interpreted.subjects: "person" | "cat" | "dog") → 이름. 모르는 값은 null(표시 생략).
 * 동물 이름은 카드와 같은 nonPersonKind.
 */
export function searchSubjectLabel(subject: string): string | null {
  switch (subject) {
    case 'person':
      return '사람';
    case 'cat':
      return nonPersonKind(CLASS_CAT).name;
    case 'dog':
      return nonPersonKind(CLASS_DOG).name;
    default:
      return null;
  }
}

/**
 * 카드 메타 줄의 주체 표기 (classId 는 서버 6-3 부터):
 * - 사람(0): 등록 이름, 없으면 "미등록 사람" (엣지가 id 를 못 붙였어도 사람임은 안다 — companions 와 같은 규칙)
 * - 고양이(15)·개(16): 종류 이름
 * - 그 밖의 클래스·classId 가 없는 구 서버: 이전 표기(이름 → localId 있으면 "미등록 사람" → 표시 없음)
 */
export function subjectLabel(e: Pick<FeedEvent, 'classId' | 'personName' | 'localId'>): string | null {
  if (e.classId === CLASS_PERSON) return e.personName || '미등록 사람';
  if (e.classId === CLASS_CAT || e.classId === CLASS_DOG) return nonPersonKind(e.classId).name;
  if (e.personName) return e.personName;
  if (e.localId) return '미등록 사람';
  return null;
}

/**
 * "엄마, 미등록 사람 2명, 강아지" — 등록된 사람은 이름을 하나씩, 이름 모르는 사람은 엣지가 로컬 id 를 붙였든
 * (unknown-N) 못 붙였든(미해석) 사용자에게는 같은 "미등록 사람" 이라 한 묶음으로 센다. 동물은 종류별로 센다.
 * 각 묶음은 처음 나온 자리에 둬서 서버 순서(등록 → 미등록 → 미해석 → 동물)를 유지한다. 동반이 없으면 null.
 */
export function companionsLabel(e: Pick<FeedEvent, 'companions'>): string | null {
  const list = e.companions ?? [];
  if (list.length === 0) return null;
  const parts: { label: string; unit: string; count: number }[] = [];
  const groups = new Map<string, (typeof parts)[number]>();
  for (const c of list) {
    if (c.personName) {
      parts.push({ label: c.personName, unit: '', count: 1 });
      continue;
    }
    const kind = c.classId === CLASS_PERSON ? { name: '미등록 사람', unit: '명' } : nonPersonKind(c.classId);
    const group = groups.get(kind.name);
    if (group) {
      group.count++;
    } else {
      const part = { label: kind.name, unit: kind.unit, count: 1 };
      groups.set(kind.name, part);
      parts.push(part);
    }
  }
  return parts.map((p) => (p.count > 1 ? `${p.label} ${p.count}${p.unit}` : p.label)).join(', ');
}

/**
 * description 이 서버 렌더러 문장인 종류 (서버 EventFeedService.RENDERED_TYPES, 6-3 E) = 설명을 직접 고칠 수 있는 종류
 * (EventTagService.TAGGABLE, 6-3 D — 서버도 같은 집합). 이 문장은 동반 대상을 "… 함께 있었다." 로 이미 담는다.
 * UNKNOWN_DETECTED 의 고정 문구("등록되지 않은 사람이 감지되었다.")는 동반을 담지 않고, 고칠 수도 없다(서버 400).
 */
const TAGGABLE_TYPES: ReadonlySet<string> = new Set(['LOITERING', 'FALL', 'TRANSIT']);

/** 이 종류는 "설명 고치기" 를 보여 준다 (PATCH /api/events/{id}/tag 대상). */
export function isTaggable(type: string): boolean {
  return TAGGABLE_TYPES.has(type);
}

/** 직접 고친 설명의 서버 상한 (EventTagService.MAX_LENGTH: 정규화 뒤 1~200 code point). */
export const MAX_TAG_LENGTH = 200;

/**
 * 고친 설명이 지금 설명과 같은가 (앞뒤 공백 제거 뒤 비교). 같으면 요청 없이 닫는다 — 수정본이 없는 이벤트에서 자동 문장을
 * 그대로 저장하면 서버는 그 문장을 수정본으로 굳혀 이후 이름 변경·동반 대상이 자동으로 반영되지 않기 때문이다.
 * 서버 정규화(NFC·공백 통일)와 완전히 같지는 않다 — 차이가 공백뿐이면 서버는 같은 문장으로 보고 no-op 200 을 준다.
 */
export function tagUnchanged(draft: string, current: string | null): boolean {
  return draft.trim() === (current ?? '').trim();
}

/**
 * 설명 수정 응답(EventView)으로 목록의 그 항목을 제자리 교체. 이벤트 필드만 덮어 검색 결과의 추가 필드(score·matchedBy·
 * episodeKey)는 그대로 둔다. 순서는 바꾸지 않는다(검색 순위는 다음 검색에서). 없는 id 면 그대로.
 */
export function replaceEvent<T extends FeedEvent>(items: readonly T[], updated: FeedEvent): T[] {
  return items.map((x) => (x.eventId === updated.eventId ? { ...x, ...updated } : x));
}

/**
 * 피드·사람별 목록에서 접힌 "이동해 멈춤" 을 뺀다 (서버 6bbeca4 — 같은 도착의 이동·체류 시작을 한 카드로, 12-04).
 * 서버 목록은 접힌 행을 이미 빼지만, 화면이 들고 있던 옛 항목(접히기 전에 받은 SETTLED, 다음 페이지 경계 밖)이 남지 않게
 * **같은 목록 안 다른 카드의 arrivedVia 가 가리키는 항목만** 그리지 않는다 — 부모 카드가 실제로 목록에 있을 때만.
 *
 * foldedInto 로는 빼지 않는다(검토 M1): 사람별 목록의 "혼합 쌍"(SETTLED 는 이 사람, 그 체류 시작은 다른 사람·미상)에서
 * 서버는 이 사람 목록에 SETTLED 를 남기는데 옛 서버는 foldedInto 를 실어 보냈다 — 그걸로 빼면 이 사람의 이동 카드가
 * 사라지고, 한 페이지가 전부 그런 항목이면 "더 보기" 가 같은 페이지를 반복할 수 있다. 새 서버는 목록 행의 foldedInto 를
 * 항상 null 로 보낸다. 검색 결과에는 쓰지 않는다(SETTLED 만 맞은 결과도 보여 준다).
 *
 * 체류 카드 합치기(서버 1529794, 12-07): 같은 규칙으로 **다른 카드(자리 떠남)의 stayStart 가 가리키는 체류 시작**도 숨긴다 —
 * 떠나기 전에 받아 둔 STARTED 가, 떠난 뒤 재조회·더 보기로 ENDED 와 한 목록에 남지 않게. stayStart 가 없으면(옛 서버) 그대로.
 */
export function hideFolded<T extends FeedEvent>(items: readonly T[]): T[] {
  const folded = new Set<string>();
  for (const e of items) {
    if (e.arrivedVia?.eventId) folded.add(e.arrivedVia.eventId);
    const start = stayStartOf(e);
    if (start && start.eventId !== e.eventId) folded.add(start.eventId);
  }
  return folded.size === 0 ? [...items] : items.filter((e) => !folded.has(e.eventId));
}

/**
 * 열어 둔 카드(id)가 목록에서 빠지고 자리 떠남 카드에 접혔으면(그 카드의 stayStart 가 id) 그 떠남 카드의 id — 화면은 대화상자를
 * 그 카드로 옮긴다(머무는 중에 열어 둔 체류 시작이, 떠난 뒤 재조회로 접힌 경우). id 가 아직 목록에 있거나 접힌 곳이 없으면 null.
 * SSE folds 대신 재조회 결과로 판단한다 — 화면은 신호 페이로드로 목록을 고치지 않는다.
 */
export function foldedCardFor(items: readonly FeedEvent[], id: string | null): string | null {
  if (!id || items.some((e) => e.eventId === id)) return null;
  return items.find((e) => stayStartOf(e)?.eventId === id)?.eventId ?? null;
}

/** 발생 시각(ms). 읽을 수 없으면 0 — 정렬에서 맨 뒤로 간다. */
export function eventTime(e: Pick<FeedEvent, 'occurredAt'>): number {
  const t = Date.parse(e.occurredAt);
  return Number.isNaN(t) ? 0 : t;
}

/**
 * 두 목록을 합쳐 eventId 로 중복 제거, 최신순 정렬 (피드·사람별 목록의 재조회·더 보기). 같은 id 는 앞 목록(더 새로 받은
 * 쪽)을 쓴다.
 *
 * 같은 밀리초끼리는 **순서를 바꾸지 않는다**(Array.prototype.sort 는 안정 정렬) — 서버 순서 (wall_time desc, event_id desc)
 * 를 그대로 둔다. 화면에서 event_id 를 다시 비교하지 않는 이유: 서버 정렬은 DB collation 기준이라 JS 문자열 비교와 다를 수
 * 있다. 그래서 호출자는 서버 순서상 앞선 목록을 앞에 넘긴다(더 보기: 기존 목록 → 새 페이지).
 */
export function mergeEvents(fresh: readonly FeedEvent[], older: readonly FeedEvent[]): FeedEvent[] {
  const seen = new Set(fresh.map((e) => e.eventId));
  const out = fresh.concat(older.filter((e) => !seen.has(e.eventId)));
  return out.sort((a, b) => eventTime(b) - eventTime(a));
}

/**
 * 목록 마지막 항목(서버 순서상 가장 뒤)의 (occurredAt, eventId). 같은 밀리초 이벤트가 페이지 경계에 걸려도 빠지지 않게
 * 서버가 (wall_time, event_id) < (before, beforeId) 로 다음 페이지를 고른다. 값이 비어 있으면 null(더 보기 안 함).
 * 옛 서버는 beforeId 를 모르는 파라미터로 무시하고 before 만으로 동작한다(그때는 같은 밀리초 경계 한계가 남음).
 */
export function nextPageCursor(items: readonly Pick<FeedEvent, 'occurredAt' | 'eventId'>[]): PageCursor | null {
  const last = items[items.length - 1];
  if (!last || isBlank(last.occurredAt) || isBlank(last.eventId)) return null;
  return { before: last.occurredAt, beforeId: last.eventId };
}

function isBlank(value: string | null | undefined): boolean {
  return !value || value.trim() === '';
}

/**
 * 다음 페이지 위치를 쿼리에 싣는다(eventApi.list·listByProfile). **둘 다 싣거나 둘 다 빼거나** — 서버는 beforeId 만·빈 값을
 * 400 으로 거절한다(7f42860). 공백만 있는 값도 빈 값으로 보고 둘 다 뺀다(검토 12-04). 값은 받은 그대로 보낸다(앞뒤 공백을
 * 깎으면 서버의 id 와 달라질 수 있음).
 */
export function setCursor(query: URLSearchParams, cursor: PageCursor | null): void {
  if (!cursor || isBlank(cursor.before) || isBlank(cursor.beforeId)) return;
  query.set('before', cursor.before);
  query.set('beforeId', cursor.beforeId);
}

/**
 * 재조회(첫 페이지를 이미 본 만큼 다시 받기) 결과에, 그 페이지보다 뒤의 이미 받은 항목을 이어 붙인다.
 * 페이지 마지막 항목과 **같은 밀리초**인 받은 항목도 남긴다 — 페이지에 들어 있으면 id 로 빠지고, 없으면 서버 순서상 페이지
 * 뒤라 이어 붙여야 한다(전에는 `<` 로 잘라 같은 밀리초 항목이 사라졌다). 안정 정렬이라 그 항목들은 페이지 뒤에 남는다.
 */
export function mergeAfterPage(page: readonly FeedEvent[], loaded: readonly FeedEvent[]): FeedEvent[] {
  const last = page[page.length - 1];
  if (!last) return [...loaded];
  const lastTime = eventTime(last);
  return mergeEvents(page, loaded.filter((e) => eventTime(e) <= lastTime));
}

/** 404(지워짐·접근 불가) — 그 항목을 뺀다 (자동으로 다시 검색하지 않는 검색 결과용). */
export function removeEvent<T extends FeedEvent>(items: readonly T[], eventId: string): T[] {
  return items.filter((x) => x.eventId !== eventId);
}

/**
 * 카드의 "함께: …" 줄 내용, 숨기면 null (사용자 결정 B, 2026-12-02).
 * 렌더러 문장(위 종류 + 빈 문자열이 아닌 description)이 있으면 동반 대상이 문장과 겹치므로 숨긴다. description 이 null
 * (그 밖의 종류·렌더 실패)이거나 UNKNOWN_DETECTED 고정 문구면 지금처럼 보여 준다. 고정 문구는 문구 비교가 아니라
 * 종류로 가른다(서버 문구가 바뀌어도 동작이 같게). 머리줄의 주체 표기(subjectLabel)는 이 결정과 무관하게 그대로 둔다.
 * 한계: 사용자가 직접 고친 설명도 같은 규칙으로 숨긴다 — EventView 에 "직접 고침" 표시가 없어 구분할 수 없다(사용자 결정,
 * 서버 필드 요청 안 함). 사용자가 동반 대상을 빼고 쓰면 카드에서 동반 정보가 보이지 않는다(영상에는 남음).
 */
export function companionsLine(e: Pick<FeedEvent, 'type' | 'description' | 'companions'>): string | null {
  const rendered = TAGGABLE_TYPES.has(e.type) && !!e.description && e.description.trim() !== '';
  return rendered ? null : companionsLabel(e);
}
