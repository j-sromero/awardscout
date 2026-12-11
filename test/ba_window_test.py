import contextlib
import importlib.util
import io
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

spec = importlib.util.spec_from_file_location("ba_bridge", Path(__file__).resolve().parents[1] / "server/ba/bridge.py")
assert spec and spec.loader
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class SearchWindowTests(unittest.TestCase):
    def setUp(self):
        self.page = MagicMock()
        self.cdp = self.page.context.new_cdp_session.return_value
        self.cdp.send.return_value = {"windowId": 42}

    def test_minimizes_only_the_search_page_window_and_detaches(self):
        bridge.minimize_search_window(self.page)
        self.page.context.new_cdp_session.assert_called_once_with(self.page)
        self.assertEqual(self.cdp.send.call_args_list[0].args, ("Browser.getWindowForTarget",))
        self.cdp.send.assert_any_call("Browser.setWindowBounds", {
            "windowId": 42, "bounds": {"windowState": "minimized"},
        })
        self.cdp.detach.assert_called_once_with()

    def test_failure_is_reported_without_stopping_search_and_detaches(self):
        self.cdp.send.side_effect = bridge.PlaywrightError("unsupported")
        stderr = io.StringIO()
        with contextlib.redirect_stderr(stderr):
            bridge.minimize_search_window(self.page)
        self.assertIn("Could not minimize the BA live-search Chrome window", stderr.getvalue())
        self.cdp.detach.assert_called_once_with()

    def test_ba_warmup_minimizes_before_navigating(self):
        session = MagicMock(base_url="https://example.test")
        session.browser_cookies.return_value = []
        self.page.context.cookies.return_value = []
        self.page.url = session.base_url + bridge.r.REWARD_SEARCH_PAGE
        self.page.title.return_value = "Search reward flights"
        self.page.goto.return_value.status = 200
        calls = MagicMock()
        calls.attach_mock(self.cdp, "cdp")
        calls.attach_mock(self.page, "page")
        bridge.make_warm(session)(self.page, session.base_url)
        self.assertLess(
            calls.mock_calls.index(unittest.mock.call.cdp.send("Browser.setWindowBounds", {
                "windowId": 42, "bounds": {"windowState": "minimized"},
            })),
            next(i for i, call in enumerate(calls.mock_calls) if call[0] == "page.goto"),
        )

    def test_ba_warmup_continues_when_minimization_is_unsupported(self):
        session = MagicMock(base_url="https://example.test")
        session.browser_cookies.return_value = []
        self.page.context.cookies.return_value = []
        self.page.context.new_cdp_session.side_effect = bridge.PlaywrightError("unsupported")
        self.page.url = session.base_url + bridge.r.REWARD_SEARCH_PAGE
        self.page.title.return_value = "Search reward flights"
        self.page.goto.return_value.status = 200
        with contextlib.redirect_stderr(io.StringIO()) as stderr:
            bridge.make_warm(session)(self.page, session.base_url)
        self.assertIn("Could not minimize", stderr.getvalue())
        self.page.goto.assert_called_once()

    def test_login_does_not_minimize(self):
        with (
            patch.object(bridge, "can_open_window", return_value=True),
            patch.object(bridge, "minimize_search_window") as minimize,
            patch.object(bridge.auth, "_open_login_context"),
            patch.object(bridge.auth, "login_via_browser", side_effect=bridge.auth.LoginError("test")),
            contextlib.redirect_stdout(io.StringIO()),
        ):
            with self.assertRaises(SystemExit):
                bridge.cmd_login("ba")
            minimize.assert_not_called()


if __name__ == "__main__":
    unittest.main()
