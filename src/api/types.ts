/** 서버 응답 타입. 필드는 Server 레포 컨트롤러의 record 와 맞춘다. 시각은 ISO-8601 UTC 문자열. */

/** GET /api/auth/me — AuthController.MeResponse */
export interface Me {
  username: string;
  roles: string[];
}

/** POST /api/auth/recovery — AuthController.RecoveryResponse */
export interface RecoveryResult {
  username: string;
  resetToken: string;
  expiresIn: number;
}

/** GET/POST /api/cameras — CameraController.CameraView */
export interface Camera {
  cameraId: string;
  claimedAt: string;
}

/**
 * GET /api/unknowns — UnknownController.SuggestionView.
 * name 이 있으면 등록된 사람(profileId 는 서버 프로필 id) — 엣지가 로컬 id 로 보냈어도 서버가 풀어서 준다.
 * name 이 null 이고 localId 가 있으면 아직 이름 없는 다른 후보(같은 카메라의 unknown-N)와 비슷하다는 뜻.
 * 둘 다 null 이면 삭제된 사람을 가리킨 제안이다.
 */
export interface Suggestion {
  profileId: string;
  name: string | null;
  /** 엣지가 로컬 id 로 보냈으면 그 id (풀렸든 아니든). 서버 프로필 id 로 직접 보냈으면 null */
  localId: string | null;
  score: number;
  /**
   * 그 로컬 id 가 가리키는 감지 행(후보 eventId) — 서버 as-of 규칙(이름을 푸는 것과 같은 행). 서버 6-3 부터.
   * null = 대상 없음(직접 id·행 없음·자기 자신). undefined = 이 필드를 모르는 구 서버 → 화면이 같은 규칙으로 고른다.
   */
  targetEventId?: string | null;
}

/** GET /api/unknowns — UnknownController.UnknownView. snapshotUrl 은 10분짜리 서명 링크(아직 없거나 서명 실패 중이면 null). */
export interface Unknown {
  eventId: string;
  cameraId: string;
  localId: string;
  detectedAt: string;
  snapshotUrl: string | null;
  suggestion: Suggestion | null;
}

/** 이미지 안의 위치, 이미지 크기 기준 0–1 정규화 (x·y = 왼쪽 위). */
export interface NormalizedBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * GET /api/unknowns/{eventId}/frame — CandidateFrameService.CandidateFrame (서버 A-2). 그 후보와 같은 사람이 찍힌 이벤트의
 * 대표 프레임과 그 사람 위치. 남의 것·없음·지워진 후보·대표 프레임 없음은 404(구분 없음).
 */
export interface CandidateFrame {
  /** 대표 프레임 10분 서명 링크. 서명 실패면 null */
  keyframeUrl: string | null;
  sourceEventId: string;
  /**
   * 대표 프레임 사진 시각 − 후보 사진 시각(초, 음수 = 후보 사진보다 앞). 서버 S6(judged_wall_ms) 부터 판정 시각 기준이라
   * 앞당김 오차가 없다 → 캡션에 "약 N초 전/뒤 장면" 으로 쓴다(lib/candidates.ts sceneOffsetLabel, 12-04). 없으면 생략.
   */
  offsetSec?: number | null;
  /** 그 사람 위치(대표 프레임 기준). 모르면 null → 박스 없이 */
  box: NormalizedBox | null;
  /** track = 같은 track(같은 사람 확실), local-id = 같은 로컬 id 를 as-of 로 이음(추정) */
  match: 'track' | 'local-id';
}

/** /api/profiles — ProfileController.ProfileView. version 은 엣지 동기화용 내부 값. */
export interface Profile {
  profileId: string;
  cameraId: string;
  name: string;
  snapshotUrl: string | null;
  localIds: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
  /**
   * 대표 사진을 사용자가 정했는가 (R2, 12-04 서버 확정). false = 가장 최근 사진이 자동으로 대표. 옛 서버는 필드 없음 = false 로 본다.
   */
  snapshotPinned?: boolean;
  /**
   * 원형 아바타에 보일 부분 (12-04, 서버 V20 예정 — 옛 서버는 필드 없음). null·없음 = 기본(위쪽 가운데).
   * 화면은 lib/avatarCrop.ts validCrop 을 거쳐서만 쓴다.
   */
  snapshotCrop?: SnapshotCrop | null;
}

/** 원본 이미지 너비·높이 기준 0–1 사각형. 픽셀로 정사각형(w·W = h·H)이 되게 화면이 만든다. */
export interface SnapshotCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * GET /api/profiles/{id}/unknowns — 이 사람에 합쳐진 후보(사진 한 장 = 감지 한 번). 감지 시각 내림차순 (R2, 12-04 서버 확정).
 * snapshotUrl 은 10분 서명 링크, 사진이 지워졌거나 서명 실패면 null. representative = 지금 머리말에 쓰이는 대표 사진.
 */
export interface ProfileUnknown {
  eventId: string;
  localId: string;
  detectedAt: string;
  snapshotUrl: string | null;
  representative: boolean;
}

