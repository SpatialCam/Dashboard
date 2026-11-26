import type { ReactNode } from 'react';
import { EmptyState } from '../components/ui';

export interface SkeletonScreenProps {
  hasCameras: boolean;
  onGoCameras: () => void;
}

/** 4d-3 단계의 빈 골격. 카메라가 없으면 카메라 등록으로 안내한다. */
export function Placeholder({
  title,
  sub,
  hasCameras,
  onGoCameras,
  children,
}: SkeletonScreenProps & { title: string; sub: string; children: ReactNode }) {
  return (
    <div className="page">
      <div className="page__head">
        <h1 className="page__title">{title}</h1>
        <p className="page__sub">{sub}</p>
      </div>
      {hasCameras ? (
        <EmptyState title="준비 중인 화면입니다">{children}</EmptyState>
      ) : (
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
      )}
    </div>
  );
}
