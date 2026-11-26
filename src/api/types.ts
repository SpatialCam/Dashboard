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
}

/** GET /api/unknowns — UnknownController.UnknownView. snapshotUrl 은 10분짜리 서명 링크(아직 없으면 null). */
export interface Unknown {
  eventId: string;
  cameraId: string;
  localId: string;
  detectedAt: string;
  snapshotUrl: string | null;
  suggestion: Suggestion | null;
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
}

/** EventController.ClipView. contentType 이 video/mp4 일 때만 브라우저가 재생할 수 있다. */
export interface Clip {
  url: string;
  contentType: string;
  startTime: string;
  eventTime: string;
  keyframeUrl: string | null;
}

/** GET /api/events — EventController.EventView. type 은 "FALL" 등, 서버가 모르는 종류는 "UNRECOGNIZED". */
export interface FeedEvent {
  eventId: string;
  cameraId: string;
  type: string;
  typeCode: number;
  occurredAt: string;
  description: string | null;
  localId: string | null;
  personName: string | null;
  clip: Clip | null;
  unread: boolean;
  /** 장면에 함께 있던 대상 (주체 제외, 서버 순서). 없으면 빈 배열 */
  companions: Companion[];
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

export const ROLE_ADMIN = 'ROLE_ADMIN';
export const ROLE_USER = 'ROLE_USER';
