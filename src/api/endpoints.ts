import { request, requestWithStatus } from './client';
import type { Camera, FeedEvent, Me, Profile, RecoveryResult, SearchResult, Unknown } from './types';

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

/** 후보 (/api/unknowns, USER) — 아직 이름이 없는 사람, 최근 감지 순. */
export const unknownApi = {
  list: (limit: number, signal?: AbortSignal) => request<Unknown[]>(`/api/unknowns?limit=${limit}`, { signal }),
};

/** 등록된 사람 (/api/profiles, USER). 남의 것·없는 것은 404 로 구분 없이 온다. */
export const profileApi = {
  list: (signal?: AbortSignal) => request<Profile[]>('/api/profiles', { signal }),

  /** 같은 카메라의 후보 여러 개를 한 사람으로 묶어 등록. */
  register: (name: string, unknownEventIds: string[]) =>
    request<Profile>('/api/profiles', { method: 'POST', body: { name, unknownEventIds } }),

  rename: (profileId: string, name: string) =>
    request<Profile>(`/api/profiles/${encodeURIComponent(profileId)}`, { method: 'PATCH', body: { name } }),

  attach: (profileId: string, unknownEventIds: string[]) =>
    request<Profile>(`/api/profiles/${encodeURIComponent(profileId)}/unknowns`, {
      method: 'POST',
      body: { unknownEventIds },
    }),

  remove: (profileId: string) =>
    request<void>(`/api/profiles/${encodeURIComponent(profileId)}`, { method: 'DELETE' }),
};

/** 자연어 검색 (/api/search, USER, POST 라 CSRF). 검색어는 본문으로만 보낸다 — URL 에 넣지 않는다. */
export const searchApi = {
  search: (query: string, signal?: AbortSignal) =>
    request<SearchResult>('/api/search', { method: 'POST', body: { query }, signal }),

  /**
   * 검색 가능 여부 탐침. 조건 없는 질의 "?" 는 서버가 임베딩·Qdrant 호출 없이 판정한다(rag_design 8.3):
   * 켜져 있으면 200 noMatch, rag.enabled=false 면 503 search-disabled. 서버 쪽 비용은 내 카메라 조회 1회와
   * 검색 INFO 로그 1줄(length=1, 원문 없음) — 서버의 검색 지연·결과 수 집계에 탐침이 섞인다.
   * 서버에 상태 조회 경로가 생기면 이것만 바꾼다.
   */
  probe: (signal?: AbortSignal) =>
    request<SearchResult>('/api/search', { method: 'POST', body: { query: '?' }, signal }),
};

/** 이벤트 피드 (/api/events, USER). 최신순, before(서버가 준 occurredAt 그대로)로 더 보기. */
export const eventApi = {
  list: (limit: number, before: string | null, signal?: AbortSignal) => {
    const query = new URLSearchParams({ limit: String(limit) });
    if (before) query.set('before', before);
    return request<FeedEvent[]>(`/api/events?${query.toString()}`, { signal });
  },

  unreadCount: (signal?: AbortSignal) => request<{ count: number }>('/api/events/unread-count', { signal }),

  /**
   * 읽음 지점: 화면에 실제로 보여 준 안 읽은 항목들의 id (1~200개). 서버는 그중 가장 늦게 받은 것까지 읽음으로
   * 옮긴다 — 늦게 도착한 옛 이벤트도 보여 주면 읽음이 된다. 404 = 보낸 id 중 내 이벤트가 하나도 없음.
   */
  seen: (eventIds: string[]) => request<void>('/api/events/seen', { method: 'POST', body: { eventIds } }),
};
