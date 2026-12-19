import { describe, it, expect } from 'vitest';
import { Movie, UserData } from "../src/types";
import { recommendV1 } from "../src/recommenders/v1";
import { recommendV2 } from "../src/recommenders/recommender";
import { parseCSV } from "../src/importers/letterboxd";
import { findLocalMatch } from "../src/search";
import frozenCatalog from "./fixtures/catalog-2026-12-17.json";
import liveCatalog from "../public/data/movies.json";
import ratingsCsv from "./fixtures/ratings.csv?raw";
import watchlistCsv from "./fixtures/watchlist.csv?raw";
import { DEFAULT_METADATA_SIGNALS, DEFAULT_WEIGHTS, MetadataSignal, RecommendOptions, RecommendWeights } from "../src/recommenders/v2";

// --- Evaluation catalogue and modes ---
// By default the evaluation runs on a frozen copy of public/data/movies.json from
// 17 Dec 2026 (commit 054028b, 3,538 films, the first with directors, cast and keywords),
// so results are reproducible and the nightly catalogue refresh cannot change them or
// block deploys. The earlier snapshot, catalog-2026-11-13.json (commit ef61f9e, 1,434
// films, no metadata), is kept: import it instead to reproduce results published before.
//   npm run eval             cross-validation and tuning tables on the frozen catalogue
//   npm run eval:live        the same on the current catalogue, as a report only: assertions are skipped
//   npm run eval:final       scores the final test set on the frozen catalogue
//   npm run eval:live:final  scores the final test set on the current catalogue
// `npm run test` (and the deploy) runs the leak check and the asserted cross-validation
// only; the tuning tables assert nothing and take most of the time.
const MODE = import.meta.env.MODE;
const USE_LIVE_CATALOG = MODE === "live" || MODE === "live-final";
const SCORE_FINAL_SET = MODE === "final" || MODE === "live-final";
const SHOW_TUNING_TABLES = MODE === "eval" || MODE === "live";
const rawCatalog = USE_LIVE_CATALOG ? liveCatalog : frozenCatalog;
const CATALOG_LABEL = USE_LIVE_CATALOG ? "live catalogue" : "frozen 2026-12-17 snapshot";

// --- Protocol ---
// Liked films (rated 4 or more) are split once into a final test set and a development set.
// A film's side depends only on its TMDB id and FINAL_SET_SEED, so it never changes when the
// catalogue or the ratings export changes: a film used for tuning can never become a final
// film later. The share is FINAL_SET_SHARE in expectation; the output gives the actual count.
// Final films are never in any profile or watchlist. During cross-validation they are also
// removed from the catalogue, like watched films, so they cannot take top-50 places.
// Cross-validation: for each of CV_SEEDS seeds, hide CV_TEST_SHARE of the development liked
// films and rank the catalogue from the remaining ratings. Tune on these results only.
// Final test set: rank from all development ratings and score the final films. Run it once
// per finished change, never to choose between configurations.
const LIKED_RATING = 4.0;
const FINAL_SET_SEED = 20261113;
const FINAL_SET_SHARE = 0.2;
const CV_SEEDS = 50;
const CV_TEST_SHARE = 0.2;
const RANDOM_BASELINE_SALT = 0x5eed;
// Weight for the metadata signal comparison: the default, or 0.2 when metadata is switched
// off, so the comparison always measures something.
const METADATA_CHECK_WEIGHT = DEFAULT_WEIGHTS.metadata || 0.2;
const TEST_TIMEOUT_MS = 60_000;

// --- Pseudo-random Number Generator (Mulberry32) ---
function mulberry32(seed: number) {
    return () => {
        seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function shuffled<T>(items: T[], rand: () => number): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const temp = copy[i]!;
        copy[i] = copy[j]!;
        copy[j] = temp;
    }
    return copy;
}

interface RatedMovie {
    movie: Movie;
    rating: number;
}

// One evaluation run: the recommenders see `profile` and try to find `targets` in `catalog`.
interface Fold {
    seed: number;
    catalog: Movie[];
    profile: UserData;
    targets: Movie[];
}

interface EvalMetrics {
    hitRate50: number;
    recall100: number;
    ndcg50: number;
    top50MedianVotes: number;
    // Hit@50 on the targets with fewer votes than the less-voted threshold; undefined if none.
    lessVotedHitRate50: number | undefined;
}

interface Ranking {
    name: string;
    rank: (fold: Fold) => Movie[];
}

