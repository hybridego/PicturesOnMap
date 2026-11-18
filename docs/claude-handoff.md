# PicturesOnMap — Claude Agent 핸드오프

> Lio Jeon이 Cursor Project 대화를 Claude agent에 넘기기 위한 요약 패키지.  
> **제품 범위의 단일 기준:** [`product.md`](./product.md)  
> **배송/기술 보완:** [`plan.md`](./plan.md)

**생성일:** 2026-11-05 (Asia/Seoul)  
**정식 레포:** Origin [`lio-jeon/PicturesOnMap`](https://cursor.com/codebase/lio-jeon/PicturesOnMap) (Private)  
**Clone:**
```bash
curl -fsSL https://downloads.cursor.com/origin/install.sh | sh
origin auth login
origin repo clone lio-jeon/PicturesOnMap
```
(`origin` 미발견 시: `export PATH="$HOME/.local/bin:$PATH"`)

**Cursor Project run:** https://cursor.com/agents/bc-a8838807-4466-40ed-95b8-a45eefe7e3f5

---

## 1. 한 줄 목표

Lightroom Classic **Map 모듈만** 떼어낸 데스크톱 앱: 사진을 지도에 놓고 GPS를 EXIF에 심는다. 카탈로그·편집·클라우드 없음. 산뜻한 라이트 UI.

## 2. 대화에서 확정된 핵심 결정

| 주제 | 결정 |
|------|------|
| 스택 | Tauri 2 + React + TS + Tailwind + MapLibre (맥 등 WebGL 이슈 시 Leaflet 폴백) |
| 포맷 | JPEG·PNG 1급, HEIC GPS(썸네일 제한 가능) |
| 쓰기 | 원본 EXIF overwrite, **mtime `-P` 기본 ON** |
| 지도 | 무료·키 없음: OSM 거리 + Esri World Imagery 위성 (**CARTO 금지** — API 키 워터마크 이슈) |
| UX | LR식: 같은 위치 = **1마커+장수**, 클릭=전부 선택; 필름→지도 **포인터 드래그**로 즉시 배치 |
| 배지 | **미배치** / **미저장** (「미지정」 쓰지 않음) |
| OS | 크로스플랫폼 Tauri, 맥에서 실사용 검증 중 |
| UI 언어 | 한국어 |
| 비목표 | 카탈로그 DB, 보정, 클라우드 동기화, 소셜, 유료 Mapbox 기본 |

## 3. 기능 범위 (요약)

상세·상태 표는 **반드시 `product.md` §3** 를 본다. 여기만 목차:

- 가져오기 / 필름스트립 / 미배치만 보기  
- 지도 줌·팬, 지도|위성, 클릭·드래그 배치, 일괄 배치, 위치 지우기  
- LR식 클러스터, fly-to, 주소 검색  
- GPS 저장(진행률·실패 목록), mtime 보존  
- ⌘⇧C / ⌘⇧V 좌표 복사·붙여넣기  
- breadcrumb(촬영 시간순 점선), Space 퀵뷰  
- 스마트폰 위치 흡수(시간창 + 선형 보간), GPX 매칭  
- 촬영 방향(GPSImgDirection) + FOV 쐐기  

## 4. 대화 타임라인 (압축)

1. Project 시작 → LR Map 유사 심플·빠른 앱 요청 → 계획·목업  
2. PNG, 무료 지도, 줌 클러스터, 일반/위성 토글, 1·2차 분리 합의  
3. 일괄 배치·주소 검색·GPX·미배치 필터 추가; 구현 쉬운 순 페이즈  
4. “한번에 제대로” 구현 착수 → Tauri 앱 슬라이스  
5. Origin 임시 레포(`tmp-…`) → 정식 `lio-jeon/PicturesOnMap`  
6. 맥 이슈 연쇄: 빈 지도(MapLibre) → CARTO API 키 → 핀/DnD → 스파이럴 퍼짐(LR 위반) → 포인터 드래그+클러스터로 교정  
7. 추가 기능: mtime `-P`, 복사/붙여넣기, breadcrumb, 퀵뷰, 위치흡수, 방향  
8. **제품 정의서 `product.md`** 단일 SoT로 통합  

## 5. 알려진 맥/구현 이슈 (이어서 볼 것)

- WKWebView: HTML5 DnD `getData` 불안정 → **포인터 드래그**가 정답 경로  
- Tailwind `img` preflight가 Leaflet 마커를 납작하게 만들 수 있음 → 핀 CSS 예외 필요  
- 동일 좌표 **스파이럴 오프셋 금지** (LR 클러스터만)  
- 핫 리로드만으로는 드래그 핸들러가 안 붙는 경우 → **앱 완전 재시작**  
- Leaflet 폴백 경로와 MapLibre 클러스터 UX 정렬이 목표로 남아 있을 수 있음 (`product.md` 상태 표 확인)  
- 맥에서 최신 `main` pull 후 클러스터·드래그 **사용자 재확인**이 열려 있었음  

## 6. Claude에게 넘길 때 권장 프롬프트

```
당신은 PicturesOnMap 작업을 이어받는다.
1) 먼저 docs/product.md 전체를 제품 SoT로 따른다.
2) 레포는 Origin lio-jeon/PicturesOnMap (Private).
3) Lightroom Map UX를 깨지 말 것: 같은 위치=1마커+장수, 필름→지도 드래그 즉시 배치, 미배치/미저장 배지.
4) CARTO 등 API 키 필수 타일 쓰지 말 것. OSM + Esri.
5) EXIF 쓰기는 ExifTool, mtime -P 기본 ON.
6) 맥 Tauri(WKWebView) 제약을 염두에 두고 수정·검증한다.
첨부/컨텍스트: product.md, plan.md, 이 handoff 문서.
```

## 7. 첨부할 파일 체크리스트

- [ ] `docs/product.md` — **필수**  
- [ ] `docs/plan.md` — 페이즈·기술 보완  
- [ ] `docs/claude-handoff.md` — 이 파일  
- [ ] (선택) `media/ui-mockup-*.png`, `media/demo-*.png`  
- [ ] (선택) Project run 링크 위 URL  

---

**참고:** Cursor Project 채팅 전문을 한 번에 “Export chat”으로 내려받는 UI는 이 환경에서 보장되지 않는다. Claude 전달용으로는 위 문서 패키지 + `product.md`가 가장 정확하다. 필요하면 특정 구간 대화만 추가 요약해 달라고 요청하면 된다.
