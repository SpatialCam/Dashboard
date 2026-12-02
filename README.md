# Dashboard

SpatialCam 의 웹 대시보드. 집에 둔 엣지 카메라가 감지한 사람·상황을 브라우저(폰 우선)에서 확인하고, 처음 보는 사람에게 이름을 붙이고, 넘어짐 같은 이벤트를 영상으로 다시 본다. 변경은 서버 푸시(SSE)로 열려 있는 모든 화면에 즉시 반영된다.

네이티브 앱이 아니라 웹 앱이다. 빌드 결과물은 [Server](https://github.com/SpatialCam/Server) 가 같은 출처(same-origin)에서 서빙한다.

## 기능

| 화면 | 하는 일 |
|---|---|
| 가입 · 로그인 | 아이디·비밀번호(15~20자), 개인정보(얼굴 특징 정보) 처리 동의 |
| 비밀번호 찾기 | 내 카메라의 ID + 기기에 인쇄된 기기 비밀번호로 본인 확인 → 새 비밀번호 |
| 카메라 | 기기에 인쇄된 카메라 ID + 기기 비밀번호로 내 계정에 등록, 내 카메라 목록 |
| 후보 | 아직 이름이 없는 사람(Unknown) 카드. 여러 장을 한 사람으로 묶어 이름 등록, "혹시 ○○?" 제안 |
| 등록된 사람 | 이름 변경 · 삭제 (삭제는 엣지 카메라에서도 지워진다) |
| 이벤트 피드 | 넘어짐 등 이벤트 목록과 클립 재생, 안 읽음 표시 · 배지 (기기 간 공유) |
| 검색 | "어제 저녁 넘어진 사람" 처럼 자연어로 영상 검색, 서버가 해석한 조건(날짜·시간대·문장) 표시. 서버가 검색을 켰을 때만 보인다 |

- 사용자는 **자기 카메라의 데이터만** 본다 (서버가 강제).
- 실시간: 새 후보, 썸네일 도착, 사람 등록·변경, 새 이벤트, 클립 도착이 다른 기기 화면에도 바로 반영된다.

<!-- TODO(4d-4): 화면 스크린샷 -->

## 기술 스택

- Vite + React + TypeScript
- 서버 통신: `fetch` (같은 출처 `/api/...`), `EventSource` (SSE `/api/stream`)
- 스타일: 빌드 타임에 `.css` 로 추출되는 방식만 (CSP 때문 — 아래 보안 참고)

## 구조

```
<부모 디렉터리>/
├── spatialcam-server/      ← SpatialCam/Server
└── spatialcam-dashboard/   ← 이 레포
```

두 레포를 같은 부모 디렉터리에 나란히 clone 한다. Server 빌드가 `../spatialcam-dashboard/dist` 를 jar 의 `static/` 에 넣어 Spring 이 서빙하므로 별도 웹 서버·CORS 가 없다.

```
src/
├── main.tsx              진입점 (서비스 워커 등록 없음)
├── App.tsx               세션 상태 기계: me 로 로그인 여부 확인 → 로그인/가입/비밀번호 찾기 | 운영자 안내 | Shell
├── api/
│   ├── client.ts         REST 단일 통로: same-origin, CSRF 헤더, 403 → 토큰 재발급 후 1회 재시도, 401 → 로그인 화면
│   ├── endpoints.ts      /api/auth/*, /api/cameras, /api/unknowns, /api/profiles, /api/events, /api/search 호출
│   └── types.ts          서버 응답 타입 (Server 컨트롤러 record 와 맞춤)
├── realtime/
│   ├── stream.ts         EventSource 하나 (앱 전체), 연결 상태, CLOSED 시 me 확인 → 로그인 화면 / 백오프 재연결
│   └── StreamContext.tsx useStreamRefresh (신호·재연결 시 debounce 재조회), useStreamSignal, useStreamStatus
├── lib/
│   ├── useResource.ts    목록 조회 공통 훅 (옛 응답 버림, 재조회 실패 시 기존 목록 유지)
│   ├── useSignedSrc.ts   서명 링크 처리: http(s)만, 같은 객체는 8분간 링크 재사용, 만료 시 항목당 1회 재조회
│   ├── searchFormat.ts   검색어 검사(code point 200자), 서버 해석 → "11월 29일(어제) · 18–22시 · ‘…’으로 검색"
│   └── …                 계정 규칙(서버와 같은 기준), 오류 문구, 해시 라우팅, 시각 형식, 미디어 URL 스킴 검사
├── components/           이벤트 카드(피드·검색 공용), 토스트, 대화상자(<dialog>), 서명 링크 이미지, 폼 메시지·빈 상태·오류 상태, 비밀번호 규칙 안내
├── screens/
│   ├── Shell.tsx         상단바·탭·연결 상태·안 읽음 배지 (SSE·재연결·1분 주기·탭 복귀 시 갱신)
│   ├── CandidatesScreen  후보 카드, 다중 선택 → 이름 붙이기 / 기존 사람에 붙이기, "혹시 ○○?" 제안
│   ├── ProfilesScreen    등록된 사람: 이름 변경, 삭제(확인 단계)
│   ├── EventsScreen      이벤트 피드: 안 읽음 강조, 읽음 지점(seen), 더 보기, 클립 재생(감지 시점부터)
│   ├── SearchScreen      자연어 검색: 해석 표시, 결과 카드, 결과 없음·일시 장애 (검색어는 메모리에만, seen 안 보냄)
│   └── auth/, CamerasScreen, AdminBlocked
└── styles.css            전역 스타일 (빌드 시 /assets/*.css 로 추출)
scripts/check-forbidden.mjs  빌드 전 금지 API 검사 (innerHTML·eval·localStorage·인라인 스타일 등)
tests/                       순수 함수 테스트 (node:test)
```

화면 이동은 해시 라우팅(`/#/cameras`)이라 서버에 SPA fallback 이 필요 없다.

## 개발 · 빌드

Node.js 20.19 이상 (22 LTS 이상 권장).

```bash
npm ci
npm run dev        # Vite 개발 서버. /api 는 http://127.0.0.1:8080 (Server bootRun) 으로 프록시
npm run check      # 금지 API 검사 + 타입 검사
npm run build      # check 후 dist/ 생성 (커밋하지 않음, 소스맵 없음)
npm run test       # 순수 함수 테스트 (node:test, 의존성 없음 — Node 22.18 이상 필요: TS type stripping)
npm audit --audit-level=high
```

빌드는 Node 20.19 이상이면 되고, `npm run test` 만 Node 22.18 이상(내장 TypeScript type stripping)이 필요하다.

검색 화면은 서버가 RAG 검색을 켰을 때(`spatialcam.rag.enabled=true`)만 하단 탭에 나타난다. 꺼져 있으면 아무 안내 없이 숨긴다.

실제 화면 확인(보안 헤더 포함)은 Server 가 서빙하는 경로로:

```bash
npm run build
cd ../spatialcam-server && ./gradlew bootRun    # http://localhost:8080
```

> Vite 개발 서버가 내준 HTML 에는 서버의 Content-Security-Policy 가 붙지 않는다. CSP 호환성은 반드시 위 경로로 확인한다.

같은 와이파이의 폰에서 `http://<노트북IP>:8080` 으로 볼 때는 서버를 `AUTH_COOKIE_SECURE=false`, `S3_PUBLIC_ENDPOINT=http://<노트북IP>:9000` 으로 띄운다 (http 에서는 Secure 쿠키가 저장되지 않는다 — 개발 환경 한정).

## 보안 설계

서버가 정책을 강제하고, 대시보드도 그에 맞춰 만든다 — 프론트 실수가 있어도 서버 정책이 피해를 막는 두 겹 구조.

| 위협 | 대응 |
|---|---|
| XSS 로 토큰 탈취 | 인증 토큰은 **HttpOnly 쿠키**에만 — JS 가 읽을 수 없다. localStorage 등에 인증 정보를 두지 않는다 |
| XSS 실행 | 서버 데이터는 텍스트로만 렌더 (`innerHTML` 류 금지). 서버의 **CSP** 가 인라인 스크립트·외부 스크립트·런타임 스타일 주입을 차단 |
| CSRF | 쿠키 `SameSite=Strict` + CSRF 토큰(`XSRF-TOKEN` 쿠키 → `X-XSRF-TOKEN` 헤더) |
| 남의 데이터 접근 | 서버가 카메라 소유자 기준으로 거른다 (남의 것은 404) |
| 서명 링크 유출 | 썸네일·클립은 10분짜리 서명 링크로 스토리지에서 직접 받는다. 만료 시 목록을 다시 받아 갱신 |

- SSE 신호에는 "무엇이 바뀌었다" 는 식별자만 실린다. 내용은 항상 REST 로 다시 받는다 (notify-then-fetch).
- 서비스 워커·PWA 는 쓰지 않는다 (서명 링크·인증 흐름과 캐시가 얽히지 않게).

## 서버 API

계약은 Server 레포 코드가 기준이다. 요약: 계정 `/api/auth/*`, 카메라 `/api/cameras`, 후보 `/api/unknowns`, 사람 `/api/profiles`, 이벤트 `/api/events`, 검색 `/api/search`, 실시간 `/api/stream`.

## 관련 저장소

- [SpatialCam org page](https://github.com/SpatialCam) — 전체 시스템 개요
- [Server](https://github.com/SpatialCam/Server) — 백엔드 (이 대시보드를 서빙)
- [Edge](https://github.com/SpatialCam/Edge) — 엣지 카메라 파이프라인
- [Proto](https://github.com/SpatialCam/Proto) — 공유 gRPC 스키마
- [Docs](https://github.com/SpatialCam/Docs) — 설계 문서
