import { useSignedSrc } from '../lib/useSignedSrc';

interface Props {
  url: string | null;
  alt: string;
  className?: string;
  /** 링크가 만료돼 로드에 실패했을 때 목록 재조회 요청 (항목당 1회). */
  onExpired: () => void;
  /** 이미지가 없을 때 보여 줄 글자 (기본: 사람 실루엣). */
  fallbackLabel?: string;
}

/** 서명 링크 썸네일. 링크가 없거나 실패하면 같은 크기의 대체 상자를 그린다. */
export function SignedImage({ url, alt, className = '', onExpired, fallbackLabel }: Props) {
  const { src, onError, onLoad } = useSignedSrc(url, onExpired);
  if (!src) {
    return (
      <span className={`thumb thumb--empty ${className}`} role="img" aria-label={`${alt} (이미지 없음)`}>
        {fallbackLabel ? (
          <span className="thumb__label">{fallbackLabel}</span>
        ) : (
          <svg className="thumb__icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0" />
          </svg>
        )}
      </span>
    );
  }
  return (
    <img
      className={`thumb ${className}`}
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={onError}
      onLoad={onLoad}
    />
  );
}
