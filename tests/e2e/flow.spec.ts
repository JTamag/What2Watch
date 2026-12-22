import { test, expect, Page } from "@playwright/test";

// The catalogue changes every night, so these tests only rely on films that will always
// be in it (The Godfather, TMDB id 238) and check counts with lower bounds.
const GODFATHER_ID = 238;

test.beforeEach(async ({ page }) => {
    // Posters are not needed and would make the tests slow and network-dependent.
    await page.route("https://image.tmdb.org/**", route => route.abort());
    page.on("dialog", dialog => dialog.accept());
});

async function openWatched(page: Page) {
    await page.click('button.nav-btn[data-section="watched"]');
    await expect(page.locator("#watched-grid .card").first()).toBeVisible();
}

function cardFor(page: Page, title: string, year: string) {
    return page.locator("#watched-grid .card")
        .filter({ has: page.locator(".card-title", { hasText: new RegExp(`^${title}$`) }) })
        .filter({ hasText: year });
}

async function savedData(page: Page) {
    return page.evaluate(() => JSON.parse(localStorage.getItem("what2watch_user_data") || "null"));
}

test("a new user imports a Letterboxd ratings export", async ({ page }) => {
    await page.goto("./");
    await expect(page.locator("#popular-grid .card").first()).toBeVisible();

    await page.click("#settings-btn");
    await page.setInputFiles("#import-input", "tests/fixtures/ratings.csv");

    // The counters update while Settings is still open.
    await expect(page.locator("#watched-count")).not.toHaveText("Watched: 0 films");
    const watchedCount = Number((await page.locator("#watched-count").innerText()).match(/\d+/)![0]);
    expect(watchedCount).toBeGreaterThan(200);

    const data = await savedData(page);
    expect(Object.keys(data.ratings).length).toBeGreaterThan(200);
    expect(data.ratings[GODFATHER_ID]).toBe(5);

    // Every imported film was rated, so every card on the first Watched page shows a
    // "You" badge next to the TMDB score (the grid is paginated, so check what is shown).
    await page.click("#settings-close");
    await openWatched(page);
    const shown = await page.locator("#watched-grid .card").count();
    await expect(page.locator("#watched-grid .card-user-rating")).toHaveCount(shown);
    await expect(page.locator("#watched-grid .card-user-rating").first()).toHaveText(/^You ★ \d(\.5)?$/);
    await expect(page.locator("#watched-grid .card-rating:not(.card-rating--none)").first()).toHaveText(/^★ \d\.\d$/);

    await page.click("#recommend-btn");
    await expect(page.locator("#recommendations-grid .card").nth(9)).toBeVisible();
});

test("films saved before the catalogue gained new fields are refreshed", async ({ page }) => {
    // A copy saved the old way: no vote count, director or cast.
    const oldCopy = {
        id: GODFATHER_ID, title: "The Godfather", release_year: "1972", rating: 8.7,
        genres: ["Drama", "Crime"], poster: "", popularity: 1,
    };
    await page.addInitScript(saved => {
        localStorage.setItem("what2watch_user_data", saved);
    }, JSON.stringify({ version: 1, watchlist: [], watched: [oldCopy], ratings: { [GODFATHER_ID]: 5 } }));

    await page.goto("./");
    await expect(page.locator("#popular-grid .card").first()).toBeVisible();
    await openWatched(page);

    const godfather = cardFor(page, "The Godfather", "1972");
    await expect(godfather.locator(".card-rating")).toHaveText(/^★ \d\.\d$/);
    await expect(godfather.locator(".card-user-rating")).toHaveText("You ★ 5");

    const saved = (await savedData(page)).watched.find((movie: { id: number }) => movie.id === GODFATHER_ID);
    expect(saved.vote_count).toBeGreaterThan(0);
    expect(saved.director).toBeTruthy();
});

test("a film pop-up shows where to watch, and Settings credits TMDB and JustWatch", async ({ page }) => {
    await page.goto("./");
    await page.locator("#popular-grid .card .card-title").first().click();
    await expect(page.locator("#modal-body .modal-watch-title")).toHaveText("Where to watch in Portugal");
    await expect(page.locator("#modal-body .modal-watch-credit")).toHaveText("Streaming data by JustWatch");

    await page.click("#modal-close");
    await page.click("#settings-btn");
    const credits = page.locator(".setting-credits");
    await expect(credits).toContainText("This product uses the TMDB API but is not endorsed or certified by TMDB.");
    await expect(credits).toContainText("JustWatch");
    await expect(credits.locator('img[alt="TMDB"]')).toBeVisible();
});

test("recommendations leave out the watchlist until the switch ranks it instead", async ({ page }) => {
    await page.goto("./");
    await expect(page.locator("#popular-grid .card").first()).toBeVisible();
    await page.click("#settings-btn");
    await page.setInputFiles("#import-input", "tests/fixtures/ratings.csv");
    await expect(page.locator("#watched-count")).not.toHaveText("Watched: 0 films");
    await page.setInputFiles("#import-input", "tests/fixtures/watchlist.csv");
    await expect(page.locator("#watchlist-count")).not.toHaveText("Watchlist: 0 films");
    await page.click("#settings-close");

    const title = page.locator("#recommendations-section .section-title");
    const cards = page.locator("#recommendations-grid .card");
    await page.click("#recommend-btn");
    await expect(title).toHaveText("Recommended for You");
    await expect(cards.nth(35)).toBeVisible();
    await expect(cards.locator(".watchlist-btn.active")).toHaveCount(0);

    await page.locator("label.switch").click();
    await expect(page.locator("#watchlist-switch")).toBeChecked();
    await expect(title).toHaveText("Your Watchlist, Ranked for You");
    await expect(cards.nth(35)).toBeVisible();
    await expect(cards.locator(".watchlist-btn:not(.active)")).toHaveCount(0);

    await page.locator("label.switch").click();
    await expect(title).toHaveText("Recommended for You");
    await expect(cards.locator(".watchlist-btn.active")).toHaveCount(0);
});

test.describe("on a phone", () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test("the page fits the screen and every control can be reached", async ({ page }) => {
        await page.goto("./");
        await expect(page.locator("#popular-grid .card").first()).toBeVisible();

        // A phone widens the page to fit anything that sticks out, so both stay at 390 only if nothing does.
        expect(await page.evaluate(() => [window.innerWidth, document.documentElement.scrollWidth])).toEqual([390, 390]);
        const controls = ["#settings-btn", "#search-input", "#recommend-btn", "#surprise-btn"].map(selector => page.locator(selector));
        controls.push(...await page.locator(".nav-btn").all());
        for (const control of controls) {
            await expect(control).toBeInViewport({ ratio: 1 });
        }

        // The film pop-up opens above the sticky header, so its close button can be tapped.
        await page.locator("#popular-grid .card .card-title").first().tap();
        await page.locator("#modal-close").tap({ timeout: 5_000 });
        await expect(page.locator("#modal-overlay")).toBeHidden();
    });
});
