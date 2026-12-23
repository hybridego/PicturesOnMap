import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Regression tests for the macOS-reported map interaction bugs:
 *  1. filmstrip → map drag must place (without prior click selection)
 *  2. dragging a placed pin must MOVE it (no snap-back, no stale position)
 *  3. ⌥/Alt + pin drag sets direction; wedge stays attached and small
 *  4. plain map click must never relocate an already-placed photo
 *  5. no uncaught errors / blank screen at any point
 */

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const pageErrors = new WeakMap<Page, string[]>();
const TILE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function setup(page: Page) {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (
      m.type() === "error" &&
      !/tile|Failed to load resource|net::|Access-Control-Allow-Origin/i.test(m.text())
    ) {
      errors.push(`console: ${m.text()}`);
    }
  });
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
  await page.goto("/?map=leaflet");
  await page.getByRole("button", { name: "샘플 불러오기" }).click();
  await expect(page.getByTestId("film-thumb")).toHaveCount(3);
}

function thumb(page: Page, i: number): Locator {
  return page.getByTestId("film-thumb").nth(i);
}

async function photoId(page: Page, i: number): Promise<string> {
  const id = await page.locator("[data-photo-id]").nth(i).getAttribute("data-photo-id");
  if (!id) throw new Error(`missing data-photo-id at index ${i}`);
  return id;
}

async function center(loc: Locator) {
  const b = await loc.boundingBox();
  if (!b) throw new Error("no bounding box");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, box: b };
}

/** Pointer drag with intermediate moves (crosses the filmstrip drag threshold). */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(
      from.x + ((to.x - from.x) * i) / steps,
      from.y + ((to.y - from.y) * i) / steps,
    );
  }
  await page.mouse.up();
}

/** Leaflet marker root for a photo pin (iconAnchor = bottom-center). */
function pins(page: Page) {
  return page.locator(".leaflet-marker-icon:has([data-pom-pin])");
}

function pinById(page: Page, id: string) {
  return page.locator(`.leaflet-marker-icon:has([data-pom-pin="${id}"])`);
}

async function pinTipOf(loc: Locator) {
  const b = await loc.boundingBox();
  if (!b) throw new Error("pin not visible");
  return { x: b.x + b.width / 2, y: b.y + b.height };
}

async function pinTip(page: Page, i = 0) {
  return pinTipOf(pins(page).nth(i));
}

async function waitForPinStable(page: Page, loc: Locator) {
  let prev: { x: number; y: number } | null = null;
  let stableStreak = 0;
  await expect
    .poll(
      async () => {
        const animating = await page
          .locator(".leaflet-zoom-anim")
          .count();
        if (animating > 0) {
          prev = null;
          stableStreak = 0;
          return false;
        }
        const cur = await pinTipOf(loc);
        if (prev !== null && Math.hypot(cur.x - prev.x, cur.y - prev.y) < 1.5) {
          stableStreak += 1;
        } else {
          stableStreak = 0;
        }
        prev = cur;
        return stableStreak >= 2;
      },
      { timeout: 6_000, intervals: [150, 150, 150, 150] },
    )
    .toBe(true);
}

async function mapZoom(page: Page): Promise<number> {
  const raw = await page.getByTestId("pom-map").getAttribute("data-pom-zoom");
  return Number(raw);
}

async function safeStageCenter(page: Page) {
  const mapBox = await page.getByTestId("pom-map").boundingBox();
  const stageBox = await page.getByTestId("pom-stage").boundingBox();
  if (!mapBox || !stageBox) throw new Error("missing map or stage box");
  const rightPanel = page.getByTestId("pom-metadata-panel");
  const rightPanelOpen = (await rightPanel.count()) > 0 && (await rightPanel.isVisible());
  const padTop = Math.round(Math.max(0, stageBox.y - mapBox.y)) + 78;
  const padBottom =
    Math.round(Math.max(0, mapBox.y + mapBox.height - (stageBox.y + stageBox.height))) + 22;
  const padLeft = 48;
  const padRight = rightPanelOpen ? 300 : 48;
  return {
    x: mapBox.x + (padLeft + (mapBox.width - padRight)) / 2,
    y: mapBox.y + (padTop + (mapBox.height - padBottom)) / 2,
    left: mapBox.x + padLeft,
    right: mapBox.x + mapBox.width - padRight,
    top: mapBox.y + padTop,
    bottom: mapBox.y + mapBox.height - padBottom,
  };
}

async function waitForPinNear(
  page: Page,
  loc: Locator,
  target: { x: number; y: number },
  tolerancePx = 12,
) {
  await expect
    .poll(
      async () => {
        const tip = await pinTipOf(loc);
        return Math.hypot(tip.x - target.x, tip.y - target.y);
      },
      { timeout: 6_000, intervals: [120, 120, 150, 150] },
    )
    .toBeLessThan(tolerancePx);
  await waitForPinStable(page, loc);
}

async function assertAlive(page: Page) {
  const errors = pageErrors.get(page) ?? [];
  await expect(page.getByTestId("pom-map")).toBeVisible();
  await expect(page.getByText("PicturesOnMap").first()).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
}

test("filmstrip → map drag places photo without prior selection", async ({ page }) => {
  await setup(page);
  const from = await center(thumb(page, 0));
  const drop = { x: 520, y: 360 };
  await drag(page, from, drop);

  await expect(pins(page)).toHaveCount(1);
  const tip = await pinTip(page);
  expect(Math.abs(tip.x - drop.x)).toBeLessThan(6);
  expect(Math.abs(tip.y - drop.y)).toBeLessThan(6);
  await expect(page.locator('[data-pom-badge="unsaved"]')).toHaveCount(1);
  await assertAlive(page);
});

test("WKWebView drag works when buttons is zero from pointerdown", async ({ page }) => {
  await setup(page);
  const item = thumb(page, 1);
  const start = await center(item);
  const init = {
    bubbles: true, button: 0, buttons: 0, pointerId: 17, pointerType: "mouse", isPrimary: true,
  };
  await item.dispatchEvent("pointerdown", { ...init, clientX: start.x, clientY: start.y });
  for (const type of ["pointermove", "pointerup"]) {
    await item.dispatchEvent(type, { ...init, clientX: 510, clientY: 340 });
  }
  await expect(pins(page)).toHaveCount(1);
  await assertAlive(page);
});

