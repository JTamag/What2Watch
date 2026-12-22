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
- **Phone Layout:** On narrow screens the header splits into two rows, posters show two to a row and the film pop-up stacks, so the whole page fits the screen.
- **Where to Watch in Portugal:** The film pop-up shows which services stream, rent or sell the film in Portugal, with a link to all options (availability data by JustWatch, through TMDB).

### Personalised Recommendation Engine

Generates personalised recommendations using your ratings, watched history and watchlist. Each film's score is a weighted sum of the signals below (default weights in brackets); diversity is then applied while choosing the final order.

- **Genre Affinity (0.40):** Analyses your genre preferences using rating-derived weights from watched titles and a 2.5 weight for watchlist titles. A watched film you have not rated counts as a mild like (1.0, the same as a 3-star rating).
- **Director & Cast (0.20):** Favours directors and top-five cast members from films you liked (rated highly, watched without a rating, or saved to your watchlist), and penalises those from films you disliked; rarer names count for more.
- **TMDB Rating (0.20):** Uses Bayesian shrinkage with TMDB vote counts so films with few votes do not dominate.
- **Release-Era Proximity (0.15):** Uses exponential decay to account for how closely a film's release year matches your preferred era.
- **Top-Rated Bonus (0.05):** Gives an additional boost to films included in the top-rated catalogue.
- **Popularity Prior (0.80):** Favours widely seen films, scaled by the logarithm of their TMDB vote count.
- **Diversity (0.20):** Applies genre-based maximal marginal relevance re-ranking.
- **Smart Filtering:** Excludes films you have already watched or saved to your watchlist, the same films the evaluation below leaves out.
- **Taste Breakdown:** Highlights your leading genre preferences and matching tags on recommendation cards.
- **Personalised Feed:** Shows up to 108 ranked recommendations, 36 per page.
- **Watchlist Switch:** Shows your whole watchlist instead, ranked by how well each film fits you. The taste profile then comes from your watched films and ratings only, so a saved film does not count towards its own score.

## Recommendation Algorithm

**V1**

- Original recommendation scoring.
- Basic genre and catalogue-rating ranking.

**V2**

- User-rating-derived genre preferences and release-era preference.
- Bayesian-adjusted TMDB ratings using vote counts.
- Popularity prior from TMDB vote counts.
- Director and cast matching, weighted by how rare each name is in the catalogue.
- Configurable scoring weights.
- MMR-style genre diversity re-ranking.
- Explanations generated from the signals that affected each selected movie.

Each recommendation card shows up to three reasons, drawn from three signals: matching genres, a strong adjusted TMDB rating, and diversity relative to earlier selections.

### Evaluation Methodology

The evaluation uses a Letterboxd ratings and watchlist export (`tests/fixtures/`) and a frozen copy of the catalogue: `tests/fixtures/catalog-2026-12-17.json` is `public/data/movies.json` from 17 Dec 2026 (commit `054028b`, 3,538 films), the first snapshot with directors, cast and keywords. Freezing the catalogue keeps the results reproducible and stops the nightly data refresh from changing them. The earlier snapshot, `catalog-2026-11-13.json` (1,434 films, no metadata), is kept for the results published before.

Films rated 4.0 stars or higher (219 in this catalogue) are the positive targets. They are split once into two groups:

- **Final test set** (33 films): chosen by a seeded hash of each film's TMDB ID, so a film never changes group when the catalogue or the ratings export changes. These films never enter a profile, and they are scored once per finished change (`npm run eval:final`), never to choose between settings.
- **Development set** (186 films): used for cross-validation and all tuning.

**Cross-validation**, repeated for seeds 1 to 50:

