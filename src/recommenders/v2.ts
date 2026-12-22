import { Movie, UserData } from "../types";

// A watched film without a rating counts as a mild like: as much as a 3-star rating,
// less than a high rating or a watchlist save.
export const UNRATED_WATCHED_WEIGHT = 1.0;

export function getRatingWeight(rating:number | undefined): number{
    if(rating === undefined || Number.isNaN(rating)) return UNRATED_WATCHED_WEIGHT;

    if (rating >= 4.5) return 3.5;   // loved
    if (rating >= 4.0) return 2.5;   // liked
    if (rating >= 3.0) return 1.0;   // mildly liked
    if (rating >= 2.5) return 0.0;   // indifferent
    if (rating >= 1.5) return -1.5;  // disliked
    return -2.5;                     // hated
}

export interface RecommendWeights {
    genre: number;
    metadata: number;
    tmdb: number;
    era: number;
    topRated: number;
    // Popularity prior: favours widely seen films, scored log1p(vote_count) / catalogue maximum.
    votes: number;
    diversity: number;
}

export const DEFAULT_WEIGHTS: RecommendWeights = {
    genre: 0.40,
    metadata: 0.20,
    tmdb: 0.20,
    era: 0.15,
    topRated: 0.05,
    votes: 0.80,
    diversity: 0.20,
};

export type MetadataSignal = "director" | "cast" | "keywords" | "language";

// Keywords and language are left out by default: in cross-validation (Dec 2026) adding them
// to director and cast lowered every score, because ~20 keywords per film drown out the rest.
export const DEFAULT_METADATA_SIGNALS: MetadataSignal[] = ["director", "cast"];

export interface RecommendOptions {
    limit?: number;
    weights?: Partial<RecommendWeights>;
    excludeWatchlist?: boolean;
    // Rank only the watchlist. The taste profile then leaves the watchlist out, so a saved
    // film does not count towards its own score.
    watchlistOnly?: boolean;
    metadataSignals?: MetadataSignal[];
}

function jaccard(a: Set<string>, b: Set<string>): number {
    if(a.size === 0 && b.size === 0) return 0;
    
    let shared = 0;

    for(const genre of a){
        if(b.has(genre)) shared++;
    }

    return shared / (a.size + b.size - shared);
}

function normalizeMetadataValue(value: string): string {
    return value.trim().toLocaleLowerCase();
}

function getMetadataTokens(movie: Movie, signals: MetadataSignal[]): string[] {
    const tokens: string[] = [];
    if (signals.includes("director") && movie.director) {
        tokens.push(`director:${normalizeMetadataValue(movie.director)}`);
    }
    if (signals.includes("cast")) {
        for (const actor of movie.cast || []) {
            tokens.push(`cast:${normalizeMetadataValue(actor)}`);
        }
    }
    if (signals.includes("keywords")) {
        for (const keyword of movie.keywords || []) {
            tokens.push(`keyword:${normalizeMetadataValue(keyword)}`);
        }
    }
    if (signals.includes("language") && movie.original_language) {
        tokens.push(`language:${normalizeMetadataValue(movie.original_language)}`);
    }
    return [...new Set(tokens)];
}

function buildMetadataProfile(userData: UserData, signals: MetadataSignal[]) {
    const positive: Record<string, number> = {};
    const negative: Record<string, number> = {};
    const weightedMovies = [
        ...(userData.watched || []).map(movie => ({ movie, weight: getRatingWeight((userData.ratings || {})[movie.id]) })),
        ...(userData.watchlist || []).map(movie => ({ movie, weight: 2.5 }))
    ];

    for (const { movie, weight } of weightedMovies) {
        if (weight === 0) continue;
        for (const token of getMetadataTokens(movie, signals)) {
            if (weight > 0) positive[token] = (positive[token] || 0) + weight;
            else negative[token] = (negative[token] || 0) - weight;
        }
    }
    return { positive, negative };
}

function buildMetadataIdf(catalog: Movie[], signals: MetadataSignal[]) {
    const documentFrequency: Record<string, number> = {};
    for (const movie of catalog) {
        for (const token of getMetadataTokens(movie, signals)) {
            documentFrequency[token] = (documentFrequency[token] || 0) + 1;
        }
    }
    return Object.fromEntries(
        Object.entries(documentFrequency).map(([token, frequency]) => [
            token,
            Math.log((catalog.length + 1) / (frequency + 1)) + 1
        ])
    );
}