test("dragging a placed pin moves it (repeatedly, no snap-back, no wedge)", async ({ page }) => {
  await setup(page);
  await drag(page, (await center(thumb(page, 0))).valueOf(), { x: 520, y: 360 });
  await expect(pins(page)).toHaveCount(1);

  for (const target of [
    { x: 700, y: 300 },
    { x: 420, y: 250 },
  ]) {
    const tip = await pinTip(page);
    // Grab the pin body (above the tip) and move it so the tip lands on target.
    const grab = { x: tip.x, y: tip.y - 30 };
    await drag(page, grab, { x: target.x, y: target.y - 30 });
    await page.waitForTimeout(150);
    const after = await pinTip(page);
    expect(Math.abs(after.x - target.x)).toBeLessThan(8);
    expect(Math.abs(after.y - target.y)).toBeLessThan(8);
    await expect(page.locator(".pom-wedge")).toHaveCount(0);
  }
  await assertAlive(page);
});

test("Alt + pin drag sets direction; wedge attached to pin and compact", async ({ page }) => {
  await setup(page);
  await drag(page, await center(thumb(page, 0)), { x: 520, y: 400 });
  await expect(pins(page)).toHaveCount(1);
  const tip = await pinTip(page);

  await page.keyboard.down("Alt");
  await drag(page, { x: tip.x, y: tip.y - 30 }, { x: tip.x + 120, y: tip.y - 30 });
  await page.keyboard.up("Alt");
  await page.waitForTimeout(150);

  // Pin did not move.
  const after = await pinTip(page);
  expect(Math.abs(after.x - tip.x)).toBeLessThan(4);
  expect(Math.abs(after.y - tip.y)).toBeLessThan(4);

  // Wedge exists (photo is selected after placement), is near the pin and small.
  const wedge = page.locator(".pom-wedge");
  await expect(wedge).toHaveCount(1);
  const wb = await wedge.boundingBox();
  expect(wb).not.toBeNull();
  expect(wb!.width).toBeLessThan(200);
  expect(wb!.height).toBeLessThan(200);
  // Apex (pin tip) lies on/inside the wedge bbox (with a little slack).
  expect(after.x).toBeGreaterThanOrEqual(wb!.x - 6);
  expect(after.x).toBeLessThanOrEqual(wb!.x + wb!.width + 6);
  expect(after.y).toBeGreaterThanOrEqual(wb!.y - 6);
  expect(after.y).toBeLessThanOrEqual(wb!.y + wb!.height + 6);
  await assertAlive(page);
});

test("plain map click never relocates an already-placed selected photo", async ({ page }) => {
  await setup(page);
  await drag(page, await center(thumb(page, 0)), { x: 520, y: 360 });
  await thumb(page, 0).click(); // ensures selected and gently pans toward pin
  await waitForPinStable(page, pins(page).first());
  const before = await pinTip(page);
  await page.mouse.click(820, 260);
  await page.waitForTimeout(150);
  const after = await pinTip(page);
  expect(Math.abs(after.x - before.x)).toBeLessThan(4);
  expect(Math.abs(after.y - before.y)).toBeLessThan(4);
  await assertAlive(page);
});

test("filmstrip drag of an already-placed photo relocates it", async ({ page }) => {
  await setup(page);
  await drag(page, await center(thumb(page, 0)), { x: 520, y: 360 });
  await drag(page, await center(thumb(page, 0)), { x: 760, y: 280 });
  await expect(pins(page)).toHaveCount(1);
  const tip = await pinTip(page);
  expect(Math.abs(tip.x - 760)).toBeLessThan(6);
  expect(Math.abs(tip.y - 280)).toBeLessThan(6);
  await assertAlive(page);
});

test("multi-selected drag places all at one spot → single cluster badge", async ({ page }) => {
  await setup(page);
  await thumb(page, 1).click();
  await thumb(page, 2).click({ modifiers: [MOD] });
  await drag(page, await center(thumb(page, 2)), { x: 600, y: 380 });
  await expect(page.locator(".pom-cluster-badge")).toHaveText("2");
  await expect(page.locator('[data-pom-badge="unsaved"]')).toHaveCount(2);
  await assertAlive(page);
});

test("selecting a map cluster reveals every filtered member, including the lead", async ({ page }) => {
  await setup(page);
  await thumb(page, 0).click();
  await page.keyboard.press(`${MOD}+a`);
  await page.mouse.click(470, 300);
  const search = page.getByRole("textbox", { name: "파일명 필터" });
  for (const name of ["demo-1", "demo-2", "demo-3"]) {
    await search.fill(name);
    await expect(page.getByTestId("film-thumb")).toHaveCount(1);
    await page.locator(".pom-cluster-shell").click();
    await expect(search).toHaveValue("");
    await expect(page.locator('[data-testid="film-thumb"][aria-pressed="true"]')).toHaveCount(3);
  }
  await assertAlive(page);
});

test("unplaced selected photo can still be placed by map click", async ({ page }) => {
  await setup(page);
  await thumb(page, 0).click();
  await page.mouse.click(560, 330);
  await expect(pins(page)).toHaveCount(1);
  await assertAlive(page);
});

test("mixed selection (placed + unplaced) plain map click places only the unplaced photo", async ({ page }) => {
  await setup(page);
  const id0 = await photoId(page, 0);
  const id1 = await photoId(page, 1);

  await drag(page, await center(thumb(page, 0)), { x: 520, y: 360 });
  await expect(pinById(page, id0)).toHaveCount(1);

  await thumb(page, 0).click();
  await waitForPinStable(page, pinById(page, id0));
  await thumb(page, 1).click({ modifiers: [MOD] });
  const placedBefore = await pinTipOf(pinById(page, id0));
  await page.mouse.click(820, 300);

  await expect(pins(page)).toHaveCount(2);
  await expect(page.locator('[data-pom-badge="unsaved"]')).toHaveCount(2);

  const placedAfter = await pinTipOf(pinById(page, id0));
  expect(Math.abs(placedAfter.x - placedBefore.x)).toBeLessThan(4);
  expect(Math.abs(placedAfter.y - placedBefore.y)).toBeLessThan(4);

  const newlyPlaced = await pinTipOf(pinById(page, id1));
  expect(Math.abs(newlyPlaced.x - 820)).toBeLessThan(6);
  expect(Math.abs(newlyPlaced.y - 300)).toBeLessThan(6);
  await assertAlive(page);
});

