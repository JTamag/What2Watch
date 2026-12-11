# What2Watch

A client-side movie discovery, recommendation, and tracking web application built with TypeScript and Vite, powered by a daily-updated movie dataset from [The Movie Database (TMDB)](https://www.themoviedb.org/).

**[Live Demo](https://jtamag.github.io/What2Watch/)** · **[Source Code](https://github.com/JTamag/What2Watch)**

[![What2Watch home page showing the Popular Now grid with watchlist and watched controls](docs/screenshot.jpg)](https://jtamag.github.io/What2Watch/)

## Features

### Movie Discovery & Browsing

- **Popular Films:** Browse a regularly updated catalogue of popular movies.
- **Top Rated:** Explore highly rated films ranked by TMDB score, with a minimum vote-count threshold.
- **Movie Cards:** View posters, release years, ratings, genres, and quick-action buttons.
- **Movie Details:** Open a detailed modal with movie metadata, overviews, and ratings, with support for Escape-key and backdrop-click dismissal.

### Personalised Recommendation Engine

Generates personalised recommendations using your watchlist and watched history.

- **Genre Affinity (40%):** Analyses your genre preferences using rating-derived weights from watched titles and a 2.5 weight for watchlist titles.
- **TMDB Rating (20%):** Uses Bayesian shrinkage with TMDB vote counts so films with few votes do not dominate.
- **Release-Era Proximity (15%):** Uses exponential decay to account for how closely a film's release year matches your preferred era.
- **Top-Rated Bonus (5%):** Gives an additional boost to films included in the top-rated catalogue.
- **Diversity (20%):** Applies genre-based maximal marginal relevance re-ranking.
- **Smart Filtering:** Excludes films you have already watched.
- **Taste Breakdown:** Highlights your leading genre preferences and matching tags on recommendation cards.
- **Personalised Feed:** Shows up to 108 ranked recommendations, 36 per page.

## Recommendation Algorithm

**V1**

- Original recommendation scoring.
- Basic genre and catalogue-rating ranking.

**V2**

- User-rating-derived genre preferences and release-era preference.
- Bayesian-adjusted TMDB ratings using vote counts.
- Configurable scoring weights.
- MMR-style genre diversity re-ranking.
- Explanations generated from the signals that affected each selected movie.

Each recommendation card shows up to three reasons, drawn from four signals: matching genres, a strong adjusted TMDB rating, diversity relative to earlier selections, and watchlist membership.

### Evaluation Methodology

The evaluation (`npm run eval`) uses a Letterboxd ratings and watchlist export (`tests/fixtures/`) and a frozen copy of the catalogue: `tests/fixtures/catalog-2026-11-13.json` is `public/data/movies.json` from 13 Nov 2026 (commit `ef61f9e`, 1,434 films). Freezing the catalogue keeps the results reproducible and stops the nightly data refresh from changing them.

**50-seed evaluation** (primary comparison), repeated for seeds 1 to 50:

1. Take the films rated 4.0 stars or higher as positive targets.
2. Hide a random 20% of them as the test set.
3. Remove the hidden films from watched films, ratings and the watchlist before building the profile, so nothing leaks.
4. Rank the catalogue and measure `Hit Rate@50` (share of hidden films in the top 50), `Recall@100` and `NDCG@50`.
5. Compare against a random ranking and a most-popular ranking that exclude the same watched and watchlist films.

**Weight tuning** (fixed split):

1. Hide 20% of the positive targets (34 films) with a fixed seed.
2. Score six V2 weight configurations on an 80% tuning slice (27 films).
3. Evaluate the best configuration and the defaults once on the remaining held-out slice (7 films).

### Recommendation Engine Benchmarks

Mean ± standard deviation over 50 seeds, frozen 1,434-film catalogue:

| Ranking | Taste Weighting | TMDB Scoring | Diversity | Hit Rate@50 | Recall@100 | NDCG@50 |
|---|---|---|---|:---:|:---:|:---:|
| Random | — | — | — | 5.0% ± 3.8% | 9.4% ± 4.5% | 4.6% ± 3.9% |
| Most popular | — | — | — | 4.4% ± 3.6% | 13.8% ± 5.5% | 7.1% ± 5.9% |
| **V1** | Flat weights (2.5 watchlist / 1.5 watched) | Raw score / 10 | None | **11.2% ± 4.7%** | 19.4% ± 5.7% | 9.2% ± 4.4% |
| **V2** | Rating-derived weights | Bayesian shrinkage with vote count | MMR re-ranking | **17.2% ± 5.5%** | 27.6% ± 6.3% | 22.1% ± 7.6% |

**Weight tuning:** Config B (genre 0.35, TMDB 0.25, era 0.15, top-rated 0.05, diversity 0.20) scored highest on the tuning slice (33.3%, tied with Config C, against 29.6% for the defaults). On the held-out slice, Config B and the defaults both scored 14.3% (1 of 7 films), so the tuning gain did not carry over and the production defaults were kept. With only 7 held-out films this split cannot separate configurations reliably.

**Current catalogue:** `npm run eval:live` runs the same 50-seed evaluation on the live catalogue as a report only, without pass/fail checks. On 10 Dec 2026 (3,515 films), Hit Rate@50 fell to 4.2% for V1 and 6.2% for V2, and V2 trailed the most-popular baseline (10.3%). The live catalogue is about 2.5 times larger and changes daily, so these figures move. Improving V2 on the full catalogue is the next step.

### Surprise Me!

- Picks a random film and opens its details.
- Prioritises your watchlist, falling back to popular films when your watchlist is empty.

### Watchlist & Watched History

- **Watchlist:** Save films to watch later while preventing duplicate entries.
- **Watched History:** Track films you've seen; marking a film as watched automatically removes it from your watchlist.
- **Persistent Storage:** Saves your lists in browser `localStorage`, retaining them across sessions on the same browser.
- **Empty States:** Provides contextual guidance when your lists are empty.

### Search & Filtering

- Search by movie title and genre keywords, with a 300 ms debounce.
- Display matching results and result counts dynamically.
- Preserve the previous browsing state when leaving search results.

### Data Portability & Letterboxd Import

- **JSON Export / Import:** Back up and restore personal data using `what2watch_personal_data.json`, with deduplication and merge logic.
- **Letterboxd CSV Import:** Import supported Letterboxd exports, including watchlist, watched history, and ratings files.
  - Detects the target list based on the imported filename.
  - Matches titles and release years against the local movie catalogue using title normalisation.
  - Reports processed, matched, and unmatched entries.
- **Settings:** View film counters and manage import and export operations in one place.

### Automated Movie Dataset Pipeline

- **Python Scraper:** Builds the catalogue from TMDB's popular and top-rated lists (25 pages each), genre discovery sorted by vote count (12 pages per genre) and by popularity (8 pages per genre), a popularity-sorted long tail (30 pages), and the highest-rated films of each decade since 1930 (3 pages per decade).
- **Catalogue Quality:** Requires at least 1,000 votes for top-rated results, 250 for genre discovery and 100 for the long-tail and decade pools. Skips movies without posters, deduplicates by TMDB ID, caps the catalogue at 5,000 movies, and fails instead of publishing fewer than 3,000.
- **Metadata Enrichment:** Adds director, top five cast members, keywords and original language from TMDB's movie details. Details are cached by TMDB ID between runs, and each run fetches at most 500 uncached movies.
- **Reliable Updates:** Reuses HTTP connections, retries rate-limit and server errors with backoff, validates every record, keeps the existing dataset if the new result is less than half its size, and writes updates atomically.
- **Stable Output:** Sorts records by TMDB ID and leaves `public/data/movies.json` untouched when the generated content has not changed.
- **GitHub Actions:** Refreshes `public/data/movies.json` daily at 06:00 UTC (manual runs are also supported), then triggers the deploy workflow, which typechecks, runs the tests, builds the site and publishes it to GitHub Pages.

## Data Flow

```text
                    TMDB API
                        |
                        v
                 Python Scraper
                        |
                        v
            public/data/movies.json
                        |
                        v
              Frontend (TypeScript / Vite)
                        |
             +----------+-----------+
             |          |           |
             v          v           v
          Browsing    Search   Recommendations
                                    ^
                                    |
                              localStorage
                              /          \
                         Watchlist      Watched

                 JSON / Letterboxd
                   Import & Export

          Scheduled updates via GitHub Actions
```

## Tech Stack

| Component | Technologies |
|---|---|
| Frontend | TypeScript (Strict), Vite, HTML5, CSS3 |
| Validation | Zod |
| Testing | Vitest |
| Styling | CSS Variables, Flexbox, CSS Grid |
| Data & Ingestion | Python 3, Requests, TMDB API |
| Automation & CI/CD | GitHub Actions (Daily Scraper + Automated Build & Deploy) |
| Client-Side Storage | Browser `localStorage` |
| Data Formats | JSON, CSV |
| Hosting | GitHub Pages (via GitHub Actions) |
| Typography | Bebas Neue, DM Sans |

## Local Development

### Prerequisites

- Node.js 22.12+ and npm
- Python 3 (only needed if running the data scraper manually)
- A TMDB API key (only needed if running the data scraper manually)

### 1. Clone the repository

```bash
git clone https://github.com/JTamag/What2Watch.git
cd What2Watch
```

### 2. Install dependencies

```bash
npm install
```

### 3. Run the development server

```bash
npm run dev
```

Open the printed URL (e.g. [http://localhost:5173/What2Watch/](http://localhost:5173/What2Watch/)) in your browser.

### 4. Running tests, typechecking & building

```bash
# Run unit tests with Vitest
npm test

# Print the recommender evaluation on the frozen catalogue
npm run eval

# Same evaluation on the current catalogue (report only)
npm run eval:live

# Run strict TypeScript typecheck
npm run typecheck

# Build for production (outputs to dist/)
npm run build

# Preview production build locally
npm run preview
```

### 5. Run the scraper (optional)

Install the scraper dependency:

```bash
python -m pip install requests
```

Run the scraper from the repository root and set your TMDB API key as an environment variable. The script fetches the popular and top-rated lists first, then expands the catalogue with genre discovery results, and writes the final dataset to `public/data/movies.json`.

**Linux / macOS**

```bash
export TMDB_API_KEY="your_api_key_here"
python scraper/scraper.py
```

**Windows PowerShell**

```powershell
$env:TMDB_API_KEY = "your_api_key_here"
python scraper/scraper.py
```

The scraper skips movies without poster artwork, stops if the catalogue has fewer than 3,000 movies, and keeps the existing `public/data/movies.json` if a run produces fewer than half as many records as the current dataset. Do not commit API credentials to the repository.

## Credits & Attribution

Movie metadata and ratings are provided by [The Movie Database (TMDB)](https://www.themoviedb.org/).

This product uses the TMDB API but is not endorsed or certified by TMDB.

See the [TMDB API documentation](https://developer.themoviedb.org/docs) for more information about the data source.