// Each configuration changes only the weights it lists; the rest come from DEFAULT_WEIGHTS.
const weightConfigurations: RecommendWeights[] = [
    { ...DEFAULT_WEIGHTS, genre: 0.50, tmdb: 0.15, era: 0.10, topRated: 0.05 },
    { ...DEFAULT_WEIGHTS, genre: 0.35, tmdb: 0.25, era: 0.15, topRated: 0.05 },
    { ...DEFAULT_WEIGHTS, genre: 0.40, tmdb: 0.20, era: 0.10, topRated: 0.10 },
    { ...DEFAULT_WEIGHTS, genre: 0.45, tmdb: 0.20, era: 0.10, topRated: 0.05 },
    { ...DEFAULT_WEIGHTS, genre: 0.30, tmdb: 0.25, era: 0.20, topRated: 0.05 },
    DEFAULT_WEIGHTS,
];

// Popularity-prior weights compared by cross-validation (V2's `votes` weight).
const PRIOR_WEIGHTS = [0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.5, 2.0];

// Metadata weights compared by cross-validation, with the default metadata signals.
const METADATA_WEIGHTS = [0, 0.1, 0.2, 0.3, 0.4, 0.6, 0.8, 1.0];

// Metadata signal sets compared at METADATA_CHECK_WEIGHT: each signal alone, then combinations.
const METADATA_SIGNAL_SETS: MetadataSignal[][] = [
    ["director"], ["cast"], ["keywords"], ["language"],
    ["director", "cast"], ["director", "keywords"], ["director", "cast", "keywords", "language"],
];

const hasMetadata: Record<MetadataSignal, (movie: Movie) => boolean> = {
    director: movie => Boolean(movie.director),
    cast: movie => (movie.cast ?? []).length > 0,
    keywords: movie => (movie.keywords ?? []).length > 0,
    language: movie => Boolean(movie.original_language),
};

// --- Rankings ---
function candidates(fold: Fold): Movie[] {
    const excludedIds = new Set([...fold.profile.watched, ...fold.profile.watchlist].map(movie => movie.id));
    return fold.catalog.filter(movie => !excludedIds.has(movie.id));
}

function sortedBy(key: (movie: Movie) => number): Ranking["rank"] {
    return fold => candidates(fold).sort((a, b) => key(b) - key(a));
}

function v2Ranker(options: Omit<RecommendOptions, "limit" | "excludeWatchlist"> = {}): Ranking["rank"] {
    return fold => recommendV2(fold.catalog, fold.profile, { limit: 100, excludeWatchlist: true, ...options });
}

const RANDOM: Ranking = {
    name: "Random",
    rank: fold => shuffled(candidates(fold), mulberry32(fold.seed ^ RANDOM_BASELINE_SALT)),
};
const MOST_POPULAR: Ranking = {
    name: "Most popular (TMDB popularity)",
    rank: sortedBy(movie => movie.popularity ?? 0),
};
const MOST_VOTED: Ranking = {
    name: "Most voted (vote_count)",
    rank: sortedBy(movie => movie.vote_count ?? 0),
};
const V1: Ranking = {
    name: "Recommender V1",
    rank: fold => recommendV1(fold.catalog, fold.profile, { limit: 100 }),
};
const V2: Ranking = {
    name: "Recommender V2",
    rank: v2Ranker(),
};
const RANKINGS = [RANDOM, MOST_POPULAR, MOST_VOTED, V1, V2];

// --- Data and splits ---
function loadUserFilms(catalog: Movie[]) {
    const ratedMovies: RatedMovie[] = [];
    for (const row of parseCSV(ratingsCsv).slice(1)) {
        const [, name, year, , ratingStr] = row;
        if (!name) continue;
        const rating = parseFloat(ratingStr ?? "0");
        const matched = findLocalMatch(name, year ?? "", catalog);
        if (matched) ratedMovies.push({ movie: matched, rating });
    }

    const watchlistMovies: Movie[] = [];
    for (const row of parseCSV(watchlistCsv).slice(1)) {
        const [, name, year] = row;
        if (!name) continue;
        const matched = findLocalMatch(name, year ?? "", catalog);
        if (matched) watchlistMovies.push(matched);
    }
    return { ratedMovies, watchlistMovies };
}

function isFinalSetFilm(movie: Movie): boolean {
    return mulberry32(FINAL_SET_SEED ^ movie.id)() < FINAL_SET_SHARE;
}

// Builds what a recommender may see: the given ratings and the watchlist, minus hidden films.
function buildProfile(rated: RatedMovie[], watchlist: Movie[], hiddenIds: Set<number>): UserData {
    const visible = rated.filter(item => !hiddenIds.has(item.movie.id));
    const watched = visible.map(item => item.movie);
    const watchedIds = new Set(watched.map(movie => movie.id));
    return {
        version: 1,
        watched,
        watchlist: watchlist.filter(movie => !hiddenIds.has(movie.id) && !watchedIds.has(movie.id)),
        ratings: Object.fromEntries(visible.map(item => [item.movie.id, item.rating])),
    };
}

