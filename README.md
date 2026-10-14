# PicturesOnMap

사진을 지도에 놓고 GPS만 EXIF에 심는 가벼운 데스크톱 지오태그 앱입니다.  
Lightroom Map 워크플로만 떼어낸 **산뜻한 라이트 UI**.

## 기능

### 1차 — 핵심 루프
- JPEG / PNG 가져오기 (파일·폴더·드래그앤드롭). HEIC는 GPS 메타만(썸네일은 환경에 따라 제한)
- 지도 줌·팬, 무료 베이스맵 (CARTO light 래스터; macOS Tauri는 Leaflet DOM 타일)
- 단일·다중 선택 후 **지도 클릭** 또는 **필름스트립 → 지도 드래그**로 동일 GPS 일괄 배치
- **미배치만 보기** 필터
- 기존 GPS 핀 표시·재배치
- **GPS 저장** → 원본 EXIF overwrite (진행률·실패 목록)

### 2차 — 탐색
- 주소 검색 (Nominatim, rate-limit/attribution 준수)
- 줌 클러스터 (MapLibre 경로; macOS는 Leaflet 핀)
- 필름스트립 위치 아이콘 → fly-to
- `지도` / `위성` 토글

### 3차 — GPX
- GPX 로드 → 촬영 시각 매칭(+분 오프셋) → 제안/적용

## 스택

Tauri 2 · React · TypeScript · Tailwind · MapLibre / Leaflet · ExifTool

## 실행

### 요구 사항
- Node 20+
- Rust (stable)
- [ExifTool](https://exiftool.org/) (`exiftool` in PATH)
- **macOS:** Xcode Command Line Tools (`xcode-select --install`). ExifTool은 `brew install exiftool`
- Linux: WebKitGTK 4.1 등 Tauri 시스템 의존성

```bash
# Ubuntu/Debian 예시
sudo apt install libwebkit2gtk-4.1-dev libimage-exiftool-perl \
  libayatana-appindicator3-dev librsvg2-dev patchelf
```

```bash
# macOS 예시
xcode-select --install
brew install exiftool
# Rust: https://rustup.rs
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

### 개발

```bash
npm install
npm run tauri dev
```

프론트만 (지도 UI 미리보기, EXIF/파일 다이얼로그 없음):

```bash
npm run dev
# http://127.0.0.1:43142
```

### macOS에서 지도가 회색만 보일 때

1. **최신 코드**를 받아 `npm install` 후 `npm run tauri dev`를 다시 실행하세요.  
   macOS Tauri(WKWebView)에서는 **Leaflet DOM 타일**을 기본으로 씁니다 (MapLibre 벡터가 빈 회색 캔버스를 남기던 문제 회피).
2. 네트워크가 `*.basemaps.cartocdn.com` / `services.arcgisonline.com` 에 접근 가능한지 확인하세요 (회사 VPN/방화벽).
3. 브라우저 미리보기만 쓸 때는 `npm run dev` → `http://127.0.0.1:43142` (Tauri `devUrl`과 동일하게 127.0.0.1).

### 빌드

```bash
npm run tauri build
```

## 지도·타일 / TOS

| 용도 | 소스 | 비고 |
|------|------|------|
| 일반 지도 | [CARTO](https://carto.com/basemaps/) light_all 래스터 | OpenStreetMap 데이터 기반. macOS Tauri는 Leaflet, 그 외 WebGL 가능 시 MapLibre 래스터 스타일 |
| 위성 | Esri World Imagery 래스터 타일 | UI에 Esri attribution 표시. **무제한 상업 위성 라이선스가 아님** — 개인/합리적 사용·attribution 유지. 상용 대량 트래픽이면 자체 타일/유료 계약으로 교체 |
| 주소 검색 | OpenStreetMap [Nominatim](https://operations.osmfoundation.org/policies/nominatim/) | 앱 식별·디바운스·대량 스크래핑 금지 |

## EXIF 쓰기

- **방식:** 원본 파일 overwrite (`exiftool -overwrite_original`)
- **기록:** GPSLatitude / Longitude (+ Ref). altitude는 1차에서 비움
- **PNG:** ExifTool이 지원하는 범위에서 GPS 기록
- **HEIC:** ExifTool로 GPS 읽기/쓰기 시도. 썸네일 디코드는 libheif 없는 환경에서 제한될 수 있음

## 비목표

카탈로그 DB, 사진 편집, 클라우드 동기화, 소셜 공유
