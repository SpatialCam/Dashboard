import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 빌드 결과(dist/)는 Server 가 jar 의 static/ 에 넣어 같은 출처에서 서빙한다 → base '/', 자산은 /assets/**.
export default defineConfig({
  base: '/',
  plugins: [react()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    // 운영 번들에 소스맵을 싣지 않는다 (HANDOFF 6.8)
    sourcemap: false,
    // modulepreload polyfill 을 빼서 index.html 에 스크립트가 외부 파일 하나만 남게 한다 (CSP script-src 'self')
    modulePreload: { polyfill: false },
  },
  server: {
    // 개발 전용: /api (SSE /api/stream 포함) 를 로컬 Server 로 넘긴다. 이 주소는 번들에 들어가지 않는다.
    // 주의: 개발 서버가 내준 HTML 에는 Server 의 CSP 가 붙지 않는다 — CSP 확인은 Spring 서빙 경로로.
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: false,
      },
    },
  },
});
