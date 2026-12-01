// 중복 제출 방지 잠금(lib/singleFlight.ts) 테스트. 실행: npm run test (node:test + Node 내장 TS type stripping, Node 22.18 이상)
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createSingleFlight } from '../src/lib/singleFlight.ts';

/** 밖에서 끝낼 수 있는 Promise — "응답 전" 상태를 만든다. */
function deferred(): { promise: Promise<void>; resolve: () => void; reject: (e: unknown) => void } {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** p 가 reject 한 값 (resolve 하면 실패로 본다). */
async function caught(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('expected a rejection');
}

describe('createSingleFlight', () => {
  test('같은 tick 에 두 번 제출 → 요청 1회 (더블 클릭·Enter 연타)', async () => {
    const flight = createSingleFlight();
    const gate = deferred();
    let calls = 0;
    const fn = () => {
      calls++;
      return gate.promise;
    };
    const first = flight.run(fn);
    const second = flight.run(fn); // 렌더를 기다리지 않고 바로 — 동기 잠금이어야 막힌다
    assert.equal(calls, 1);
    assert.equal(flight.locked(), true);
    gate.resolve();
    assert.equal(await first, true);
    assert.equal(await second, false);
  });

  test('응답 전 재클릭은 무시, 끝난 뒤에는 다시 실행된다', async () => {
    const flight = createSingleFlight();
    const gate = deferred();
    let calls = 0;
    const first = flight.run(() => {
      calls++;
      return gate.promise;
    });
    await Promise.resolve(); // 다음 tick 에도 여전히 잠김
    assert.equal(await flight.run(() => calls++), false);
    gate.resolve();
    await first;
    assert.equal(flight.locked(), false);
    assert.equal(await flight.run(() => calls++), true);
    assert.equal(calls, 2);
  });

  test('실패(reject)하면 잠금이 풀려 다시 누를 수 있고, 오류는 호출자에게 그대로 간다', async () => {
    const flight = createSingleFlight();
    const boom = new Error('401');
    assert.equal(await caught(flight.run(() => Promise.reject(boom))), boom);
    assert.equal(flight.locked(), false);
    assert.equal(await flight.run(() => undefined), true);
  });

  test('동기 throw 도 잠금을 푼다', async () => {
    const flight = createSingleFlight();
    const boom = new Error('sync');
    assert.equal(
      await caught(
        flight.run(() => {
          throw boom;
        }),
      ),
      boom,
    );
    assert.equal(flight.locked(), false);
  });

  test('화면 표시 신호: 시작 true → 끝 false 한 쌍, 건너뛴 제출은 신호 없음', async () => {
    const signals: boolean[] = [];
    const flight = createSingleFlight((b) => signals.push(b));
    const gate = deferred();
    const first = flight.run(() => gate.promise);
    await flight.run(() => undefined); // 잠금 중 — 건너뜀
    gate.resolve();
    await first;
    assert.deepEqual(signals, [true, false]);
  });

  test('인스턴스끼리는 독립 (후보 카드 두 장의 "붙이기")', async () => {
    const a = createSingleFlight();
    const b = createSingleFlight();
    const gate = deferred();
    const first = a.run(() => gate.promise);
    let ran = false;
    assert.equal(
      await b.run(() => {
        ran = true;
      }),
      true,
    );
    assert.equal(ran, true);
    assert.equal(a.locked(), true);
    gate.resolve();
    await first;
  });
});