test("pin drag → Undo → drag pin again keeps pin draggable and accurate", async ({ page }) => {
  await setup(page);
  await drag(page, await center(thumb(page, 0)), { x: 520, y: 360 });
  await expect(pins(page)).toHaveCount(1);
  const initialTip = await pinTip(page);

  await drag(
    page,
    { x: initialTip.x, y: initialTip.y - 30 },
    { x: 720, y: 290 - 30 },
  );
  await page.waitForTimeout(150);
  const afterFirstDrag = await pinTip(page);
  expect(Math.abs(afterFirstDrag.x - 720)).toBeLessThan(8);
  expect(Math.abs(afterFirstDrag.y - 290)).toBeLessThan(8);

  await page.keyboard.press(`${MOD}+z`);
  await page.waitForTimeout(150);
  await expect(pins(page)).toHaveCount(1);
  const afterUndo = await pinTip(page);
  expect(Math.abs(afterUndo.x - initialTip.x)).toBeLessThan(8);
  expect(Math.abs(afterUndo.y - initialTip.y)).toBeLessThan(8);

  await drag(
    page,
    { x: afterUndo.x, y: afterUndo.y - 30 },
    { x: 430, y: 250 - 30 },
  );
  await page.waitForTimeout(150);
  await expect(pins(page)).toHaveCount(1);
  const afterSecondDrag = await pinTip(page);
  expect(Math.abs(afterSecondDrag.x - 430)).toBeLessThan(8);
  expect(Math.abs(afterSecondDrag.y - 250)).toBeLessThan(8);
  await expect(page.locator(".pom-wedge")).toHaveCount(0);
  await assertAlive(page);
});

test("Alt + pin drag on an unselected pin selects it and keeps the FOV wedge visible", async ({ page }) => {
  await setup(page);
  const id0 = await photoId(page, 0);

  await drag(page, await center(thumb(page, 0)), { x: 520, y: 380 });
  await expect(pinById(page, id0)).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(page.locator(`[data-pom-pin="${id0}"]`)).toHaveCSS(
    "border-color",
    "rgb(255, 255, 255)",
  );

  const tip = await pinTipOf(pinById(page, id0));
  await page.keyboard.down("Alt");
  await drag(page, { x: tip.x, y: tip.y - 30 }, { x: tip.x + 110, y: tip.y - 30 });
  await page.keyboard.up("Alt");
  await page.waitForTimeout(150);

  const after = await pinTipOf(pinById(page, id0));
  expect(Math.abs(after.x - tip.x)).toBeLessThan(4);
  expect(Math.abs(after.y - tip.y)).toBeLessThan(4);
  await expect(page.locator(`[data-pom-pin="${id0}"]`)).toHaveCSS(
    "border-color",
    "rgb(232, 146, 28)",
  );

  const wedge = page.locator(".pom-wedge");
  await expect(wedge).toHaveCount(1);
  const wb = await wedge.boundingBox();
  expect(wb).not.toBeNull();
  expect(wb!.width).toBeLessThan(200);
  expect(wb!.height).toBeLessThan(200);
  expect(after.x).toBeGreaterThanOrEqual(wb!.x - 6);
  expect(after.x).toBeLessThanOrEqual(wb!.x + wb!.width + 6);
  expect(after.y).toBeGreaterThanOrEqual(wb!.y - 6);
  expect(after.y).toBeLessThanOrEqual(wb!.y + wb!.height + 6);
  await assertAlive(page);
});

test("filmstrip drag released over filmstrip or header cancels without placing", async ({ page }) => {
  await setup(page);
  const from = await center(thumb(page, 0));

  // Release over another thumbnail in the filmstrip
  await drag(page, from, await center(thumb(page, 2)));
  await page.waitForTimeout(100);
  await expect(pins(page)).toHaveCount(0);
  await expect(page.locator(".pom-place-drag-ghost")).toHaveCount(0);

  // Release over interactive header chrome
  await drag(page, from, await center(page.getByText("PicturesOnMap").first()));
  await page.waitForTimeout(100);
  await expect(pins(page)).toHaveCount(0);
  await expect(page.locator('[data-pom-badge="unsaved"]')).toHaveCount(0);
  await expect(page.locator(".pom-place-drag-ghost")).toHaveCount(0);

  // Subsequent valid map drop still works (drag state not stuck)
  await drag(page, from, { x: 520, y: 360 });
  await expect(pins(page)).toHaveCount(1);
  await assertAlive(page);
});

test("clearing location with Backspace removes pin and FOV wedge", async ({ page }) => {
  await setup(page);
  await drag(page, await center(thumb(page, 0)), { x: 520, y: 380 });
  await expect(pins(page)).toHaveCount(1);

  const tip = await pinTip(page);
  await page.keyboard.down("Alt");
  await drag(page, { x: tip.x, y: tip.y - 30 }, { x: tip.x + 110, y: tip.y - 30 });
  await page.keyboard.up("Alt");
  await expect(page.locator(".pom-wedge")).toHaveCount(1);

  await page.keyboard.press("Backspace");
  await expect(pins(page)).toHaveCount(0);
  await expect(page.locator(".pom-wedge")).toHaveCount(0);
  await expect(page.locator('[data-pom-badge="unplaced"]')).toHaveCount(3);
  await assertAlive(page);
});

