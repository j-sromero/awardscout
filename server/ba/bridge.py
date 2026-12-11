#!/usr/bin/env python3
"""Live British Airways and Iberia reward seats for AwardScout, read through avios-cli.

avios-cli (https://github.com/alexechoi/avios-cli, MIT) drives the avios.com reward
finder in a background Chrome window. It only supports BA there; Iberia Club uses the
same finder under its own programme, so this bridge points avios-cli's client at it.
Run this file with the interpreter that avios-cli is installed in
(pipx: ~/.local/share/pipx/venvs/avios-cli/bin/python):

  bridge.py status                        saved BA and Iberia logins (no network)
  bridge.py calendar LON MAD 2027-01 [2027-02]
                                          one live month of BA reward seats, plus the
                                          return month in the same browser session
  bridge.py live iberia MAD JFK 2027-01 [2027-02]
                                          the same for one programme (ba or iberia)
  bridge.py parse < calendar.json         normalise a RewardCalendar dump (tests)
  bridge.py accounts                      every programme's saved login (no network)
  bridge.py balance PROGRAMME             fetch one saved account's Avios balance (individual,
                                          plus household when the account is in one)
  bridge.py login PROGRAMME               log in through a browser window (up to ~10 min)
  bridge.py import PROGRAMME BROWSER [PROFILE]
                                          take the avios.com cookie from a browser profile
  bridge.py profiles                      browsers and profiles that can be imported from
  bridge.py logout PROGRAMME              forget a saved login

It always prints one JSON object on stdout:
  {"ok": true, ...}  or  {"ok": false, "error": {"code": ..., "message": ...}}
"""

from __future__ import annotations

import base64
import contextlib
import dataclasses
import functools
import json
import os
import re
import signal
import sys
import time
from collections.abc import Iterator
from pathlib import Path
from datetime import datetime, timezone
from typing import Any, NoReturn
from urllib.parse import quote, urlparse


def emit(obj: dict[str, Any], status: int = 0) -> NoReturn:
    sys.stdout.write(json.dumps(obj, separators=(",", ":"), ensure_ascii=False) + "\n")
    sys.stdout.flush()
    sys.exit(status)


def fail(code: str, message: str) -> NoReturn:
    emit({"ok": False, "error": {"code": code, "message": message}}, 1)


try:
    import avios
    import avios.rewards as r
    from avios import auth
    from avios.accounts import Account, AccountStore
    from avios.programmes import PROGRAMMES
    from avios.session import NotAuthenticated, SessionExpired
    from httpx import HTTPStatusError
    from playwright.sync_api import Error as PlaywrightError
    from pydantic import ValidationError
except ImportError as exc:  # pragma: no cover - depends on the interpreter
    fail("not_installed", f"avios-cli is not importable from {sys.executable}: {exc}")

CABINS = {
    "economy": r.Cabin.ECONOMY,
    "premium": r.Cabin.PREMIUM_ECONOMY,
    "business": r.Cabin.BUSINESS,
    "first": r.Cabin.FIRST,
}
SESSION_COOKIES = {"ba_session_id", "__session"}
COOKIE_FIELDS = {"name", "value", "domain", "path", "expires", "httpOnly", "secure", "sameSite"}
# avios.com geolocates visitors and keeps the chosen programme only in session
# cookies, so outside the UK the hidden search window drifts to Iberia's login.
PROGRAMME_COOKIES = {
    "AVIOS_OPCO": "BA",
    "AVIOS_OPCO_MARKET": "GB",
    "EXPECTED_AVIOS_OPCO": "BA",
    "EXPECTED_AVIOS_OPCO_MARKET": "GB",
}
SSO_WAIT_S = 45
# Iberia Club on the same finder. avios.com serves it in Spanish (/en-GB redirects to /es-ES).
IB_PROGRAMME_COOKIES = {
    "AVIOS_OPCO": "IB",
    "AVIOS_OPCO_MARKET": "ES",
    "EXPECTED_AVIOS_OPCO": "IB",
    "EXPECTED_AVIOS_OPCO_MARKET": "ES",
}
IB_LOCALE = "es-ES"
FINDER_PATH = "/spend-avios/search-reward-flights"
LIVE_PROGRAMMES = {"ba": "British Airways", "iberia": "Iberia"}
# Whose finder this run searches; avios-cli's own messages are worded for BA.
ACTIVE = "ba"


