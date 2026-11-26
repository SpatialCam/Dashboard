import type { ReactNode } from 'react';
import { EmptyState, FormMessage } from '../components/ui';
import { errorMessage, isStatus, MESSAGES } from '../lib/errors';

/**
 * 변경 요청(등록·이름 변경·붙이기·삭제) 실패를 어떻게 보여 줄지 (보안 6.7).
 * - form: 대화상자 안 폼 옆에 텍스트로 (400 은 서버 detail 을 한국어로, 네트워크·5xx 는 일반 문구)
 * - stale: 대화상자를 닫고 목록을 다시 받은 뒤 토스트 (404 = 이미 삭제됨, 409 = 다른 곳에서 먼저 처리)
 * - none: 401 — API 클라이언트가 이미 로그인 화면으로 보냈다
 */
export type MutationFailure = { kind: 'form'; message: string } | { kind: 'stale'; message: string } | { kind: 'none' };

export function mutationFailure(err: unknown): MutationFailure {
  if (isStatus(err, 401)) return { kind: 'none' };
  if (isStatus(err, 404)) return { kind: 'stale', message: MESSAGES.notFound };
  if (isStatus(err, 409)) return { kind: 'stale', message: MESSAGES.conflict };
  return { kind: 'form', message: errorMessage(err) };
}

/** 이름 규칙 (서버 ProfileService 와 같은 기준: 앞뒤 공백 제거 후 1~50자, Java String.length 와 같은 UTF-16 길이). */
export const MAX_NAME_LENGTH = 50;

export function nameProblem(raw: string): string | null {
  const name = raw.trim();
  if (!name) return '이름을 입력해 주세요.';
  if (name.length > MAX_NAME_LENGTH) return `이름은 ${MAX_NAME_LENGTH}자 이하로 입력해 주세요.`;
  return null;
}

export interface ScreenProps {
  hasCameras: boolean;
  onGoCameras: () => void;
}

export function PageHead({ title, sub, children }: { title: string; sub: string; children?: ReactNode }) {
  return (
    <div className="page__head">
      <div className="page__head-row">
        <h1 className="page__title">{title}</h1>
        {children}
      </div>
      <p className="page__sub">{sub}</p>
    </div>
  );
}

/** 카메라가 하나도 없으면 다른 화면은 빈 상태 + 카메라 등록 안내. */
export function NoCameras({ onGoCameras }: { onGoCameras: () => void }) {
  return (
    <EmptyState
      title="먼저 카메라를 등록하세요"
      action={
        <button type="button" className="btn btn--primary" onClick={onGoCameras}>
          카메라 등록하기
        </button>
      }
    >
      카메라를 등록하면 그 카메라가 감지한 내용이 여기에 나타납니다.
    </EmptyState>
  );
}

/** 이미 보여 주던 목록을 새로 고치지 못했을 때 (목록은 그대로 둔다). */
export function RefreshError({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  if (!message) return null;
  return (
    <div className="refresh-error">
      <FormMessage tone="error">목록을 새로 고치지 못했습니다. {message}</FormMessage>
      <button type="button" className="btn btn--secondary btn--small" onClick={onRetry}>
        다시 시도
      </button>
    </div>
  );
}

/** 서명 링크 만료 대비: 화면이 오래 열려 있으면 이 주기로 다시 받는다 (보안 6.6). */
export const SIGNED_URL_REFRESH_MS = 8 * 60 * 1000;
