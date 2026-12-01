/*
 * 중복 제출 방지 잠금 (React 와 무관한 순수 헬퍼 — useSingleFlight 가 감싸고, 테스트가 직접 쓴다).
 *
 * 더블 클릭·응답 전 재클릭·Enter 연타로 상태를 바꾸는 요청이 두 번 나가면, 서버는 중복 행을 막아도 두 번째 응답이
 * 409·404·400 이라 "내가 성공했는데 오류" 가 보이고(가입·삭제·비밀번호 재설정 등), 로그인·기기 비밀번호 대조는 시도가
 * 두 번 기록된다. 화면 상태(useState)로만 막으면 같은 렌더 안의 두 번째 제출은 아직 busy=false 인 값을 보므로,
 * 잠금은 **동기 변수**로 건다. 화면 표시(disabled·"…중")는 onChange 로 따로 알린다.
 */

export interface SingleFlight {
  /** 지금 잠겨 있는가 (동기 — 렌더를 기다리지 않는다). 잠금 중 제출은 검증도 하지 않고 무시할 때 쓴다. */
  locked(): boolean;
  /**
   * fn 을 실행한다. 이미 실행 중이면 fn 을 부르지 않고 false 로 끝난다. 끝나면(성공·reject·동기 throw 모두) 잠금을
   * 풀어 다시 누를 수 있게 하고, fn 의 오류는 그대로 호출자에게 던진다.
   *
   * @returns fn 을 실행했으면 true, 잠금 중이라 건너뛰었으면 false
   */
  run(fn: () => Promise<unknown> | unknown): Promise<boolean>;
}

/** @param onChange 잠금 상태가 바뀔 때 (true = 시작, false = 끝) — 화면 표시용 */
export function createSingleFlight(onChange: (busy: boolean) => void = () => {}): SingleFlight {
  let busy = false;
  return {
    locked: () => busy,
    run: async (fn) => {
      if (busy) return false;
      busy = true;
      onChange(true);
      try {
        await fn();
        return true;
      } finally {
        busy = false;
        onChange(false);
      }
    },
  };
}