class Cancelled(BaseException):
    """SIGTERM from the server (cancel or timeout). A BaseException, so avios-cli's broad excepts can't swallow it."""


def on_sigterm(_signum: int, _frame: Any) -> None:
    raise Cancelled()


class LoginRequired(r.RewardSearchAccessError):
    """The airline wants an interactive sign-in again."""


class WrongProgramme(r.RewardSearchAccessError):
    """avios.com sent the search window to another programme."""


def iso(ts: float | None) -> str | None:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec="seconds") if ts else None


def live_account(slug: str) -> Any:
    account = AccountStore().get(slug)
    if account is None:
        raise NotAuthenticated(f"No {LIVE_PROGRAMMES[slug]} login saved. {relogin(slug)}")
    return account


def relogin(slug: str) -> str:
    # avios-cli's own `avios login iberia` opens iberia-avios.com, which no longer resolves; this bridge's login works.
    return f"Log in again under AwardScout Settings → Avios logins (or run `npm run avios-login {slug}`)."


def speak(message: str) -> str:
    """Reword avios-cli's BA-only messages for the programme this run searched, pointing at a login that works."""
    if ACTIVE == "iberia":
        message = message.replace("British Airways", "Iberia")
    return re.sub(r"[Rr]un `avios login (\w+)`\.?", lambda m: relogin(ACTIVE if ACTIVE in LIVE_PROGRAMMES else m.group(1)), message)


# ---------------------------------------------------------------- status


def jwt_expiry(token: str | None) -> float | None:
    try:
        part = (token or "").split(".")[1]
        exp = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))).get("exp")
        return float(exp) if isinstance(exp, (int, float)) else None
    except (IndexError, ValueError, AttributeError):
        return None


def session_expiry(account: Any) -> float | None:
    """When the saved login lapses: the longest-lived session cookie, or the Finnair token's exp."""
    if account.backend == "finnair":
        return jwt_expiry(account.token)
    times = [
        float(c["expires"])
        for c in account.cookies
        if isinstance(c.get("expires"), (int, float)) and c["expires"] > 0
        and (c.get("name") in SESSION_COOKIES or str(c.get("name", "")).startswith("appSession"))
    ]
    if not times and account.slug != "ba":
        times = [
            float(c["expires"])
            for c in account.cookies
            if isinstance(c.get("expires"), (int, float)) and c["expires"] > 0 and "session" in str(c.get("name", "")).lower()
        ]
    return max(times, default=None)


def account_json(slug: str, account: Any) -> dict[str, Any]:
    prog = PROGRAMMES[slug]
    out: dict[str, Any] = {"programme": slug, "name": prog.name, "loggedIn": account is not None, "liveSearch": slug in LIVE_PROGRAMMES}
    if account is not None:
        expires = session_expiry(account)
        out.update(sessionExpires=iso(expires), expired=bool(expires and expires < time.time()))
    return out


def cmd_status() -> NoReturn:
    store = AccountStore()
    live: dict[str, Any] = {}
    for slug in LIVE_PROGRAMMES:
        saved = store.get(slug)
        live[slug] = {"loggedIn": saved is not None}
        if saved is not None:
            expires = session_expiry(saved)
            live[slug].update(sessionExpires=iso(expires), expired=bool(expires and expires < time.time()))
    out: dict[str, Any] = {"ok": True, "version": avios.__version__, "loggedIn": False, "live": live}
    account = store.get("ba")
    if account is None:
        emit(out)
    out.update(
        loggedIn=True,
        programme=account.name or "British Airways",
        opco=account.opco,
        sessionExpires=live["ba"]["sessionExpires"],
        expired=live["ba"]["expired"],
    )
    emit(out)


# ---------------------------------------------------------------- accounts


