import { MovieArraySchema, Provider, ProviderArraySchema } from "./types";

export async function loadMovies(fetcher = fetch) {
    const response = await fetcher(`${import.meta.env.BASE_URL}data/movies.json`);
    if (!response.ok) throw new Error(`Movie catalogue request failed (${response.status})`);
    const movies = await response.json();
    const parsedMovies = MovieArraySchema.parse(movies);
    const ids = new Set<number>();
    for (const movie of parsedMovies) {
        if (ids.has(movie.id)) throw new Error(`Movie catalogue contains duplicate ID ${movie.id}`);
        ids.add(movie.id);
    }

    return {
        movies: parsedMovies,
        byId: new Map(parsedMovies.map(movie => [movie.id, movie]))
    };
}

// Streaming services in Portugal. Optional: without it the site simply shows no logos.
export async function loadProviders(fetcher = fetch): Promise<Map<number, Provider>> {
    try {
        const response = await fetcher(`${import.meta.env.BASE_URL}data/providers.json`);
        if (!response.ok) return new Map();
        const providers = ProviderArraySchema.parse(await response.json());
        return new Map(providers.map(provider => [provider.id, provider]));
    } catch {
        return new Map();
    }
}
