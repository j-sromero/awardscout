#!/usr/bin/env python3
"""Read Alaska's public one-way award calendar through its visible browser UI."""

import argparse
import calendar
import datetime as dt
import json
import os
import re
import shutil
import signal
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse

from playwright.sync_api import TimeoutError as PlaywrightTimeoutError, sync_playwright


BASE_URL = "https://www.alaskaair.com/search/calendar"
DEFAULT_PROFILE = Path.home() / ".local/share/awardscout/alaska-browser"
FARE_TYPES = {
    "business": "Business",
}
DAY_SELECTOR = '[data-testid="loaded-calendar"] button.day, [data-testid="loaded-calendar"] button.unavailable-day'
MANUAL_CHALLENGE_TIMEOUT_MS = 10 * 60 * 1000
DATE_RE = re.compile(r"\b([A-Z][a-z]{2}) (\d{1,2}), (\d{4})\b")
FARE_RE = re.compile(r"Fare:\s*([\d,.]+)\s*(k)?\s*\+\s*\$([\d,.]+)", re.I)


def build_url(origin, destination, month, adults=2, cabin="business", selected_date=None):
    if not re.fullmatch(r"[A-Z]{3}", origin) or not re.fullmatch(r"[A-Z]{3}", destination):
        raise ValueError("Airport codes must be three uppercase letters.")
    if origin == destination:
        raise ValueError("Origin and destination must differ.")
    try:
        dt.date.fromisoformat(f"{month}-01")
    except ValueError as exc:
        raise ValueError("Month must be YYYY-MM.") from exc
    selected_date = selected_date or f"{month}-01"
    try:
        parsed_date = dt.date.fromisoformat(selected_date)
    except ValueError as exc:
        raise ValueError("Selected date must be YYYY-MM-DD.") from exc
    if not selected_date.startswith(f"{month}-"):
        raise ValueError("Selected date must be inside the requested month.")
    if not 1 <= adults <= 8:
        raise ValueError("Adults must be between 1 and 8.")
    if cabin not in FARE_TYPES:
        raise ValueError(f"Cabin must be one of: {', '.join(FARE_TYPES)}.")

    params = {
        "O": origin,
        "D": destination,
        "OD": parsed_date.isoformat(),
        "A": adults,
        "RT": "false",
        "RequestType": "Calendar",
        "ShoppingMethod": "onlineaward",
        "int": "flightresultsmicrosite:viewby-calendar",
        "locale": "en-us",
        "CM": month,
        "FareType": FARE_TYPES[cabin],
    }
    return f"{BASE_URL}?{urlencode(params)}"


def parse_day_label(label):
    date_match = DATE_RE.search(label)
    if not date_match:
        raise ValueError(f"Could not read a calendar date from Alaska label: {label!r}")
    date = dt.datetime.strptime(" ".join(date_match.groups()), "%b %d %Y").date().isoformat()
    fare_match = FARE_RE.search(label)
    if not fare_match:
        if "unavailable" in label.lower():
            return {"date": date, "available": False}
        raise ValueError(f"Could not read an award fare from Alaska label: {label!r}")

    points = float(fare_match.group(1).replace(",", ""))
    if fare_match.group(2):
        points *= 1000
    taxes = float(fare_match.group(3).replace(",", ""))
    return {
        "date": date,
        "available": True,
        "pointsPerPerson": int(points),
        "usdTaxesPerPerson": taxes,
    }


def is_challenge_page(text):
    return bool(re.search(r"\bcaptcha\b|characters seen in the image|verify you are human", text, re.I))


def validate_page_url(actual, expected):
    a, e = urlparse(actual), urlparse(expected)
    if (a.scheme, a.netloc, a.path) != (e.scheme, e.netloc, e.path):
        raise RuntimeError("Alaska navigated away from the requested calendar.")
    actual_query, expected_query = parse_qs(a.query), parse_qs(e.query)
    for key in ("O", "D", "OD", "A", "RT", "ShoppingMethod", "CM", "FareType"):
        if actual_query.get(key) != expected_query.get(key):
            raise RuntimeError(f"Alaska changed the requested calendar parameter: {key}.")


def default_profile():
    configured = os.environ.get("ALASKA_CALENDAR_PROFILE", "").strip()
    return Path(configured).expanduser() if configured else DEFAULT_PROFILE


