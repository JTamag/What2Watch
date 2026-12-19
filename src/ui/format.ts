import { Movie } from "../types";

/**
 * TMDB score for display, converted from TMDB's 10-point scale to 5 points so it
 * matches the user's own (Letterboxd-style) ratings. Returns null when TMDB has no
 * votes for the film yet (typically unreleased films, which TMDB reports as 0.0).
 * Display only: sorting and the recommender keep TMDB's original scores.
 */
export function formatTmdbScore(movie: Pick<Movie, "rating" | "vote_count">): string | null {
    const rating = Number(movie.rating);
    if (!movie.vote_count || !Number.isFinite(rating) || rating <= 0) return null;
    return (rating / 2).toFixed(1);
}