/**
 * EventController.ClipView. contentType 이 video/mp4 일 때만 브라우저가 재생할 수 있다.
 * url·keyframeUrl 은 시간 제한 서명 링크 — 서명이 실패하는 동안(서버 83b3938, EC2 역할 문제 등)에는 clip 객체는 있고
 * 링크만 null 일 수 있다. 화면은 useSignedSrc 로 null 을 대체 표시한다.
 */
export interface Clip {
  url: string | null;
  contentType: string;
  startTime: string;
  eventTime: string;
  keyframeUrl: string | null;
  /**
   * 재생 시작 위치(클립 시작으로부터 초) = 그 이벤트의 자기 창 시작(감지 순간 − 자기 PRE). 서버가 이벤트 종류·체류 phase 와
   * 서버 설정 PRE 로 계산한다(12-04 결정, proto 변경 없음). 옛 서버는 필드가 없고, 계산할 수 없으면 null → 감지 순간
   * (eventTime − startTime)부터. lib/playback.ts
   */
  playFromSec?: number | null;
}

/** GET /api/events — EventController.EventView. type 은 "FALL" 등, 서버가 모르는 종류는 "UNRECOGNIZED". */
/**
 * 피드·사람별 목록의 다음 페이지 위치 = 목록 마지막 항목의 (occurredAt, eventId) (서버 7f42860, 2026-12-04).
 * 서버는 (wall_time, event_id) < (before, beforeId) 로 고른다. **둘을 항상 함께** 보낸다 — beforeId 만·빈 값은 400.
 */
export interface PageCursor {
  before: string;
  beforeId: string;
}

export interface FeedEvent {
  eventId: string;
  cameraId: string;
  type: string;
  typeCode: number;
  /** 주체의 COCO id (0 사람, 15 고양이, 16 개 …). 서버 6-3 부터 항상 온다 */
  classId: number;
  occurredAt: string;
  description: string | null;
  localId: string | null;
  personName: string | null;
  clip: Clip | null;
  /** UNKNOWN_DETECTED 의 사람 사진(10분 서명 링크). 업로드 전·없음·다른 종류·서명 실패 중이면 null */
  snapshotUrl: string | null;
  unread: boolean;
  /** 장면에 함께 있던 대상 (주체 제외, 서버 순서). 없으면 빈 배열 */
  companions: Companion[];
  /**
   * 체류(LOITERING) 단계 (12-04 계약 초안 — 서버 EventView 에 아직 없음, 옛 서버는 필드 없음 → 지금처럼 "오래 머무름").
   * payload phase: ENDED 만 "ENDED", UNSPECIFIED(구 엣지)·모르는 값은 "STARTED"(서버 JdbcRenderInputStore.phase 와 같은 규칙).
   * 다른 종류는 null.
   */
  phase?: 'STARTED' | 'ENDED' | null;
  /** 체류 머문 시간(초, payload dwell_sec). 모르면·다른 종류면 null. 화면은 ENDED 에서만 보여 준다 */
  dwellSec?: number | null;
  /**
   * 같은 도착의 "이동해 멈춤"(TRANSIT SETTLED) — 서버가 이 체류 시작(LOITERING STARTED) 카드에 접었다 (서버 6bbeca4, 12-04).
   * 화면: 카드에 "이동 후" 꼬리표, 대화상자에서 GET /api/events/{eventId} 로 그 장면을 연다. 옛 서버는 필드 없음.
   */
  arrivedVia?: { eventId: string; occurredAt: string } | null;
  /**
   * 이 이벤트(접힌 TRANSIT SETTLED)가 접혀 들어간 체류 시작의 eventId — 단건(GET /api/events/{id})·검색에서만 값이 있다.
   * 체류 카드 합치기(서버 1529794)부터는 접힌 LOITERING STARTED 에도 온다(값 = 자리 떠남 ENDED id, 같은 규칙).
   * 목록 행(피드·사람별)에서는 새 서버가 항상 null 로 보낸다(서버 850d1cc). 화면은 이 값으로 숨기지 않는다 — 사람별 목록의
   * "혼합 쌍"(SETTLED 는 이 사람, 체류 시작은 다른 사람·미상)은 이 사람 목록에 이동 카드로 남아야 한다(검토 M1).
   * 숨김은 같은 목록 안 부모 카드의 arrivedVia 로만(lib/eventKinds.ts hideFolded).
   */
  foldedInto?: string | null;
  /**
   * 체류 카드 합치기 (서버 1529794, 12-07 사용자 결정): 체류 끝(LOITERING ENDED)에만 — 서버가 접은 같은 체류(같은 카메라·
   * episode_id)의 시작(STARTED) id 와 머물기 시작한 시각. 떠난 뒤 목록에는 이 ENDED 만 나온다. 없으면 null, 옛 서버·
   * FEED_FOLD_STAYS=false 는 필드 없음/null(두 장 그대로). 접힌 STARTED 의 단건·검색 응답은 foldedInto 에 이 ENDED id.
   * 화면: lib/eventKinds.ts stayStartOf·hideFolded, 대화상자 [시작 장면 보기](arrivedVia 와 같은 방식).
   */
  stayStart?: { eventId: string; occurredAt: string } | null;
  /**
   * 체류 전체 녹화 (서버 078c800, 12-04 사용자 결정 — 체류 STARTED·ENDED 둘 다 같은 체류 영상). null·없음 = 지금처럼 clip.
   * 화면은 lib/recording.ts validRecording 을 거쳐서만 쓴다.
   */
  recording?: Recording | null;
}

