import { Dialog } from './Dialog';
import { SignedImage } from './SignedImage';

interface Props {
  title: string;
  /** 사람 사진(엣지의 박스 crop) 서명 링크 */
  photoUrl: string | null;
  photoAlt: string;
  /**
   * 장면 전체 프레임 — 서버 A-2(후보 감지 순간의 전체 프레임) 자리. 계약이 정해지기 전이라 지금은 호출자가 넘기지 않는다(null).
   * 없거나(404·이벤트 없음) 아직 모르면 null → 이 칸을 그리지 않는다.
   */
  sceneUrl?: string | null;
  onClose: () => void;
  /** 서명 링크 만료로 로드 실패 → 목록 재조회 요청 (SignedImage 와 같음) */
  onExpired: () => void;
}

/**
 * 사진 크게 보기. 썸네일은 정사각형으로 잘라 보여 주므로, 여기서는 자르지 않고 원래 비율 그대로 보여 준다.
 * 새 데이터를 받지 않는다 — 목록이 이미 가진 서명 링크를 그대로 쓴다.
 */
export function PhotoDialog({ title, photoUrl, photoAlt, sceneUrl = null, onClose, onExpired }: Props) {
  return (
    <Dialog title={title} onClose={onClose} wide>
      <figure className="photo-view">
        <SignedImage url={photoUrl} alt={photoAlt} className="photo-view__img" onExpired={onExpired} />
      </figure>
      {sceneUrl ? (
        <figure className="photo-view">
          <SignedImage url={sceneUrl} alt="감지된 순간의 장면 전체" className="photo-view__img" onExpired={onExpired} />
          <figcaption className="photo-view__caption muted">장면 전체</figcaption>
        </figure>
      ) : null}
      <div className="dialog__actions">
        <button type="button" className="btn btn--ghost" onClick={onClose} autoFocus>
          닫기
        </button>
      </div>
    </Dialog>
  );
}
