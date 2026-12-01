import { useEffect, useRef, useState } from 'react';
import { createSingleFlight, type SingleFlight } from './singleFlight';

/**
 * 상태를 바꾸는 제출(로그인·가입·등록·삭제 등)을 한 번에 하나만 (lib/singleFlight.ts).
 *
 * - `run(fn)`: 잠금은 동기라 같은 렌더 안의 두 번째 제출도 막는다. 끝나면 성공·실패와 무관하게 풀린다 → 실패 뒤 다시 누를 수 있다.
 * - `busy`: 화면용(버튼 disabled·"…중" 문구·Dialog busy·aria-busy). 판정에는 쓰지 않는다.
 * - `locked()`: 잠금 중 들어온 제출은 클라이언트 검증도 하지 않고 무시할 때(검증 오류가 진행 중 화면을 덮지 않게).
 * - 성공 뒤 화면이 바뀌어 언마운트되면(로그인·다이얼로그 닫힘) 잠금 해제 때 setState 를 하지 않는다.
 *
 * 검색처럼 연타가 정상인 곳(새 검색이 이전 요청을 취소)에는 쓰지 않는다.
 */
export function useSingleFlight(): { busy: boolean; run: SingleFlight['run']; locked: SingleFlight['locked'] } {
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const flight = useRef<SingleFlight | null>(null);
  if (flight.current === null) {
    flight.current = createSingleFlight((b) => {
      if (mounted.current) setBusy(b);
    });
  }
  return { busy, run: flight.current.run, locked: flight.current.locked };
}
