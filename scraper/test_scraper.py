"""Tests for the scraper's metadata handling. Run: python -m unittest discover -s scraper -v"""
import contextlib
import io
import json
import os
import tempfile
import unittest
from unittest import mock

import scraper

# Shape of a /movie/{id}?append_to_response=credits,keywords response (fields we use).
RAW_DETAILS = {
    "id": 1,
    "original_language": "en",
    "credits": {
        "cast": [{"name": f"Actor {i}"} for i in range(1, 8)],
        "crew": [
            {"job": "Producer", "name": "Pat Producer"},
            {"job": "Director", "name": "Dana Director"},
        ],
    },
    "keywords": {"keywords": [{"name": "heist"}, {"name": "friendship"}]},
}

EXPECTED_METADATA = {
    "keywords": ["heist", "friendship"],
    "director": "Dana Director",
    "cast": ["Actor 1", "Actor 2", "Actor 3", "Actor 4", "Actor 5"],
    "original_language": "en",
}


class ExtractMetadataTest(unittest.TestCase):
    def test_extracts_fields_from_raw_details(self):
        self.assertEqual(scraper.extract_metadata(RAW_DETAILS), EXPECTED_METADATA)

    def test_second_extraction_keeps_metadata(self):
        once = scraper.extract_metadata(RAW_DETAILS)
        self.assertEqual(scraper.extract_metadata(once), once)


class EnrichCatalogueTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cache_path = os.path.join(tmp.name, "details-cache.json")
        for patcher in (
            mock.patch.object(scraper, "DETAILS_CACHE", self.cache_path),
            mock.patch.object(scraper, "tmdb_get", return_value=RAW_DETAILS),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def enrich(self):
        movies = [{"id": 1}]
        with contextlib.redirect_stdout(io.StringIO()):
            scraper.enrich_catalogue(session=None, movies=movies)
        return movies[0]

    def test_cached_metadata_survives_later_runs(self):
        for _ in range(3):
            movie = self.enrich()
            self.assertEqual({field: movie[field] for field in EXPECTED_METADATA}, EXPECTED_METADATA)
        self.assertEqual(scraper.tmdb_get.call_count, 1)

    def test_converts_raw_entries_from_older_caches(self):
        with open(self.cache_path, "w", encoding="utf-8") as f:
            json.dump({"1": RAW_DETAILS}, f)

        movie = self.enrich()

        self.assertEqual(movie["director"], "Dana Director")
        scraper.tmdb_get.assert_not_called()
        with open(self.cache_path, encoding="utf-8") as f:
            self.assertEqual(json.load(f), {"1": EXPECTED_METADATA})


class ValidateCatalogueTest(unittest.TestCase):
    @staticmethod
    def make_movies(with_director):
        count = scraper.MIN_CATALOGUE_SIZE
        return [
            {
                "id": i,
                "title": f"Film {i}",
                "overview": "",
                "poster": "poster.jpg",
                "rating": 7.0,
                "vote_count": 100,
                "popularity": 1.0,
                "genres": [],
                "director": "Dana Director" if i < with_director * count else None,
            }
            for i in range(count)
        ]

    def validate(self, movies):
        with contextlib.redirect_stdout(io.StringIO()):
            scraper.validate_catalogue(movies)

    def test_rejects_catalogue_without_directors(self):
        with self.assertRaisesRegex(ValueError, "have a director"):
            self.validate(self.make_movies(with_director=0.5))

    def test_accepts_catalogue_with_directors(self):
        self.validate(self.make_movies(with_director=0.95))


class PublishedFieldsTest(unittest.TestCase):
    def test_keywords_stay_out_of_the_published_file(self):
        movie = {"id": 1, "title": "Film", "keywords": ["heist"], "director": "Dana Director"}
        self.assertEqual(scraper.published(movie), {"id": 1, "title": "Film", "director": "Dana Director"})


# Shape of a /movie/{id}/watch/providers response (fields we use).
WATCH_RESPONSE = {
    "results": {
        "PT": {
            "link": "https://www.themoviedb.org/movie/1/watch?locale=PT",
            "flatrate": [{"provider_id": 8, "display_priority": 1}],
            "free": [{"provider_id": 300, "display_priority": 0}],
            "ads": [{"provider_id": 8, "display_priority": 1}],
            "rent": [{"provider_id": 2, "display_priority": 2}, {"provider_id": 3, "display_priority": 1}],
        },
        "US": {"flatrate": [{"provider_id": 9, "display_priority": 0}]},
    }
}


class ExtractWatchOptionsTest(unittest.TestCase):
    def test_keeps_only_portugal_grouped_and_in_display_order(self):
        self.assertEqual(
            scraper.extract_watch_options(WATCH_RESPONSE),
            {"stream": [300, 8], "rent": [3, 2]},
        )

    def test_film_not_available_in_portugal(self):
        self.assertEqual(scraper.extract_watch_options({"results": {"US": {"buy": []}}}), {})


class AddWatchOptionsTest(unittest.TestCase):
    TODAY = scraper.date(2026, 12, 19)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cache_path = os.path.join(tmp.name, "providers-cache.json")
        with open(self.cache_path, "w", encoding="utf-8") as f:
            json.dump({
                "1": {"fetched": "2026-12-18", "options": {"stream": [5]}},  # fresh
                "2": {"fetched": "2026-12-01", "options": {"buy": [7]}},     # a week or more old
            }, f)
        for patcher in (
            mock.patch.object(scraper, "PROVIDERS_CACHE", self.cache_path),
            mock.patch.object(scraper, "tmdb_get", return_value=WATCH_RESPONSE),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_refreshes_only_old_or_missing_entries(self):
        movies = [{"id": 1}, {"id": 2}, {"id": 3}]
        with contextlib.redirect_stdout(io.StringIO()):
            scraper.add_watch_options(session=None, movies=movies, today=self.TODAY)
        self.assertEqual(scraper.tmdb_get.call_count, 2)  # films 2 and 3
        self.assertEqual(movies[0]["watch"], {"stream": [5]})
        self.assertEqual(movies[1]["watch"], {"stream": [300, 8], "rent": [3, 2]})
        with open(self.cache_path, encoding="utf-8") as f:
            self.assertEqual(json.load(f)["3"]["fetched"], "2026-12-19")

    def test_keeps_the_previous_entry_when_a_request_fails(self):
        scraper.tmdb_get.side_effect = scraper.requests.HTTPError("404")
        movies = [{"id": 2}]
        with contextlib.redirect_stdout(io.StringIO()):
            scraper.add_watch_options(session=None, movies=movies, today=self.TODAY)
        self.assertEqual(movies[0]["watch"], {"buy": [7]})


class RegionProvidersTest(unittest.TestCase):
    def test_lists_only_providers_used_by_the_catalogue(self):
        response = {"results": [
            {"provider_id": 8, "provider_name": "Netflix", "logo_path": "/n.jpg"},
            {"provider_id": 9, "provider_name": "Unused", "logo_path": "/u.jpg"},
        ]}
        with mock.patch.object(scraper, "tmdb_get", return_value=response):
            providers = scraper.region_providers(None, [{"id": 1, "watch": {"stream": [8]}}, {"id": 2}])
        self.assertEqual(providers, [{"id": 8, "name": "Netflix", "logo": "https://image.tmdb.org/t/p/w92/n.jpg"}])


if __name__ == "__main__":
    unittest.main()
