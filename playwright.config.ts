import { defineConfig } from "@playwright/test";

// Browser tests of the path a real user takes: import a Letterboxd export, browse the
// cards, get recommendations. They run against a production build of the site.
export default defineConfig({
    testDir: "tests/e2e",
    timeout: 60_000,
    use: { baseURL: "http://localhost:4173/What2Watch/" },
    webServer: {
        command: "npm run build && npx vite preview --port 4173 --strictPort",
        url: "http://localhost:4173/What2Watch/",
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
    },
});
