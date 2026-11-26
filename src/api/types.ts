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

export const ROLE_ADMIN = 'ROLE_ADMIN';
export const ROLE_USER = 'ROLE_USER';
