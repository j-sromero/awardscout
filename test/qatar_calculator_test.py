import importlib.util
import unittest
from pathlib import Path
from unittest.mock import MagicMock, call, patch


spec = importlib.util.spec_from_file_location(
    "qatar_calculator", Path(__file__).resolve().parents[1] / "scripts/qatar-calculator.py"
)
calculator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(calculator)


class BrowserWindowTests(unittest.TestCase):
    def test_minimizes_window_before_use(self):
        page = MagicMock()
        session = page.context.new_cdp_session.return_value
        session.send.side_effect = [
            {"windowId": 123}, {},
            {"bounds": {"windowState": "normal"}},
            {"bounds": {"windowState": "minimized"}},
        ]
        with patch.object(calculator.time, "sleep"):
            calculator.minimize_window(page)
        session.send.assert_has_calls([
            call("Browser.getWindowForTarget"),
            call("Browser.setWindowBounds", {"windowId": 123, "bounds": {"windowState": "minimized"}}),
            call("Browser.getWindowBounds", {"windowId": 123}),
            call("Browser.getWindowBounds", {"windowId": 123}),
        ])
        session.detach.assert_called_once()

    def test_reports_failure_to_minimize(self):
        page = MagicMock()
        session = page.context.new_cdp_session.return_value
        session.send.side_effect = [{"windowId": 123}, {}]
        with patch.object(calculator.time, "monotonic", side_effect=[0, 5]):
            with self.assertRaisesRegex(RuntimeError, "Could not minimize"):
                calculator.minimize_window(page)
        session.detach.assert_called_once()


class AirportSelectionTests(unittest.TestCase):
    def test_selects_exact_airport_with_keyboard(self):
        page = MagicMock()
        entry = page.locator.return_value
        suggestions = entry.locator.return_value.locator.return_value
        suggestions.all_text_contents.return_value = [
            "Melbourne - Melbourne Orlando International Airport(MLB) - United States",
            "Melbourne - Melbourne International Airport(MEL) - Australia",
            "Melbourne - Avalon Airport(AVV) - Australia",
        ]
        entry.input_value.return_value = "Melbourne(MEL)"

        calculator.choose_airport(page, "to", "MEL")

        entry.press.assert_has_calls([call("ArrowDown"), call("ArrowDown"), call("Enter")])
        self.assertEqual(entry.press.call_count, 3)

    def test_rejects_missing_or_wrong_selection(self):
        with self.assertRaisesRegex(RuntimeError, "did not offer airport MEL"):
            calculator.suggestion_index(["Melbourne(MLB)"], "MEL")
        page = MagicMock()
        entry = page.locator.return_value
        entry.locator.return_value.locator.return_value.all_text_contents.return_value = ["Melbourne(MEL)"]
        entry.input_value.return_value = "Melbourne(MLB)"
        with self.assertRaisesRegex(RuntimeError, "did not select MEL"):
            calculator.choose_airport(page, "to", "MEL")


if __name__ == "__main__":
    unittest.main()
