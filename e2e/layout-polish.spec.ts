import { expect, test, type Locator, type Page } from "@playwright/test";

const TILE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test.beforeEach(async ({ page }) => {
  await page.route(
    /^https:\/\/([^/]*tile\.openstreetmap\.org|server\.arcgisonline\.com)\//,
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "image/png",
        headers: { "Access-Control-Allow-Origin": "*" },
        body: TILE_PNG,
      }),
  );
});

const VIEWPORTS = [
  { name: "860x600", width: 860, height: 600, singleRowHeader: false },
  { name: "1024x700", width: 1024, height: 700, singleRowHeader: false },
  { name: "1280x840", width: 1280, height: 840, singleRowHeader: true },
  { name: "1600x1000", width: 1600, height: 1000, singleRowHeader: true },
] as const;

function makeDemoSvg(n: number): string {
  const palette = ["#2f9e9a", "#5b8def", "#c45c5c", "#e09f3e", "#7b61ff", "#3b9c6e"];
  const c = palette[(n - 1) % palette.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="88"><rect fill="${c}" width="120" height="88"/><text x="60" y="52" text-anchor="middle" fill="white" font-size="22" font-family="sans-serif">${n}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

async function installTauriMock(
  page: Page,
  opts: {
    photoCount: number;
    placedIndices?: number[];
    offsets?: (string | null)[];
  },
) {
  const placedSet = new Set(opts.placedIndices ?? [1, 2, 3]);
  const photos = Array.from({ length: opts.photoCount }, (_, idx) => {
    const n = idx + 1;
    const isPlaced = placedSet.has(n);
    return {
      id: `mock-${n}`,
      path: `/mock/photo-${String(n).padStart(2, "0")}.jpg`,
      name: `photo-${String(n).padStart(2, "0")}.jpg`,
      format: "jpg",
      gps: isPlaced
        ? {
            lat: 37.5665 + ((n % 5) - 2) * 0.035,
            lon: 126.978 + ((n % 4) - 1.5) * 0.055,
          }
        : null,
      direction: null,
      takenAt: `2025:05:10 10:${String(n % 60).padStart(2, "0")}:00`,
      takenOffset: opts.offsets ? opts.offsets[idx] : "+09:00",
      thumbPath: makeDemoSvg(n),
      thumbError: null,
    };
  });

  const mockGpxTrack = {
    name: "북한산 둘레길 트랙",
    pointCount: 120,
    timedCount: 120,
    startUnix: 1746838800,
    endUnix: 1746846000,
    points: [
      { lat: 37.55, lon: 126.95, timeUnix: 1746838800 },
      { lat: 37.5665, lon: 126.978, timeUnix: 1746842400 },
      { lat: 37.585, lon: 127.01, timeUnix: 1746846000 },
    ],
  };

  await page.addInitScript(
    ({ photos, mockGpxTrack }) => {
      let cbSeq = 1;
      let trackSequence = 0;
      Object.assign(window, {
        __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      });
      const callbacks = new Map<number, unknown>();
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
        metadata: {
          currentWindow: { label: "main" },
          currentWebview: { label: "main", windowLabel: "main" },
        },
        transformCallback(fn: unknown, once: boolean) {
          const id = cbSeq++;
          callbacks.set(id, { fn, once });
          return id;
        },
        unregisterCallback(id: number) {
          callbacks.delete(id);
        },
        convertFileSrc(filePath: string) {
          return filePath;
        },
        async invoke(cmd: string, args?: Record<string, unknown>) {
          if (cmd === "check_backend") {
            return { exiftool: true, exiftoolVersion: "12.76", version: "0.1.0" };
          }
          if (cmd === "prepare_samples") {
            return "/mock/samples";
          }
          if (cmd === "import_photos") {
            return photos;
          }
          if (cmd === "plugin:dialog|open") {
            const title = (args?.options as { title?: string } | undefined)?.title ?? "";
            if (title.includes("GPX")) return "/mock/track.gpx";
            return ["/mock/samples"];
          }
          if (cmd === "load_gpx_track") {
            return { ...mockGpxTrack, trackId: String(++trackSequence) };
          }
          if (cmd === "write_gps_batch") {
            const items = args?.items as { path: string; clear: boolean }[];
            return items.map(({ path, clear }, i) => ({
              path, ok: clear && i === 0, error: i === 0 ? null : "쓰기 권한 없음",
            }));
          }
          if (cmd === "match_gpx") {
            const reqs = (args?.photos as Array<{ photoId: string }> | undefined) ?? [];
            return reqs.map((r, i) => ({
              photoId: r.photoId,
              matched: i % 2 === 0,
              gps: i % 2 === 0 ? { lat: 37.5665 + i * 0.004, lon: 126.978 + i * 0.005 } : null,
              method: i % 4 === 0 ? "interpolate" : "nearest",
              deltaSeconds: 10,
              message: i % 2 === 0 ? null : "트랙 시간 범위 밖",
            }));
          }
          if (cmd.startsWith("plugin:event|")) {
            return 1;
          }
          return null;
        },
      };
    },
    { photos, mockGpxTrack },
  );
}

async function boxOf(loc: Locator) {
  const b = await loc.boundingBox();
  if (!b) throw new Error("expected visible bounding box");
  return {
    top: b.y,
    bottom: b.y + b.height,
    left: b.x,
    right: b.x + b.width,
    width: b.width,
    height: b.height,
    cx: b.x + b.width / 2,
    cy: b.y + b.height / 2,
  };
}

async function assertHitSelf(page: Page, testId: string) {
  const result = await page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!el) return { found: false, hitSelf: false, hitDesc: "missing" };
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      found: true,
      hitSelf: hit !== null && (el === hit || el.contains(hit)),
      hitDesc: hit ? `${hit.tagName}#${hit.id}.${String(hit.className)}` : "null",
    };
  }, testId);
  expect(result.found, `${testId} should exist`).toBe(true);
  expect(result.hitSelf, `${testId} center hit ${result.hitDesc} instead of self`).toBe(true);
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(
      from.x + ((to.x - from.x) * i) / 10,
      from.y + ((to.y - from.y) * i) / 10,
    );
  }
  await page.mouse.up();
}

