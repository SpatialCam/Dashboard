import { useCallback, useEffect, useState } from 'react';

/**
 * 해시 라우팅 (`/#/cameras`). 서버에 SPA fallback 을 요구하지 않는다.
 * 해시에는 화면 이름(과 서버가 만든 불투명 id — 등록된 사람 상세 `profiles/<id>`, routes.ts)만 둔다 — 토큰·비밀값 등 인증
 * 정보, 이름·검색어는 절대 URL 에 넣지 않는다 (보안 6.1).
 */

function readRoute(): string {
  return window.location.hash.replace(/^#\/?/, '').split('?')[0] ?? '';
}

export function useHashRoute(): [string, (route: string, opts?: { replace?: boolean }) => void] {
  const [route, setRoute] = useState(readRoute);

  useEffect(() => {
    const onChange = () => setRoute(readRoute());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = useCallback((next: string, opts?: { replace?: boolean }) => {
    const hash = `#/${next}`;
    if (window.location.hash === hash) return;
    if (opts?.replace) {
      window.history.replaceState(null, '', hash);
      setRoute(next);
    } else {
      window.location.hash = hash;
    }
  }, []);

  return [route, navigate];
}