def can_open_window() -> bool:
    return not sys.platform.startswith("linux") or bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def cmd_accounts() -> NoReturn:
    store = AccountStore()
    emit({
        "ok": True,
        "version": avios.__version__,
        "canOpenWindow": can_open_window(),
        "accounts": [account_json(slug, store.get(slug)) for slug in PROGRAMMES],
    })


def programme_arg(slug: str) -> Any:
    prog = PROGRAMMES.get(slug.lower())
    if prog is None:
        fail("invalid", f"Unknown programme '{slug}'. Choose from: {', '.join(PROGRAMMES)}")
    return prog


def cmd_balance(slug: str) -> NoReturn:
    global ACTIVE
    slug = slug.lower()
    if slug not in ("ba", "iberia", "finnair"):
        fail("invalid", "Balance import supports ba, iberia and finnair.")
    ACTIVE = slug
    account = AccountStore().get(slug)
    if account is None:
        raise NotAuthenticated(f"No {PROGRAMMES[slug].name} login saved. {relogin(slug)}")
    try:
        balance = account.client().get_balance()
    except SessionExpired as exc:
        raise SessionExpired(f"The {PROGRAMMES[slug].name} session was rejected or expired. {relogin(slug)}") from exc
    except HTTPStatusError as exc:
        if exc.response.status_code in (401, 403):
            raise r.RewardSearchAccessError(
                f"{PROGRAMMES[slug].name} rejected the balance request (HTTP {exc.response.status_code}). "
                f"The saved login may need refreshing, or the service may be blocking the request. {relogin(slug)}"
            ) from exc
        raise
    if balance.individual is None and balance.household:
        raise ValueError("The account returned a household balance but no individual balance.")
    individual = balance.individual if balance.individual is not None else balance.balance
    if individual < 0 or (balance.household is not None and balance.household < 0):
        raise ValueError("The account returned a negative Avios balance.")
    emit({"ok": True, "programme": slug, "balance": individual, "household": balance.household})


def verify(account: Any) -> dict[str, Any]:
    """One cheap account-API call (not the reward finder), like `avios login` does after saving."""
    try:
        account.client().get_balance()
        return {"verified": True}
    except Exception as exc:  # noqa: BLE001 - the login is saved either way
        return {"verified": False, "warning": f"Saved, but a test call failed: {exc}"}


# avios.com picks the programme from these cookies (or geolocation when unset); each pin leads to that
# programme's own sign-in page (BA, accounts.iberia.com, accounts.aerlingus.com).
LOGIN_PINS = {"ba": ("BA", "GB"), "iberia": ("IB", "ES"), "aerlingus": ("EI", "IE")}
DASHBOARD_PATH = "/manage-avios/dashboard"


def pin_programme(open_context: Any, opco: str, market: str):
    """Wrap avios-cli's login browser so the login can't drift to the geolocated programme's."""

    def opened(*args: Any, **kwargs: Any) -> Any:
        ctx = open_context(*args, **kwargs)
        expires = time.time() + 30 * 86400
        ctx.add_cookies([
            {"name": k, "value": v, "domain": "www.avios.com", "path": "/", "expires": expires, "secure": True, "sameSite": "Lax"}
            for k, v in {"AVIOS_OPCO": opco, "AVIOS_OPCO_MARKET": market, "EXPECTED_AVIOS_OPCO": opco, "EXPECTED_AVIOS_OPCO_MARKET": market}.items()
        ])
        return ctx

    return opened


def login_message(prog: Any, message: str) -> str:
    """avios-cli's login errors speak to terminal users; say what to do in the app instead."""
    if message.startswith("Timed out waiting for login"):
        return f"The login window closed before the {prog.name} sign-in finished. Log in again and complete it within 5 minutes."
    if "reward-flight login did not" in message:
        return ("Your BA account signed in, but BA's second (reward flights) sign-in didn't finish. Log in again, "
                "complete BA's second prompt, and leave the window open until it closes by itself.")
    return message


