import argparse
import datetime
import json
import re
import sys
import time

from playwright.sync_api import sync_playwright


URL = "https://www.qatarairways.com/en-pt/Privilege-Club/qcalculator.html"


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
    raise RuntimeError("Could not minimize the Qatar calculator browser window.")


def choose_airport(page, field, code):
    entry = page.locator(f"#qcalculator-book-{field}")
    entry.fill(code)
    suggestions = entry.locator("..").locator(".tt-suggestion:visible")
    suggestions.filter(has_text=f"({code})").first.wait_for(state="visible", timeout=15000)
    index = suggestion_index(suggestions.all_text_contents(), code)
    for _ in range(index + 1):
        entry.press("ArrowDown")
    entry.press("Enter")
    if not entry.input_value().endswith(f"({code})"):
        raise RuntimeError(f"Calculator did not select {code}.")


def suggestion_index(suggestions, code):
    for index, text in enumerate(suggestions):
        if f"({code})" in text:
            return index
    raise RuntimeError(f"Calculator did not offer airport {code}.")


def find_season(page, season):
    page.locator("#onewayDpartdate").click()
    label = "is-off-peak-price-label" if season == "offPeak" else "is-peak-price-label"
    value = "is-off-peak-price" if season == "offPeak" else "is-peak-price"
    for _ in range(13):
        page.wait_for_timeout(3500)
        cells = page.locator(f"td.t-day:has(.{label}), td.t-start:has(.{label})")
        for i in range(cells.count()):
            cell = cells.nth(i)
            if not cell.is_visible():
                continue
            stamp = cell.get_attribute("data-t-date-eis") or ""
            try:
                date = datetime.datetime.strptime(stamp, "%d-%m-%Y").date()
            except ValueError:
                continue
            if date < datetime.date.today():
                continue
            economy = cell.locator(f".{value}").inner_text().strip()
            if not economy.isdigit() or int(economy) <= 0:
                raise RuntimeError("Calculator returned an invalid calendar price.")
            cell.click()
            table = page.get_by_role("table", name="Qcalculator flight for you results table")
            end = time.monotonic() + 20
            while time.monotonic() < end:
                match = re.search(r"Economy\s+([\d,]+)", table.inner_text())
                if match and int(match.group(1).replace(",", "")) == int(economy):
                    break
                page.wait_for_timeout(500)
            else:
                raise RuntimeError("Calculator did not return the selected calendar price.")
            page.wait_for_timeout(1500)
            prices = {}
            for line in table.inner_text().splitlines():
                match = re.fullmatch(r"(Economy|Business|First)\s+([\d,]+)", line.strip())
                if match:
                    prices[match.group(1).lower()] = int(match.group(2).replace(",", ""))
            if prices.get("economy") != int(economy) or any(v <= 0 for v in prices.values()):
                raise RuntimeError("Calculator result does not match the selected calendar price.")
            return {"date": date.isoformat(), "prices": prices}
        next_month = page.get_by_role("columnheader", name="press enter to next month")
        if not next_month.is_visible():
            break
        next_month.click()
    raise RuntimeError(f"Calculator did not provide a selectable {season} date for the selected route.")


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
                raise RuntimeError(f"Qatar calculator returned HTTP {response.status if response else 'no response'}.")
            page.wait_for_timeout(4000)
            consent = page.get_by_role("button", name=re.compile(r"reject all", re.I))
            if consent.is_visible():
                consent.click()
            page.get_by_role("tab", name="Book an award flight").click()
            page.locator('label[for="radio-idle2"]').click()
            choose_airport(page, "from", args.origin)
            choose_airport(page, "to", args.destination)
            page.wait_for_timeout(3000)
            page.locator("#onewayDpartdate").click()
            page.locator("td.t-day:visible, td.t-today:visible").first.click()
            page.get_by_role("table", name="Qcalculator flight for you results table").wait_for(state="visible", timeout=20000)
            page.wait_for_timeout(5000)
            samples = {season: find_season(page, season) for season in ("offPeak", "peak")}
            print(json.dumps({"origin": args.origin, "destination": args.destination, "samples": samples,
                              "retrievedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "source": URL}))
        finally:
            browser.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Qatar calculator error: {exc}", file=sys.stderr)
        sys.exit(1)
