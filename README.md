# PicturesOnMap

사진을 지도에 놓고 GPS만 EXIF에 심는 가벼운 데스크톱 지오태그 앱입니다.  
Lightroom Map 워크플로만 떼어낸 **산뜻한 라이트 UI**.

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
- JPEG / PNG / HEIC 가져오기, 일괄 배치, 미배치 필터, GPS 저장
- 주소 검색, **Lightroom식 클러스터**(같은/근처 좌표 → 숫자 배지 하나, 클릭=전체 선택), fly-to, 지도/위성, GPX 매칭
- **필름→지도 배치**: macOS Tauri는 HTML5 DnD 대신 **포인터 드래그**(mousedown→이동→mouseup)로 바로 배치

### 4차 A
- **mtime 보존** — ExifTool `-P` **기본 ON** (헤더 토글)
- **좌표 복사/붙여넣기** — `⌘/Ctrl+Shift+C` / `V`
- **촬영시각 breadcrumb** — 헤더 `경로` 토글 (점선 궤적)

### 4차 B
- **Space 퀵뷰** — 누름=고해상 프리뷰, 뗌=닫기

### 4차 C
- **위치흡수** — 폰 GPS → 카메라 샷 (시간 창·선형 보간, 확인 후 적용)
- **촬영 방향** — 핀 드래그로 `GPSImgDirection` + FOV 쐐기

## 스택

Tauri 2 · React · TypeScript · Tailwind · MapLibre / Leaflet · ExifTool

## 실행

### 요구 사항
- Node 20+, Rust stable, ExifTool in PATH
- **macOS:** `xcode-select --install` · `brew install exiftool`
- Linux: WebKitGTK 4.1 등 Tauri 의존성

```bash
npm install
npm run tauri dev
```

프론트만: `npm run dev` → http://127.0.0.1:43142

### macOS에서 지도가 안 보이거나 “API KEY REQUIRED”일 때
1. 최신 `main` pull 후 `npm install` → `npm run tauri dev` 재실행  
   (macOS Tauri는 **Leaflet + OSM** 타일 기본; **CARTO는 쓰지 않음**)
2. `tile.openstreetmap.org` / `services.arcgisonline.com` 네트워크 허용
3. 개발 URL은 `http://127.0.0.1:43142` (localhost IPv6 혼선 방지)

## 지도·타일 / TOS

| 용도 | 소스 | 비고 |
|------|------|------|
| 일반 | [OSM](https://www.openstreetmap.org/copyright) standard raster (`tile.openstreetmap.org`) | **API 키 불필요.** [Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/)·attribution 준수 |
| 위성 | Esri World Imagery | 키 불필요. attribution 유지. 무제한 상업 라이선스 아님 |
| 검색 | Nominatim | 앱 식별·디바운스 |

CARTO basemaps CDN은 키가 필요해 워터마크 타일을 반환하므로 **사용하지 않습니다.**

## EXIF 쓰기

- 원본 overwrite + **`-P` 기본** (파일 mtime 보존)
- GPS lat/lon (+ 선택적 `GPSImgDirection`)
