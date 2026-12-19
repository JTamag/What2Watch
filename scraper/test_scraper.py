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


if __name__ == "__main__":
    unittest.main()