def cmd_login(slug: str) -> NoReturn:
    prog = programme_arg(slug)
    if not can_open_window():
        fail("no_display", f"No desktop to open a login window on. Run `npm run avios-login {prog.slug}` in a terminal on a desktop session, or import the login from a browser.")
    if prog.backend == "finnair":
        from avios.finnair import login_finnair_via_browser

        creds = login_finnair_via_browser()
        account = Account.from_programme(prog)
        account.token, account.api_key = creds.token, creds.api_key
        saved = "OAuth session"
    else:
        # BA starts on the reward finder so its second (reward) sign-in happens in the same go. The others
        # start on the dashboard, which asks to sign in (avios-cli's Iberia URL, iberia-avios.com, no longer resolves).
        path = auth.BA_REWARD_SEARCH_PATH if prog.slug == "ba" else DASHBOARD_PATH
        prog = dataclasses.replace(prog, login_url=prog.base_url + path)
        if prog.slug in LOGIN_PINS:
            auth._open_login_context = pin_programme(auth._open_login_context, *LOGIN_PINS[prog.slug])
        try:
            cookies = auth.login_via_browser(prog)
        except auth.LoginError as exc:
            fail("login_failed", login_message(prog, str(exc)))
        account = Account.from_programme(PROGRAMMES[prog.slug], cookies=cookies)
        saved = f"{len(cookies)} cookies"
    AccountStore().save(account)
    emit({"ok": True, **account_json(prog.slug, account), "saved": saved, **verify(account)})


def cmd_import(slug: str, browser: str, profile: str | None) -> NoReturn:
    prog = programme_arg(slug)
    if prog.backend == "finnair":
        fail("invalid", "Finnair signs in with an OAuth token, not browser cookies. Use the login window instead.")
    if browser not in auth.SUPPORTED_BROWSERS:
        fail("invalid", f"Unknown browser '{browser}'. Choose from: {', '.join(auth.SUPPORTED_BROWSERS)}")
    try:
        result = auth.import_from_browser(prog, browser=browser, profile=profile or None)
    except auth.LoginError as exc:
        if str(exc).startswith("No avios.com cookies found"):
            where = BROWSER_NAMES.get(browser, browser) + (f" (profile {profile})" if profile else "")
            fail("not_signed_in", f"{where} has no avios.com session. Sign in to {prog.name} on avios.com in that browser, then import again.")
        fail("not_signed_in", str(exc))
    if not result.authenticated:
        fail("not_signed_in", f"Found {result.count} avios.com cookies in {browser} ({result.profile}), but they aren't a signed-in session. Sign in to {prog.name} on avios.com in that browser first.")
    account = Account.from_programme(prog, cookies=result.cookies)
    AccountStore().save(account)
    emit({"ok": True, **account_json(prog.slug, account), "saved": f"{result.count} cookies from {browser} ({result.profile})", **verify(account)})


BROWSER_NAMES = {"chrome": "Google Chrome", "chromium": "Chromium", "brave": "Brave", "edge": "Microsoft Edge", "firefox": "Firefox", "safari": "Safari"}


def profile_names(browser: str) -> dict[str, str]:
    """Chromium keeps each profile's display name in "Local State"."""
    names: dict[str, str] = {}
    for rel in getattr(auth, "_CHROMIUM_ROOTS", {}).get(browser, []):
        with contextlib.suppress(OSError, ValueError, AttributeError):
            cache = json.loads((Path.home() / rel / "Local State").read_text()).get("profile", {}).get("info_cache", {})
            names.update({k: str(v.get("name") or k) for k, v in cache.items()})
    return names


def cmd_profiles() -> NoReturn:
    browsers = []
    for browser in auth.SUPPORTED_BROWSERS:
        if browser in getattr(auth, "_CHROMIUM_ROOTS", {}):
            try:
                found = auth._profile_cookie_files(browser, None)
            except Exception:  # noqa: BLE001 - a broken profile dir shouldn't hide the others
                found = []
            if found:
                names = profile_names(browser)
                browsers.append({"id": browser, "name": BROWSER_NAMES.get(browser, browser), "profiles": [{"id": p, "name": names.get(p, p)} for p, _ in found]})
        elif browser == "firefox" and any((Path.home() / d).exists() for d in (".mozilla/firefox", "Library/Application Support/Firefox", "AppData/Roaming/Mozilla/Firefox")):
            browsers.append({"id": browser, "name": BROWSER_NAMES[browser], "profiles": []})
    emit({"ok": True, "browsers": browsers})


