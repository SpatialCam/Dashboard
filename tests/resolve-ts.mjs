// node:test 용 resolve hook — src 의 확장자 없는 상대 import('./client', '../lib/retryAfter')를 '.ts' 로 한 번 더 찾는다.
// Vite·tsc(moduleResolution bundler)는 확장자 없이 풀지만 Node ESM 은 그렇지 않아, 지금까지는 순수 함수 파일만 시험할 수 있었다.
// 이 hook 으로 api/client.ts·endpoints.ts 도 fetch mock 으로 시험한다(endpoints.test.ts). package.json test 가 --import 로 싣는다.
import { registerHooks } from 'node:module';

const RELATIVE = /^\.\.?\//;
const HAS_EXTENSION = /\.[cm]?[jt]sx?$/;

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (err?.code === 'ERR_MODULE_NOT_FOUND' && RELATIVE.test(specifier) && !HAS_EXTENSION.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});