function prepareEvaluation(catalog: Movie[]) {
    const { ratedMovies, watchlistMovies } = loadUserFilms(catalog);
    const liked = ratedMovies.filter(item => item.rating >= LIKED_RATING);
    const otherRated = ratedMovies.filter(item => item.rating < LIKED_RATING);
    const finalLiked = liked.filter(item => isFinalSetFilm(item.movie));
    const devLiked = liked.filter(item => !isFinalSetFilm(item.movie));
    const finalIds = new Set(finalLiked.map(item => item.movie.id));
    const devCatalog = catalog.filter(movie => !finalIds.has(movie.id));

    const folds: Fold[] = [];
    for (let seed = 1; seed <= CV_SEEDS; seed++) {
        const shuffledLiked = shuffled(devLiked, mulberry32(seed));
        const testCount = Math.max(1, Math.round(shuffledLiked.length * CV_TEST_SHARE));
        const targets = shuffledLiked.slice(0, testCount).map(item => item.movie);
        const hiddenIds = new Set([...finalIds, ...targets.map(movie => movie.id)]);
        folds.push({
            seed,
            catalog: devCatalog,
            profile: buildProfile([...shuffledLiked.slice(testCount), ...otherRated], watchlistMovies, hiddenIds),
            targets,
        });
    }

    const finalFold: Fold = {
        seed: FINAL_SET_SEED,
        catalog,
        profile: buildProfile([...devLiked, ...otherRated], watchlistMovies, finalIds),
        targets: finalLiked.map(item => item.movie),
    };

    return {
        catalog,
        ratedMatched: ratedMovies.length,
        ratedRows: parseCSV(ratingsCsv).slice(1).filter(row => row[1]).length,
        liked,
        devLiked,
        finalIds,
        folds,
        finalFold,
        // Splits liked films into a more-voted and a less-voted half, to show popularity bias.
        lessVotedThreshold: median(liked.map(item => item.movie.vote_count)),
    };
}

type Evaluation = ReturnType<typeof prepareEvaluation>;