test("filmstrip click gently nudges without zooming when visible, and uses reduced zoom when offscreen (Meta/Ctrl+click does not move)", async ({ page }) => {
  await setup(page);
  const id0 = await photoId(page, 0);
  const id1 = await photoId(page, 1);
  const safe = await safeStageCenter(page);

  // Place two photos clearly visible inside the unobstructed safe viewport at default zoom (6)
  await drag(page, await center(thumb(page, 0)), { x: 240, y: 260 });
  await drag(page, await center(thumb(page, 1)), { x: 820, y: 280 });
  await expect(pinById(page, id0)).toHaveCount(1);
  await expect(pinById(page, id1)).toHaveCount(1);

  const initialZoom = await mapZoom(page);
  expect(initialZoom).toBe(6);

  const pin0Before = await pinTipOf(pinById(page, id0));
  const pin1Before = await pinTipOf(pinById(page, id1));
  const initialPinDist = Math.hypot(
    pin1Before.x - pin0Before.x,
    pin1Before.y - pin0Before.y,
  );
  const pin0DistBefore = Math.hypot(pin0Before.x - safe.x, pin0Before.y - safe.y);

  // 1) Clicking a visible photo does NOT zoom in; it gently nudges slightly toward the pin
  await thumb(page, 0).click();
  await expect
    .poll(async () => {
      const tip = await pinTipOf(pinById(page, id0));
      return Math.hypot(tip.x - pin0Before.x, tip.y - pin0Before.y);
    })
    .toBeGreaterThan(15);
  await waitForPinStable(page, pinById(page, id0));

  expect(await mapZoom(page)).toBe(initialZoom);
  const pin0AfterNudge = await pinTipOf(pinById(page, id0));
  const pin1AfterNudge = await pinTipOf(pinById(page, id1));
  const nudgedPinDist = Math.hypot(
    pin1AfterNudge.x - pin0AfterNudge.x,
    pin1AfterNudge.y - pin0AfterNudge.y,
  );
  expect(Math.abs(nudgedPinDist - initialPinDist)).toBeLessThan(4);

  const nudgeDelta = Math.hypot(
    pin0AfterNudge.x - pin0Before.x,
    pin0AfterNudge.y - pin0Before.y,
  );
  const pin0DistAfter = Math.hypot(
    pin0AfterNudge.x - safe.x,
    pin0AfterNudge.y - safe.y,
  );
  expect(nudgeDelta).toBeGreaterThan(15);
  expect(nudgeDelta).toBeLessThan(115);
  expect(pin0DistAfter).toBeLessThan(pin0DistBefore - 15);
  // Still gently off-center (did not snap all the way to center)
  expect(pin0DistAfter).toBeGreaterThan(80);

  // 2) Additive multi-select (Meta/Ctrl+click) on photo 1 must NOT move or zoom the map
  await thumb(page, 1).click({ modifiers: [MOD] });
  await page.waitForTimeout(350);
  const pin0AfterMulti = await pinTipOf(pinById(page, id0));
  expect(
    Math.hypot(pin0AfterMulti.x - pin0AfterNudge.x, pin0AfterMulti.y - pin0AfterNudge.y),
  ).toBeLessThan(4);
  expect(await mapZoom(page)).toBe(initialZoom);

  // 3) Pin tucked behind right MetadataPanel (still inside container) pans into safe center WITHOUT zooming
  // Hold briefly before mouseup so Leaflet inertia does not fling the pin offscreen.
  await page.mouse.move(320, 320);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(320 + (220 * i) / 12, 320);
  }
  await page.waitForTimeout(140);
  await page.mouse.up();
  await waitForPinStable(page, pinById(page, id1));
  const occludedPin1 = await pinTipOf(pinById(page, id1));
  expect(occludedPin1.x).toBeGreaterThan(safe.right);
  expect(occludedPin1.x).toBeLessThan(1270);

  await thumb(page, 1).click();
  await waitForPinNear(page, pinById(page, id1), safe, 12);
  expect(await mapZoom(page)).toBe(initialZoom);

  // 4) Truly offscreen pin at low zoom moves to safe center at REDUCED zoom (12, not 15)
  await drag(page, { x: 900, y: 320 }, { x: 200, y: 320 });
  await drag(page, { x: 900, y: 320 }, { x: 200, y: 320 });
  await page.waitForTimeout(150);
  const offscreenPin1 = await pinTipOf(pinById(page, id1));
  expect(offscreenPin1.x).toBeLessThan(-50);

  await thumb(page, 1).click();
  await waitForPinNear(page, pinById(page, id1), safe, 14);
  const offscreenZoom = await mapZoom(page);
  expect(offscreenZoom).toBe(12);
  expect(offscreenZoom).toBeLessThan(15);

  // 5) When already zoomed in (>= 12), clicking an offscreen pin preserves current zoom
  await page.getByTestId("pom-zoom-in").click();
  await expect.poll(() => mapZoom(page)).toBe(13);
  await waitForPinStable(page, pinById(page, id1));
  await page.getByTestId("pom-zoom-in").click();
  await expect.poll(() => mapZoom(page)).toBe(14);
  await waitForPinStable(page, pinById(page, id1));

  await drag(page, { x: 900, y: 320 }, { x: 200, y: 320 });
  await drag(page, { x: 900, y: 320 }, { x: 200, y: 320 });
  await page.waitForTimeout(150);
  const offscreenHighZoom = await pinTipOf(pinById(page, id1));
  expect(offscreenHighZoom.x).toBeLessThan(-50);

  await thumb(page, 1).click();
  await waitForPinNear(page, pinById(page, id1), safe, 14);
  expect(await mapZoom(page)).toBe(14);
  await assertAlive(page);
});

