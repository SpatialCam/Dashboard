// tests/ 타입 검사용 최소 선언 — 테스트가 쓰는 node:test·node:assert 함수만.
// @types/node 를 의존성으로 들이지 않으려는 것(HANDOFF 6.5 의존성 최소화). 쓰는 함수가 늘면 여기에 더한다.
declare module 'node:test' {
  export function describe(name: string, fn: () => void): void;
  export function test(name: string, fn: () => void | Promise<void>): void;
}

/** Node 전역 — 대기 중인 Promise 처리를 한 바퀴 돌린 뒤 실행 (stream.test.ts) */
declare function setImmediate(callback: () => void): unknown;

declare module 'node:fs' {
  export function readFileSync(path: URL, encoding: 'utf8'): string;
}

declare module 'node:assert/strict' {
  const assert: {
    equal(actual: unknown, expected: unknown, message?: string): void;
    deepEqual(actual: unknown, expected: unknown, message?: string): void;
    ok(value: unknown, message?: string): asserts value;
  };
  export default assert;
}
