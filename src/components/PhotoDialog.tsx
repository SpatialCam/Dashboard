import type { ReactNode } from 'react';
import { Dialog } from './Dialog';
import { SignedImage } from './SignedImage';

interface Props {
  title: string;
  /** 사람 사진(엣지의 박스 crop) 서명 링크 */
  photoUrl: string | null;
  photoAlt: string;
  /**
   * 장면 전체 칸 (후보 화면은 CandidateScene — 서버 A-2). 없으면 사람 사진만. 장면이 없을 때(404) 그 칸이 스스로 아무것도
   * 그리지 않는다.
   */
  scene?: ReactNode;
  onClose: () => void;
  /** 서명 링크 만료로 로드 실패 → 목록 재조회 요청 (SignedImage 와 같음) */
  onExpired: () => void;
}

/**
 * 사진 크게 보기. 썸네일은 정사각형으로 잘라 보여 주므로, 여기서는 자르지 않고 원래 비율 그대로 보여 준다.
 * 사람 사진은 목록이 이미 가진 서명 링크를 그대로 쓴다. 장면은 넓은 화면에서 옆에, 좁은 화면에서 아래에 놓인다.
 */
export function PhotoDialog({ title, photoUrl, photoAlt, scene, onClose, onExpired }: Props) {
  return (
    <Dialog title={title} onClose={onClose} wide>
      <div className={scene ? 'photo-pair' : undefined}>
        <figure className="photo-view">
          <SignedImage url={photoUrl} alt={photoAlt} className="photo-view__img" onExpired={onExpired} />
          {scene ? <figcaption className="photo-view__caption muted">감지된 사람</figcaption> : null}
        </figure>
        {scene}
      </div>
      <div className="dialog__actions">
        <button type="button" className="btn btn--ghost" onClick={onClose} autoFocus>
          닫기
        </button>
      </div>
    </Dialog>
  );
}