test("pointed circular pin has sharp tip aligned to drop, drag ghost, move, and FOV wedge apex", async ({ page }) => {
  await setup(page);
  const from = await center(thumb(page, 1));
  const drop = { x: 520, y: 360 };

  // Start filmstrip drag and inspect floating drag ghost tip alignment before releasing
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(
      from.x + ((drop.x - from.x) * i) / 12,
      from.y + ((drop.y - from.y) * i) / 12,
    );
  }
  const ghost = page.locator(".pom-place-drag-ghost");
  await expect(ghost).toBeVisible();
  const ghostTip = ghost.locator('[data-pom-tip="true"]');
  await expect(ghostTip).toBeVisible();
  const ghostBottom = await pinTipOf(ghost);
  const ghostTipBottom = await pinTipOf(ghostTip);
  expect(Math.abs(ghostBottom.x - drop.x)).toBeLessThan(4);
  expect(Math.abs(ghostBottom.y - drop.y)).toBeLessThan(4);
  expect(Math.abs(ghostTipBottom.x - drop.x)).toBeLessThan(4);
  expect(Math.abs(ghostTipBottom.y - drop.y)).toBeLessThan(4);

  // Release to drop pin
  await page.mouse.up();
  await expect(pins(page)).toHaveCount(1);

  const pin = pins(page).first();
  const tipEl = pin.locator('[data-pom-tip="true"]');
  await expect(tipEl).toBeVisible();

  const pinBottom = await pinTipOf(pin);
  const tipBottom = await pinTipOf(tipEl);
  expect(Math.abs(pinBottom.x - drop.x)).toBeLessThan(4);
  expect(Math.abs(pinBottom.y - drop.y)).toBeLessThan(4);
  expect(Math.abs(tipBottom.x - drop.x)).toBeLessThan(4);
  expect(Math.abs(tipBottom.y - drop.y)).toBeLessThan(4);

  // Tip SVG must stack behind the circular photo head (never overridden by Leaflet's svg z-index:200)
  const zOrder = await pin.evaluate((root) => {
    const head = root.querySelector(".pom-pin-head");
    const tip = root.querySelector('[data-pom-tip="true"]');
    return {
      headZ: head ? Number(getComputedStyle(head).zIndex) : NaN,
      tipZ: tip ? Number(getComputedStyle(tip).zIndex) : NaN,
    };
  });
  expect(zOrder.tipZ).toBeLessThan(zOrder.headZ);

  // Drag placed pin to a new coordinate and verify sharp tip aligns there
  const moved = { x: 700, y: 290 };
  await drag(
    page,
    { x: tipBottom.x, y: tipBottom.y - 35 },
    { x: moved.x, y: moved.y - 35 },
  );
  await page.waitForTimeout(150);
  const afterMove = await pinTipOf(tipEl);
  expect(Math.abs(afterMove.x - moved.x)).toBeLessThan(6);
  expect(Math.abs(afterMove.y - moved.y)).toBeLessThan(6);

  // Alt+drag straight East so the FOV wedge apex is at (wb.x, wb.y + wb.height / 2)
  await page.keyboard.down("Alt");
  await drag(
    page,
    { x: afterMove.x, y: afterMove.y - 35 },
    { x: afterMove.x + 130, y: afterMove.y - 35 },
  );
  await page.keyboard.up("Alt");
  await page.waitForTimeout(150);

  const afterWedge = await pinTipOf(tipEl);
  expect(Math.abs(afterWedge.x - afterMove.x)).toBeLessThan(4);
  expect(Math.abs(afterWedge.y - afterMove.y)).toBeLessThan(4);

  const wb = await page.locator(".pom-wedge").boundingBox();
  expect(wb).not.toBeNull();
  expect(Math.abs(wb!.x - afterWedge.x)).toBeLessThan(6);
  expect(Math.abs(wb!.y + wb!.height / 2 - afterWedge.y)).toBeLessThan(6);
  await assertAlive(page);
});