export function buildTasteProfile(userData: UserData) {
    const ratings = userData.ratings || {};

    const weightedMovies = [
        ...(userData.watched || []).map(movie => ({ ...movie, weight: getRatingWeight(ratings[movie.id]) })),
        ...(userData.watchlist || []).map(movie => ({ ...movie, weight: 2.5 }))
    ];
    const genreWeights: Record<string, number> = {};
    const positiveGenreWeights: Record<string, number> = {};
    const negativeGenreWeights: Record<string, number> = {};

    for (const movie of weightedMovies) {
        for (const genre of movie.genres || []) {
            genreWeights[genre] = (genreWeights[genre] || 0) + movie.weight;
            if (movie.weight > 0) {
                positiveGenreWeights[genre] = (positiveGenreWeights[genre] || 0) + movie.weight;
            } else if (movie.weight < 0) {
                negativeGenreWeights[genre] = (negativeGenreWeights[genre] || 0) - movie.weight;
            }
        }
    }

    const totalPositiveGenreWeight = Object.values(positiveGenreWeights).reduce((sum, weight) => sum + weight, 0);
    const totalNegativeGenreWeight = Object.values(negativeGenreWeights).reduce((sum, weight) => sum + weight, 0);
    const genres = Object.fromEntries(Object.keys(genreWeights).map(genre => [
        genre,
        (totalPositiveGenreWeight ? (positiveGenreWeights[genre] || 0) / totalPositiveGenreWeight : 0) -
        (totalNegativeGenreWeight ? (negativeGenreWeights[genre] || 0) / totalNegativeGenreWeight : 0)
    ]));
    const positiveMovies = weightedMovies.filter(m => m.weight > 0);
    const totalMovieWeight = positiveMovies.reduce((sum, movie) => sum + movie.weight, 0);
    const averageYear = totalMovieWeight
        ? positiveMovies.reduce((sum, movie) => sum + (Number(movie.release_year) || 2000) * movie.weight, 0) / totalMovieWeight
        : 2000;

    return {
        genres,
        positiveGenres: Object.fromEntries(
            Object.entries(positiveGenreWeights).map(([genre, weight]) => [
                genre,
                totalPositiveGenreWeight ? weight / totalPositiveGenreWeight : 0
            ])
        ),
        negativeGenres: Object.fromEntries(
            Object.entries(negativeGenreWeights).map(([genre, weight]) => [
                genre,
                totalNegativeGenreWeight ? weight / totalNegativeGenreWeight : 0
            ])
        ),
        averageYear
    };
}

export function getTopGenres(userData: UserData, limit = 3): string[] {
   const { genres } = buildTasteProfile(userData);
   return Object.entries(genres).filter(([,weight]) => weight > 0)
   .sort((a, b) => b[1] - a[1])
   .slice(0, limit)
   .map(([genre]) => genre);
}

// Bayesian shrinkage: WR = v/(v+m)*R + m/(v+m)*C, on TMDB's 0-10 scale. 

export function bayesianScore(rating:number, vote_count:number, catalogAverage:number,m = 500): number {
    const R = Number(rating) || 0;
    const v = Number(vote_count);
    const votes = Number.isFinite(v) && v > 0 ? v : 0;
    return (votes / (votes + m)) * R + (m / (votes + m)) * catalogAverage;
}


