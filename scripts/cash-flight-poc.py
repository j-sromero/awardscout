import argparse
import dataclasses
import datetime
import json
import signal
import sys
from pathlib import Path
from urllib.parse import urlparse

from fast_flights import FlightQuery, Passengers, create_query, fetch_flights_html
from fast_flights.parser import parse_js
from selectolax.lexbor import LexborHTMLParser


def parse_results(html):
    document = LexborHTMLParser(html)
    script = document.css_first(r"script.ds\:1")
    if script is None:
        title = document.css_first("title")
        page_title = title.text() if title else "unknown page"
        raise RuntimeError(
            f"Google returned '{page_title}', not flight data. "
            "Consent, blocking or a changed page format may require manual browser use. "
            "No access-control bypass was attempted."
        )
    payload, _ = json.JSONDecoder().raw_decode(script.text().split("data:", 1)[1].lstrip())
    if len(payload) < 8:
        raise RuntimeError("Google returned an error instead of flight results. Try again later; no fare was inferred.")
    entries = [entry for section in payload[2:4] if section for entry in (section[0] or [])]
    priced_entries = []
    for entry in entries:
        if not isinstance(entry, list) or len(entry) < 2 or not isinstance(entry[1], list) or not entry[1]:
            raise RuntimeError("Google returned an unrecognized fare format; no fare was inferred.")
        price_data = entry[1][0]
        if price_data is None or price_data == []:
            continue
        if not isinstance(price_data, list) or len(price_data) < 2:
            raise RuntimeError("Google returned an unrecognized fare format; no fare was inferred.")
        if price_data[1] is not None:
            priced_entries.append(entry)
    if entries and not priced_entries:
        raise RuntimeError("Google returned itineraries without cash prices; no fare was inferred.")
    # Published 3.1.0 only reads section 3; Google also puts best flights in section 2.
    payload[2] = None
    payload[3] = [priced_entries]
    return priced_entries, parse_js(f"data:{json.dumps(payload)},")

def itinerary_data(entries, results):
    output = []
    for entry, result in zip(entries, results, strict=True):
        item = dataclasses.asdict(result)
        item["flightNumbers"] = [
            f"{segment[22][0]}{segment[22][1]}" if len(segment) > 22 and segment[22] else ""
            for segment in entry[0][2]
        ]
        output.append(item)
    return output


def browser_html(url, profile, headed=False):
    from playwright.sync_api import sync_playwright

    profile.mkdir(parents=True, exist_ok=True, mode=0o700)
    with sync_playwright() as playwright:
        context = playwright.chromium.launch_persistent_context(
            str(profile.resolve()), headless=not headed, locale="en-US"
        )
        try:
            page = context.new_page()
            page.set_default_timeout(20000)
            page.goto(url, wait_until="domcontentloaded", timeout=30000)
            if urlparse(page.url).hostname == "consent.google.com":
                print("Google consent: selecting Reject all.", file=sys.stderr)
                page.get_by_role("button", name="Reject all", exact=True).click()
                page.wait_for_function("location.hostname === 'www.google.com'", timeout=30000)
            if "/sorry/" in page.url:
                raise RuntimeError("Google blocked the search; no CAPTCHA bypass will be attempted.")
            page.locator(r"script.ds\:1").wait_for(state="attached", timeout=30000)
            return page.content()
        finally:
            context.close()


def main():
    def interrupted(signum, frame):
        raise RuntimeError("Cash-flight search timed out or was stopped.")

    signal.signal(signal.SIGTERM, interrupted)
    parser = argparse.ArgumentParser(description="Experimental Google Flights cash search; no paid integrations.")
    parser.add_argument("--origin", default="MAD")
    parser.add_argument("--destination", default="MLE")
    parser.add_argument("--date", default="2027-05-25")
    parser.add_argument("--adults", type=int, default=1, choices=range(1, 10))
    parser.add_argument("--cabin", default="business", choices=["economy", "premium-economy", "business", "first"])
    parser.add_argument("--currency", default="EUR")
    parser.add_argument("--departure-hour", type=int, choices=range(24), help="Narrow first departure to this hour to reveal flights omitted from broad results.")
    parser.add_argument("--departure-end-hour", type=int, choices=range(1, 25), help="Optional exclusive end hour for a wider departure window.")
    parser.add_argument("--html-file", type=Path, help="Parse a saved Google Flights page after manual consent; no network request.")
    parser.add_argument("--browser", action="store_true", help="Use local Chromium and automatically choose Reject all on Google consent.")
    parser.add_argument("--headed", action="store_true", help="Show Chromium when using --browser.")
    parser.add_argument("--profile", type=Path, default=Path.home() / ".local/share/awardscout/cash-poc-browser")
    args = parser.parse_args()
    if args.html_file and args.browser:
        parser.error("--html-file and --browser cannot be combined.")
    if args.headed and not args.browser:
        parser.error("--headed requires --browser.")
    if args.departure_end_hour is not None and (args.departure_hour is None or args.departure_end_hour <= args.departure_hour):
        parser.error("--departure-end-hour requires an earlier --departure-hour.")
    datetime.date.fromisoformat(args.date)
    for code in [args.origin, args.destination, args.currency]:
        if len(code) != 3 or not code.isascii() or not code.isalpha():
            parser.error("Airport and currency codes must contain three ASCII letters.")
    query = create_query(
        flights=[FlightQuery(date=args.date, from_airport=args.origin.upper(), to_airport=args.destination.upper(),
            earliest_departure_hour=args.departure_hour,
            latest_departure_hour=args.departure_end_hour if args.departure_end_hour is not None
                else None if args.departure_hour is None else args.departure_hour + 1)],
        passengers=Passengers(adults=args.adults),
        seat=args.cabin,
        trip="one-way",
        language="en",
        currency=args.currency.upper(),
    )
    print(f"Searching {query.url()}", file=sys.stderr)
    if args.html_file:
        html = args.html_file.read_text()
    elif args.browser:
        html = browser_html(query.url(), args.profile, args.headed)
    else:
        html = fetch_flights_html(query)
    entries, results = parse_results(html)
    if not results:
        raise RuntimeError("Search returned no itineraries; this does not confirm that no flights exist.")
    print(json.dumps({
        "provider": "Google Flights via fast-flights (unofficial)",
        "parsedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "observedAt": None if args.html_file else datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "query": {key: value for key, value in vars(args).items() if key not in ("html_file", "profile", "browser", "headed")},
        "inputMode": "saved-browser-page" if args.html_file else "local-browser" if args.browser else "direct-request",
        "searchUrl": query.url(),
        "warnings": [
            "Observed search prices, not confirmed checkout fares.",
            "Requested cabin does not establish the cabin on every segment.",
            "Exact award matching requires flight identifiers and per-segment cabin data.",
        ],
        "itineraries": itinerary_data(entries, results),
    }, indent=2))


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as error:
        print(f"Cash search error: {error}", file=sys.stderr)
        sys.exit(1)
