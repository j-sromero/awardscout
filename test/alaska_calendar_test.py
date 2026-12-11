import importlib.util
import os
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse


spec = importlib.util.spec_from_file_location(
    "alaska_calendar", Path(__file__).resolve().parents[1] / "scripts/alaska-calendar-poc.py"
)
alaska = importlib.util.module_from_spec(spec)
spec.loader.exec_module(alaska)


class CalendarUrlTests(unittest.TestCase):
    def test_builds_calendar_url_from_inputs(self):
        url = alaska.build_url("MAD", "JFK", "2026-12", adults=2, cabin="business", selected_date="2026-12-12")
        query = parse_qs(urlparse(url).query)
        self.assertEqual(query["O"], ["MAD"])
        self.assertEqual(query["D"], ["JFK"])
        self.assertEqual(query["OD"], ["2026-12-12"])
        self.assertEqual(query["A"], ["2"])
        self.assertEqual(query["RT"], ["false"])
        self.assertEqual(query["CM"], ["2026-12"])
        self.assertEqual(query["FareType"], ["Business"])

    def test_rejects_bad_route_month_party_and_cabin(self):
        for args in [
            ("mad", "JFK", "2026-12", 2, "business"),
            ("MAD", "MAD", "2026-12", 2, "business"),
            ("MAD", "JFK", "2026-13", 2, "business"),
            ("MAD", "JFK", "2026-12", 2, "business", "2027-01-01"),
            ("MAD", "JFK", "2026-12", 0, "business"),
            ("MAD", "JFK", "2026-12", 2, "premium-economy"),
        ]:
            with self.subTest(args=args), self.assertRaises(ValueError):
                alaska.build_url(*args)

    def test_rejects_a_calendar_redirect_with_different_search_parameters(self):
        url = alaska.build_url("MAD", "JFK", "2026-12", 2, "business", "2026-12-12")
        alaska.validate_page_url(url, url)
        with self.assertRaisesRegex(RuntimeError, "parameter: A"):
            alaska.validate_page_url(url.replace("A=2", "A=1"), url)
        with self.assertRaisesRegex(RuntimeError, "navigated away"):
            alaska.validate_page_url("https://www.alaskaair.com/account/login", url)


class DayLabelTests(unittest.TestCase):
    def test_parses_available_fare_and_unavailable_day(self):
        self.assertEqual(
            alaska.parse_day_label("domingo, Dec 13, 2026. Fare: 55k + $67"),
            {
                "date": "2026-12-13",
                "available": True,
                "pointsPerPerson": 55000,
                "usdTaxesPerPerson": 67,
            },
        )
        self.assertEqual(
            alaska.parse_day_label("jueves, Dec 17, 2026. Unavailable"),
            {"date": "2026-12-17", "available": False},
        )

    def test_rejects_unknown_calendar_label(self):
        with self.assertRaisesRegex(ValueError, "Could not read an award fare"):
            alaska.parse_day_label("domingo, Dec 13, 2026. Check back later")

    def test_detects_captcha_for_manual_resolution_wait(self):
        self.assertTrue(alaska.is_challenge_page("Enter the characters seen in the image below"))
        self.assertFalse(alaska.is_challenge_page("Select flights from the award calendar"))

    def test_uses_dedicated_profile_and_allows_env_override(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(alaska.default_profile(), alaska.DEFAULT_PROFILE)
        with patch.dict(os.environ, {"ALASKA_CALENDAR_PROFILE": "/tmp/custom-alaska-profile"}, clear=True):
            self.assertEqual(alaska.default_profile(), Path("/tmp/custom-alaska-profile"))


if __name__ == "__main__":
    unittest.main()
