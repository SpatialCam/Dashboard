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
 * name 이 있으면 서버에 등록된 사람, null 이면 엣지 로컬 id(다른 unknown-N)와 비슷하다는 뜻.
 */
export interface Suggestion {
  profileId: string;
  name: string | null;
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
}

export const ROLE_ADMIN = 'ROLE_ADMIN';
export const ROLE_USER = 'ROLE_USER';
