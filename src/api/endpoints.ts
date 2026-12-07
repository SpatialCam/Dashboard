import { setCursor } from '../lib/eventKinds';
import { request, requestWithStatus } from './client';
import type {
  Camera,
  CandidateFrame,
  FeedEvent,
  PageCursor,
  Me,
  Profile,
  ProfileUnknown,
  RecoveryResult,
  SearchResult,
  SnapshotCrop,
  Unknown,
} from './types';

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

  /**
   * 로그인한 계정의 비밀번호 변경 (서버 안 A, 12-03). 200 + 새 인증 쿠키(Set-Cookie) — 이 세션은 유지되고 다른 기기의
   * 세션만 끊긴다. 본문(login 과 같은 모양, 토큰)은 읽지 않는다(보안 6.1). CSRF 헤더는 send() 가 붙인다(XSRF 쿠키는 그대로).
   * 현재 비밀번호 틀림 = 400, 시도 제한 = login 과 공유하는 429(5번 틀리면 로그인도 잠김), 409 = 다른 창의 변경이 먼저 끝남.
   * 401 은 세션 만료·무효라 그대로 로그인 화면으로.
   */
  changePassword: (currentPassword: string, newPassword: string) =>
    request<void>('/api/auth/password', {
      method: 'POST',
      body: { currentPassword, newPassword },
      discardBody: true,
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

  /** 후보의 전체 장면 (서버 A-2). 크게 보기를 열 때만 부른다. 404 = 장면 없음. */
  frame: (eventId: string, signal?: AbortSignal) =>
    request<CandidateFrame>(`/api/unknowns/${encodeURIComponent(eventId)}/frame`, { signal }),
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

  /*
   * 합쳐진 사진 관리 (R2, 12-04 — 서버 R2 묶음으로 확정, 409 는 ProblemDetail type). 실패 코드의 화면 문구는 lib/profilePhotos.ts photoFailure.
   */

  /** 이 사람에 합쳐진 후보(사진) 목록, 감지 시각 내림차순. 404 = 남의 것·없음(옛 서버는 경로가 없어 역시 404). */
  unknowns: (profileId: string, signal?: AbortSignal) =>
    request<ProfileUnknown[]>(`/api/profiles/${encodeURIComponent(profileId)}/unknowns`, { signal }),

  /**
   * 사진 한 장을 이 사람에서 빼기 → 그 후보는 "후보" 탭으로 돌아가고, 엣지 인식(벡터)은 남은 사진으로 다시 만들어진다.
   * 404 = 이 사람에 묶여 있지 않음, 409 = 마지막 남은 후보이거나 남은 후보로 인식을 만들 수 없음.
   */
  detach: (profileId: string, eventId: string) =>
    request<Profile>(`/api/profiles/${encodeURIComponent(profileId)}/unknowns/${encodeURIComponent(eventId)}`, {
      method: 'DELETE',
    }),

  /**
   * 대표 사진 지정. 404 = 이 사람의 후보가 아님, 409 = 그 후보의 사진이 없음(지워짐).
   * crop(12-04, 서버 V20 예정): 원형 아바타에 보일 부분. 넘기지 않으면 본문에 넣지 않는다(= 영역 지정 없음, 새 사진을 대표로
   * 고를 때). 같은 eventId 로 crop 을 보내면 대표는 그대로 두고 영역만 바꾼다. null = 기본 보기로. 옛 서버는 crop 을 무시한다.
   */
  pinSnapshot: (profileId: string, eventId: string, crop?: SnapshotCrop | null) =>
    request<Profile>(`/api/profiles/${encodeURIComponent(profileId)}/snapshot`, {
      method: 'PUT',
      body: crop === undefined ? { eventId } : { eventId, crop },
    }),

  /** 대표 사진 지정 해제 → 가장 최근 사진이 자동으로 대표. */
  unpinSnapshot: (profileId: string) =>
    request<Profile>(`/api/profiles/${encodeURIComponent(profileId)}/snapshot`, { method: 'DELETE' }),
};

/** 자연어 검색 (/api/search, USER, POST 라 CSRF). 검색어는 본문으로만 보낸다 — URL 에 넣지 않는다. */
export const searchApi = {
  search: (query: string, signal?: AbortSignal) =>
    request<SearchResult>('/api/search', { method: 'POST', body: { query }, signal }),

  /**
   * 검색 기능이 켜져 있는가 (GET /api/search/status, 서버 6-3). 부작용·의존 서비스 호출 없음, CSRF 불필요.
   * enabled 는 설정(rag.enabled)만 뜻한다 — 켜져 있어도 개별 검색은 503 search-unavailable 일 수 있다.
   */
  status: (signal?: AbortSignal) => request<{ enabled: boolean }>('/api/search/status', { signal }),
};

/**
 * 이벤트 피드 (/api/events, USER). 최신순(서버 wall_time desc, event_id desc). 더 보기는 마지막 항목의
 * (occurredAt, eventId) 를 before·beforeId 로 (서버 7f42860 — 옛 서버는 beforeId 를 무시하고 before 만 쓴다).
 */
export const eventApi = {
  list: (limit: number, cursor: PageCursor | null, signal?: AbortSignal) => {
    const query = new URLSearchParams({ limit: String(limit) });
    setCursor(query, cursor);
    return request<FeedEvent[]>(`/api/events?${query.toString()}`, { signal });
  },

  /**
   * 그 사람이 나온 이벤트 (GET /api/events?profileId=, 서버 12-03). 피드와 같은 모양·정렬·before. 주체·동반 모두(구분 없음),
   * 체류·넘어짐·이동만(처음 보는 사람 제외), 이름은 발생 시각 기준(as-of)이라 등록 전 이벤트도 들어 있다.
   * 404 = 남의 것·없음·삭제된 사람, 400 = 빈 id·64자 초과.
   */
  listByProfile: (profileId: string, limit: number, cursor: PageCursor | null, signal?: AbortSignal) => {
    const query = new URLSearchParams({ profileId, limit: String(limit) });
    setCursor(query, cursor);
    return request<FeedEvent[]>(`/api/events?${query.toString()}`, { signal });
  },

  unreadCount: (signal?: AbortSignal) => request<{ count: number }>('/api/events/unread-count', { signal }),

  /**
   * 이벤트 하나 (GET /api/events/{eventId}, 서버 6bbeca4) — 피드 항목과 같은 모양. 카드의 "이동 후"(arrivedVia)로 접힌
   * "이동해 멈춤" 장면을 열 때 쓴다. 404 = 남의 것·없음.
   */
  get: (eventId: string, signal?: AbortSignal) =>
    request<FeedEvent>(`/api/events/${encodeURIComponent(eventId)}`, { signal }),

  /**
   * 읽음 지점: 화면에 실제로 보여 준 안 읽은 항목들의 id (1~200개). 서버는 그중 가장 늦게 받은 것까지 읽음으로
   * 옮긴다 — 늦게 도착한 옛 이벤트도 보여 주면 읽음이 된다. 404 = 보낸 id 중 내 이벤트가 하나도 없음.
   */
  seen: (eventIds: string[]) => request<void>('/api/events/seen', { method: 'POST', body: { eventIds } }),

  /**
   * 설명 직접 수정 (서버 6-3 D) → 고친 이벤트(같은 모양, description 이 바로 새 문장). 400 = 빈 문장·200자 초과·대상 아닌
   * 종류, 404 = 남의 것·없음. 같은 문장은 no-op 200(SSE 없음), 그 밖의 성공은 내 기기에도 event.updated 가 온다.
   * text 는 필수 문자열 — 되돌리기(null)는 없다(사용자 결정 12-02, 서버도 null 을 400 으로 바꾼다).
   */
  setTag: (eventId: string, text: string) =>
    request<FeedEvent>(`/api/events/${encodeURIComponent(eventId)}/tag`, { method: 'PATCH', body: { text } }),

  /**
   * 이벤트 삭제 (되돌릴 수 없음). 본문 없음, CSRF 헤더는 send() 가 붙인다. 204 = 지움(이미 지운 이벤트도 204),
   * 404 = 남의 것·없음(구분 없음), 400 = id 128자 초과, 409 = 지금은 지울 수 없음(감지가 사람에 합쳐지는 중 — 다시
   * 보내면 된다. 서버 b994f81 전에는 UNKNOWN_DETECTED 전부, lib/eventDelete.ts). 체류 카드는 같은 체류의 시작·종료와 접힌 도착이 같이 지워진다 —
   * 지워진 id 전부는 SSE event.deleted 의 eventIds 로 온다(요청한 탭 포함).
   */
  remove: (eventId: string) => request<void>(`/api/events/${encodeURIComponent(eventId)}`, { method: 'DELETE' }),
};
