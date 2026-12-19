import { describe, it, expect } from 'vitest';
import { renderWatchOptions } from '../src/ui/watch';
import { Provider } from '../src/types';

const providers = new Map<number, Provider>([
    [8, { id: 8, name: 'Netflix', logo: 'https://image.tmdb.org/t/p/w92/netflix.jpg' }],
    [2, { id: 2, name: 'Apple <TV>', logo: 'https://image.tmdb.org/t/p/w92/apple.jpg' }],
]);

describe('renderWatchOptions', () => {
    it('groups known providers by how the film can be watched', () => {
        const html = renderWatchOptions({ id: 550, watch: { stream: [8], buy: [2] } }, providers);
        expect(html).toContain('<span class="watch-kind">Stream</span>');
        expect(html).toContain('alt="Netflix"');
        expect(html).toContain('<span class="watch-kind">Buy</span>');
        expect(html).not.toContain('<span class="watch-kind">Rent</span>');
        expect(html).not.toContain('Not available');
    });

    it('escapes provider names', () => {
        const html = renderWatchOptions({ id: 550, watch: { buy: [2] } }, providers);
        expect(html).toContain('alt="Apple &#60;TV&#62;"');
    });

    it('says so when the film is not available, and ignores unknown providers', () => {
        for (const movie of [{ id: 550 }, { id: 550, watch: { stream: [999] } }]) {
            expect(renderWatchOptions(movie, providers)).toContain('Not available to stream, rent or buy in Portugal right now.');
        }
    });

    it('always links to all options and credits JustWatch', () => {
        const html = renderWatchOptions({ id: 550 }, providers);
        expect(html).toContain('https://www.themoviedb.org/movie/550/watch?locale=PT');
        expect(html).toContain('Streaming data by JustWatch');
    });
});