function recommend(catalog: Movie[], userData: UserData, options: RecommendOptions = {}) {
    const {
        limit = 36,
        excludeWatchlist = false,
        watchlistOnly = false,
        metadataSignals = DEFAULT_METADATA_SIGNALS
    } = options;
    const w: RecommendWeights = { ...DEFAULT_WEIGHTS, ...options.weights };

    const profileData = watchlistOnly ? { ...userData, watchlist: [] } : userData;
    const { positiveGenres, negativeGenres, averageYear } = buildTasteProfile(profileData);
    const metadataProfile = buildMetadataProfile(profileData, metadataSignals);
    const metadataIdf = buildMetadataIdf(catalog, metadataSignals);

    const watchedIds = new Set((userData.watched || []).map(movie => movie.id));
    const watchlistIds = new Set((userData.watchlist || []).map(movie => movie.id));
    // The watchlist is taken from userData, so saved films that have left the catalogue are ranked too.
    const candidates = watchlistOnly
        ? (userData.watchlist || []).filter(movie => !watchedIds.has(movie.id))
        : catalog.filter(movie =>
            !watchedIds.has(movie.id) &&
            (!excludeWatchlist || !watchlistIds.has(movie.id))
        );


    // Catalog mean Rating
    const ratedValues = catalog.map(movie => Number(movie.rating) || 0).filter(r => r > 0);
    const catalogAverage = ratedValues.length  ? ratedValues.reduce((sum, r) => sum + r, 0) / ratedValues.length : 6.8;
    const hasVotes = catalog.some(movie => Number(movie.vote_count) > 0);
    const tmdbScore = (movie: Movie) => hasVotes ? bayesianScore(Number(movie.rating), Number(movie.vote_count), catalogAverage) : Number(movie.rating) || 0;
    const logVotes = (movie: Movie) => Math.log1p(Math.max(0, Number(movie.vote_count) || 0));
    const maxLogVotes = Math.max(...catalog.map(logVotes), 1e-6);


    const scored = candidates.map(movie => {
        const genreSet = new Set(movie.genres || []);
        const positiveGenreScore = [...genreSet].reduce((sum, genre) => sum + (positiveGenres[genre] || 0), 0);
        const negativeGenreScore = [...genreSet].reduce((sum, genre) => sum + (negativeGenres[genre] || 0), 0);
        const metadataTokens = getMetadataTokens(movie, metadataSignals);
        const positiveMetadataScore = metadataTokens.reduce(
            (sum, token) => sum + (metadataProfile.positive[token] || 0) * (metadataIdf[token] || 1),
            0
        );
        const negativeMetadataScore = metadataTokens.reduce(
            (sum, token) => sum + (metadataProfile.negative[token] || 0) * (metadataIdf[token] || 1),
            0
        );

        const wr = tmdbScore(movie);
        const yearScore = Math.exp(-Math.abs((Number(movie.release_year) || 2000) - averageYear) / 20);
        const topRatedBonus = movie.is_top_rated ? 1 : 0;
        const voteScore = logVotes(movie) / maxLogVotes;
        return {
            movie,
            genreSet,
            positiveGenreScore,
            negativeGenreScore,
            positiveMetadataScore,
            negativeMetadataScore,
            wr,
            yearScore,
            topRatedBonus,
            voteScore
        };
    });

    const maxPositiveGenreScore = Math.max(...scored.map(item => item.positiveGenreScore), 1e-6);
    const maxNegativeGenreScore = Math.max(...scored.map(item => item.negativeGenreScore), 1e-6);
    const maxPositiveMetadataScore = Math.max(...scored.map(item => item.positiveMetadataScore), 1e-6);
    const maxNegativeMetadataScore = Math.max(...scored.map(item => item.negativeMetadataScore), 1e-6);

    const ranked = scored.map(item => ({
        ...item,
        relevance:
            w.genre * (
                item.positiveGenreScore / maxPositiveGenreScore -
                item.negativeGenreScore / maxNegativeGenreScore
            ) +
            w.metadata * (
                item.positiveMetadataScore / maxPositiveMetadataScore -
                item.negativeMetadataScore / maxNegativeMetadataScore
            ) +
            w.tmdb * (item.wr / 10) +
            w.era * item.yearScore +
            w.topRated * item.topRatedBonus +
            w.votes * item.voteScore
        })).sort((a, b) => b.relevance - a.relevance);;

    const remaining = ranked.slice(0,Math.max(limit*5,100));

    const maxSim = new Map<Movie["id"], number>();

    const results: (Movie & { _score: number; reasons: string[] })[] = [];

    while( results.length < limit && remaining.length > 0){
        let bestIndex = 0;
        let bestScore = -Infinity;

        remaining.forEach((candidate, index) => {
            const sim = maxSim.get(candidate.movie.id) ?? 0;

            const score = candidate.relevance + w.diversity * (1-sim);
            if(score > bestScore){
                bestScore = score;
                bestIndex = index;
            }

        });
        const chosen = remaining.splice(bestIndex, 1)[0]!;
        const matchingGenres = (chosen.movie.genres || []).filter(
            genre => (positiveGenres[genre] ?? 0) > 0
        );
        const simToPicked = maxSim.get(chosen.movie.id) ?? 0;
        const reasons: string[] = [];

        if (matchingGenres.length) {
            reasons.push(`Matches your interest in ${matchingGenres.slice(0, 2).join(" and ")}`);
        }
        if (chosen.wr >= 7.5) {
            reasons.push("Highly rated by TMDB users");
        }
        if (results.length >= 3 && simToPicked <= 0.25) {
            reasons.push("Adds variety to your recommendations");
        }

        results.push({
            ...chosen.movie,
            _score: bestScore,
            reasons: reasons.slice(0, 3)
        });

        for(const other of remaining){
            const sim = jaccard(chosen.genreSet, other.genreSet);
            if(sim> (maxSim.get(other.movie.id) ?? 0)){
                maxSim.set(other.movie.id, sim);
            }
        }
    }

    return results;
}

export { recommend as recommendV2 };