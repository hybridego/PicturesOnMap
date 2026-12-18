# PicturesOnMap

사진을 지도에 놓고 GPS만 EXIF에 심는 가벼운 데스크톱 지오태그 앱입니다.  
Adobe Lightroom Classic Map 모듈 스타일의 **다크 그라파이트 스튜디오 UI**.

## 저장소

**정식 Origin 레포:** [`lio-jeon/PicturesOnMap`](https://cursor.com/codebase/lio-jeon/PicturesOnMap)

```bash
git clone https://origin.cursor.com/lio-jeon/PicturesOnMap.git
cd PicturesOnMap
```

이미 예전 tmp 클론을 쓰는 경우:

```bash
git remote set-url origin https://origin.cursor.com/lio-jeon/PicturesOnMap.git
git fetch origin
git checkout main
git pull origin main
```

## 기능

### 1–3차
- JPEG / PNG / HEIC 가져오기(비동기·진행률 표시, macOS는 `sips`로 HEIC 썸네일/퀵뷰 생성), 일괄 배치, 미배치 필터, GPS 저장
- 주소 검색, **Lightroom식 클러스터**(MapLibre·Leaflet 모두 **겹침 썸네일 스택 + 숫자 배지**, 클릭=전체 선택, 드래그=일괄 이동, spiderfy 없음), fly-to, 지도/위성
- **GPX 매칭**: **좌측 도킹형 GPX 패널**에서 카메라 시간대(`OffsetTimeOriginal` 우선)·시계 보정·허용 간격·선형 보간/최근접·실시간 결과 미리보기·지도 트랙 표시(기존 GPS 덮어쓰기 기본 OFF)
- **지도 배치·이동**: **하단 뾰족한 원형 핀**으로 정확한 위치 지정, **필름→지도 포인터 드래그**로 사전 선택 없이 바로 배치/재배치, **지도 클릭**은 선택한 **미배치** 사진만 배치(이미 배치된 사진은 실수로 이동되지 않음), **단일·묶음 핀 드래그 이동**(동일 좌표 스냅 / 근접 묶음 상대 간격 유지), **필름스트립 클릭 시 핀 위치 이동**, **전체 폭·높이 조절 필름스트립**(비율 유지 썸네일 축소/확대)
- **샘플 불러오기**: 번들 샘플을 앱 캐시로 복사해 원본을 건드리지 않고 테스트

### 4차 A
- **mtime 보존** — ExifTool `-P` **기본 ON** (헤더 토글)
- **좌표 복사/붙여넣기** — `⌘/Ctrl+Shift+C` / `V`
- **촬영시각 breadcrumb** — 지도 툴바 스트립 `경로` 토글 (점선 궤적; `지도·위성` / `−·+` / `모두 보기` 포함)

### 4차 B
- **Space 퀵뷰** — 누름=고해상 프리뷰(macOS HEIC 포함), 뗌=닫기

### 4차 C
- **위치흡수** — 폰 GPS → 카메라 샷 (시간 창·카메라 시계 보정·선형 보간, 확인 후 적용)
- **촬영 방향** — `⌥/Alt + 핀 드래그`로 `GPSImgDirection` + 줌 비례 컴팩트 FOV 쐐기(선택 시 표시)

### 작업 안전·편의
- **실행 취소 / 다시 실행**(`⌘Z` / `⇧⌘Z`), **디스크 기준 미저장 판정**(원위치 복구 시 미저장 해제), **원래 위치로 되돌리기**, 창 닫기 시 미저장 경고, **ErrorBoundary** 오류 복구 화면
- **배치·스트리밍 ExifTool 처리**: 읽기·쓰기를 배치 단위 단일 프로세스 + 데드락 방지 스트리밍 진행률, 썸네일/프리뷰 캐시 자동 정리, GPX 서버사이드 인덱싱 캐시
- **코드 스플리팅 & 가상화**: MapLibre / Leaflet 동적 청크 분리 및 대량 사진(>60장) 필름스트립 가로 가상화
- **좌표 파싱 & 필터**: 주소창 십진수·DMS·지도 URL 즉시 이동, 시스템 클립보드(`⌘V`) 좌표 붙여넣기, **전체/미배치/미저장** 필터 + 파일명 검색, 촬영 방향 지우기, **목록 제외/비우기**
- **필름스트립 촬영순/이름순 정렬**, **「모두 보기」** 지도 맞춤, **선택 해제**(`⌘D`/`Ctrl+D`, `Esc`, `선택 N ×` 배지, 필름스트립 빈 공간, 빈 지도 클릭), **우클릭 메뉴**(크게 보기·위치로 이동·좌표 복사·방향 지우기·원래 위치로 되돌리기·위치 지우기·목록에서 제외·Finder에서 보기), 사진·GPX OS 파일 드롭 오버레이

## 단축키

| 단축키 | 동작 |
|--------|------|
| `⌘Z` / `Ctrl+Z` | 실행 취소 (Undo) |
| `⇧⌘Z` / `Ctrl+Shift+Z` / `Ctrl+Y` | 다시 실행 (Redo) |
| `⌘A` / `Ctrl+A` | 보이는 사진 전체 선택 |
| `⌘D` / `Ctrl+D` | 선택 해제 |
| `⌘S` / `Ctrl+S` | 변경된 GPS 파일에 저장 |
| `Esc` | 선택 해제 / 팝업·도움말 닫기 |
| `F` | 배치된 사진 모두 보기 |
| `+` / `-` | 지도 확대 / 축소 |
| `←` / `→` | 이전 / 다음 사진 선택 |
| `⇧←` / `⇧→` | 선택 범위 확장 (연속 선택) |
| `⌘⇧C` / `Ctrl+Shift+C` | 선택한 사진의 GPS 좌표 복사 (OS 클립보드 연동) |
| `⌘⇧V` / `Ctrl+Shift+V` | 선택한 사진들에 좌표 붙여넣기 |
| `⌘V` / `Ctrl+V` | 외부 좌표(십진수·DMS·지도 URL) 붙여넣기 / 이동 |
| `Space` (누르고 있기) | 퀵뷰 크게 보기 (뗌=닫기) |
| `⌫` / `Delete` | 선택한 사진 위치 지우기 (세션) |
| `지도 클릭` | 선택한 미배치 사진(들) 해당 위치에 일괄 배치 |
| `필름 드래그` | 필름스트립에서 지도로 끌어다 놓아 바로 배치/재배치 |
| `핀 드래그` | 배치된 단일·묶음 핀 위치 이동 |
| `⌥` / `Alt` + `핀 드래그` | 촬영 방향(화각 쐐기) 회전 설정 |
| `?` | 단축키 안내 열기 / 닫기 |
| `우클릭` | 사진 메뉴 (위치로 이동 · 좌표 복사 · 위치 지우기 · Finder에서 보기) |

## 스택

Tauri 2 · React · TypeScript · Tailwind · MapLibre / Leaflet · ExifTool

## 실행

### 요구 사항
- Node 20+, Rust stable, ExifTool
- **macOS:** `xcode-select --install` · `brew install exiftool`
- Linux: WebKitGTK 4.1 등 Tauri 의존성
- **ExifTool 탐색 경로:** `EXIFTOOL_PATH` 환경변수 → `PATH`(`exiftool`) → `/opt/homebrew/bin/exiftool` → `/usr/local/bin/exiftool` → `/opt/local/bin/exiftool` → `/usr/bin/exiftool` (Finder 실행 등 셸 PATH가 없는 환경 포함)
- **썸네일·프리뷰 캐시 위치:** OS별 앱 캐시 디렉터리(`app_cache_dir`) 하위 `thumbs/`(썸네일), `previews/`(HEIC 퀵뷰 프리뷰), `samples-session/`(샘플 세션 복사본)

### macOS에서 지도가 안 보이거나 “API KEY REQUIRED”일 때
1. 최신 `main` pull 후 `npm install` → `npm run tauri dev` 재실행  
   (macOS Tauri는 **Leaflet + OSM** 타일 기본; **CARTO는 쓰지 않음**)
2. `tile.openstreetmap.org` / `services.arcgisonline.com` 네트워크 허용
3. 개발 URL은 `http://127.0.0.1:43142` (localhost IPv6 혼선 방지)

## 개발·테스트

```bash
npm install
npm run tauri dev            # Tauri 데스크톱 앱 개발 실행
```

프론트만: `npm run dev` → http://127.0.0.1:43142 (`/?map=leaflet`로 브라우저에서 Leaflet 경로 강제 테스트 가능)

```bash
npx tsc --noEmit             # TypeScript 타입 검사
npm run test:e2e             # Playwright E2E 테스트 (WebKit + Chromium, ?map=leaflet)
cd src-tauri && cargo test   # Rust 단위·통합 테스트 (exiftool 미설치 시 통합 테스트는 자동 건너뜀)
```

## 지도·타일 / TOS

| 용도 | 소스 | 비고 |
|------|------|------|
| 일반 | [OSM](https://www.openstreetmap.org/copyright) standard raster (`tile.openstreetmap.org`) | **API 키 불필요.** [Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/)·attribution 준수 |
| 위성 | Esri World Imagery | 키 불필요. attribution 유지. 무제한 상업 라이선스 아님 |
| 검색 | Nominatim | 앱 식별·디바운스 |

CARTO basemaps CDN은 키가 필요해 워터마크 타일을 반환하므로 **사용하지 않습니다.**

## EXIF 쓰기

- 원본 overwrite + **`-P` 기본** (파일 mtime 보존)
- GPS lat/lon (+ 선택적 `GPSImgDirection`), 좌표 이동 시 기존 `GPSAltitude`/`GPSAltitudeRef` 제거, 위치 지우기 시 GPS 태그 전체 삭제(`-GPS:all=`, `-XMP-exif:GPS*=`)
