# PicturesOnMap — 제품·기술 계획

> **통합 제품 정의(범위 SoT):** [`product.md`](./product.md)

> Lightroom Classic Map 워크플로만 떼어낸 데스크톱 앱.  
> 사진에 위치를 찍고, GPS를 EXIF에 심는 일만 한다.  
> UI는 LR 복제가 아니라 **산뜻하고 세련된** 라이트 툴.

**정식 레포:** Origin [`lio-jeon/PicturesOnMap`](https://cursor.com/codebase/lio-jeon/PicturesOnMap)  
(`https://origin.cursor.com/lio-jeon/PicturesOnMap.git`)

---

## 1. 제품 범위 / 비목표

### 한다 (In scope)
- 로컬 사진 가져오기 (폴더·파일 드래그앤드롭) — **JPEG · PNG · HEIC**
- 지도 위 배치·핀 이동 (단일 + **같은 위치 일괄 배치**)
- 지도 **줌·팬**, **베이스맵** `지도`/`위성`, **클러스터**, **주소 검색**, **fly-to**
- **GPX 트랙 맞추기**
- 필름스트립 **미배치만 보기**
- EXIF GPS(위도·경도) 기록 · **원본 mtime 보존(`-P`) 기본 ON**
- **좌표 복사/붙여넣기** 단축키
- **촬영 시간순 breadcrumb** 토글
- **스페이스바 퀵뷰** + (보너스) **촬영 방향(GPSImgDirection)** 쐐기
- **스마트폰 위치 흡수** (시각 창 + 선형 보간) · 확인 후 쓰기

### 하지 않는다
카탈로그 DB, 사진 편집, 클라우드 동기화, 소셜, 유료 Mapbox 기본, 무거운 다크 LR 클론 UI.

**한 문장:** “사진을 지도에 놓고 GPS만 심는, 가볍고 세련된 도구.”

---

## 2. 핵심 UX

```
가져오기 → (미배치/시간흡수) → 지도 배치·복사·breadcrumb → 퀵뷰 확인 → GPS 저장(-P)
```

- 첫 화면 = **지도 전면** + **하단 필름스트립**. 크롬은 얇게.
- 다중 선택 → **필름→지도 포인터 드래그**로 일괄 배치/재배치, **지도 클릭**은 미배치 사진만 일괄 배치. **핀 드래그=이동**, **`⌥/Alt + 핀 드래그`=촬영 방향**.
- 저장은 명시적. **파일 mtime 보존 기본 ON** (클라우드/NAS 정렬).

디자인: 라이트·에어리, 쿨 틸 액센트, 한국어 라벨. 목업 `media/ui-mockup-*.png`.

---

## 3. 스택

**Tauri 2 + React + TypeScript + Tailwind** · MapLibre + **Leaflet(macOS WKWebView 기본)** · ExifTool · Nominatim · **OSM/Esri 래스터 (CARTO 미사용)**.

---

## 4. 출시 페이즈 (쉬운 순 · prestige 아님)

제품 범위는 §1 전체. **배송은 난이도·의존성 순.**

| 페이즈 | 목표 | 상태 |
|--------|------|------|
| **P0** | macOS 빈 지도 수정 (Leaflet 기본 / 래스터 / CSP) | 진행·검증 중 |
| **1차** | 가져오기·일괄 배치·미배치·EXIF 저장 | 완료 |
| **2차** | 검색·클러스터·fly-to·위성 | 완료 |
| **3차** | GPX 시각 매칭 | 완료 |
| **4차 A** | **mtime `-P` 기본** + **Cmd/Ctrl+Shift+C/V** + **breadcrumb 토글** | 완료 |
| **4차 B** | **스페이스바 퀵뷰** (누름→프리뷰, 뗌→닫기) | 완료 |
| **4차 C** | **스마트폰 위치 흡수**(창·보간·확인) + **방향 쐐기→GPSImgDirection** | 완료 |
| **2026-11 개선** | Undo/Redo·디스크 기준 미저장·닫기 경고·배치 ExifTool·비동기/진행률·GPX 시간대/보간/트랙·단축키·우클릭·HEIC `sips`·Leaflet 클러스터 정렬 | 완료 |

### 4차 A — 다음 출시 (가장 싸게 체감↑)
1. ExifTool **`-P` / Preserve date/time** — 저장 시 **기본 ON**, 헤더 토글로 끌 수 있음.
2. **좌표 복사/붙여넣기:** 선택(GPS 있음) → `⌘/Ctrl+Shift+C` → 미배치 다중 선택 → `⌘/Ctrl+Shift+V`.
3. **breadcrumb:** 촬영시각(`DateTimeOriginal`) 순 얇은 점선 경로 토글 — 이상치 발견용.

### 4차 B — 퀵뷰
- **Space 누름** → 선택 사진 중앙 고해상 프리뷰 (Finder식 press-and-hold).
- **Space 뗌** → 즉시 닫기. 입력 포커스 중에는 무시.

### 4차 C — 위치 흡수 · 방향
- 폴더 내 **GPS 폰샷 + GPS 없는 카메라샷** → `DateTimeOriginal` 스캔.
- 기본 **±5분** 창에서 가장 가까운 폰 GPS 제안, 또는 **두 폰 포인트 사이 선형 보간**.
- **확인 다이얼로그** 후 세션 적용 → 기존 “GPS 저장”으로 디스크 기록.
- `⌥/Alt + 핀 드래그`로 **GPSImgDirection** + 줌 비례 컴팩트 FOV 쐐기 프리뷰(선택 시 표시) → EXIF 쓰기. (일반 핀 드래그는 배치된 핀 위치 이동)

### P0 — 빈 지도 (macOS)
- WKWebView에서 MapLibre 벡터가 회색만 남김 → **macOS Tauri는 Leaflet DOM 타일 기본**.
- MapLibre는 인라인 OSM/Esri 래스터 + 스타일 실패 시 Leaflet 폴백 (CARTO 미사용).
- CSP·`devUrl` 127.0.0.1 정렬. 상세: `internal/blank-map-fix.md`.
- 브라우저 회귀 테스트: `/?map=leaflet` + `npm run test:e2e` (Playwright WebKit·Chromium).

---

## 5. 아키텍처 (요약)

```
UI: Header · MapCanvas(Leaflet|MapLibre) · Filmstrip · QuickView · AbsorbDialog · Settings
Core: Import · ExifReader/Writer(-P, direction) · GpxMatcher · TimeAbsorb · ThumbCache
```

---

## 6. 확정 결정

| 항목 | 결정 |
|------|------|
| 형식 | JPEG·PNG 1급, HEIC 권장 |
| 지도 | 무료 타일; macOS Tauri = Leaflet 우선 |
| 쓰기 | 원본 overwrite + **`-P` 기본 ON** |
| UI | 산뜻 라이트, 한국어 |
| 레포 | Origin `lio-jeon/PicturesOnMap` |

---

## 요약 한 줄

**1~4차(`-P`·복사·breadcrumb·퀵뷰·위치흡수·방향) 및 2026-11 개선 완료; P0 Mac 실기기 최종 확인 진행 중.**