def cmd_logout(slug: str) -> NoReturn:
    prog = programme_arg(slug)
    emit({"ok": True, "removed": AccountStore().remove(prog.slug), **account_json(prog.slug, None)})


# ---------------------------------------------------------------- live search


def programme_cookies(session: Any, present: set[str], pins: dict[str, str] = PROGRAMME_COOKIES, sid_name: str = "ba_session_id") -> list[dict[str, Any]]:
    host = urlparse(session.base_url).hostname or "www.avios.com"
    expires = time.time() + 30 * 86400
    stored = {str(c.get("name")): c for c in session.browser_cookies()}
    pinned = dict(pins)
    lang = stored.get("AVIOS_OPCO_LANG")
    if lang and lang.get("value"):
        pinned["AVIOS_OPCO_LANG"] = lang["value"]
    out: list[dict[str, Any]] = [
        {"name": name, "value": value, "domain": host, "path": "/", "expires": expires, "secure": True, "sameSite": "Lax"}
        for name, value in pinned.items()
    ]
    # avios-cli only seeds a brand-new Chrome profile; restore the app session if the profile lost it.
    sid = stored.get(sid_name)
    if sid_name not in present and sid and sid.get("value"):
        cookie = {k: v for k, v in sid.items() if k in COOKIE_FIELDS}
        if not cookie.get("expires") or cookie["expires"] <= 0:
            cookie.pop("expires", None)
        cookie.setdefault("path", "/")
        out.append(cookie)
    return out


def minimize_search_window(page: Any) -> None:
    try:
        cdp = page.context.new_cdp_session(page)
        try:
            window_id = cdp.send("Browser.getWindowForTarget")["windowId"]
            cdp.send("Browser.setWindowBounds", {"windowId": window_id, "bounds": {"windowState": "minimized"}})
        finally:
            cdp.detach()
    except (PlaywrightError, KeyError) as exc:
        print(f"WARNING: Could not minimize the BA live-search Chrome window: {exc}", file=sys.stderr, flush=True)


def make_warm(session: Any):
    """Replacement for avios-cli's warm-up: pin the BA programme and wait out BA's sign-in redirects."""

    def warm(page: Any, base_url: str) -> None:
        minimize_search_window(page)
        ctx = page.context
        ctx.add_cookies(programme_cookies(session, {str(c.get("name")) for c in ctx.cookies()}))
        target = base_url + r.REWARD_SEARCH_PAGE
        response = page.goto(target, wait_until="domcontentloaded", timeout=r.NAVIGATION_TIMEOUT_MS)
        if response is not None and response.status in (403, 429):
            raise r.RewardSearchBlockedError(getattr(r, "_BLOCKED_ADVICE", "Blocked by British Airways' bot protection."))
        # BA re-authenticates silently through accounts.britishairways.com before landing back on the finder.
        deadline = time.time() + SSO_WAIT_S
        while time.time() < deadline:
            if page.url.startswith(target):
                with contextlib.suppress(Exception):
                    if "search reward flights" in page.title().lower():
                        break
            page.wait_for_timeout(500)
        where = page.url.split("?")[0]
        if not where.startswith(target):
            if "iberia" in where:
                raise WrongProgramme("avios.com switched the search to Iberia. Log in to British Airways again under AwardScout Settings → Avios logins and sign in through British Airways.")
            raise LoginRequired(f"British Airways asked to sign in again. {relogin('ba')}")
        with contextlib.suppress(Exception):
            page.wait_for_load_state("networkidle", timeout=20_000)
        page.wait_for_timeout(r.SENSOR_SETTLE_MS)

    return warm


