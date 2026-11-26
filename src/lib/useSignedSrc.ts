import { useEffect, useRef, useState } from 'react';
import { safeMediaUrl } from './safeUrl';

/** 서명 링크는 10분 유효. 그보다 짧게 같은 링크를 재사용한다. */
const REUSE_MS = 8 * 60 * 1000;

function objectPath(url: string): string {
  const u = new URL(url);
  return u.origin + u.pathname;
}

/**
 * 서버가 준 서명 링크(snapshotUrl·clip.url·clip.keyframeUrl)를 img/video 에 넣는 규칙 (보안 6.3, 6.6).
 *
 * - http:/https: 링크만 통과 (safeMediaUrl). 나머지는 null → 화면은 대체 표시.
 * - 재조회할 때마다 서명 쿼리가 바뀌지만 같은 객체(경로)면 8분 동안 처음 받은 링크를 그대로 쓴다.
 *   → SSE 신호로 목록을 자주 다시 받아도 이미지를 다시 내려받거나 재생 중인 영상이 처음부터 다시 로드되지 않는다.
 * - 로드 실패(만료 등)면 onExpired() 로 목록 재조회를 요청한다. 같은 항목은 1회만 —
 *   새 링크도 실패하면 더 요청하지 않고 대체 표시로 둔다. 로드에 성공하면 제한을 풀어 다음 만료에 다시 대비한다.
 */
export function useSignedSrc(url: string | null | undefined, onExpired: () => void) {
  const next = safeMediaUrl(url);
  const [src, setSrc] = useState<string | null>(next);
  const [failed, setFailed] = useState(false);
  const adoptedAt = useRef(Date.now());
  const retried = useRef(false);

  useEffect(() => {
    if (next === src) return;
    const samePath = next !== null && src !== null && objectPath(next) === objectPath(src);
    if (samePath && !failed && Date.now() - adoptedAt.current < REUSE_MS) return;
    adoptedAt.current = Date.now();
    setSrc(next);
    setFailed(false);
    if (!samePath) retried.current = false;
  }, [next, src, failed]);

  function onError() {
    setFailed(true);
    if (!retried.current) {
      retried.current = true;
      onExpired();
    }
  }

  function onLoad() {
    retried.current = false;
  }

  return { src: failed ? null : src, onError, onLoad };
}
