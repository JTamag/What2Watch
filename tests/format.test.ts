import { describe, it, expect } from 'vitest';
import { formatTmdbScore } from '../src/ui/format';

describe('formatTmdbScore', () => {
    it('converts the 10-point TMDB score to 5 points, to one decimal place', () => {
        expect(formatTmdbScore({ rating: 8.6, vote_count: 1200 })).toBe('4.3');
        expect(formatTmdbScore({ rating: 8, vote_count: 50 })).toBe('4.0');
        expect(formatTmdbScore({ rating: 10, vote_count: 5 })).toBe('5.0');
    });

    it('returns null for a film with no votes', () => {
        expect(formatTmdbScore({ rating: 0, vote_count: 0 })).toBeNull();
    });

    it('returns null when votes exist but the score is zero or invalid', () => {
        expect(formatTmdbScore({ rating: 0, vote_count: 3 })).toBeNull();
        expect(formatTmdbScore({ rating: Number.NaN, vote_count: 3 })).toBeNull();
    });

    it('keeps low scores from films with few votes', () => {
        expect(formatTmdbScore({ rating: 4.6, vote_count: 23 })).toBe('2.3');
    });
});
