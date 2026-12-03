// 실시간 연결 재시작 (비밀번호 변경 직후 — 서버가 SSE 를 닫고 새 쿠키로 다시 붙어야 함). 실행: npm run test
// 브라우저의 EventSource·window 타이머를 가짜로 바꿔 StreamClient 만 시험한다.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { StreamClient } from '../src/realtime/stream.ts';

class FakeSource {
  static readonly CLOSED = 2;
  static instances: FakeSource[] = [];
  readyState = 0;
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeSource.instances.push(this);
  }
  addEventListener(): void {}
  close(): void {
    this.closed = true;
    this.readyState = FakeSource.CLOSED;
  }
}

const g = globalThis as unknown as { EventSource: unknown; window: unknown };
g.EventSource = FakeSource;
g.window = { setTimeout: () => 1, clearTimeout: () => undefined };

/** 결과를 나중에 정하는 인증 확인 (옛 쿠키로 나간 me 가 늦게 돌아오는 상황). */
function deferredAuth() {
  let resolve: (v: 'ok' | 'unauthorized' | 'unknown') => void = () => undefined;
  const check = () => new Promise<'ok' | 'unauthorized' | 'unknown'>((r) => (resolve = r));
  return { check, resolve: (v: 'ok' | 'unauthorized' | 'unknown') => resolve(v) };
}

const flush = () => new Promise<void>((r) => setImmediate(() => r()));

describe('StreamClient.reconnect', () => {
  test('옛 연결을 닫고 바로 새 연결을 연다', () => {
    FakeSource.instances = [];
    const client = new StreamClient(async () => 'ok', () => undefined);
    client.start();
    const [first] = FakeSource.instances;
    client.reconnect();
    assert.equal(first?.closed, true);
    assert.equal(FakeSource.instances.length, 2);
    assert.equal(FakeSource.instances[1]?.closed, false);
  });

  test('다시 연 뒤 옛 연결의 401 확인 결과가 늦게 와도 로그인 화면으로 보내지 않는다', async () => {
    FakeSource.instances = [];
    const auth = deferredAuth();
    let unauthorized = 0;
    const client = new StreamClient(auth.check, () => unauthorized++);
    client.start();
    const old = FakeSource.instances[0];
    assert.ok(old);
    old.readyState = FakeSource.CLOSED; // 옛 쿠키로 다시 붙다가 401
    old.onerror?.();
    client.reconnect(); // 새 쿠키를 받은 화면이 다시 연다
    auth.resolve('unauthorized'); // 옛 쿠키로 나간 me
    await flush();
    assert.equal(unauthorized, 0);
    assert.equal(FakeSource.instances[1]?.closed, false);
  });

  test('다시 열지 않았으면 401 은 그대로 로그인 화면으로 (기존 동작)', async () => {
    FakeSource.instances = [];
    const auth = deferredAuth();
    let unauthorized = 0;
    const client = new StreamClient(auth.check, () => unauthorized++);
    client.start();
    const only = FakeSource.instances[0];
    assert.ok(only);
    only.readyState = FakeSource.CLOSED;
    only.onerror?.();
    auth.resolve('unauthorized');
    await flush();
    assert.equal(unauthorized, 1);
  });
});
