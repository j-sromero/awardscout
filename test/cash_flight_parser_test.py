import importlib.util
import json
import unittest
from pathlib import Path


spec = importlib.util.spec_from_file_location("cash_flight_poc", Path(__file__).resolve().parents[1] / "scripts/cash-flight-poc.py")
cash = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cash)


def entry(number, price):
    segment = [None] * 23
    segment[3:7] = ["PEK", "Beijing", "Madrid", "MAD"]
    segment[8], segment[10], segment[11] = [10], [14], 600
    segment[17], segment[20], segment[21], segment[22] = "Plane", [2027, 5, 22], [2027, 5, 22], ["AA", number]
    flight = [None] * 23
    flight[0:3] = ["one-way", ["American"], [segment]]
    flight[22] = [None] * 9
    return [flight, [price, "token"]]


def html(section2, section3):
    payload = [None] * 8
    payload[2], payload[3] = [section2], [section3]
    payload[7] = [None, [[], []]]
    return f'<script class="ds:1">data:{json.dumps(payload)},</script>'


class CashFlightParserTest(unittest.TestCase):
    def test_missing_prices_do_not_discard_priced_results_or_misalign_flights(self):
        source = html([entry("1", []), entry("2", [None, 500])], [entry("3", None), entry("4", [None, 700])])
        entries, results = cash.parse_results(source)
        offers = cash.itinerary_data(entries, results)
        self.assertEqual([(offer["price"], offer["flightNumbers"]) for offer in offers],
                         [(500, ["AA2"]), (700, ["AA4"])])

    def test_all_unpriced_results_report_error(self):
        with self.assertRaisesRegex(RuntimeError, "without cash prices"):
            cash.parse_results(html([entry("1", [])], []))

    def test_malformed_price_reports_error(self):
        with self.assertRaisesRegex(RuntimeError, "unrecognized fare format"):
            cash.parse_results(html([entry("1", [None])], []))


if __name__ == "__main__":
    unittest.main()
