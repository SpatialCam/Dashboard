import { useSingleFlight } from '../lib/useSingleFlight';
import { AuthLayout } from './auth/AuthLayout';

/** 운영자 계정은 대시보드를 쓰지 않는다 — 서버도 얼굴 데이터·스트림을 403 으로 막는다. SSE 도 열지 않는다. */
export function AdminBlocked({ username, onLogout }: { username: string; onLogout: () => Promise<void> }) {
  // 로그아웃은 멱등이지만 disabled 만으로는 같은 렌더 안의 두 번째 클릭을 막지 못한다 (useSingleFlight)
  const { busy, run } = useSingleFlight();
  return (
    <AuthLayout title="운영자 계정">
      <p className="lead">운영자 계정은 대시보드를 사용할 수 없습니다.</p>
      <p className="muted">
        현재 <strong className="mono">{username}</strong> 계정으로 로그인되어 있습니다. 카메라 주인 계정으로 다시 로그인해 주세요.
      </p>
      <button
        type="button"
        className="btn btn--primary btn--block"
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={() => void run(onLogout)}
      >
        로그아웃
      </button>
    </AuthLayout>
  );
}
