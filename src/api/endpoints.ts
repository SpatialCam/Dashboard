import { request, requestWithStatus } from './client';
import type { Camera, Me, RecoveryResult } from './types';

/** 계정 (/api/auth/*). login·signup·recovery·password-reset 은 공개 경로라 401 이 "로그인 만료" 가 아니다. */
export const authApi = {
  me: () => request<Me>('/api/auth/me', { redirectOn401: false }),

  /** 성공하면 서버가 HttpOnly 인증 쿠키를 설정한다. 본문(토큰)은 읽지 않는다. */
  login: (username: string, password: string) =>
    request<void>('/api/auth/login', {
      method: 'POST',
      body: { username, password },
      redirectOn401: false,
      discardBody: true,
    }),

  logout: () => request<void>('/api/auth/logout', { method: 'POST', redirectOn401: false }),

  signup: (username: string, password: string) =>
    request<{ username: string }>('/api/auth/signup', {
      method: 'POST',
      body: { username, password, privacyConsent: true },
      redirectOn401: false,
    }),

  recovery: (cameraId: string, deviceSecret: string) =>
    request<RecoveryResult>('/api/auth/recovery', {
      method: 'POST',
      body: { cameraId, deviceSecret },
      redirectOn401: false,
    }),

  passwordReset: (resetToken: string, newPassword: string) =>
    request<void>('/api/auth/password-reset', {
      method: 'POST',
      body: { resetToken, newPassword },
      redirectOn401: false,
    }),
};

/** 카메라 (/api/cameras, USER). */
export const cameraApi = {
  list: (signal?: AbortSignal) => request<Camera[]>('/api/cameras', { signal }),

  /** 201 = 새로 등록, 200 = 이미 내 카메라. */
  claim: async (cameraId: string, deviceSecret: string) => {
    const res = await requestWithStatus<Camera>('/api/cameras', {
      method: 'POST',
      body: { cameraId, deviceSecret },
    });
    return { camera: res.data, newlyClaimed: res.status === 201 };
  },
};
