import { expect, test, type Locator, type Page } from "@playwright/test";

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const TILE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function setup(page: Page) {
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

async function center(loc: Locator) {
  const b = await loc.boundingBox();
  if (!b) throw new Error("no bounding box");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function drag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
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

function pins(page: Page) {
  return page.locator(".leaflet-marker-icon:has([data-pom-pin])");
}

test("AddressSearch parses decimal, DMS, and map URL without calling Nominatim", async ({
  page,
}) => {
  let nominatimCalls = 0;
  await page.route("https://nominatim.openstreetmap.org/search*", (route) => {
    nominatimCalls += 1;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: "[]",
    });
  });

  await page.goto("/?map=leaflet");
  const input = page.getByRole("combobox", { name: "주소 검색" });
  const listbox = page.getByRole("listbox");

  await input.fill("37.5665, 126.9780");
  await expect(listbox).toBeVisible();
  await expect(listbox).toContainText("좌표로 이동: 37.56650, 126.97800");
  await input.press("Enter");
  await expect(listbox).toBeHidden();

  await input.fill(`37°33'59.4"N 126°58'40.8"E`);
  await expect(listbox).toBeVisible();
  await expect(listbox).toContainText("좌표로 이동: 37.56650, 126.97800");

  await input.fill("https://www.google.com/maps/@35.1796,129.0756,15z");
  await expect(listbox).toBeVisible();
  await expect(listbox).toContainText("좌표로 이동: 35.17960, 129.07560");

  await input.fill("https://maps.google.com/maps/place/test/@35,129,15z/data=!3d37.5!4d127.2");
  await expect(listbox).toContainText("37.50000, 127.20000");
  await input.fill("https://maps.google.com/?q=35.1%2C129.1");
  await expect(listbox).toContainText("35.10000, 129.10000");
  await input.fill("https://www.openstreetmap.org/?mlat=37.5&mlon=127.2#map=12/37/127");
  await expect(listbox).toContainText("37.50000, 127.20000");
  // Negative-zero degree DMS (Southern/Western hemisphere near equator/prime meridian)
  await input.fill(`-0° 30' 0", -78° 30' 0"`);
  await expect(listbox).toContainText("-0.50000, -78.50000");
  // Google Maps + encoded space / explicit plus sign and RFC 5870 geo: URI
  await input.fill("https://maps.google.com/?q=37.5665,+126.9780");
  await expect(listbox).toContainText("37.56650, 126.97800");
  await input.fill("geo:-34.60372,-58.38159");
  await expect(listbox).toContainText("-34.60372, -58.38159");

  await page.waitForTimeout(550);
  expect(nominatimCalls).toBe(0);
});

test("native paste event applies external coordinate to selected photo and Undo reverts", async ({
  page,
}) => {
  await setup(page);
  await thumb(page, 1).click();
  await expect(pins(page)).toHaveCount(0);

  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "37.5665, 126.9780");
    window.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true }));
  });

  await expect(pins(page)).toHaveCount(1);
  await expect(page.getByTestId("pom-toast")).toContainText("좌표 붙여넣기");

  await page.keyboard.press(`${MOD}+z`);
  await expect(pins(page)).toHaveCount(0);
});

test("filmstrip filters (전체/미배치/미저장) and filename filter work cleanly", async ({
  page,
}) => {
  await setup(page);
  await drag(page, await center(thumb(page, 0)), { x: 520, y: 360 });
  await expect(pins(page)).toHaveCount(1);

  await page.getByTestId("pom-filter-unplaced").click();
  await expect(page.getByTestId("pom-filter-unplaced")).toContainText("2");
  await expect(page.getByTestId("film-thumb")).toHaveCount(2);

  await page.getByTestId("pom-filter-unsaved").click();
  await expect(page.getByTestId("pom-filter-unsaved")).toContainText("1");
  await expect(page.getByTestId("film-thumb")).toHaveCount(1);

  await page.getByTestId("pom-filter-all").click();
  await expect(page.getByTestId("film-thumb")).toHaveCount(3);

  // Clicking single-photo GPS readout in filmstrip info bar copies coordinates
  await thumb(page, 0).click();
  await page.getByTestId("pom-filmstrip-gps").click();
  await expect(page.getByTestId("pom-toast")).toContainText("좌표 복사");

  const search = page.getByTestId("pom-filmstrip-search");
  await search.fill("demo-2");
  await expect(page.getByTestId("film-thumb")).toHaveCount(1);
  await search.press("Escape");
  await expect(page.getByTestId("film-thumb")).toHaveCount(3);
});