1. Hide a random 20% of the development films (37) as the test set.
2. Build the profile from the remaining ratings and the watchlist. The hidden films and the final test set are removed from watched films, ratings and the watchlist, so nothing leaks, and final-set films are also left out of the catalogue.
3. Rank the catalogue and measure `Hit Rate@50` (share of hidden films in the top 50), `Recall@100` and `NDCG@50`.
4. Compare against a random ranking, a most-popular ranking (TMDB's `popularity`, a trending score) and a most-voted ranking (TMDB vote count), all excluding the same watched and watchlist films.
5. Check popularity bias: the median vote count of each ranking's top 50, and Hit Rate@50 on the less-voted half of the liked films (fewer than 10,935 votes).

`npm test`, which also runs on every deploy, checks that nothing leaks and that V2 beats both popularity baselines on Hit Rate@50 and NDCG@50. `npm run eval` adds the tuning tables.

### Recommendation Engine Benchmarks

Cross-validation, mean ± standard deviation over 50 seeds, frozen 3,538-film catalogue:

| Ranking | Taste Weighting | TMDB Scoring | Diversity | Hit Rate@50 | Recall@100 | NDCG@50 |
|---|---|---|---|:---:|:---:|:---:|
| Random | — | — | — | 1.6% ± 2.1% | 2.8% ± 2.6% | 1.3% ± 1.8% |
| Most popular (TMDB popularity) | — | — | — | 11.1% ± 3.4% | 21.9% ± 5.5% | 9.1% ± 3.1% |
| Most voted (vote count) | — | — | — | 25.0% ± 5.8% | 40.7% ± 6.5% | 23.8% ± 5.9% |
| **V1** | Flat weights (2.5 watchlist / 1.5 watched) | Raw score / 10 | None | **3.6% ± 2.4%** | 8.3% ± 3.7% | 3.2% ± 2.4% |
| **V2** | Rating-derived weights, director and cast | Bayesian shrinkage and vote-count prior | MMR re-ranking | **29.1% ± 5.4%** | 39.2% ± 6.2% | 37.4% ± 6.4% |

**Popularity bias.** The liked films have a median of 10,935 TMDB votes:

| Ranking | Median votes in top 50 | Hit Rate@50, less-voted half |
|---|:---:|:---:|
| Most popular (TMDB popularity) | 254 | 5.5% |
| Most voted (vote count) | 21,212 | 0.0% |
| V1 | 2,546 | 1.6% |
| V2 | 9,436 | 14.7% |

**V2 changes (Dec 2026)**, cross-validation on the same catalogue:

| V2 version | Hit Rate@50 | NDCG@50 |
|---|:---:|:---:|
| Before the changes | 4.9% ± 3.1% | 4.6% ± 3.0% |
| + popularity prior (weight 0.80) | 26.3% ± 5.8% | 30.9% ± 6.1% |
| + director and cast (weight 0.20) | 29.1% ± 5.4% | 37.4% ± 6.4% |

- **Popularity prior:** larger weights keep raising Hit Rate@50, so the weight is the largest whose top 50 is no more mainstream than the liked films (median votes no higher than theirs).
- **Director and cast:** 0.20 scored best of the weights from 0.1 to 1.0. Adding keywords, alone or together with original language, lowered every score, because a film's ~20 keywords drown out its director and cast, so both are off by default.
- **Final test set** (33 films, scored once): V2 reached 36.4% Hit Rate@50 and 35.3% NDCG@50, against 30.3% and 25.3% for the most-voted ranking. Director and cast did not change V2's Hit Rate@50 on this set (12 of 33 films either way); at about 3 points per film, it is too small to confirm a gain of this size.

**Limitations:** all results come from one person's ratings. The hidden films are films that person chose to watch, which tend to be widely seen, so part of the popularity prior's gain comes from how the evaluation works; the less-voted column keeps this visible.

**Current catalogue:** `npm run eval:live` runs the same evaluation on the live catalogue as a report only, without pass/fail checks. On 17 Dec 2026 the live catalogue was identical to the frozen snapshot, so the figures matched; they will drift as the catalogue changes daily.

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

- **Python Scraper:** Builds the catalogue from TMDB's popular and top-rated lists (25 pages each), the 5,000 most-voted films overall (250 pages), genre discovery sorted by vote count (12 pages per genre) and by popularity (8 pages per genre), a popularity-sorted long tail (30 pages), and the highest-rated films of each decade since 1930 (3 pages per decade).
- **Catalogue Quality:** Requires at least 1,000 votes for top-rated results, 250 for genre discovery and 100 for the long-tail and decade pools. Skips movies without posters, deduplicates by TMDB ID, caps the catalogue at 8,000 movies, and fails instead of publishing fewer than 3,000.
- **Metadata Enrichment:** Adds director, top five cast members and original language from TMDB's movie details. Keywords are fetched and cached too, but left out of `movies.json` because the site does not use them. Details are cached by TMDB ID between runs (the cache is kept even when a run fails), and each run fetches up to 8,000 uncached movies, so an empty cache refills in one run (about 8 minutes for 3,500 films).
- **Where to Watch:** Records each film's streaming, rental and purchase options in Portugal from TMDB's watch providers (data by JustWatch). Each film is re-checked once a week, so the first run fetches every film and later runs about a seventh of the catalogue; a failed request keeps the previous answer. Films store provider IDs, and `public/data/providers.json` holds the names and logos of the services in use.
- **Reliable Updates:** Reuses HTTP connections, retries rate-limit and server errors with backoff, validates every record, fails if fewer than 90% of movies have a director, keeps the existing dataset if the new result is less than half its size, and writes updates atomically.
- **Stable Output:** Sorts records by TMDB ID and leaves `public/data/movies.json` untouched when the generated content has not changed.
- **GitHub Actions:** Runs the scraper tests, then refreshes `public/data/movies.json` daily at 06:00 UTC (manual runs are also supported), then triggers the deploy workflow, which typechecks, runs the unit and browser tests, builds the site and publishes it to GitHub Pages.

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
| Testing | Vitest, Python unittest |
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

# Browser tests of the real user path (import, cards, recommendations, phone layout); first run: npx playwright install chromium
npm run test:e2e

# Print the cross-validation and tuning tables on the frozen catalogue
npm run eval

# Same evaluation on the current catalogue (report only)
npm run eval:live

# Score the final test set, once per finished change (frozen / current catalogue)
npm run eval:final
npm run eval:live:final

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

Run the scraper tests (no API key needed):

```bash
python -m unittest discover -s scraper -v
```

The scraper skips movies without poster artwork, stops if the catalogue has fewer than 3,000 movies or fewer than 90% of them have a director, and keeps the existing `public/data/movies.json` if a run produces fewer than half as many records as the current dataset. Do not commit API credentials to the repository.

## Credits & Attribution

Movie metadata and ratings are provided by [The Movie Database (TMDB)](https://www.themoviedb.org/).

This product uses the TMDB API but is not endorsed or certified by TMDB.

Streaming, rental and purchase availability is provided by [JustWatch](https://www.justwatch.com/).

See the [TMDB API documentation](https://developer.themoviedb.org/docs) for more information about the data source.