def read_calendar(origin, destination, month, adults, cabin, selected_date, profile=None):
    url = build_url(origin, destination, month, adults, cabin, selected_date)
    profile_dir = (profile or default_profile()).expanduser().resolve()
    profile_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    with sync_playwright() as playwright:
        options = {"headless": False, "locale": "en-US"}
        chrome = shutil.which("google-chrome") or shutil.which("chromium")
        if chrome:
            options["executable_path"] = chrome
        context = playwright.chromium.launch_persistent_context(str(profile_dir), **options)
        try:
            page = context.pages[0] if context.pages else context.new_page()
            page.set_default_timeout(30000)
            response = page.goto(url, wait_until="domcontentloaded", timeout=45000)
            if not response or response.status != 200:
                status = response.status if response else "no response"
                raise RuntimeError(f"Alaska returned HTTP {status}.")

            initial_text = " ".join(page.locator("body").inner_text().split())
            if is_challenge_page(initial_text):
                print("Alaska presented a CAPTCHA. Resolve it in the visible browser; waiting up to 10 minutes.", file=sys.stderr, flush=True)
                try:
                    page.locator(DAY_SELECTOR).first.wait_for(
                        state="visible", timeout=MANUAL_CHALLENGE_TIMEOUT_MS
                    )
                except PlaywrightTimeoutError as exc:
                    raise RuntimeError("Alaska's CAPTCHA was not resolved within 10 minutes.") from exc

            days = page.locator(DAY_SELECTOR)
            try:
                days.first.wait_for(state="visible")
            except PlaywrightTimeoutError as exc:
                title = page.title()
                excerpt = " ".join(page.locator("body").inner_text().split())[:500]
                if is_challenge_page(excerpt):
                    print("Alaska presented a CAPTCHA. Resolve it in the visible browser; waiting up to 10 minutes.", file=sys.stderr, flush=True)
                    try:
                        days.first.wait_for(state="visible", timeout=MANUAL_CHALLENGE_TIMEOUT_MS)
                    except PlaywrightTimeoutError as challenge_exc:
                        raise RuntimeError("Alaska's CAPTCHA was not resolved within 10 minutes.") from challenge_exc
                else:
                    raise RuntimeError(
                        f"Alaska's calendar did not render (title: {title!r}; page: {excerpt!r})."
                    ) from exc
            validate_page_url(page.url, url)
            labels = days.evaluate_all(
                "(elements) => elements.map((element) => element.getAttribute('aria-label'))"
            )
            if not labels or any(not label for label in labels):
                raise RuntimeError("Alaska's calendar did not expose accessible day labels.")
            parsed = [parse_day_label(label) for label in labels]
            expected_prefix = f"{month}-"
            if any(not day["date"].startswith(expected_prefix) for day in parsed):
                raise RuntimeError("Alaska returned calendar dates outside the requested month.")
            year, month_number = map(int, month.split("-"))
            expected = [f"{month}-{day:02d}" for day in range(1, calendar.monthrange(year, month_number)[1] + 1)]
            if [day["date"] for day in parsed] != expected:
                raise RuntimeError("Alaska's calendar returned an incomplete month.")

            return {
                "origin": origin,
                "destination": destination,
                "month": month,
                "adults": adults,
                "cabin": cabin,
                "source": url,
                "retrievedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
                "fareBasis": "per person, one way",
                "days": parsed,
            }
        finally:
            context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="Three-letter origin airport code")
    parser.add_argument("destination", help="Three-letter destination airport code")
    parser.add_argument("month", help="Calendar month in YYYY-MM format")
    parser.add_argument("--date", dest="selected_date", help="Selected day in that month (YYYY-MM-DD)")
    parser.add_argument("--adults", type=int, default=2)
    parser.add_argument("--cabin", choices=FARE_TYPES, default="business")
    parser.add_argument("--profile", type=Path, help="Dedicated browser profile directory")
    args = parser.parse_args()
    result = read_calendar(
        args.origin, args.destination, args.month, args.adults, args.cabin, args.selected_date, args.profile
    )
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    try:
        def terminate(_signal, _frame):
            raise SystemExit("Alaska calendar search cancelled.")
        signal.signal(signal.SIGTERM, terminate)
        main()
    except Exception as exc:
        print(f"Alaska calendar error: {exc}", file=sys.stderr)
        sys.exit(1)
