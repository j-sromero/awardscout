import importlib.util
import unittest
from pathlib import Path
from unittest.mock import MagicMock, call, patch


spec = importlib.util.spec_from_file_location(
    "qatar_fees", Path(__file__).resolve().parents[1] / "scripts/qatar-fees.py"
)
qatar_fees = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qatar_fees)


class BrowserWindowTests(unittest.TestCase):
    def test_minimizes_window_before_use(self):
        page = MagicMock()
        session = page.context.new_cdp_session.return_value
        session.send.side_effect = [
            {"windowId": 42}, {},
            {"bounds": {"windowState": "normal"}},
            {"bounds": {"windowState": "minimized"}},
        ]
        with patch.object(qatar_fees.time, "sleep"):
            qatar_fees.minimize_window(page)
        session.send.assert_has_calls([
            call("Browser.getWindowForTarget"),
            call("Browser.setWindowBounds", {"windowId": 42, "bounds": {"windowState": "minimized"}}),
            call("Browser.getWindowBounds", {"windowId": 42}),
            call("Browser.getWindowBounds", {"windowId": 42}),
        ])
        session.detach.assert_called_once()

    def test_reports_failure_to_minimize(self):
        page = MagicMock()
        session = page.context.new_cdp_session.return_value
        session.send.side_effect = [{"windowId": 42}, {}]
        with patch.object(qatar_fees.time, "monotonic", side_effect=[0, 5]):
            with self.assertRaisesRegex(RuntimeError, "Could not minimize"):
                qatar_fees.minimize_window(page)
        session.detach.assert_called_once()


class ArticleParsingTests(unittest.TestCase):
    def test_parses_connecting_and_nonstop_articles(self):
        parsed = qatar_fees.parse_articles([
            {
                "heading": "MAD → DOH → HKG",
                "items": [
                    {"term": "Economy", "definition": "~about$155.70 (~about€144)"},
                    {"term": "Business", "definition": "~about$245.70 (~about€227)"},
                ],
            },
            {
                "heading": "MAD → AUH → HKG",
                "items": [{"term": "Business", "definition": "$100"}],
            },
        ], "MAD", "HKG")
        self.assertEqual(parsed, {
            "fees": [
                {"routing": "MAD-DOH-HKG", "cabin": "economy", "amount": 155.7, "currency": "USD", "carrier": "QR", "stops": 1, "legCarriers": "QR+QR"},
                {"routing": "MAD-DOH-HKG", "cabin": "business", "amount": 245.7, "currency": "USD", "carrier": "QR", "stops": 1, "legCarriers": "QR+QR"},
            ]
        })

        nonstop = qatar_fees.parse_articles([
            {
                "heading": "MAD → DOH",
                "items": [
                    {"term": "Economy", "definition": "$120.50"},
                    {"term": "First", "definition": "$1,234.00"},
                ],
            },
        ], "MAD", "DOH")
        self.assertEqual(nonstop["fees"][0]["stops"], 0)
        self.assertEqual(nonstop["fees"][0]["legCarriers"], "QR")
        self.assertEqual(nonstop["fees"][1]["amount"], 1234.0)


if __name__ == "__main__":
    unittest.main()
