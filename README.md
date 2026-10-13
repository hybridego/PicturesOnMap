# PicturesOnMap

사진을 지도에 놓고 GPS만 EXIF에 심는 가벼운 데스크톱 지오태그 앱입니다.  
Lightroom Map 워크플로만 떼어낸 **산뜻한 라이트 UI**.

## 기능

### 1차 — 핵심 루프
- JPEG / PNG 가져오기 (파일·폴더·드래그앤드롭). HEIC는 GPS 메타만(썸네일은 환경에 따라 제한)
- MapLibre 줌·팬, 무료 베이스맵 (OpenFreeMap Positron)
- 단일·다중 선택 후 **지도 클릭** 또는 **필름스트립 → 지도 드래그**로 동일 GPS 일괄 배치
- **미배치만 보기** 필터
- 기존 GPS 핀 표시·재배치
- **GPS 저장** → 원본 EXIF overwrite (진행률·실패 목록)

### 2차 — 탐색
- 주소 검색 (Nominatim, rate-limit/attribution 준수)
- 줌 클러스터 (개수, 클릭 시 전부 선택)
- 필름스트립 위치 아이콘 → fly-to
- `지도` / `위성` 토글

### 3차 — GPX
- GPX 로드 → 촬영 시각 매칭(+분 오프셋) → 제안/적용

## 스택

Tauri 2 · React · TypeScript · Tailwind · MapLibre · ExifTool

## 실행

### 요구 사항
- Node 20+
- Rust (stable)
- [ExifTool](https://exiftool.org/) (`exiftool` in PATH)
- Linux: WebKitGTK 4.1 등 Tauri 시스템 의존성

```bash
# Ubuntu/Debian 예시
sudo apt install libwebkit2gtk-4.1-dev libimage-exiftool-perl \
  libayatana-appindicator3-dev librsvg2-dev patchelf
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

### 빌드

```bash
npm run tauri build
```

## 지도·타일 / TOS

| 용도 | 소스 | 비고 |
|------|------|------|
| 일반 지도 | [OpenFreeMap](https://openfreemap.org/) Positron (MapLibre) | 무료 벡터 스타일. WebGL 불가 환경에서는 Leaflet+OSM 래스터 폴백 |
| 위성 | Esri World Imagery 래스터 타일 | UI에 Esri attribution 표시. **무제한 상업 위성 라이선스가 아님** — 개인/합리적 사용·attribution 유지. 상용 대량 트래픽이면 자체 타일/유료 계약으로 교체 |
| 주소 검색 | OpenStreetMap [Nominatim](https://operations.osmfoundation.org/policies/nominatim/) | 앱 식별·디바운스·대량 스크래핑 금지 |

## EXIF 쓰기

- **방식:** 원본 파일 overwrite (`exiftool -overwrite_original`)
- **기록:** GPSLatitude / Longitude (+ Ref). altitude는 1차에서 비움
- **PNG:** ExifTool이 지원하는 범위에서 GPS 기록
- **HEIC:** ExifTool로 GPS 읽기/쓰기 시도. 썸네일 디코드는 libheif 없는 환경에서 제한될 수 있음

## 비목표

카탈로그 DB, 사진 편집, 클라우드 동기화, 소셜 공유
