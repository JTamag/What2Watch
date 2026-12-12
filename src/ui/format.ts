import { Movie } from "../types";

/**
 * TMDB score formatted for display, or null when TMDB has no votes for the
 * film yet (typically unreleased films, which TMDB reports as 0.0).
 */
export function formatTmdbScore(movie: Pick<Movie, "rating" | "vote_count">): string | null {
    const rating = Number(movie.rating);
    if (!movie.vote_count || !Number.isFinite(rating) || rating <= 0) return null;
    return rating.toFixed(1);
}