def ib_state_tree(locale: str, *, results_segment: bool) -> str:
    """Iberia's next-router-state-tree, as its finder sends it (the segment flags differ from BA's)."""
    page: list[Any] = ["__PAGE__", {}, None, None, 0]
    inner: dict[str, Any] = {"children": ["results", {"children": page}, None, None, 0]} if results_segment else {"children": page}
    finder: list[Any] = ["spend-avios", {"children": ["search-reward-flights", inner, None, None, 4]}, None, None, 8]
    tree: list[Any] = ["", {"children": [["locale", locale, "d", None], {"children": [["opco", "IB", "d", None], {"children": finder}, None, None, 8]}, None, None, 8]}, None, None, 24]
    return quote(json.dumps(tree, separators=(",", ":")), safe="")


def use_iberia_finder(locale: str) -> None:
    """Point avios-cli's reward client at Iberia's side of the finder (it reads these at call time)."""
    r.LOCALE = locale
    r.OPCO_SEGMENT = "IB"
    r.REWARD_SEARCH_PAGE = f"/{locale}{FINDER_PATH}"
    r.REWARD_FLIGHT_RESULTS = f"/{locale}{FINDER_PATH}/results"
    r.NEXT_URL_SEARCH = f"/{locale}/IB{FINDER_PATH}"
    r._state_tree = functools.partial(ib_state_tree, locale)


def finder_locale(url: str, base_url: str) -> str | None:
    """"es-ES" for https://www.avios.com/es-ES/spend-avios/search-reward-flights; None anywhere else."""
    where = urlparse(url)
    if where.hostname != urlparse(base_url).hostname:
        return None
    head, _, rest = where.path.lstrip("/").partition("/")
    return head if re.fullmatch(r"[a-z]{2}-[A-Z]{2}", head) and "/" + rest.rstrip("/") == FINDER_PATH else None


def warm_iberia(session: Any, page: Any) -> None:
    """Pin Iberia, load its finder once (Akamai's sensor needs a real page) and adopt the locale it lands on."""
    ctx = page.context
    ctx.add_cookies(programme_cookies(session, {str(c.get("name")) for c in ctx.cookies()}, IB_PROGRAMME_COOKIES, "ib_session_id"))
    base = session.base_url
    response = page.goto(f"{base}/{IB_LOCALE}{FINDER_PATH}", wait_until="domcontentloaded", timeout=r.NAVIGATION_TIMEOUT_MS)
    if response is not None and response.status in (403, 429):
        raise r.RewardSearchBlockedError(speak(getattr(r, "_BLOCKED_ADVICE", "Blocked by Iberia's bot protection.")))
    # A lapsed session bounces through accounts.iberia.com, which may sign back in silently.
    deadline = time.time() + SSO_WAIT_S
    while time.time() < deadline and finder_locale(page.url, base) is None:
        page.wait_for_timeout(500)
    with contextlib.suppress(Exception):
        page.wait_for_load_state("networkidle", timeout=20_000)
    locale = finder_locale(page.url, base)
    if locale is None:
        if "britishairways" in (urlparse(page.url).hostname or ""):
            raise WrongProgramme("avios.com switched the search to British Airways. Log in to Iberia again under AwardScout Settings → Avios logins and sign in through Iberia.")
        raise LoginRequired(f"Iberia asked to sign in again. {relogin('iberia')}")
    use_iberia_finder(locale)
    page.wait_for_timeout(r.SENSOR_SETTLE_MS)


@contextlib.contextmanager
def iberia_search_session(session: Any) -> Iterator[Any]:
    """avios-cli's reward_search_session (BA only) for Iberia: its own Chrome profile, pins and warm-up."""
    profile = str(session.settings.config_dir / "chrome-profile" / "iberia")
    try:
        with auth._import_sync_playwright()() as pw:
            ctx = auth._open_login_context(pw, headless=False, user_data_dir=profile, user_agent=session.settings.user_agent, background=True)
            try:
                page = ctx.new_page()
                page.set_default_timeout(r.FETCH_TIMEOUT_MS)
                warm_iberia(session, page)
                yield r.RewardSearchSession(r._BrowserTransport(page, session.base_url, r._Throttle()), session.settings)
            finally:
                ctx.close()
    except auth.LoginError as exc:
        raise r.RewardSearchAccessError(str(exc)) from exc
    except (r.RewardSearchError, SessionExpired):
        raise
    except Exception as exc:
        raise r.RewardSearchAccessError(f"Chrome could not fetch Iberia reward flights. {relogin('iberia')} Then retry.") from exc