test("map pin context menu clears direction, reverts to disk, opens pinned QuickView, and removes from session", async ({
  page,
}) => {
  await setup(page);
  await drag(page, await center(thumb(page, 0)), { x: 540, y: 360 });
  await expect(pins(page)).toHaveCount(1);

  const pin = pins(page).first();
  const pb = await pin.boundingBox();
  expect(pb).not.toBeNull();
  const tip = { x: pb!.x + pb!.width / 2, y: pb!.y + pb!.height };

  await page.keyboard.down("Alt");
  await drag(page, { x: tip.x, y: tip.y - 30 }, { x: tip.x + 110, y: tip.y - 30 });
  await page.keyboard.up("Alt");
  await expect(page.locator(".pom-wedge")).toHaveCount(1);

  // Right-click map pin -> clear direction
  await pin.click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "촬영 방향 지우기" }).click();
  await expect(page.locator(".pom-wedge")).toHaveCount(0);
  await expect(pins(page)).toHaveCount(1);

  // Right-click filmstrip thumb -> revert to disk
  await thumb(page, 0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "원래 위치로 되돌리기" }).click();
  await expect(pins(page)).toHaveCount(0);

  // Right-click filmstrip thumb -> pinned QuickView, step prev/next, & Esc closes
  await thumb(page, 0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "크게 보기" }).click();
  const qv = page.getByRole("dialog", { name: "퀵뷰" });
  await expect(qv).toBeVisible();
  await expect(qv).toContainText("Esc로 닫기");
  await expect(qv).toContainText("1 / 3");
  await qv.getByRole("button", { name: "다음 사진" }).click();
  await expect(qv).toContainText("2 / 3");
  await expect(qv).toContainText("demo-2.jpg");
  await qv.getByRole("button", { name: "이전 사진" }).click();
  await expect(qv).toContainText("1 / 3");
  await page.keyboard.press("ControlOrMeta+d");
  await expect(qv).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(qv).toBeHidden();

  // Right-click filmstrip thumb -> remove from session
  await thumb(page, 0).click({ button: "right" });
  await page.getByRole("menuitem", { name: "목록에서 제외" }).click();
  await expect(page.getByTestId("film-thumb")).toHaveCount(2);
});

test("filmstrip virtualizes >60 photos and auto-scrolls to reveal offscreen pin on click", async ({
  page,
}) => {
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

  const photos = Array.from({ length: 100 }, (_, idx) => {
    const n = idx + 1;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="88"><rect fill="#2f9e9a" width="120" height="88"/><text x="60" y="52" text-anchor="middle" fill="white" font-size="22">${n}</text></svg>`;
    const gps =
      n === 1
        ? { lat: 37.56, lon: 126.97 }
        : n === 95
          ? { lat: 37.57, lon: 127.02 }
          : null;
    return {
      id: `mock-${n}`,
      path: `/mock/photo-${String(n).padStart(3, "0")}.jpg`,
      name: `photo-${String(n).padStart(3, "0")}.jpg`,
      format: "jpg",
      gps,
      direction: null,
      takenAt: `2025:05:10 10:${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`,
      takenOffset: "+09:00",
      thumbPath: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
      thumbError: null,
    };
  });

  await page.addInitScript((mockPhotos) => {
    let cbSeq = 1;
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main", windowLabel: "main" },
      },
      transformCallback() {
        return cbSeq++;
      },
      unregisterCallback() {},
      convertFileSrc(filePath: string) {
        return filePath;
      },
      async invoke(cmd: string) {
        if (cmd === "check_backend") {
          return { exiftool: true, exiftoolVersion: "12.76", version: "0.1.0" };
        }
        if (cmd === "prepare_samples") return "/mock/samples";
        if (cmd === "import_photos") return mockPhotos;
        if (cmd.startsWith("plugin:event|")) return 1;
        return null;
      },
    };
  }, photos);

  await page.goto("/?map=leaflet");
  await page.getByRole("button", { name: "샘플 불러오기" }).click();
  await expect(page.getByTestId("pom-filmstrip-dock")).toContainText("100장");

  // Virtualized DOM mounts far fewer than 100 items
  const mountedCount = await page.getByTestId("film-thumb").count();
  expect(mountedCount).toBeGreaterThan(5);
  expect(mountedCount).toBeLessThan(60);
  await expect(page.locator('[data-photo-id="mock-95"]')).toHaveCount(0);

  // Clicking map pin mock-95 scrolls the virtualized strip and mounts mock-95
  const pin95 = page.locator('.leaflet-marker-icon:has([data-pom-pin="mock-95"])');
  await expect(pin95).toHaveCount(1);
  await pin95.click();

  const thumb95 = page.locator('[data-photo-id="mock-95"]');
  await expect(thumb95).toHaveCount(1);
  await expect(thumb95).toHaveAttribute("data-selected", "true");
});

test("Lightroom right Metadata inspector edits GPS & direction and toggles via F8 / edge tab", async ({
  page,
}) => {
  await setup(page);

  const panel = page.getByTestId("pom-metadata-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("demo-1.jpg");

  // Direct GPS input places photo and draws a pin
  const gpsInput = page.getByTestId("pom-meta-gps");
  await gpsInput.fill("37.5665, 126.9780");
  await gpsInput.press("Enter");
  await expect(pins(page)).toHaveCount(1);
  await expect(gpsInput).toHaveValue("37.56650, 126.97800");

  // Direct direction input draws direction wedge and shows cardinal
  const dirInput = page.getByTestId("pom-meta-direction");
  await dirInput.fill("135");
  await dirInput.press("Enter");
  await expect(page.locator(".pom-wedge")).toHaveCount(1);
  await expect(panel).toContainText("SE");

  // Collapse via right-edge tab, reopen via F8 shortcut
  await page.getByTestId("pom-right-edge-tab").click();
  await expect(panel).toBeHidden();
  await page.keyboard.press("F8");
  await expect(panel).toBeVisible();

  // Multi-select highlights primary ("most selected") vs secondary silver matte
  await thumb(page, 1).click({ modifiers: [MOD] });
  await expect(panel).toContainText("2장 선택됨");
  await expect(thumb(page, 1)).toHaveAttribute("data-primary-selected", "true");
  await expect(thumb(page, 0)).toHaveAttribute("data-primary-selected", "false");
});
