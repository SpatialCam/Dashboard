import { useCallback, useEffect, useRef, useState } from 'react';
import { setUnauthorizedHandler } from './api/client';
import { authApi } from './api/endpoints';
import { ROLE_ADMIN, type Me } from './api/types';
import { useToast } from './components/Toasts';
import { Spinner, ErrorState } from './components/ui';
import { errorMessage, isStatus, UserFacingError } from './lib/errors';
import { useHashRoute } from './lib/hashRoute';
import { AdminBlocked } from './screens/AdminBlocked';
import { LoginScreen } from './screens/auth/LoginScreen';
import { RecoveryScreen } from './screens/auth/RecoveryScreen';
import { SignupScreen } from './screens/auth/SignupScreen';
import { Shell } from './screens/Shell';

/**
 * 세션 상태 기계. 로그인 여부는 HttpOnly 쿠키라 JS 가 볼 수 없으므로 `GET /api/auth/me` 응답으로만 안다
 * (200 = 로그인, 401 = 아님). me 호출은 CSRF 토큰 쿠키(XSRF-TOKEN)도 발급받는다 — 앱 시작·로그인 직후 호출.
 */
type Session =
  | { kind: 'loading' }
  | { kind: 'offline'; message: string }
  | { kind: 'anon' }
  | { kind: 'admin'; me: Me }
  | { kind: 'user'; me: Me };

const ANON_ROUTES = new Set(['login', 'signup', 'recovery']);

export function App() {
  const [session, setSession] = useState<Session>({ kind: 'loading' });
  const [loginNotice, setLoginNotice] = useState<string | null>(null);
  const [route, navigate] = useHashRoute();
  const toast = useToast();
  // 세션이 바뀔 때마다 증가 — Shell 을 새로 마운트해 이전 사용자의 화면 데이터를 남기지 않는다
  const generation = useRef(0);

  const toAnon = useCallback(
    (notice: string | null) => {
      generation.current += 1;
      toast.clear();
      setLoginNotice(notice);
      setSession({ kind: 'anon' });
      navigate('login', { replace: true });
    },
    [navigate, toast],
  );

  const loadSession = useCallback(
    async (justLoggedIn: boolean) => {
      try {
        const me = await authApi.me();
        generation.current += 1;
        setLoginNotice(null);
        setSession(me.roles.includes(ROLE_ADMIN) ? { kind: 'admin', me } : { kind: 'user', me });
      } catch (err) {
        if (justLoggedIn) {
          // 로그인 화면에 머문 채로 이유를 보여 준다. 로그인 200 직후의 401 = 쿠키가 저장되지 않음
          // (예: http 로 접속했는데 서버가 Secure 쿠키를 줌 — README 의 AUTH_COOKIE_SECURE 참고)
          throw isStatus(err, 401)
            ? new UserFacingError('로그인 정보를 저장하지 못했습니다. 브라우저 쿠키 설정 또는 접속 주소(https)를 확인해 주세요.')
            : err;
        }
        if (isStatus(err, 401)) {
          setSession({ kind: 'anon' });
          if (!ANON_ROUTES.has(window.location.hash.replace(/^#\/?/, ''))) navigate('login', { replace: true });
        } else {
          setSession({ kind: 'offline', message: errorMessage(err) });
        }
      }
    },
    [navigate],
  );

  // 401(로그인 만료·다른 기기에서 비밀번호 재설정 등) → 현재 화면 상태를 버리고 로그인 화면.
  // 로그인한 사용자 화면에서만 처리한다 — 이전 세션의 요청이 늦게 401 로 돌아와도 비밀번호 찾기 화면
  // (메모리의 재설정 티켓)이나 로그인 화면을 다시 초기화하지 않게.
  const sessionKind = useRef(session.kind);
  sessionKind.current = session.kind;
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (sessionKind.current === 'user') toAnon('로그인이 만료되었습니다. 다시 로그인해 주세요.');
    });
    return () => setUnauthorizedHandler(() => {});
  }, [toAnon]);

  useEffect(() => {
    void loadSession(false);
  }, [loadSession]);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch (err) {
      // 쿠키를 지우지 못했으면 로그인 상태가 남는다 → 화면도 그대로 두고 알린다
      if (!isStatus(err, 401)) {
        toast.push(`로그아웃하지 못했습니다. ${errorMessage(err)}`, 'error');
        return;
      }
    }
    // Shell 이 언마운트되며 EventSource 를 닫고, 화면 데이터(이름·썸네일·링크)도 함께 사라진다
    toAnon(null);
  }, [toAnon, toast]);

  switch (session.kind) {
    case 'loading':
      return (
        <div className="center-page">
          <Spinner />
        </div>
      );
    case 'offline':
      return (
        <div className="center-page">
          <ErrorState
            message={session.message}
            onRetry={() => {
              setSession({ kind: 'loading' });
              void loadSession(false);
            }}
          />
        </div>
      );
    case 'admin':
      return <AdminBlocked username={session.me.username} onLogout={logout} />;
    case 'user':
      return (
        <Shell
          key={generation.current}
          me={session.me}
          route={route}
          navigate={navigate}
          onLogout={logout}
          onUnauthorized={() => toAnon('로그인이 만료되었습니다. 다시 로그인해 주세요.')}
        />
      );
    case 'anon': {
      const onLoggedIn = () => loadSession(true);
      if (route === 'signup') return <SignupScreen onLoggedIn={onLoggedIn} onNavigate={navigate} />;
      if (route === 'recovery')
        return (
          <RecoveryScreen
            onReset={() => toAnon('비밀번호를 변경했습니다. 모든 기기에서 로그아웃되었습니다. 새 비밀번호로 로그인해 주세요.')}
            onNavigate={navigate}
          />
        );
      return (
        <LoginScreen
          onLoggedIn={onLoggedIn}
          notice={loginNotice}
          onNavigate={(r) => {
            setLoginNotice(null);
            navigate(r);
          }}
        />
      );
    }
  }
}