describe('Recommender evaluation', () => {
    const evaluation = prepareEvaluation(rawCatalog as Movie[]);
    const score = (folds: Fold[], rank: Ranking["rank"]) =>
        folds.map(fold => computeMetrics(fold.targets, rank(fold), evaluation.lessVotedThreshold));

    it('keeps hidden films out of every profile', () => {
        const { liked, finalIds, folds, finalFold } = evaluation;
        expect(finalIds.size).toBeGreaterThan(0);
        expect(finalIds.size).toBeLessThan(liked.length);

        for (const fold of [...folds, finalFold]) {
            const hiddenIds = new Set([...finalIds, ...fold.targets.map(movie => movie.id)]);
            const profileIds = [
                ...fold.profile.watched.map(movie => movie.id),
                ...fold.profile.watchlist.map(movie => movie.id),
                ...Object.keys(fold.profile.ratings).map(Number),
            ];
            expect(fold.targets.length).toBeGreaterThan(0);
            expect(profileIds.filter(id => hiddenIds.has(id))).toEqual([]);
        }
        for (const fold of folds) {
            expect(fold.catalog.filter(movie => finalIds.has(movie.id))).toEqual([]);
        }
    });

    it.skipIf(SCORE_FINAL_SET)('cross-validation: baselines, V1 and V2', () => {
        const scores = new Map(RANKINGS.map(ranking => [ranking, score(evaluation.folds, ranking.rank)]));

        printHeader("Cross-validation", evaluation);
        console.log(`Values: mean ± SD over ${CV_SEEDS} seeds; rates in %.`);
        console.table(Object.fromEntries(RANKINGS.map(ranking => [ranking.name, summaryRow(scores.get(ranking)!)])));

        if (USE_LIVE_CATALOG) return;
        const v2 = scores.get(V2)!;
        for (const baseline of [MOST_POPULAR, MOST_VOTED]) {
            const baselineScores = scores.get(baseline)!;
            expect(meanOf(v2, metric => metric.hitRate50), `Hit@50 vs ${baseline.name}`)
                .toBeGreaterThan(meanOf(baselineScores, metric => metric.hitRate50));
            expect(meanOf(v2, metric => metric.ndcg50), `NDCG@50 vs ${baseline.name}`)
                .toBeGreaterThan(meanOf(baselineScores, metric => metric.ndcg50));
        }
    }, TEST_TIMEOUT_MS);

    it.runIf(SHOW_TUNING_TABLES)('cross-validation: V2 weight configurations', () => {
        const rows = weightConfigurations.map((weights, index) => {
            const label = index === weightConfigurations.length - 1 ? "Default" : `Config ${String.fromCharCode(65 + index)}`;
            const metrics = score(evaluation.folds, v2Ranker({ weights }));
            return [label, {
                Genre: weights.genre,
                TMDB: weights.tmdb,
                Era: weights.era,
                TopRated: weights.topRated,
                Votes: weights.votes,
                Diversity: weights.diversity,
                "Hit@50": formatRate(metrics.map(metric => metric.hitRate50)),
                "NDCG@50": formatRate(metrics.map(metric => metric.ndcg50)),
            }] as const;
        });

        console.log(`\n--- V2 weight configurations (cross-validation, mean ± SD over ${CV_SEEDS} seeds, %) ---`);
        console.table(Object.fromEntries(rows));
        expect(rows).toHaveLength(weightConfigurations.length);
    }, TEST_TIMEOUT_MS);

    it.runIf(SHOW_TUNING_TABLES)('cross-validation: V2 popularity prior', () => {
        const rows = PRIOR_WEIGHTS.map(votes => [
            `votes ${votes.toFixed(1)}${votes === DEFAULT_WEIGHTS.votes ? " (default)" : ""}`,
            summaryRow(score(evaluation.folds, v2Ranker({ weights: { votes } }))),
        ] as const);

        console.log(`\n--- V2 popularity prior: votes × log1p(vote_count) / catalogue max (cross-validation, mean ± SD over ${CV_SEEDS} seeds, %) ---`);
        console.table(Object.fromEntries(rows));
        expect(rows).toHaveLength(PRIOR_WEIGHTS.length);
    }, TEST_TIMEOUT_MS);

    it.runIf(SHOW_TUNING_TABLES)('cross-validation: V2 metadata weight', () => {
        const rows = METADATA_WEIGHTS.map(metadata => [
            `metadata ${metadata.toFixed(1)}${metadata === DEFAULT_WEIGHTS.metadata ? " (default)" : ""}`,
            summaryRow(score(evaluation.folds, v2Ranker({ weights: { metadata } }))),
        ] as const);

        console.log(`\n--- V2 metadata weight, signals ${DEFAULT_METADATA_SIGNALS.join(" + ")} (cross-validation, mean ± SD over ${CV_SEEDS} seeds, %) ---`);
        console.table(Object.fromEntries(rows));
        expect(rows).toHaveLength(METADATA_WEIGHTS.length);
    }, TEST_TIMEOUT_MS);

    it.runIf(SHOW_TUNING_TABLES)('cross-validation: metadata signals', () => {
        const metadataOff = score(evaluation.folds, v2Ranker({ weights: { metadata: 0 } }));
        const isDefault = (signals: MetadataSignal[]) =>
            signals.length === DEFAULT_METADATA_SIGNALS.length &&
            signals.every(signal => DEFAULT_METADATA_SIGNALS.includes(signal));
        const rows = [
            ["V2, metadata off", metadataRow("", metadataOff)] as const,
            ...METADATA_SIGNAL_SETS.map(signals => {
                const coverage = signals.length === 1
                    ? `${(evaluation.catalog.filter(hasMetadata[signals[0]!]).length / evaluation.catalog.length * 100).toFixed(1)}%`
                    : "";
                const metrics = score(evaluation.folds, v2Ranker({
                    weights: { metadata: METADATA_CHECK_WEIGHT },
                    metadataSignals: signals,
                }));
                return [`${signals.join(" + ")}${isDefault(signals) ? " (default)" : ""}`, metadataRow(coverage, metrics)] as const;
            }),
        ];

        console.log(`\n--- V2 metadata signals (metadata weight ${METADATA_CHECK_WEIGHT}; cross-validation, mean ± SD over ${CV_SEEDS} seeds, %) ---`);
        console.log("Coverage: share of catalogue films that have the field.");
        console.table(Object.fromEntries(rows));
        expect(rows).toHaveLength(METADATA_SIGNAL_SETS.length + 1);
    }, TEST_TIMEOUT_MS);

    it.runIf(SCORE_FINAL_SET)('final test set', () => {
        const { finalFold } = evaluation;
        // A single random shuffle is too noisy to read, so the random row averages CV_SEEDS shuffles.
        const randomFolds = Array.from({ length: CV_SEEDS }, (_, index) => ({ ...finalFold, seed: index + 1 }));
        const rows = RANKINGS.map(ranking => [
            ranking.name,
            summaryRow(score(ranking === RANDOM ? randomFolds : [finalFold], ranking.rank), false),
        ] as const);

        printHeader("Final test set", evaluation);
        console.log(`Profile: all ${evaluation.devLiked.length} development liked films plus the other ratings.`);
        console.log(`Values: one run, rates in % (Random: mean of ${CV_SEEDS} shuffles).`);
        console.table(Object.fromEntries(rows));
        expect(rows).toHaveLength(RANKINGS.length);
    }, TEST_TIMEOUT_MS);
});