def search_session(slug: str, session: Any) -> Any:
    if slug == "iberia":
        return iberia_search_session(session)
    return r.reward_search_session(session, page_factory=make_warm(session))


def cabin_seats(flight: Any, cabin: Any, *, include_price: bool = False) -> dict[str, Any] | None:
    seats = flight.seats_for(cabin)
    if seats <= 0:
        return None
    rows = [x for x in flight.availability_for(cabin) if x.seats_available > 0]
    prices = [x.price.adult for x in rows if include_price and x.price is not None and x.price.adult > 0]
    return {"seats": seats, "rbd": sorted({x.rbd for x in rows if x.rbd}), "voucherOnly": flight.voucher_only_for(cabin), **({"liveAvios": min(prices)} if prices else {})}


def segment(flight: Any, *, include_price: bool = False) -> dict[str, Any]:
    op = flight.operating or flight.marketing
    cabins = {key: c for key, cabin in CABINS.items() if (c := cabin_seats(flight, cabin, include_price=include_price))}
    equipment = (flight.model_extra or {}).get("equipment")
    return {
        "from": flight.departure_airport,
        "to": flight.arrival_airport,
        "fromCity": flight.departure_city,
        "toCity": flight.arrival_city,
        "depart": flight.departure_time,
        "arrive": flight.arrival_time,
        "duration": flight.duration,
        "carrier": flight.marketing.carrier,
        "flight": f"{flight.marketing.carrier}{flight.marketing.flight_number}",
        "operator": op.carrier,
        "operatorFlight": f"{op.carrier}{op.flight_number}",
        "peak": flight.peak,
        **({"equipment": equipment} if isinstance(equipment, str) else {}),
        "cabins": cabins,
    }


def journey(item: Any) -> dict[str, Any]:
    segments = [segment(f, include_price=len(item.flights) == 1) for f in item.flights]
    cabins: dict[str, Any] = {}
    for key in CABINS:
        per = [s["cabins"].get(key) for s in segments]
        if segments and all(per):
            cabins[key] = {"seats": min(p["seats"] for p in per), "voucherOnly": any(p["voucherOnly"] for p in per), **({"liveAvios": per[0]["liveAvios"]} if len(per) == 1 and "liveAvios" in per[0] else {})}
    return {
        "direct": len(segments) == 1,
        "duration": item.total_duration or sum(s["duration"] for s in segments),
        "peak": any(s["peak"] for s in segments),
        "segments": segments,
        "cabins": cabins,
    }


def normalise(cal: Any) -> dict[str, Any]:
    days = []
    for key in sorted(cal.days):
        day = cal.days[key]
        days.append({
            "date": day.date,
            "level": day.availability_level,
            "outOfRange": day.out_of_range,
            "journeyCount": len(day.journeys),
            "journeys": [j for j in (journey(x) for x in day.journeys) if j["cabins"]],
        })
    return {
        "ok": True,
        "source": "avios-cli",
        "version": avios.__version__,
        "fetchedAt": iso(time.time()),
        "origin": cal.origin,
        "destination": cal.destination,
        "month": cal.month,
        "originCity": cal.origin_city_name,
        "destinationCity": cal.destination_city_name,
        "monthsAvailable": list(cal.months_available),
        "days": days,
    }


