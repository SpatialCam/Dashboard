// hls.js 1.7 의 light 빌드(exports "./light")에는 타입 선언 파일이 따로 없다 — 같은 API 이므로 기본 빌드의 선언을 쓴다.
// light = 자막·대체 오디오·DRM 등을 뺀 빌드(TS·fMP4 재생은 그대로). components/RecordingPlayer.tsx 가 동적 import 한다.
declare module 'hls.js/light' {
  export * from 'hls.js';
  export { default } from 'hls.js';
}
