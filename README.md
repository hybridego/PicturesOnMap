# PicturesOnMap

사진을 지도에 놓고 GPS만 EXIF에 심는 가벼운 데스크톱 지오태그 앱입니다.  
Adobe Lightroom Classic Map 모듈의 워크플로만 떼어낸 **다크 그라파이트 스튜디오 UI**.

[![CI](https://github.com/hybridego/PicturesOnMap/actions/workflows/ci.yml/badge.svg)](https://github.com/hybridego/PicturesOnMap/actions/workflows/ci.yml)
[![Build](https://github.com/hybridego/PicturesOnMap/actions/workflows/build.yml/badge.svg)](https://github.com/hybridego/PicturesOnMap/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

![PicturesOnMap 메인 화면](docs/screenshots/main.jpg)

## 저장소

**GitHub:** [`hybridego/PicturesOnMap`](https://github.com/hybridego/PicturesOnMap)

```bash
git clone https://github.com/hybridego/PicturesOnMap.git
cd PicturesOnMap
```

## 주요 기능

- **가져오기** — JPEG · PNG · HEIC/HEIF 파일/폴더 선택 또는 드래그앤드롭, 비동기 진행률, 번들 샘플 로드
- **지도 배치** — 필름스트립 → 지도 드래그, 지도 클릭 일괄 배치, 단일·묶음 핀 드래그, Lightroom식 클러스터(겹침 썸네일 스택 + 숫자 배지)
- **GPX 매칭** — 좌측 도킹 패널, 카메라 시간대(`OffsetTimeOriginal` 우선)·시계 보정·허용 간격·선형 보간/최근접, 실시간 미리보기, 지도 트랙 오버레이
- **위치 흡수** — GPS가 있는 폰 사진의 위치를 촬영 시각 기준으로 카메라 사진에 흡수
- **촬영 방향** — `⌥/Alt + 핀 드래그`로 `GPSImgDirection` 설정, 줌 비례 FOV 쐐기 표시
- **안전한 저장** — EXIF 원본 overwrite + 파일 mtime 보존(`-P`) 기본 ON, 디스크 기준 미저장 판정, 실행 취소/다시 실행, 원래 위치로 되돌리기
- **편의 기능** — 주소·좌표 검색/붙여넣기, 촬영시각 breadcrumb, Space 퀵뷰, 필터/정렬/검색, 우클릭 메뉴, 대량 사진용 필름스트립 가상화
- **지도** — 키 없이 OSM 거리 지도 + Esri 위성 지도 (MapLibre, WebGL 불가 시 Leaflet 폴백)

## 스크린샷

### 메인 화면 — 클러스터 핀 · 미배치 배지 · 필름스트립

![메인 화면](docs/screenshots/main.jpg)

### 위성 지도 · 촬영시각 breadcrumb

![위성 지도와 경로](docs/screenshots/satellite.jpg)

### 단축키 안내

![단축키 안내](docs/screenshots/shortcuts.jpg)

## 사용법

### 1. 사진 가져오기

1. 상단 **열기**(파일 선택) 또는 **폴더**(폴더 통째로) 버튼을 누릅니다.
2. 사진이나 폴더를 앱 창에 **드래그앤드롭**해도 됩니다.
3. 처음 사용해 보려면 첫 화면의 **샘플 불러오기**를 누르세요. 번들 샘플이 앱 캐시로 복사되므로 원본 파일을 건드리지 않고 테스트할 수 있습니다.

지원 형식은 JPEG · PNG · HEIC/HEIF입니다. macOS에서 HEIC 썸네일/퀵뷰는 `sips`로 생성합니다.

### 2. 지도에 사진 배치하기

- **필름스트립에서 사진 선택**: 클릭 / `⇧`+클릭(범위) / `⌘` 또는 `Ctrl`+클릭(다중 선택)
- **필름 → 지도 드래그**: 선택 없이도 필름스트립 썸네일을 지도로 끌어다 놓으면 바로 배치/재배치됩니다.
- **지도 클릭 일괄 배치**: 선택한 사진 중 **미배치 사진만** 지도 클릭 위치에 일괄 배치됩니다. 이미 배치된 사진은 실수로 이동하지 않습니다.
- **핀 이동**: 핀을 드래그해 위치를 옮깁니다. 같은 좌표의 사진은 **하나의 마커 + 숫자 배지** 클러스터로 표시되며, 클릭하면 해당 사진 전체 선택, 드래그하면 묶음으로 이동합니다.
- **지도 탐색**: `+`/`-` 또는 스크롤로 확대·축소, 드래그로 이동, `F` 또는 툴바의 **모두 보기**로 배치된 사진 전체를 맞춥니다.
- **지도 스타일**: 툴바 왼쪽에서 **지도**(OSM) / **위성**(Esri) 전환.
- **경로 토글**: 점선 breadcrumb(촬영 시각 순 궤적) 표시/숨김.
- **주소·좌표 검색**: 상단 검색창에 주소·장소를 입력하거나, 십진수/DMS/지도 URL 좌표를 `⌘V`/`Ctrl+V`로 붙여넣어 이동합니다.

### 3. GPX 트랙으로 위치 맞추기

1. 상단 **GPX**를 눌러 `.gpx` 파일을 선택합니다.
2. 매칭 패널의 **트랙 보기**를 누르면 전체 경로가 보이도록 지도가 이동합니다.
3. 카메라 시간대(기본값은 컴퓨터의 현지 시간대, 파일의 `OffsetTimeOriginal` 우선), 카메라 시계 보정, 허용 간격, 보간/최근접 방식을 조정합니다.
4. 대상 사진과 미리보기 결과를 확인합니다. 기본 설정에서는 기존 위치를 유지합니다. 선택한 사진에만 적용할 때 선택을 해제하면 매칭이 멈춥니다.
5. **적용**을 누르면 세션의 사진 위치가 갱신되고, 이후 **GPS 저장**으로 디스크에 기록합니다.

### 4. 스마트폰 위치 흡수

상단 **위치흡수**를 열면 GPS가 있는 폰 사진과 GPS 없는 카메라 사진을 촬영 시각으로 매칭합니다. 시간 창·카메라 시계 보정·선형 보간을 조정하고 미리보기를 확인한 뒤 적용합니다.

### 5. 촬영 방향 설정

핀을 `⌥`(macOS) 또는 `Alt`를 누른 채 드래그하면 `GPSImgDirection`(촬영 방향)이 설정되고, 선택한 사진에 FOV 쐐기가 표시됩니다. 우클릭 메뉴에서 방향을 지울 수 있습니다.

### 6. 저장과 되돌리기

- **GPS 저장** 버튼 또는 `⌘S`/`Ctrl+S`로 변경된 사진의 EXIF에 기록합니다. 저장 전 상단의 **미저장** 배지/개수로 확인하세요.
- **수정 시각 보존**은 기본으로 켜져 있습니다(ExifTool `-P`). 끄면 저장 시 파일 수정 시각이 갱신됩니다.
- 위치를 지우거나(`⌫`/`Delete`, 우클릭 메뉴, 필름스트립 ✕) **원래 위치로 되돌리기**를 할 수 있고, `⌘Z`/`⇧⌘Z`로 실행 취소·다시 실행이 가능합니다.
- 저장 중에는 창을 닫을 수 없습니다. 일부 파일만 저장에 실패하면 실패한 사진이 미저장 상태로 남아 재시도할 수 있습니다. 미저장 변경이 있는 상태에서 창을 닫으면 경고가 표시됩니다.

### 7. 퀵뷰 · 클립보드 · 필터

- 사진을 선택하고 **Space를 누르고 있으면** 고해상도 퀵뷰가 열리고, 떼면 닫힙니다.
- `⌘⇧C`/`Ctrl+Shift+C`로 선택 사진의 GPS 좌표를 OS 클립보드로 복사, `⌘⇧V`/`Ctrl+Shift+V`로 선택 사진에 붙여넣습니다.
- 필름스트립 위의 **전체 / 미배치 / 미저장** 필터와 파일명 검색, **촬영순 / 이름순** 정렬을 사용할 수 있습니다.
- 필터나 검색으로 숨겨진 사진은 선택에서 빠집니다. **GPS 저장**은 필터와 관계없이 변경된 사진을 모두 저장합니다.
- 사진 우클릭 메뉴: 크게 보기 · 위치로 이동 · 좌표 복사 · 방향 지우기 · 원래 위치로 되돌리기 · 위치 지우기 · 목록에서 제외 · Finder에서 보기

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

Tauri 2 · React 19 · TypeScript · Tailwind CSS v4 · MapLibre GL / Leaflet · ExifTool

## 실행·설치

### GitHub Releases에서 설치 (macOS)

[Releases](https://github.com/hybridego/PicturesOnMap/releases)에서 `PicturesOnMap_*_universal.dmg`를 내려받아 `PicturesOnMap.app`을 **응용 프로그램(`/Applications`)** 폴더로 복사합니다.

- **별도 의존성 설치 불필요:** ExifTool 런타임이 앱 내부에 기본 번들되어 있어 `brew install exiftool` 없이도 바로 GPS 읽기/저장이 동작합니다.
- **처음 실행 시 Gatekeeper 경고가 뜨는 경우:** 현재 배포 빌드는 유료 Apple Developer 공증(Notarization) 없이 ad-hoc 서명되어 있어, 인터넷에서 내려받은 `.dmg`를 처음 실행할 때 macOS가 차단할 수 있습니다.
  1. 경고창에서 **완료** 클릭 (**휴지통으로 이동** X)
  2. **시스템 설정 → 개인정보 보호 및 보안** 아래쪽 **보안** 항목에서 **확인 없이 열기** 클릭 후 승인
  3. 또는 터미널에서 격리 속성을 제거한 뒤 실행:
     ```bash
     xattr -dr com.apple.quarantine /Applications/PicturesOnMap.app
     ```

### 빌드 요구 사항 (소스 빌드 시)

- Node 20+
- Rust stable
- **macOS:** `xcode-select --install`
- **Linux:** WebKitGTK 4.1 등 Tauri 의존성
  ```bash
  sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libxdo-dev libssl-dev
  ```
- **Windows:** Rust MSVC toolchain, WebView2(Windows 11 기본 포함)

**ExifTool 번들 및 탐색 경로:** `tauri dev` / `tauri build` 실행 시 `npm run prepare:exiftool`이 플랫폼별 ExifTool 런타임을 자동으로 스테이징해 앱 리소스에 내장합니다. 실행 시 `EXIFTOOL_PATH` 환경변수 → 앱 내장 ExifTool 리소스 → 시스템 `PATH` 및 기본 설치 경로 순으로 탐색하며, 읽기 시에는 순수 Rust EXIF/XMP 파서 폴백도 함께 제공합니다.

**썸네일·프리뷰 캐시 위치:** OS별 앱 캐시 디렉터리(`app_cache_dir`) 하위 `thumbs/`(썸네일), `previews/`(HEIC 퀵뷰 프리뷰), `samples-session/`(샘플 세션 복사본)

### 소스에서 실행

```bash
git clone https://github.com/hybridego/PicturesOnMap.git
cd PicturesOnMap
npm install
npm run tauri dev            # Tauri 데스크톱 앱 개발 실행
```

`npm run dev`로 http://127.0.0.1:43142 에서 샘플을 미리 볼 수 있습니다. `/?map=leaflet`로 Leaflet을 테스트할 수 있습니다. 실제 사진과 GPX 파일을 열거나 EXIF를 저장하려면 데스크톱 앱을 실행하세요.

### 배포 빌드

```bash
npm run tauri build
# 다른 Mac에 전달할 때 번들 ad-hoc 서명이 필요하면:
APPLE_SIGNING_IDENTITY="-" npm run tauri build -- --bundles dmg
```

### GitHub Actions 자동 빌드

| 워크플로 | 트리거 | 내용 |
|----------|--------|------|
| [CI](.github/workflows/ci.yml) | `main` push · Pull Request · 수동 | TypeScript 타입 검사, 프론트 빌드, Rust 테스트, Playwright E2E |
| [Build](.github/workflows/build.yml) | `main` push · `v*` 태그 · 수동 | macOS Universal(dmg) · Linux(deb/AppImage) · Windows(NSIS) Tauri 빌드 후 아티팩트 업로드, 태그 푸시 시 GitHub Release 생성 |

Actions 탭의 실행 결과에서 빌드 아티팩트를 내려받을 수 있습니다. 버전 태그(`v0.1.0` 등)를 푸시하면 GitHub Release에 설치 파일과 설치 안내가 자동으로 게시됩니다.

#### macOS 코드 서명 및 공증 (선택)

`build.yml`은 기본적으로 macOS Universal 번들에 ad-hoc 서명(`-`)을 적용하고 `codesign --verify --deep --strict`로 검증합니다. Apple Developer Program 계정이 있다면 아래 GitHub Actions Secrets를 등록하는 것만으로 자동 코드 서명 및 Apple 공증(Notarization)으로 전환됩니다.

| 용도 | GitHub Secrets |
|------|----------------|
| 서명 (필수) | `APPLE_CERTIFICATE` (`.p12` base64), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY` |
| 공증 — API Key 방식 (권장) | `APPLE_API_KEY`, `APPLE_API_ISSUER`, `APPLE_API_KEY_P8` (`.p8` 내용) |
| 공증 — Apple ID 방식 (대안) | `APPLE_ID`, `APPLE_PASSWORD` (앱 암호), `APPLE_TEAM_ID` |

### macOS에서 지도가 안 보이거나 "API KEY REQUIRED"일 때

1. 최신 `main` pull 후 `npm install` → `npm run tauri dev` 재실행
   (macOS Tauri는 **Leaflet + OSM** 타일 기본; **CARTO는 쓰지 않음**)
2. `tile.openstreetmap.org` / `services.arcgisonline.com` 네트워크 허용
3. 개발 URL은 `http://127.0.0.1:43142` (localhost IPv6 혼선 방지)

## 개발·테스트

```bash
npx tsc --noEmit             # TypeScript 타입 검사
npm run build                # 프론트엔드 프로덕션 빌드
npm run test:e2e             # Playwright E2E 테스트 (WebKit + Chromium, ?map=leaflet)
npm run prepare:exiftool     # 번들용 ExifTool 런타임 스테이징
cd src-tauri && cargo test   # Rust 단위·통합 테스트
```

### 프로젝트 구조

| 경로 | 설명 |
|------|------|
| `src/` | React 프론트엔드 (컴포넌트, 훅, 지도/좌표/시간 로직) |
| `src-tauri/` | Rust 백엔드 (ExifTool 배치 I/O, GPX 매칭, 썸네일/프리뷰, import) |
| `e2e/` | Playwright E2E 테스트 |
| `samples/` | 번들 샘플 사진·GPX 트랙 |
| `docs/` | 제품 정의서 · 기술 계획 · 스크린샷 |
| `.github/workflows/` | CI 및 크로스플랫폼 빌드 워크플로 |

## 지도·타일 / TOS

| 용도 | 소스 | 비고 |
|------|------|------|
| 일반 | [OSM](https://www.openstreetmap.org/copyright) standard raster (`tile.openstreetmap.org`) | **API 키 불필요.** [Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/)·attribution 준수 |
| 위성 | Esri World Imagery | 키 불필요. attribution 유지. 무제한 상업 라이선스 아님 |
| 검색 | Nominatim | 앱 식별·디바운스 |

CARTO basemaps CDN은 키가 필요해 워터마크 타일을 반환하므로 **사용하지 않습니다.**

## EXIF · Adobe Lightroom 호환 규칙

- 원본 overwrite + **`-P` 기본** (파일 mtime 보존)
- **Adobe Lightroom Classic Map 양방향 호환:**
  - 저장 시 `EXIF:GPS*`(절댓값 + N/S/E/W Ref + `WGS-84`)와 `XMP-exif:GPS*`(Adobe XMP DMS 규격)를 동시에 기록하고 잔존 `GPSStatus=V`(Measurement Void)를 정리해 JPEG · PNG · HEIC 모두 Lightroom/Camera Raw/Bridge에서 즉시 인식
  - 읽기 시 내장 EXIF/XMP(`photoshop:DateCreated` 포함) 및 인접한 기존 `.xmp` 사이드카까지 지원하며, 이미 `.xmp` 사이드카가 존재하는 파일은 저장/삭제 시 사이드카의 GPS 태그도 함께 동기화(새 사이드카 파일은 생성하지 않음)
- 촬영 방향(`GPSImgDirection`)만 바꾸거나 지우면 기존 좌표와 고도 유지
- 좌표 이동 시 기존 `GPSAltitude`/`GPSAltitudeRef` 및 `GPSHPositioningError` 제거
- 위치 지우기 시 GPS 태그 전체 삭제(`-GPS:all=`, `-XMP-exif:GPS*=`)

## 라이선스

[MIT](./LICENSE)
