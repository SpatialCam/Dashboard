import type { SnapshotCrop } from '../api/types';
import { toViewBox, validCrop } from '../lib/avatarCrop';
import { useSignedSrc } from '../lib/useSignedSrc';
import { SignedImage } from './SignedImage';

interface Props {
  url: string | null;
  /** 사용자가 고른 보일 부분. 없거나 이상하면(validCrop) 기본 보기 = 위쪽 맞춤 <img> */
  crop?: SnapshotCrop | null;
  alt: string;
  /** 크기·원 모양 클래스 (person__thumb 56 px, person-head__thumb 72 px, 편집기 미리보기) */
  className: string;
  onExpired: () => void;
}

/**
 * 등록된 사람의 원형 아바타 (목록·상세 머리말·영역 편집기 미리보기 공용, 12-04).
 * 보일 부분이 있으면 SVG viewBox 로 그 사각형만 그린다(lib/avatarCrop.ts — style 속성 없이, CSP 그대로).
 * 서명 링크 규칙은 SignedImage 와 같다(useSignedSrc: http·https 만, 만료 시 onExpired 1회). referrer 는 index.html 의
 * 전역 no-referrer 가 SVG image 에도 적용된다.
 */
export function Avatar({ url, crop, alt, className, onExpired }: Props) {
  const area = validCrop(crop);
  if (!area) return <SignedImage url={url} alt={alt} className={className} onExpired={onExpired} />;
  return <CroppedAvatar url={url} crop={area} alt={alt} className={className} onExpired={onExpired} />;
}

function CroppedAvatar({ url, crop, alt, className, onExpired }: Props & { crop: SnapshotCrop }) {
  const { src, onError, onLoad } = useSignedSrc(url, onExpired);
  if (!src) {
    // 사진 없음·불러오기 실패 → SignedImage 의 대체 표시 그대로
    return <SignedImage url={null} alt={alt} className={className} onExpired={onExpired} />;
  }
  return (
    <svg
      className={`thumb avatar ${className}`}
      viewBox={toViewBox(crop)}
      preserveAspectRatio="none"
      role="img"
      aria-label={alt}
    >
      <image href={src} x="0" y="0" width="1" height="1" preserveAspectRatio="none" onError={onError} onLoad={onLoad} />
    </svg>
  );
}