async function pinDist(page: Page): Promise<number> {
  const markers = page.locator(".leaflet-marker-icon:has([data-pom-pin])");
  const b0 = await boxOf(markers.nth(0));
  const b1 = await boxOf(markers.nth(1));
  return Math.hypot(b0.cx - b1.cx, b0.bottom - b1.bottom);
}

async function waitForPinDistStable(page: Page): Promise<number> {
  let prev: number | null = null;
  let stableStreak = 0;
  let last = 0;
  await expect
    .poll(
      async () => {
        const animating = await page.locator(".leaflet-zoom-anim").count();
        if (animating > 0) {
          prev = null;
          stableStreak = 0;
          return false;
        }
        const cur = await pinDist(page);
        last = cur;
        if (prev !== null && Math.abs(cur - prev) < 1.5) {
          stableStreak += 1;
        } else {
          stableStreak = 0;
        }
        prev = cur;
        return stableStreak >= 2;
      },
      { timeout: 6_000, intervals: [120, 120, 150, 150] },
    )
    .toBe(true);
  return last;
}

test.describe("Responsive HUD layout & zero-overlap invariants", () => {
  for (const vp of VIEWPORTS) {
    test(`zero native controls, strict non-overlap & hit-testable controls at ${vp.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/?map=leaflet");
      await expect(page.getByTestId("pom-map")).toBeVisible();

      // Zero native Leaflet/MapLibre zoom & attribution controls
      await expect(page.locator(".leaflet-control-zoom, .maplibregl-ctrl-zoom-in")).toHaveCount(0);
      await expect(
        page.locator(".leaflet-control-attribution, .maplibregl-ctrl-attrib"),
      ).toHaveCount(0);

      // Empty state checks
      const fitAll = page.getByTestId("pom-fit-all");
      await expect(fitAll).toBeVisible();
      await expect(fitAll).toBeDisabled();

      const headerEmpty = await boxOf(page.getByTestId("pom-header"));
      const emptyCard = await boxOf(page.getByTestId("pom-empty-state").locator("> div"));
      const filmstripEmpty = await boxOf(page.getByTestId("pom-filmstrip-dock"));
      const controlsEmpty = await boxOf(page.getByTestId("pom-map-controls"));

      expect(headerEmpty.bottom).toBeLessThanOrEqual(emptyCard.top + 1);
      expect(emptyCard.bottom).toBeLessThanOrEqual(filmstripEmpty.top + 1);
      expect(headerEmpty.bottom).toBeLessThanOrEqual(controlsEmpty.top + 1);
      expect(controlsEmpty.bottom).toBeLessThanOrEqual(filmstripEmpty.top + 1);
      if (vp.singleRowHeader) {
        expect(headerEmpty.height).toBeLessThanOrEqual(74);
      }

      await assertHitSelf(page, "pom-zoom-in");
      await assertHitSelf(page, "pom-zoom-out");
      await assertHitSelf(page, "pom-fit-all");

      // Populate with sample photos and place 1 pin
      await page.getByRole("button", { name: "샘플 불러오기" }).click();
      await expect(page.getByTestId("film-thumb")).toHaveCount(3);

      const stage = await boxOf(page.getByTestId("pom-stage"));
      const t0 = await boxOf(page.getByTestId("film-thumb").nth(0));
      await drag(page, { x: t0.cx, y: t0.cy }, { x: stage.cx, y: stage.cy });
      await expect(fitAll).toBeEnabled();

      // Strict bounding-box non-overlap in populated state
      const header = await boxOf(page.getByTestId("pom-header"));
      const brand = await boxOf(page.getByTestId("pom-brand"));
      const controls = await boxOf(page.getByTestId("pom-map-controls"));
      const attr = await boxOf(page.getByTestId("pom-attribution"));
      const hint = await boxOf(page.getByTestId("pom-status-hint"));
      const filmstrip = await boxOf(page.getByTestId("pom-filmstrip-dock"));

      // Vertical clearance
      expect(header.bottom).toBeLessThanOrEqual(controls.top + 1);
      expect(controls.bottom).toBeLessThanOrEqual(filmstrip.top + 1);
      expect(attr.bottom).toBeLessThanOrEqual(filmstrip.top + 1);
      expect(hint.bottom).toBeLessThanOrEqual(filmstrip.top + 1);

      // Brand never overlaps MapControls
      expect(brand.bottom).toBeLessThanOrEqual(controls.top);

      // Bottom stage rail horizontal clearance
      expect(attr.right).toBeLessThanOrEqual(hint.left + 1);
      expect(hint.right).toBeLessThanOrEqual(controls.left + 1);

      // All controls strictly inside viewport & hit-testable
      expect(controls.right).toBeLessThanOrEqual(vp.width);
      expect(controls.bottom).toBeLessThanOrEqual(vp.height);
      await assertHitSelf(page, "pom-zoom-in");
      await assertHitSelf(page, "pom-zoom-out");
      await assertHitSelf(page, "pom-fit-all");
    });
  }

  test("GpxPanel at compact 860x600 stays clear of Header, StatusHint, Attribution & Filmstrip", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 860, height: 600 });
    await installTauriMock(page, { photoCount: 10, placedIndices: [1, 2, 3] });
    await page.goto("/?map=leaflet");
    await page.getByRole("button", { name: "샘플 불러오기" }).click();
    await expect(page.getByTestId("film-thumb")).toHaveCount(10);

    await page.getByRole("button", { name: "GPX" }).click();
    const gpxPanel = page.getByTestId("pom-gpx-panel");
    await expect(gpxPanel).toBeVisible();

    const header = await boxOf(page.getByTestId("pom-header"));
    const gpx = await boxOf(gpxPanel);
    const hint = await boxOf(page.getByTestId("pom-status-hint"));
    const attr = await boxOf(page.getByTestId("pom-attribution"));
    const filmstrip = await boxOf(page.getByTestId("pom-filmstrip-dock"));

    expect(header.bottom).toBeLessThanOrEqual(gpx.top + 1);
    expect(gpx.bottom).toBeLessThanOrEqual(hint.top + 1);
    expect(gpx.bottom).toBeLessThanOrEqual(attr.top + 1);
    expect(gpx.bottom).toBeLessThanOrEqual(filmstrip.top + 1);

    // Sticky apply button inside GPX panel must remain fully visible & hit-testable
    const applyBtn = gpxPanel.getByRole("button", { name: /적용/ });
    await expect(applyBtn).toBeVisible();
    const applyBox = await boxOf(applyBtn);
    expect(applyBox.bottom).toBeLessThanOrEqual(gpx.bottom + 1);
  });
});

test.describe("Map controls, safe-area fitBounds & keyboard shortcuts", () => {
  test("custom + / − controls change zoom, and 모두 보기 fits pins inside safe map area", async ({
    page,
  }) => {
    await page.goto("/?map=leaflet");
    await page.getByRole("button", { name: "샘플 불러오기" }).click();
    await expect(page.getByTestId("film-thumb")).toHaveCount(3);

    const fitAll = page.getByTestId("pom-fit-all");
    await expect(fitAll).toBeDisabled();

    // Place 2 pins apart
    const t0 = await boxOf(page.getByTestId("film-thumb").nth(0));
    const t1 = await boxOf(page.getByTestId("film-thumb").nth(1));
    await drag(page, { x: t0.cx, y: t0.cy }, { x: 460, y: 300 });
    await drag(page, { x: t1.cx, y: t1.cy }, { x: 820, y: 460 });
    await expect(page.locator(".leaflet-marker-icon:has([data-pom-pin])")).toHaveCount(2);
    await expect(fitAll).toBeEnabled();

    const initialDist = await pinDist(page);

    // Click + zoom button -> pin pixel separation grows
    await page.getByTestId("pom-zoom-in").click();
    await expect
      .poll(async () => pinDist(page), { timeout: 5_000 })
      .toBeGreaterThan(initialDist * 1.5);
    const zoomedInDist = await waitForPinDistStable(page);

    // Click − zoom button -> pin pixel separation shrinks back
    await page.getByTestId("pom-zoom-out").click();
    await expect
      .poll(async () => pinDist(page), { timeout: 5_000 })
      .toBeLessThan(zoomedInDist * 0.75);
    await waitForPinDistStable(page);

    // Rapidly click + twice (also verifies queued rapid zoom works), then click 모두 보기
    await page.getByTestId("pom-zoom-in").click();
    await page.getByTestId("pom-zoom-in").click();
    await waitForPinDistStable(page);

    await fitAll.click();
    await waitForPinDistStable(page);

    const header = await boxOf(page.getByTestId("pom-header"));
    const filmstrip = await boxOf(page.getByTestId("pom-filmstrip-dock"));
    const markers = page.locator(".leaflet-marker-icon:has([data-pom-pin])");
    for (let i = 0; i < 2; i++) {
      const mb = await boxOf(markers.nth(i));
      expect(mb.top, `pin ${i} head should sit below Header`).toBeGreaterThanOrEqual(
        header.bottom - 2,
      );
      expect(mb.bottom, `pin ${i} tip should sit above Filmstrip`).toBeLessThanOrEqual(
        filmstrip.top + 2,
      );
      expect(mb.left).toBeGreaterThanOrEqual(0);
      expect(mb.right).toBeLessThanOrEqual(1280);
    }
  });

  test("F, +, - keyboard shortcuts work on map and are suppressed while typing in AddressSearch", async ({
    page,
  }) => {
    await page.goto("/?map=leaflet");
    await page.getByRole("button", { name: "샘플 불러오기" }).click();

    const t0 = await boxOf(page.getByTestId("film-thumb").nth(0));
    const t1 = await boxOf(page.getByTestId("film-thumb").nth(1));
    await drag(page, { x: t0.cx, y: t0.cy }, { x: 480, y: 310 });
    await drag(page, { x: t1.cx, y: t1.cy }, { x: 760, y: 450 });
    await expect(page.locator(".leaflet-marker-icon:has([data-pom-pin])")).toHaveCount(2);

    // Blur any focused button so keyboard hits window shortcuts
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

    const baseDist = await pinDist(page);

    await page.keyboard.press("=");
    await expect
      .poll(async () => pinDist(page), { timeout: 5_000 })
      .toBeGreaterThan(baseDist * 1.5);
    const afterPlus = await waitForPinDistStable(page);

    await page.keyboard.press("-");
    await expect
      .poll(async () => pinDist(page), { timeout: 5_000 })
      .toBeLessThan(afterPlus * 0.75);

    // Typing +/-/f in AddressSearch must not zoom the map
    const beforeTyping = await waitForPinDistStable(page);
    const searchInput = page.getByRole("combobox", { name: "주소 검색" });
    await searchInput.click();
    await searchInput.type("f+=-");
    await page.waitForTimeout(350);
    const afterTyping = await pinDist(page);
    expect(Math.abs(afterTyping - beforeTyping)).toBeLessThan(4);

    // Clear search and blur, zoom out twice, then press F to fit all
    await page.getByTestId("pom-search-clear").click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("-");
    await page.keyboard.press("-");
    const zoomedOutDist = await waitForPinDistStable(page);

    await page.keyboard.press("f");
    await expect
      .poll(async () => pinDist(page), { timeout: 5_000 })
      .toBeGreaterThan(zoomedOutDist * 1.5);
  });
});

test.describe("Filmstrip ergonomics (wheel scroll & map-pin auto-reveal)", () => {
  test("vertical wheel scrolls filmstrip horizontally and clicking a map pin reveals its offscreen thumbnail", async ({
    page,
  }) => {
    await installTauriMock(page, { photoCount: 20, placedIndices: [1, 18] });
    await page.goto("/?map=leaflet");
    await page.getByRole("button", { name: "샘플 불러오기" }).click();
    await expect(page.getByTestId("film-thumb")).toHaveCount(20);

    const list = page.getByTestId("pom-filmstrip-list");
    await expect(list).toBeVisible();

    const overflow = await list.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      scrollLeft: el.scrollLeft,
    }));
    expect(overflow.scrollWidth).toBeGreaterThan(overflow.clientWidth + 200);
    expect(overflow.scrollLeft).toBe(0);

    // Vertical mouse wheel over filmstrip scrolls horizontally
    const lb = await boxOf(list);
    await page.mouse.move(lb.cx, lb.cy);
    await page.mouse.wheel(0, 320);
    await expect
      .poll(async () => list.evaluate((el) => el.scrollLeft), { timeout: 3_000 })
      .toBeGreaterThan(50);

    // Reset to left edge and ensure photo 18 is offscreen to the right
    await list.evaluate((el) => {
      el.scrollLeft = 0;
    });
    const initiallyVisible = await page.evaluate(() => {
      const strip = document.querySelector('[data-testid="pom-filmstrip-list"]')!;
      const item = strip.querySelector('[data-photo-id="mock-18"]')!;
      const sr = strip.getBoundingClientRect();
      const ir = item.getBoundingClientRect();
      return ir.left >= sr.left && ir.right <= sr.right;
    });
    expect(initiallyVisible).toBe(false);

    // Click pin mock-18 on map -> filmstrip auto-scrolls to reveal photo 18
    const pin18 = page.locator('.leaflet-marker-icon:has([data-pom-pin="mock-18"])');
    await expect(pin18).toHaveCount(1);
    await pin18.click();

    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const strip = document.querySelector('[data-testid="pom-filmstrip-list"]')!;
            const item = strip.querySelector('[data-photo-id="mock-18"]')!;
            const sr = strip.getBoundingClientRect();
            const ir = item.getBoundingClientRect();
            return ir.left >= sr.left - 2 && ir.right <= sr.right + 2;
          }),
        { timeout: 5_000 },
      )
      .toBe(true);
  });
});

test.describe("AddressSearch & modal keyboard polish", () => {
  test("AddressSearch keyboard nav, no double-fetch on select, clear button, empty state & Esc", async ({
    page,
  }) => {
    let requestCount = 0;
    await page.route("https://nominatim.openstreetmap.org/search*", async (route) => {
      requestCount += 1;
      const url = new URL(route.request().url());
      const q = url.searchParams.get("q") ?? "";
      if (q.includes("없는장소")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([]),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          { display_name: "서울특별시, 대한민국", lat: "37.5665", lon: "126.9780" },
          { display_name: "서울역, 용산구, 서울특별시", lat: "37.5547", lon: "126.9707" },
        ]),
      });
    });

    await page.goto("/?map=leaflet");
    const input = page.getByRole("combobox", { name: "주소 검색" });
    await input.fill("서울");

    // Wait for debounced fetch & listbox
    const listbox = page.getByRole("listbox");
    await expect(listbox).toBeVisible({ timeout: 5_000 });
    expect(requestCount).toBe(1);

    // ArrowDown moves active option to second item, Enter selects it
    await input.press("ArrowDown");
    await expect(page.locator("#pom-address-opt-1")).toHaveAttribute("aria-selected", "true");
    await input.press("Enter");

    await expect(input).toHaveValue("서울역, 용산구, 서울특별시");
    await expect(listbox).toBeHidden();

    // Wait longer than 450ms debounce to prove no redundant second Nominatim request fires
    await page.waitForTimeout(750);
    expect(requestCount).toBe(1);
    await expect(listbox).toBeHidden();

    // Clear button resets query
    await page.getByTestId("pom-search-clear").click();
    await expect(input).toHaveValue("");
    await expect(page.getByTestId("pom-search-clear")).toBeHidden();

    // Empty results show explicit empty state; first Esc closes dropdown, second Esc clears input
    await input.fill("없는장소테스트");
    await expect(listbox).toBeVisible({ timeout: 5_000 });
    await expect(listbox).toContainText("검색 결과가 없습니다");

    await input.press("Escape");
    await expect(listbox).toBeHidden();
    await expect(input).toHaveValue("없는장소테스트");

    await input.press("Escape");
    await expect(input).toHaveValue("");
  });

  test("ShortcutHelpModal and AbsorbDialog close on Escape", async ({ page }) => {
    await page.goto("/?map=leaflet");
    await page.getByRole("button", { name: "샘플 불러오기" }).click();

    // Open ShortcutHelpModal via '?' button & verify new shortcuts are listed
    await page.getByRole("button", { name: "단축키 안내" }).click();
    const helpDialog = page.getByRole("dialog", { name: "단축키 안내" });
    await expect(helpDialog).toBeVisible();
    await expect(helpDialog).toContainText("배치된 사진 모두 보기");
    await expect(helpDialog).toContainText("지도 확대 / 축소");

    await page.keyboard.press("Escape");
    await expect(helpDialog).toBeHidden();

    // Open AbsorbDialog via header button and close via Escape
    await page.getByRole("button", { name: "위치흡수" }).click();
    const absorbDialog = page.getByRole("dialog", { name: "스마트폰 위치 흡수" });
    await expect(absorbDialog).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(absorbDialog).toBeHidden();
  });
});

test.describe("Full-width responsive & height-resizable Filmstrip", () => {
  test("spans full width at 1600x1000 without 1400px cap gap", async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await installTauriMock(page, { photoCount: 16, placedIndices: [1, 2, 3] });
    await page.goto("/?map=leaflet");
    await page.getByRole("button", { name: "샘플 불러오기" }).click();
    await expect(page.getByTestId("film-thumb")).toHaveCount(16);

    const dock = await boxOf(page.getByTestId("pom-filmstrip-dock"));
    const header = await boxOf(page.getByTestId("pom-header"));
    const list = await boxOf(page.getByTestId("pom-filmstrip-list"));

    // Dock stretches full 1600px width aligned with header (no 1400px cap)
    expect(dock.left).toBeLessThanOrEqual(1);
    expect(dock.right).toBeGreaterThanOrEqual(1599);
    expect(dock.width).toBeGreaterThanOrEqual(1598);
    expect(Math.abs(dock.width - header.width)).toBeLessThanOrEqual(2);
    expect(list.width).toBeGreaterThan(1550);
  });

  test("resize handle shrinks/grows proportionally, persists across reload, resets on dblclick, and keeps zero overlap at min & max heights", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 840 });
    await installTauriMock(page, { photoCount: 24, placedIndices: [1, 2, 3] });
    await page.goto("/?map=leaflet");
    await page.getByRole("button", { name: "샘플 불러오기" }).click();
    await expect(page.getByTestId("film-thumb")).toHaveCount(24);

    const handle = page.getByTestId("filmstrip-resize-handle");
    const dockLoc = page.getByTestId("pom-filmstrip-dock");
    const firstThumb = page.getByTestId("film-thumb").first();
    await expect(handle).toBeVisible();

    const countVisibleThumbs = async () =>
      page.evaluate(() => {
        const strip = document.querySelector('[data-testid="pom-filmstrip-list"]')!;
        const sr = strip.getBoundingClientRect();
        const thumbs = Array.from(strip.querySelectorAll('[data-testid="film-thumb"]'));
        return thumbs.filter((el) => {
          const r = el.getBoundingClientRect();
          return r.left >= sr.left - 1 && r.right <= sr.right + 1;
        }).length;
      });

    const assertZeroOverlapAtCurrentHeight = async () => {
      const header = await boxOf(page.getByTestId("pom-header"));
      const controls = await boxOf(page.getByTestId("pom-map-controls"));
      const hint = await boxOf(page.getByTestId("pom-status-hint"));
      const attr = await boxOf(page.getByTestId("pom-attribution"));
      const dock = await boxOf(dockLoc);

      expect(header.bottom).toBeLessThanOrEqual(controls.top + 1);
      expect(controls.bottom).toBeLessThanOrEqual(dock.top + 1);
      expect(hint.bottom).toBeLessThanOrEqual(dock.top + 1);
      expect(attr.bottom).toBeLessThanOrEqual(dock.top + 1);
      expect(attr.right).toBeLessThanOrEqual(hint.left + 1);
      expect(hint.right).toBeLessThanOrEqual(controls.left + 1);
      expect(dock.bottom).toBeLessThanOrEqual(841);

      await assertHitSelf(page, "pom-zoom-in");
      await assertHitSelf(page, "pom-zoom-out");
      await assertHitSelf(page, "pom-fit-all");
    };

    // Default dimensions: 120×88
    const defaultDock = await boxOf(dockLoc);
    const defaultThumb = await boxOf(firstThumb);
    const defaultVisibleCount = await countVisibleThumbs();
    expect(Math.abs(defaultThumb.height - 88)).toBeLessThanOrEqual(2);
    expect(Math.abs(defaultThumb.width - 120)).toBeLessThanOrEqual(2);

    // Drag resize handle DOWNWARD to shrink to min height (52px)
    const handleBox1 = await boxOf(handle);
    await drag(
      page,
      { x: handleBox1.cx, y: handleBox1.cy },
      { x: handleBox1.cx, y: handleBox1.cy + 80 },
    );

    const minDock = await boxOf(dockLoc);
    const minThumb = await boxOf(firstThumb);
    const minVisibleCount = await countVisibleThumbs();

    expect(minDock.height).toBeLessThan(defaultDock.height - 25);
    expect(Math.abs(minThumb.height - 52)).toBeLessThanOrEqual(2);
    expect(Math.abs(minThumb.width - 71)).toBeLessThanOrEqual(2);
    expect(minVisibleCount).toBeGreaterThan(defaultVisibleCount + 3);
    await expect(handle).toHaveAttribute("aria-valuenow", "52");
    await assertZeroOverlapAtCurrentHeight();

    // Persistence across page reload
    await page.reload();
    await page.getByRole("button", { name: "샘플 불러오기" }).click();
    await expect(page.getByTestId("film-thumb")).toHaveCount(24);
    const reloadedThumb = await boxOf(page.getByTestId("film-thumb").first());
    expect(Math.abs(reloadedThumb.height - 52)).toBeLessThanOrEqual(2);
    expect(Math.abs(reloadedThumb.width - 71)).toBeLessThanOrEqual(2);

    // Drag resize handle UPWARD to grow to max height (168px)
    const handleBox2 = await boxOf(handle);
    await drag(
      page,
      { x: handleBox2.cx, y: handleBox2.cy },
      { x: handleBox2.cx, y: handleBox2.cy - 180 },
    );

    const maxDock = await boxOf(dockLoc);
    const maxThumb = await boxOf(page.getByTestId("film-thumb").first());
    expect(maxDock.height).toBeGreaterThan(defaultDock.height + 60);
    expect(Math.abs(maxThumb.height - 168)).toBeLessThanOrEqual(2);
    expect(Math.abs(maxThumb.width - 229)).toBeLessThanOrEqual(2);
    await expect(handle).toHaveAttribute("aria-valuenow", "168");
    await assertZeroOverlapAtCurrentHeight();

    // Double-click handle resets cleanly to default 88px (120×88) and persists
    await handle.dblclick();
    const resetThumb = await boxOf(page.getByTestId("film-thumb").first());
    expect(Math.abs(resetThumb.height - 88)).toBeLessThanOrEqual(2);
    expect(Math.abs(resetThumb.width - 120)).toBeLessThanOrEqual(2);
    await expect(handle).toHaveAttribute("aria-valuenow", "88");

    // Keyboard resize (ArrowDown, Home, End, 0)
    await handle.focus();
    await page.keyboard.press("ArrowDown");
    await expect(handle).toHaveAttribute("aria-valuenow", "80");
    await page.keyboard.press("Home");
    await expect(handle).toHaveAttribute("aria-valuenow", "52");
    await page.keyboard.press("End");
    await expect(handle).toHaveAttribute("aria-valuenow", "168");
    await page.keyboard.press("0");
    await expect(handle).toHaveAttribute("aria-valuenow", "88");

    await page.reload();
    await page.getByRole("button", { name: "샘플 불러오기" }).click();
    const afterResetReload = await boxOf(page.getByTestId("film-thumb").first());
    expect(Math.abs(afterResetReload.height - 88)).toBeLessThanOrEqual(2);
  });
});

test("GPX apply follows the current selection, settings and track only", async ({ page }) => {
  await installTauriMock(page, { photoCount: 3, placedIndices: [] });
  await page.goto("/?map=leaflet");
  await page.getByRole("button", { name: "샘플 불러오기" }).click();
  await page.getByTestId("film-thumb").first().click();
  const open = page.getByRole("button", { name: "GPX", exact: true });
  await open.click();
  const panel = page.getByTestId("pom-gpx-panel");
  const apply = panel.getByRole("button", { name: /적용/ });
  await expect(apply).toBeEnabled();
  await panel.getByLabel("카메라 시간대").selectOption("-240");
  await expect(apply).toBeDisabled();
  await expect(apply).toBeEnabled();
  await page.getByTestId("pom-clear-selection").click();
  await expect(apply).toBeDisabled();
  await expect(panel.getByRole("status")).toContainText("사진을 선택");
  await panel.getByLabel("대상").selectOption("all");
  await expect(apply).toHaveText("적용 (2)");
  await open.click();
  await expect(apply).toBeDisabled();
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(page.locator('[data-pom-badge="unsaved"]')).toHaveCount(2);
});

test("filtering does not leave hidden photos selected or carry over to a new session", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 });
  await page.goto("/?map=leaflet");
  await page.getByRole("button", { name: "샘플 불러오기" }).click();
  const search = page.getByRole("textbox", { name: "파일명 필터" });
  await search.fill("demo-2");
  await expect(page.getByTestId("pom-clear-selection")).toHaveCount(0);
  await page.mouse.click(400, 280);
  await expect(page.getByTestId("pom-fit-all")).toBeDisabled();
  await page.getByTestId("pom-clear-all").click();
  await page.getByRole("button", { name: "샘플 불러오기" }).click();
  await expect(search).toHaveValue("");
  await expect(page.getByTestId("film-thumb")).toHaveCount(3);
  await expect(page.getByRole("button", { name: /GPS 저장/ })).toBeDisabled();
});

test("saving reconciles partial failures and keeps only failed photos dirty", async ({ page }) => {
  await installTauriMock(page, { photoCount: 2 });
  await page.goto("/?map=leaflet");
  await page.getByRole("button", { name: "샘플 불러오기" }).click();
  await expect(page.getByTestId("film-thumb")).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await expect(page.locator('[data-pom-badge="unsaved"]')).toHaveCount(2);
  const save = page.getByRole("button", { name: /GPS 저장/ });
  await save.click();
  const dialog = page.getByRole("dialog", { name: "GPS 저장" });
  await expect(dialog).toContainText("저장 성공 1장 · 실패 1장");
  await expect(dialog).toContainText("photo-02.jpg");
  await expect(dialog).toContainText("쓰기 권한 없음");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByTestId("pom-filter-unsaved").click();
  await expect(page.getByTestId("film-thumb")).toHaveCount(1);
  await expect(page.getByTestId("film-thumb")).toHaveAccessibleName(/photo-02/);
  await save.click();
  await expect(dialog).toContainText("저장 성공 1장 · 실패 0장");
  await dialog.getByRole("button", { name: "닫기" }).click();
  await expect(save).toBeDisabled();
});

test("time absorption distinguishes equal local times in different zones", async ({ page }) => {
  await installTauriMock(page, {
    photoCount: 3, placedIndices: [1], offsets: ["+09:00", "+00:00", null],
  });
  await page.goto("/?map=leaflet");
  await page.getByRole("button", { name: "샘플 불러오기" }).click();
  await expect(page.getByTestId("film-thumb")).toHaveCount(3);
  await page.getByRole("button", { name: "위치흡수" }).click();
  const dialog = page.getByRole("dialog", { name: "스마트폰 위치 흡수" });
  await expect(dialog).toContainText("photo-03.jpg");
  await expect(dialog).not.toContainText("photo-02.jpg");
  await dialog.getByRole("button", { name: "1장 적용" }).click();
  await expect(page.locator('[data-pom-badge="unsaved"]')).toHaveCount(1);
});
