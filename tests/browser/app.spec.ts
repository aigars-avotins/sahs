import { readFile, writeFile } from "node:fs/promises";
import { test, expect, type Page } from "@playwright/test";

// The page clips horizontal overflow, so scrollWidth alone cannot see content pushed off-screen.
async function expectNoWideElements(page: Page) {
  const wide = await page.evaluate(() =>
    [...document.querySelectorAll("main *")]
      .filter((element) => element.getBoundingClientRect().right > window.innerWidth + 1)
      .slice(0, 3)
      .map((element) => `${element.tagName}.${String(element.className).slice(0, 40)}`),
  );
  expect(wide).toEqual([]);
}
for (const width of [375, 768, 1440]) {
  for (const dark of [false, true]) {
    test(`${width}px ${dark ? "dark" : "light"}: key information, filters, inline details and no overflow`, async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => {
        errors.push(error.message);
        console.log("PAGE ERROR", error.message);
      });
      await page.setViewportSize({ width, height: 1000 });
      await page.addInitScript((value) => {
        localStorage.setItem("valters-theme", value ? "dark" : "light");
      }, dark);
      await page.route("**/*chess-results.com/**", (route) => route.abort());
      await page.goto("/");
      await expect(page.locator("[data-hydrated=true]")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Valters Avotiņš", exact: true })).toBeVisible();
      await expect(page.getByText("Nākamā partija")).toBeVisible();
      await expect(page.getByText("Sākums", { exact: true })).toBeVisible();
      await expect(page.getByText("12:30", { exact: true })).toBeVisible();
      await expect(page.getByRole("main").getByText("pret Roberts Aleksandrs Kalniņš")).toBeVisible();
      await expect(page.getByRole("button", { name: "Atjaunot", exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await expectNoWideElements(page);
      await page.screenshot({ path: `screenshots/${width}-${dark ? "dark" : "light"}.png`, fullPage: true });
      // The tournament going on now has its own tab, with the next round marked in its game list.
      await page.getByRole("button", { name: "Tuvākie", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Notiekošais turnīrs" })).toBeVisible();
      await expect(page.getByRole("heading", { name: /^Rīgas turnīrs/ })).toBeVisible();
      await expect(page.getByText("Nākamā", { exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await expectNoWideElements(page);
      await page.getByRole("button", { name: "Pretinieki", exact: true }).click();
      await expect(page.getByRole("button", { name: "Pretinieki", exact: true })).toHaveAttribute("aria-current", "page");
      if (width < 768) {
        // While typing, the phone's bottom bar steps aside from the keyboard and comes back after.
        const nav = page.getByRole("navigation", { name: "Sadaļas" });
        await page.getByRole("textbox", { name: "Meklēt pretinieku vai klubu" }).focus();
        await expect(nav).toBeHidden();
        await page.getByRole("textbox", { name: "Meklēt pretinieku vai klubu" }).blur();
        await expect(nav).toBeVisible();
      }
      await page.getByRole("button", { name: /Bērziņš, Jānis/ }).click();
      await expect(page.getByRole("heading", { name: "Bērziņš, Jānis" })).toBeVisible();
      await page.getByRole("button", { name: "Statistika", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Pēc krāsas" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Visas partijas" })).toBeVisible();
      await page.getByRole("button", { name: /1\. kārta pret Bērziņš, Jānis/ }).click();
      await expect(page.getByText(/1\. kārta: baltie pret Bērziņš, Jānis — uzvara/)).toBeVisible();
      // One year and one pace in the data: filters without a choice are not shown.
      await expect(page.getByRole("button", { name: "2026", exact: true })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Turnīri", exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await expectNoWideElements(page);
      await page.screenshot({ path: `screenshots/${width}-${dark ? "dark" : "light"}-stats.png`, fullPage: true });
      // Sections are in the address: a reload stays, Back returns to the previous section.
      await expect(page).toHaveURL(/#statistika$/);
      await page.reload();
      await expect(page.getByRole("button", { name: "Statistika", exact: true })).toHaveAttribute("aria-current", "page");
      await page.goBack();
      await expect(page.getByRole("button", { name: "Pretinieki", exact: true })).toHaveAttribute("aria-current", "page");
      expect(errors).toEqual([]);
    });
  }
}
test("manifest and all icons resolve locally", async ({ request }) => {
  const manifest = await request.get("/manifest.webmanifest");
  expect(manifest.status()).toBe(200);
  const data = await manifest.json();
  for (const icon of data.icons) expect((await request.get(icon.src)).status()).toBe(200);
  expect((await request.get("/apple-touch-icon.png")).status()).toBe(200);
});
test("unknown address shows a Latvian not-found page", async ({ page }) => {
  await page.goto("/nav-tadas-lapas");
  await expect(page.getByRole("heading", { name: "Lapa nav atrasta" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Uz sākumu" })).toBeVisible();
});
test("quiet day: hero sentence, official best place, panels in order, rules folded", async ({ page }) => {
  // The dev server reads this file on every request (tests/seed-visual.ts writes it at start).
  const file = ".cache/visual/source-v2.json";
  const original = await readFile(file, "utf8");
  const state = JSON.parse(original);
  const tournament = state.snapshot.dossier.tournaments[0];
  // Finished, with a shared 27.–32. place whose official place is 29.
  Object.assign(tournament, { nextGame: null, awaitingPairing: false, schedule: [], rank: 29, placing: { ...tournament.placing, from: 27, to: 32, tied: 6, field: null } });
  state.nextAllowedAt = Date.now() + 24 * 60 * 60_000;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await writeFile(file, JSON.stringify(state));
    await page.setViewportSize({ width: 375, height: 900 });
    await page.goto("/");
    await expect(page.locator("[data-hydrated=true]")).toBeVisible();
    const hero = page.locator("section[aria-labelledby=hero-title]");
    await expect(hero.getByRole("heading", { name: "Valters ceļā uz II klasi" })).toBeVisible();
    // One short line: the points in the next tournament, or the rule when it cannot give the class.
    await expect(hero).toContainText(/vai 1\. vieta\.|vai jāuzvar\./);
    // The official place (Rk.), not the best end of the shared 27.–32. On a phone the season is one line.
    await expect(page.locator("section[aria-labelledby=panel-season]")).toContainText(/labākā vieta 29\./);
    await expect(page.getByText("Nākamā partija")).toHaveCount(0);
    // On a phone the main panel (the goal) comes before the calendar and the season.
    const goal = await hero.boundingBox();
    const calendar = await page.getByRole("heading", { name: "Kalendārs" }).boundingBox();
    const season = await page.getByRole("heading", { name: "Sezona" }).boundingBox();
    expect(goal && calendar && season && goal.y < calendar.y && calendar.y < season.y, "main panel, then calendar, then season").toBe(true);
    // The next tournament sits in the main panel, above the calendar.
    const next = await page.getByText("Nākamais turnīrs", { exact: true }).boundingBox();
    expect(next && calendar && goal && next.y > goal.y && next.y < calendar.y, "next tournament before the calendar").toBe(true);
    await expect(page.getByRole("heading", { name: /^Rīgas turnīrs/ })).toHaveCount(0);
    // The class and FIDE cards are one line each here; the full cards are on Statistika.
    await expect(page.getByRole("heading", { name: "Ceļš uz nākamo sporta klasi" })).toHaveCount(0);
    // On a phone the month list comes first and the grid opens on request.
    const toggle = page.getByRole("button", { name: "Rādīt mēneša kalendāru" });
    if (await toggle.count()) {
      await expect(page.locator("table")).toBeHidden();
      await toggle.click();
      await expect(page.locator("table")).toBeVisible();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expectNoWideElements(page);
    await page.screenshot({ path: "screenshots/375-quiet.png", fullPage: true });
    await page.getByRole("button", { name: "Tuvākie", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Tuvākie turnīri" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Pēdējais turnīrs" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Rīgas turnīrs/ }).first()).toBeVisible();
    await expectNoWideElements(page);
    await page.getByRole("button", { name: "Statistika", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Pa kārtām" })).toBeVisible();
    const how = page.locator("details", { has: page.getByText("Kā tas rēķināts", { exact: true }) });
    expect(await how.count()).toBeGreaterThan(0);
    for (const details of await how.all()) await expect(details).not.toHaveAttribute("open", /.*/);
    await how.first().locator("summary").click();
    await expect(how.first()).toContainText("normu noapaļo līdz pusei punkta");
    await page.getByRole("button", { name: /^1\. kārta: / }).focus();
    await expect(page.getByText(/^1\. kārta: .+ no \d+ \(\d+%\)/)).toBeVisible();
    await expectNoWideElements(page);
    expect(errors).toEqual([]);
  } finally {
    await writeFile(file, original);
  }
});