test("overlapping photos render stacked photo previews, sharp tip, and accurate count badge (2 and 3)", async ({ page }) => {
  await setup(page);
  const spot = { x: 600, y: 360 };

  // Drop 2 photos at the exact same spot
  await drag(page, await center(thumb(page, 0)), spot);
  await drag(page, await center(thumb(page, 1)), spot);

  const cluster = page.locator(".pom-cluster-shell");
  await expect(cluster).toHaveCount(1);
  await expect(cluster).toHaveAttribute("data-pom-cluster", "2");
  await expect(cluster.locator(".pom-cluster-badge")).toHaveText("2");
  await expect(cluster.locator("[data-pom-cluster-front]")).toHaveCount(1);
  await expect(cluster.locator("[data-pom-cluster-back]")).toHaveCount(1);

  const imgs2 = cluster.locator("img.pom-cluster-img");
  await expect(imgs2).toHaveCount(2);
  expect(
    await imgs2.evaluateAll((els) =>
      els.every((img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0),
    ),
  ).toBe(true);

  const clusterTip = cluster.locator('[data-pom-tip="true"]');
  await expect(clusterTip).toBeVisible();
  const tip2 = await pinTipOf(clusterTip);
  expect(Math.abs(tip2.x - spot.x)).toBeLessThan(6);
  expect(Math.abs(tip2.y - spot.y)).toBeLessThan(6);

  // Cluster tip SVG must stack behind the front photo card
  const clusterZ = await cluster.evaluate((root) => {
    const front = root.querySelector(".pom-cluster-front");
    const tip = root.querySelector('[data-pom-tip="true"]');
    return {
      frontZ: front ? Number(getComputedStyle(front).zIndex) : NaN,
      tipZ: tip ? Number(getComputedStyle(tip).zIndex) : NaN,
    };
  });
  expect(clusterZ.tipZ).toBeLessThan(clusterZ.frontZ);

  // Drop a 3rd photo onto the same spot → 2 back cards + 1 front card + badge "3"
  await drag(page, await center(thumb(page, 2)), spot);
  await expect(cluster).toHaveCount(1);
  await expect(cluster).toHaveAttribute("data-pom-cluster", "3");
  await expect(cluster.locator(".pom-cluster-badge")).toHaveText("3");
  await expect(cluster.locator("[data-pom-cluster-front]")).toHaveCount(1);
  await expect(cluster.locator("[data-pom-cluster-back]")).toHaveCount(2);

  const imgs3 = cluster.locator("img.pom-cluster-img");
  await expect(imgs3).toHaveCount(3);
  expect(
    await imgs3.evaluateAll((els) =>
      els.every((img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0),
    ),
  ).toBe(true);

  const tip3 = await pinTipOf(clusterTip);
  expect(Math.abs(tip3.x - spot.x)).toBeLessThan(6);
  expect(Math.abs(tip3.y - spot.y)).toBeLessThan(6);

  // Selection toggles cluster highlight state cleanly
  await expect(cluster).toHaveAttribute("data-selected", "true");
  await page.keyboard.press("Escape");
  await expect(cluster).toHaveAttribute("data-selected", "false");
  await cluster.locator("[data-pom-cluster-front]").click();
  await expect(cluster).toHaveAttribute("data-selected", "true");
  await assertAlive(page);
});

async function waitForZoomSettle(page: Page, loc: Locator) {
  let prev: { x: number; y: number } | null = null;
  let stableStreak = 0;
  await expect
    .poll(
      async () => {
        if ((await page.locator(".leaflet-zoom-anim").count()) > 0) {
          prev = null;
          stableStreak = 0;
          return false;
        }
        if ((await loc.count()) === 0) {
          prev = null;
          stableStreak = 0;
          return false;
        }
        const cur = await pinTipOf(loc.first());
        if (prev !== null && Math.hypot(cur.x - prev.x, cur.y - prev.y) < 1.5) {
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
}

test("dragging a 2-photo stacked cluster moves it repeatedly with zero snap-back, map pan, or spiderfy", async ({
  page,
}) => {
  await setup(page);
  const idRef = await photoId(page, 2);

  // Place photo 2 far away as a stationary reference pin to prove zero map pan/zoom
  const refSpot = { x: 260, y: 240 };
  await drag(page, await center(thumb(page, 2)), refSpot);
  await expect(pinById(page, idRef)).toHaveCount(1);
  const refBefore = await pinTipOf(pinById(page, idRef));

  // Stack photos 0 & 1 at the exact same spot
  const stackSpot = { x: 540, y: 360 };
  await drag(page, await center(thumb(page, 0)), stackSpot);
  await drag(page, await center(thumb(page, 1)), stackSpot);

  const cluster = page.locator(".pom-cluster-shell");
  await expect(cluster).toHaveCount(1);
  await expect(cluster.locator(".pom-cluster-badge")).toHaveText("2");
  await expect(cluster).toHaveCSS("cursor", "grab");

  const clusterTip = cluster.locator('[data-pom-tip="true"]');
  for (const target of [
    { x: 760, y: 290 },
    { x: 480, y: 230 },
  ]) {
    const beforeTip = await pinTipOf(clusterTip);
    // Grab the cluster body above its tip and move so the tip lands exactly on target
    const grabOffsetY = 34;
    await drag(
      page,
      { x: beforeTip.x, y: beforeTip.y - grabOffsetY },
      { x: target.x, y: target.y - grabOffsetY },
    );
    await page.waitForTimeout(200);

    await expect(cluster).toHaveCount(1);
    await expect(cluster.locator(".pom-cluster-badge")).toHaveText("2");
    await expect(pins(page)).toHaveCount(1); // only reference pin; cluster did not spiderfy

    const afterTip = await pinTipOf(clusterTip);
    expect(Math.abs(afterTip.x - target.x)).toBeLessThan(8);
    expect(Math.abs(afterTip.y - target.y)).toBeLessThan(8);

    // Confirm zero snap-back after settling
    await page.waitForTimeout(200);
    const settledTip = await pinTipOf(clusterTip);
    expect(Math.abs(settledTip.x - target.x)).toBeLessThan(8);
    expect(Math.abs(settledTip.y - target.y)).toBeLessThan(8);

    // Reference pin did not move -> zero map pan and zero accidental zoom
    const refAfter = await pinTipOf(pinById(page, idRef));
    expect(Math.abs(refAfter.x - refBefore.x)).toBeLessThan(2);
    expect(Math.abs(refAfter.y - refBefore.y)).toBeLessThan(2);
  }
  await assertAlive(page);
});

test("dragging a 3-photo stacked cluster moves all 3, single Undo returns all 3, and re-drag works", async ({
  page,
}) => {
  await setup(page);
  const startSpot = { x: 520, y: 360 };
  await drag(page, await center(thumb(page, 0)), startSpot);
  await drag(page, await center(thumb(page, 1)), startSpot);
  await drag(page, await center(thumb(page, 2)), startSpot);

  const cluster = page.locator(".pom-cluster-shell");
  const clusterTip = cluster.locator('[data-pom-tip="true"]');
  await expect(cluster).toHaveCount(1);
  await expect(cluster.locator(".pom-cluster-badge")).toHaveText("3");
  await expect(pins(page)).toHaveCount(0);
  const initialTip = await pinTipOf(clusterTip);

  // Drag 3-photo cluster to a new spot
  const firstTarget = { x: 760, y: 280 };
  await drag(
    page,
    { x: initialTip.x, y: initialTip.y - 34 },
    { x: firstTarget.x, y: firstTarget.y - 34 },
  );
  await page.waitForTimeout(200);

  await expect(cluster).toHaveCount(1);
  await expect(cluster.locator(".pom-cluster-badge")).toHaveText("3");
  await expect(pins(page)).toHaveCount(0);
  const afterFirstDrag = await pinTipOf(clusterTip);
  expect(Math.abs(afterFirstDrag.x - firstTarget.x)).toBeLessThan(8);
  expect(Math.abs(afterFirstDrag.y - firstTarget.y)).toBeLessThan(8);

  // Single Undo returns ALL 3 photos atomically to startSpot
  await page.keyboard.press(`${MOD}+z`);
  await page.waitForTimeout(200);

  await expect(cluster).toHaveCount(1);
  await expect(cluster.locator(".pom-cluster-badge")).toHaveText("3");
  await expect(pins(page)).toHaveCount(0);
  const afterUndo = await pinTipOf(clusterTip);
  expect(Math.abs(afterUndo.x - initialTip.x)).toBeLessThan(8);
  expect(Math.abs(afterUndo.y - initialTip.y)).toBeLessThan(8);

  // Dragging again after Undo works cleanly with no stale cluster state
  const secondTarget = { x: 400, y: 250 };
  await drag(
    page,
    { x: afterUndo.x, y: afterUndo.y - 34 },
    { x: secondTarget.x, y: secondTarget.y - 34 },
  );
  await page.waitForTimeout(200);

  await expect(cluster).toHaveCount(1);
  await expect(cluster.locator(".pom-cluster-badge")).toHaveText("3");
  await expect(pins(page)).toHaveCount(0);
  const afterSecondDrag = await pinTipOf(clusterTip);
  expect(Math.abs(afterSecondDrag.x - secondTarget.x)).toBeLessThan(8);
  expect(Math.abs(afterSecondDrag.y - secondTarget.y)).toBeLessThan(8);
  await expect(page.locator('[data-pom-badge="unsaved"]')).toHaveCount(3);
  await assertAlive(page);
});

test("plain click on a cluster selects it without moving, and Escape mid-drag cancels cleanly", async ({
  page,
}) => {
  await setup(page);
  const spot = { x: 560, y: 350 };
  await drag(page, await center(thumb(page, 0)), spot);
  await drag(page, await center(thumb(page, 1)), spot);

  const cluster = page.locator(".pom-cluster-shell");
  const clusterTip = cluster.locator('[data-pom-tip="true"]');
  await expect(cluster).toHaveCount(1);
  await expect(cluster.locator(".pom-cluster-badge")).toHaveText("2");

  // Deselect first
  await page.keyboard.press("Escape");
  await expect(cluster).toHaveAttribute("data-selected", "false");

  const beforeClick = await pinTipOf(clusterTip);

  // Plain click selects both photos in the cluster and does NOT move it
  await cluster.locator("[data-pom-cluster-front]").click();
  await page.waitForTimeout(150);
  await expect(cluster).toHaveAttribute("data-selected", "true");
  await expect(page.getByTestId("pom-filmstrip-dock")).toContainText("선택 2");

  const afterClick = await pinTipOf(clusterTip);
  expect(Math.abs(afterClick.x - beforeClick.x)).toBeLessThan(2);
  expect(Math.abs(afterClick.y - beforeClick.y)).toBeLessThan(2);

  // Press Escape mid-drag -> cancels visual transform and keeps cluster at original spot
  const grab = { x: afterClick.x, y: afterClick.y - 34 };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(grab.x + i * 20, grab.y - i * 8);
  }
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.waitForTimeout(150);

  const afterEscape = await pinTipOf(clusterTip);
  expect(Math.abs(afterEscape.x - beforeClick.x)).toBeLessThan(3);
  expect(Math.abs(afterEscape.y - beforeClick.y)).toBeLessThan(3);
  await expect(cluster).toHaveAttribute("data-selected", "true");
  await assertAlive(page);
});

test("proximity cluster can be dragged without losing markers or breaking relative positions when zoomed back in", async ({
  page,
}) => {
  await setup(page);
  const id0 = await photoId(page, 0);
  const id1 = await photoId(page, 1);

  // Drop 2 photos ~100px apart (outside 56px cluster radius at default zoom)
  await drag(page, await center(thumb(page, 0)), { x: 520, y: 340 });
  await drag(page, await center(thumb(page, 1)), { x: 620, y: 340 });
  await expect(pins(page)).toHaveCount(2);

  const tip0Initial = await pinTipOf(pinById(page, id0));
  const tip1Initial = await pinTipOf(pinById(page, id1));
  const initialDx = tip1Initial.x - tip0Initial.x;
  const initialDy = tip1Initial.y - tip0Initial.y;
  expect(initialDx).toBeGreaterThan(80);
  expect(Math.abs(initialDy)).toBeLessThan(10);

  // Zoom out step-by-step until Leaflet clusters both distinct pins into 1 proximity cluster
  const cluster = page.locator(".pom-cluster-shell");
  let zoomOutSteps = 0;
  for (let i = 0; i < 4; i++) {
    if ((await cluster.count()) === 1) break;
    await page.getByTestId("pom-zoom-out").click();
    zoomOutSteps += 1;
    await page.waitForTimeout(450);
  }
  await expect(cluster).toHaveCount(1);
  await expect(cluster.locator(".pom-cluster-badge")).toHaveText("2");
  await expect(pins(page)).toHaveCount(0);
  await waitForZoomSettle(page, cluster.locator('[data-pom-tip="true"]'));

  const clusterTip = cluster.locator('[data-pom-tip="true"]');
  const beforeDrag = await pinTipOf(clusterTip);
  const dragDx = 150;
  const dragDy = -60;
  const target = { x: beforeDrag.x + dragDx, y: beforeDrag.y + dragDy };

  await drag(
    page,
    { x: beforeDrag.x, y: beforeDrag.y - 34 },
    { x: target.x, y: target.y - 34 },
  );
  await page.waitForTimeout(250);

  await expect(cluster).toHaveCount(1);
  await expect(cluster.locator(".pom-cluster-badge")).toHaveText("2");
  const afterDrag = await pinTipOf(clusterTip);
  expect(Math.abs(afterDrag.x - target.x)).toBeLessThan(10);
  expect(Math.abs(afterDrag.y - target.y)).toBeLessThan(10);

  // Zoom back in the same number of steps -> both pins reappear separately with preserved relative spacing
  for (let i = 0; i < zoomOutSteps; i++) {
    await page.getByTestId("pom-zoom-in").click();
    await page.waitForTimeout(450);
  }
  await expect(pins(page)).toHaveCount(2);
  await expect(pinById(page, id0)).toHaveCount(1);
  await expect(pinById(page, id1)).toHaveCount(1);
  await waitForZoomSettle(page, pinById(page, id0));

  const tip0After = await pinTipOf(pinById(page, id0));
  const tip1After = await pinTipOf(pinById(page, id1));
  const afterDx = tip1After.x - tip0After.x;
  const afterDy = tip1After.y - tip0After.y;

  // Relative offset preserved (not collapsed onto a single coordinate!)
  expect(Math.abs(afterDx - initialDx)).toBeLessThan(16);
  expect(Math.abs(afterDy - initialDy)).toBeLessThan(16);

  // Both pins actually moved to the new region (not snapped back to original positions)
  const scale = Math.pow(2, zoomOutSteps);
  const movedMidX = (tip0After.x + tip1After.x) / 2;
  const origMidX = (tip0Initial.x + tip1Initial.x) / 2;
  expect(movedMidX - origMidX).toBeGreaterThan(dragDx * scale * 0.5);
  await assertAlive(page);
});

test("2-photo cluster click reliably selects all cluster photos after map pan, after pin drag, with nearby selected pin, and with trackpad micro-jitter", async ({
  page,
}) => {
  await setup(page);
  const id0 = await photoId(page, 0);
  const id1 = await photoId(page, 1);
  const id2 = await photoId(page, 2);

  // Place photos 0 & 1 as a 2-photo cluster and photo 2 as a nearby single pin
  const clusterSpot = { x: 540, y: 360 };
  const singleSpot = { x: 650, y: 360 };
  await drag(page, await center(thumb(page, 0)), clusterSpot);
  await drag(page, await center(thumb(page, 1)), clusterSpot);
  await drag(page, await center(thumb(page, 2)), singleSpot);

  const cluster = page.locator(".pom-cluster-shell");
  await expect(cluster).toHaveCount(1);
  await expect(cluster.locator(".pom-cluster-badge")).toHaveText("2");
  await expect(pinById(page, id2)).toHaveCount(1);
  await expect(cluster).toHaveAttribute("data-selected", "false");

  // 1) After panning the map while a nearby single pin is selected, clicking the cluster must select both photos
  await drag(page, { x: 380, y: 260 }, { x: 430, y: 290 });
  await page.waitForTimeout(100);
  await cluster.locator("[data-pom-cluster-front]").click();
  await expect(cluster).toHaveAttribute("data-selected", "true");
  await expect(page.getByTestId("pom-clear-selection")).toContainText("선택 2");
  await expect(page.locator(`[data-photo-id="${id0}"]`)).toHaveAttribute("data-selected", "true");
  await expect(page.locator(`[data-photo-id="${id1}"]`)).toHaveAttribute("data-selected", "true");
  await expect(page.locator(`[data-photo-id="${id2}"]`)).toHaveAttribute("data-selected", "false");

  // 2) Select the nearby single pin, then click the cluster badge with 3px trackpad micro-jitter
  await pinById(page, id2).click();
  await expect(page.getByTestId("pom-clear-selection")).toContainText("선택 1");
  await expect(cluster).toHaveAttribute("data-selected", "false");

  const badgeBox = await center(cluster.locator(".pom-cluster-badge"));
  await page.mouse.move(badgeBox.x, badgeBox.y);
  await page.mouse.down();
  await page.mouse.move(badgeBox.x + 3, badgeBox.y - 2);
  await page.mouse.up();

  await expect(cluster).toHaveAttribute("data-selected", "true");
  await expect(page.getByTestId("pom-clear-selection")).toContainText("선택 2");

  // 3) Drag the nearby single pin and immediately click the cluster back card
  const singleTip = await pinTipOf(pinById(page, id2));
  await drag(
    page,
    { x: singleTip.x, y: singleTip.y - 30 },
    { x: singleTip.x + 35, y: singleTip.y - 25 },
  );
  await expect(page.getByTestId("pom-clear-selection")).toContainText("선택 1");
  await expect(cluster).toHaveAttribute("data-selected", "false");

  const backBox = await center(cluster.locator("[data-pom-cluster-back]"));
  await page.mouse.move(backBox.x, backBox.y);
  await page.mouse.down();
  await page.mouse.move(backBox.x - 2, backBox.y + 2);
  await page.mouse.up();

  await expect(cluster).toHaveAttribute("data-selected", "true");
  await expect(page.getByTestId("pom-clear-selection")).toContainText("선택 2");

  // 4) Nearby-coordinate proximity cluster at higher zoom after map pan
  const clTip = await pinTipOf(cluster.locator('[data-pom-tip="true"]'));
  await drag(page, await center(thumb(page, 1)), { x: clTip.x + 18, y: clTip.y - 6 });
  await expect(cluster).toHaveCount(1);
  await expect(cluster.locator(".pom-cluster-badge")).toHaveText("2");

  await pinById(page, id2).click();
  await expect(cluster).toHaveAttribute("data-selected", "false");
  await drag(page, { x: 350, y: 250 }, { x: 390, y: 275 });
  await cluster.locator("[data-pom-cluster-front]").click();
  await expect(cluster).toHaveAttribute("data-selected", "true");
  await expect(page.getByTestId("pom-clear-selection")).toContainText("선택 2");
  await assertAlive(page);
});

test("Lightroom-style deselection works via Cmd/Ctrl+D, clear-selection chip, empty filmstrip tray click, and empty map click", async ({
  page,
}) => {
  await setup(page);
  const id0 = await photoId(page, 0);

  // Place photos 0 and 1 (leaving photo 2 unplaced)
  await drag(page, await center(thumb(page, 0)), { x: 480, y: 340 });
  await drag(page, await center(thumb(page, 1)), { x: 640, y: 340 });
  await expect(pins(page)).toHaveCount(2);

  // Select both placed photos -> "선택 2" chip visible
  await pinById(page, id0).click();
  await thumb(page, 1).click({ modifiers: [MOD] });
  const clearBtn = page.getByTestId("pom-clear-selection");
  await expect(clearBtn).toBeVisible();
  await expect(clearBtn).toContainText("선택 2");

  // 1) Cmd+D / Ctrl+D clears selection
  await page.keyboard.press(`${MOD}+d`);
  await expect(clearBtn).toHaveCount(0);
  await expect(page.locator('[data-testid="film-thumb"][data-selected="true"]')).toHaveCount(0);

  // 2) Clicking the "선택 N ×" chip in the filmstrip info bar clears selection
  await pinById(page, id0).click();
  await expect(clearBtn).toContainText("선택 1");
  await clearBtn.click();
  await expect(clearBtn).toHaveCount(0);
  await expect(page.locator('[data-testid="film-thumb"][data-selected="true"]')).toHaveCount(0);

  // 3) Clicking empty space inside [data-testid="pom-filmstrip-list"] clears selection
  await pinById(page, id0).click();
  await expect(clearBtn).toContainText("선택 1");
  const listBox = await page.getByTestId("pom-filmstrip-list").boundingBox();
  expect(listBox).not.toBeNull();
  await page.mouse.click(
    listBox!.x + listBox!.width - 24,
    listBox!.y + listBox!.height / 2,
  );
  await expect(clearBtn).toHaveCount(0);
  await expect(page.locator('[data-testid="film-thumb"][data-selected="true"]')).toHaveCount(0);

  // 4) Clicking empty map canvas when only placed photos are selected clears selection without moving pins
  await pinById(page, id0).click();
  await expect(clearBtn).toContainText("선택 1");
  const tipBefore = await pinTipOf(pinById(page, id0));
  await page.mouse.click(260, 240);
  await expect(clearBtn).toHaveCount(0);
  await expect(page.locator('[data-testid="film-thumb"][data-selected="true"]')).toHaveCount(0);
  const tipAfter = await pinTipOf(pinById(page, id0));
  expect(Math.abs(tipAfter.x - tipBefore.x)).toBeLessThan(3);
  expect(Math.abs(tipAfter.y - tipBefore.y)).toBeLessThan(3);

  // 5) Clicking empty map canvas when an unplaced photo is selected still places it
  await thumb(page, 2).click();
  await expect(clearBtn).toContainText("선택 1");
  await page.mouse.click(320, 280);
  await expect(pins(page)).toHaveCount(3);
  await assertAlive(page);
});
