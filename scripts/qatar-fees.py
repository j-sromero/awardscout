import argparse
import json
import re
import sys
import time

from playwright.sync_api import sync_playwright


URL = "https://www.awardsplanner.com/qatar-award-fee-checker"


def minimize_window(page):
    session = page.context.new_cdp_session(page)
    window_id = session.send("Browser.getWindowForTarget")["windowId"]
    session.send("Browser.setWindowBounds", {
        "windowId": window_id, "bounds": {"windowState": "minimized"}
    })
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if session.send("Browser.getWindowBounds", {"windowId": window_id})["bounds"]["windowState"] == "minimized":
            session.detach()
            return
        time.sleep(0.1)
    session.detach()
    raise RuntimeError("Could not minimize the Qatar fee checker browser window.")


def choose_airport(page, role_pattern, code):
    combo = page.get_by_role("combobox", name=re.compile(role_pattern, re.I))
    combo.click()
    combo.fill(code)
    option = page.get_by_role("option", name=re.compile(rf"^{re.escape(code)}\b"))
    try:
        option.first.wait_for(state="visible", timeout=5000)
    except Exception:
        return False
    option.first.click()
    value = combo.input_value().strip()
    if not value.startswith(code):
        raise RuntimeError(f"Fee checker did not select {code}.")
    return True


def parse_usd_amount(text):
    match = re.search(r"\$([\d,]+(?:\.\d{1,2})?)", text)
    if not match:
        return None
    amount = float(match.group(1).replace(",", ""))
    return amount if amount > 0 else None


def parse_articles(articles, origin, destination):
    fees = []
    seen = set()
    for article in articles:
        heading = (article.get("heading") or "").strip()
        airports = re.findall(r"\b[A-Z]{3}\b", heading)
        if len(airports) < 2 or len(airports) > 3:
            continue
        if airports[0] != origin or airports[-1] != destination:
            continue
        if len(airports) == 3 and airports[1] != "DOH":
            continue
        routing = "-".join(airports)
        stops = len(airports) - 2
        leg_carriers = "+".join(["QR"] * (stops + 1))
        for item in article.get("items") or []:
            cabin = (item.get("term") or "").strip().lower()
            if cabin not in ("economy", "business", "first"):
                continue
            amount = parse_usd_amount(item.get("definition") or "")
            if amount is None:
                continue
            key = (routing, cabin)
            if key in seen:
                continue
            seen.add(key)
            fees.append({
                "routing": routing,
                "cabin": cabin,
                "amount": amount,
                "currency": "USD",
                "carrier": "QR",
                "stops": stops,
                "legCarriers": leg_carriers,
            })
    return {"fees": fees}


def extract_articles(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('article')).map((article) => {
        const heading = article.querySelector('h3')?.textContent?.trim() ?? '';
        const terms = Array.from(article.querySelectorAll('dt'));
        const items = terms.map((dt) => {
            const dd = dt.nextElementSibling?.tagName === 'DD' ? dt.nextElementSibling : dt.parentElement?.querySelector('dd');
            return { term: dt.textContent?.trim() ?? '', definition: dd?.textContent?.trim() ?? '' };
        });
        return { heading, items };
    })""")


def wait_for_results(page, origin, destination):
    heading = page.get_by_role("heading", name=re.compile(rf"from\s+{re.escape(origin)}\s+to\s+{re.escape(destination)}", re.I))
    deadline = time.monotonic() + 25
    while time.monotonic() < deadline:
        if heading.count() > 0 and heading.first.is_visible():
            page.wait_for_timeout(400)
            return
        if page.locator("article").count() > 0 and page.locator("article").first.is_visible():
            page.wait_for_timeout(400)
            return
        page.wait_for_timeout(250)
    raise RuntimeError("Qatar fee checker timed out waiting for results.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("origin")
    parser.add_argument("destination")
    args = parser.parse_args()
    if not all(re.fullmatch(r"[A-Z]{3}", c) for c in (args.origin, args.destination)):
        parser.error("Airport codes must be three uppercase letters.")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=False, args=["--start-minimized"])
        try:
            page = browser.new_page(locale="en-US")
            minimize_window(page)
            page.set_default_timeout(15000)
            response = page.goto(URL, wait_until="domcontentloaded", timeout=30000)
            if not response or response.status != 200:
                raise RuntimeError(f"Qatar fee checker returned HTTP {response.status if response else 'no response'}.")
            if not choose_airport(page, r"Origin airport", args.origin) or not choose_airport(page, r"Destination airport", args.destination):
                print(json.dumps({"fees": []}))
                return
            button = page.get_by_role("button", name="Check fees", exact=True)
            button.wait_for(state="visible", timeout=10000)
            with page.expect_response(lambda r: "/api/award-taxes-fees" in r.url, timeout=25000) as resp_info:
                button.click()
            api_response = resp_info.value
            if api_response.status != 200:
                raise RuntimeError(f"Qatar fee checker returned HTTP {api_response.status}.")
            payload = api_response.json()
            if payload.get("fees"):
                wait_for_results(page, args.origin, args.destination)
                articles = extract_articles(page)
                print(json.dumps(parse_articles(articles, args.origin, args.destination)))
            else:
                print(json.dumps({"fees": []}))
        finally:
            browser.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Qatar fee checker error: {exc}", file=sys.stderr)
        sys.exit(1)