// --- Metric Calculation Helpers ---
function computeMetrics(targets: Movie[], rankedList: Movie[], lessVotedThreshold: number): EvalMetrics {
    const top50 = rankedList.slice(0, 50);
    const top50Ids = new Set(top50.map(movie => movie.id));
    const top100Ids = new Set(rankedList.slice(0, 100).map(movie => movie.id));
    const targetIds = new Set(targets.map(movie => movie.id));
    const hitRate = (films: Movie[], ids: Set<number>) =>
        (films.filter(movie => ids.has(movie.id)).length / films.length) * 100;

    let dcg = 0;
    let idcg = 0;
    for (let i = 0; i < Math.min(50, targets.length); i++) {
        idcg += 1 / Math.log2(i + 2);
    }
    top50.forEach((movie, i) => {
        if (targetIds.has(movie.id)) dcg += 1 / Math.log2(i + 2);
    });

    const lessVoted = targets.filter(movie => movie.vote_count < lessVotedThreshold);
    return {
        hitRate50: hitRate(targets, top50Ids),
        recall100: hitRate(targets, top100Ids),
        ndcg50: idcg === 0 ? 0 : (dcg / idcg) * 100,
        top50MedianVotes: median(top50.map(movie => movie.vote_count)),
        lessVotedHitRate50: lessVoted.length ? hitRate(lessVoted, top50Ids) : undefined,
    };
}

function median(values: number[]): number {
    if (values.length === 0) return Number.NaN;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 !== 0 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function stats(values: number[]) {
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const std = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
    return { mean, std };
}

function meanOf(metrics: EvalMetrics[], selector: (metric: EvalMetrics) => number) {
    return stats(metrics.map(selector)).mean;
}

function formatRate(values: number[], withSpread = true): string {
    const { mean, std } = stats(values);
    return withSpread ? `${mean.toFixed(1)} ± ${std.toFixed(1)}` : mean.toFixed(1);
}

function summaryRow(metrics: EvalMetrics[], withSpread = true) {
    const lessVoted = metrics.flatMap(metric =>
        metric.lessVotedHitRate50 === undefined ? [] : [metric.lessVotedHitRate50]
    );
    return {
        "Hit@50": formatRate(metrics.map(metric => metric.hitRate50), withSpread),
        "Recall@100": formatRate(metrics.map(metric => metric.recall100), withSpread),
        "NDCG@50": formatRate(metrics.map(metric => metric.ndcg50), withSpread),
        "Top-50 median votes": Math.round(meanOf(metrics, metric => metric.top50MedianVotes)).toLocaleString("en-US"),
        "Less-voted Hit@50": lessVoted.length ? formatRate(lessVoted, withSpread) : "n/a",
    };
}

function metadataRow(coverage: string, metrics: EvalMetrics[]) {
    const { "Hit@50": hit, "NDCG@50": ndcg, "Less-voted Hit@50": lessVoted } = summaryRow(metrics);
    return { Coverage: coverage, "Hit@50": hit, "NDCG@50": ndcg, "Less-voted Hit@50": lessVoted };
}

function printHeader(title: string, evaluation: Evaluation) {
    const { catalog, ratedMatched, ratedRows, liked, devLiked, finalIds, folds, lessVotedThreshold } = evaluation;
    console.log("\n=================================================");
    console.log(` ${title}: ${CATALOG_LABEL}, ${catalog.length} films`);
    console.log("=================================================");
    console.log(`Catalogue coverage: ${ratedMatched} of ${ratedRows} rated films matched (${(100 * ratedMatched / ratedRows).toFixed(1)}%)`);
    console.log(`Liked films (rated ${LIKED_RATING.toFixed(1)}+): ${liked.length} = ${devLiked.length} development + ${finalIds.size} final test set`);
    console.log(`Cross-validation: ${CV_SEEDS} seeds, ${folds[0]!.targets.length} development films hidden in each`);
    console.log(`Less-voted half: liked films with fewer than ${Math.round(lessVotedThreshold).toLocaleString("en-US")} TMDB votes`);
}