/**
 * 체류 녹화 재생 목록. hls = "/api/events/{id}/hls/index.m3u8"(같은 출처, 쿠키 인증, 조각 URI 는 상대 경로).
 * inSec·outSec = 재생 목록 시간축(초)에서 이 체류의 시작·끝. live(진행 중, ENDLIST 없음)면 outSec null.
 * 조각이 올 때마다 그 체류 이벤트에 event.updated(3 s 합침) → 재조회로 live·outSec 이 바뀐다.
 */
export interface Recording {
  hls: string;
  live: boolean;
  inSec: number;
  outSec: number | null;
  /**
   * 이 체류의 대표 사진 = 같은 체류 STARTED 이벤트 클립의 keyframe (12-05 사용자 결정, 서버 확정 이름 posterUrl).
   * clip.keyframeUrl 과 같은 시간 제한 서명 링크(10분) — STARTED·ENDED 카드가 같은 값. STARTED 나 keyframe 이 없으면 null,
   * 옛 서버는 필드 없음 → "미리보기 없음". 조각 녹화가 덮은 자리 떠남 카드는 clip 이 없어 썸네일이 비었다.
   * validRecording 은 이 값을 옮기지 않는다 — 카드 썸네일만 lib/recording.ts recordingPoster 로 읽는다.
   */
  posterUrl?: string | null;
}

/**
 * EventController.CompanionView. classId 는 COCO id (0 사람, 15 고양이, 16 개).
 * 사람이 아니거나 미해석이면 localId·personName 이 null. profileId 는 등록된(삭제 안 된) 사람일 때만.
 */
export interface Companion {
  classId: number;
  localId: string | null;
  profileId: string | null;
  personName: string | null;
}

/**
 * POST /api/search — SearchController.Interpreted. 서버가 검색어를 이렇게 해석했다(화면이 그대로 보여 준다).
 * from/to 는 +09:00 ISO(끝은 제외), 날짜 조건이 없으면 null. hours 는 KST 시 목록(오름차순), 없으면 null.
 */
export interface SearchInterpreted {
  from: string | null;
  to: string | null;
  hours: number[] | null;
  /** 사람 조건 (서버 6-3 부터, 그 전에는 항상 []) */
  people: string[];
  /** 시간·사람 표현을 뺀 의미 문장. 비면 필터만 검색(최신순) */
  text: string;
  /**
   * 검색 조건 필터 (서버 search_filters, 12-08 — 필드 추가만). 옛 서버는 세 필드가 없다 → 화면은 [] 로 본다
   * (lib/searchFormat.ts describeInterpreted). 여러 값은 서버가 ANY 로 건다.
   * types: 이벤트 종류 FALL·LOITERING·TRANSIT·UNKNOWN_DETECTED 중. subjects: "person"·"cat"·"dog".
   */
  types?: string[] | null;
  subjects?: string[] | null;
  /** 가구 기준 위치. name 은 서버가 주는 한국어 이름(소파·TV …) */
  places?: SearchPlace[] | null;
}

/** SearchController.Interpreted.places 항목. relation null = 관계 무관(그 가구 근처 어디든) */
export interface SearchPlace {
  /** event_places 의 COCO id (couch 57, tv 62 …) */
  classId: number;
  name: string;
  relation: 'ON' | 'IN_FRONT' | null;
}

/**
 * SearchController.SearchItem — 피드 항목(EventView)과 같은 필드에 검색 정보가 평평하게 붙는다.
 * score·matchedBy 는 화면에 보여 주지 않는다(RRF 점수는 사용자에게 의미가 없다).
 */
export interface SearchItem extends FeedEvent {
  /** 필터만 검색이면 null */
  score: number | null;
  /** "text" (6-2 부터 "frame", "person"). 필터만 검색이면 [] */
  matchedBy: string[];
  /**
   * 같은 체류의 STARTED·ENDED 를 하나로 접은 키 (대표 1건만 온다). 검색 조건 필터(12-08)부터 대표는 ENDED 가 있으면 ENDED 이고
   * 피드와 같은 stayStart·arrivedVia 를 싣는다 → 같은 EventCard 가 피드와 같은 접힌 "자리 떠남" 카드로 그린다.
   */
  episodeKey: string;
}

/** POST /api/search — SearchController.SearchResponse. 결과 없음은 오류가 아니라 noMatch=true. */
export interface SearchResult {
  query: string;
  interpreted: SearchInterpreted;
  noMatch: boolean;
  /** 최대 10건, 서버 순서(점수순 또는 필터만 검색은 최신순) 그대로 */
  items: SearchItem[];
}

export const ROLE_ADMIN = 'ROLE_ADMIN';
export const ROLE_USER = 'ROLE_USER';
