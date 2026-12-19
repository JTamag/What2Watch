import { Movie, Provider } from "../types";

const KINDS = [["stream", "Stream"], ["rent", "Rent"], ["buy", "Buy"]] as const;

function escapeHtml(text: string) {
    return text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
}

// "Where to watch in Portugal" block for the film pop-up. Availability data is by JustWatch
// (through TMDB), which TMDB requires to be credited wherever it is shown.
export function renderWatchOptions(movie: Pick<Movie, "id" | "watch">, providers: Map<number, Provider>): string {
    const groups = KINDS.flatMap(([kind, label]) => {
        const known = (movie.watch?.[kind] ?? []).flatMap(id => providers.get(id) ?? []);
        if (!known.length) return [];
        const logos = known.map(provider => {
            const name = escapeHtml(provider.name);
            return `<img class="watch-logo" src="${escapeHtml(provider.logo)}" alt="${name}" title="${name}" loading="lazy">`;
        }).join("");
        return [`<div class="watch-group"><span class="watch-kind">${label}</span><div class="watch-logos">${logos}</div></div>`];
    });
    const body = groups.length
        ? groups.join("")
        : `<p class="watch-none">Not available to stream, rent or buy in Portugal right now.</p>`;
    return `
        <div class="modal-watch">
            <div class="modal-watch-title">Where to watch in Portugal</div>
            ${body}
            <div class="modal-watch-footer">
                <a href="https://www.themoviedb.org/movie/${movie.id}/watch?locale=PT" target="_blank" rel="noopener">See all options</a>
                <span class="modal-watch-credit">Streaming data by JustWatch</span>
            </div>
        </div>`;
}