def cmd_live(slug: str, origin: str, destination: str, month: str, return_month: str | None = None) -> NoReturn:
    global ACTIVE
    slug = slug.lower()
    if slug not in LIVE_PROGRAMMES:
        fail("invalid", f"Live search supports {' and '.join(LIVE_PROGRAMMES)}, not '{slug}'.")
    ACTIVE = slug
    session = live_account(slug).session()
    query = r.RewardSearchQuery(origin=origin.upper(), destination=destination.upper(), month=month)
    with search_session(slug, session) as search:
        out = normalise(search.search(query))
        if return_month:
            # Same browser session, as `avios flights --return-month` does; a failed return leg keeps the outbound.
            back = r.RewardSearchQuery(origin=destination.upper(), destination=origin.upper(), month=return_month)
            try:
                out["return"] = {"ok": True, **normalise(search.search(back))}
            except Exception as exc:  # noqa: BLE001
                code, message = classify(exc)
                out["return"] = {"ok": False, "error": {"code": code, "message": message}}
    emit(out)


def cmd_calendar(origin: str, destination: str, month: str, return_month: str | None = None) -> NoReturn:
    cmd_live("ba", origin, destination, month, return_month)


def cmd_price_day(origin: str, destination: str, departure_date: str) -> NoReturn:
    global ACTIVE
    ACTIVE = "ba"
    query = r.RewardSearchQuery(origin=origin.upper(), destination=destination.upper(), month=departure_date[:7])
    with search_session("ba", live_account("ba").session()) as search:
        emit(normalise(search.search(query, departure_date=departure_date)))


def cmd_parse() -> NoReturn:
    emit(normalise(r.RewardCalendar.model_validate(json.load(sys.stdin))))


def classify(exc: Exception) -> tuple[str, str]:
    """Map an avios-cli failure to the bridge's error codes."""
    for kinds, code in (
        (NotAuthenticated, "not_logged_in"),
        (SessionExpired, "expired"),
        ((r.UnsupportedProgramme, WrongProgramme), "wrong_programme"),
        (LoginRequired, "login_required"),
        (r.RewardSearchBlockedError, "blocked"),
        (r.RewardSearchRangeError, "out_of_range"),
        (r.RewardSearchAccessError, "access"),
        (r.RewardSearchProtocolError, "protocol"),
        (auth.LoginError, "login_failed"),
    ):
        if isinstance(exc, kinds):
            return code, speak(str(exc))
    if isinstance(exc, (ValidationError, ValueError)):
        return "invalid", speak(str(exc).splitlines()[0]) if str(exc) else type(exc).__name__
    if isinstance(exc, r.RewardSearchError):
        return "error", speak(str(exc))
    return "error", f"{type(exc).__name__}: {exc}"


COMMANDS: dict[str, tuple[Any, int, int]] = {
    "status": (cmd_status, 0, 0),
    "calendar": (cmd_calendar, 3, 4),
    "price-day": (cmd_price_day, 3, 3),
    "live": (cmd_live, 4, 5),
    "parse": (cmd_parse, 0, 0),
    "accounts": (cmd_accounts, 0, 0),
    "balance": (cmd_balance, 1, 1),
    "login": (cmd_login, 1, 1),
    "import": (cmd_import, 2, 3),
    "profiles": (cmd_profiles, 0, 0),
    "logout": (cmd_logout, 1, 1),
}


def main(argv: list[str]) -> NoReturn:
    signal.signal(signal.SIGTERM, on_sigterm)
    try:
        cmd = COMMANDS.get(argv[0]) if argv else None
        if cmd is None or not cmd[1] <= len(argv) - 1 <= cmd[2]:
            fail("invalid", "usage: bridge.py status | calendar ORIGIN DESTINATION YYYY-MM [RETURN-YYYY-MM] | live ba|iberia ORIGIN DESTINATION YYYY-MM [RETURN-YYYY-MM] | parse | accounts | login PROGRAMME | import PROGRAMME BROWSER [PROFILE] | profiles | logout PROGRAMME")
        fn, _, most = cmd
        args = argv[1:]
        if fn is cmd_import and len(args) == 2:
            args.append(None)
        fn(*args)
    except Cancelled:
        fail("cancelled", "Stopped.")
    except Exception as exc:  # noqa: BLE001 - every failure must still come back as JSON
        fail(*classify(exc))


if __name__ == "__main__":
    main(sys.argv[1:])
