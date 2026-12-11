# AwardScout

A full-featured award-travel app built on the [seats.aero Partner API](https://developers.seats.aero/reference/getting-started-p) (flights) and rooms.aero (hotels), with an AI assistant you can talk to in plain English or Spanish.

The Node backend proxies every API call, so the Pro key never reaches the browser. It also caches responses, tracks the daily quota and runs your watches in the background. The React frontend is the UI.

Programme badges use locally stored airline icons sourced from seats.aero, with the user's permission. Each icon identifies the programme's associated airline, not necessarily the flight's operating carrier. Unknown or unavailable icons fall back to a dot.

## Quick start

Requires Node ≥ 22.18 (Node 24 recommended; TypeScript runs natively).

```bash
npm install
cp .env.example .env
chmod 600 .env
# Edit .env and set SEATS_AERO_API_KEY to your own Seats.aero Pro key.
npm run build      # builds the web app into web/dist
npm start          # http://127.0.0.1:8787
```

For development, `npm run dev` runs the server with `--watch` and Vite with HMR. Open the URL Vite prints.

Other scripts:

- `npm test`: backend test suite (node:test, fully mocked; no API calls).
- `npm run typecheck`: server and web.
- `npm run build:airports`: regenerates `data/airports.json`.

## Features

### Experimental cash-flight PoC

The standalone `scripts/cash-flight-poc.py` searches Google Flights using the
unofficial MIT-licensed [fast-flights](https://github.com/AWeirdDev/flights) library.
It is not integrated with award searches or the UI. It uses no paid integrations,
proxies or account login. Requests send the specified travel parameters to Google;
access may fail or change, and prices must be verified at checkout.

```bash
python3 -m venv /tmp/awardscout-cash-poc-venv
/tmp/awardscout-cash-poc-venv/bin/pip install -r scripts/cash-flight-poc-requirements.txt
timeout 60 /tmp/awardscout-cash-poc-venv/bin/python scripts/cash-flight-poc.py \
  --origin MAD --destination MLE --date 2027-05-25 --cabin business --currency EUR
```

Output is JSON with observed prices and the segment details supplied by the library.
Failures exit nonzero, rather than being reported as zero fares or confirmed absence
of flights. The PoC does not yet establish exact flight-number or segment-cabin
matches, or whether fares are per passenger or party totals for multiple passengers.
The initial MAD–MLE business test received Google's “Before you continue” consent
page, not flight data. Direct-request mode reports this explicitly.
For automated local searches, install Chromium and use browser mode:

```bash
/tmp/awardscout-cash-poc-venv/bin/python -m playwright install chromium
timeout 100 /tmp/awardscout-cash-poc-venv/bin/python scripts/cash-flight-poc.py --browser
```

Browser mode selects **Reject all** only on Google's consent host and remembers
the choice in a dedicated profile at `~/.local/share/awardscout/cash-poc-browser`.
Use `--profile /path/to/dedicated-profile` to choose another directory or `--headed`
to show the browser. Do not share the profile: it contains cookies. Browser mode
does not log in, solve CAPTCHAs or bypass blocking. A fresh-profile test and a
subsequent consent-free search both returned fares successfully.
After manually choosing consent in the browser, save the rendered page HTML and
pass `--html-file /path/to/saved-page.html` to parse it without a network request.
Saved pages must correspond to the supplied query; the PoC does not verify the
query against HTML. Saved-page observation time is unknown (`observedAt: null`).
The PoC merges Google's best and other flight sections because published
fast-flights 3.1.0 otherwise omits the best flights.

### AI assistant
- **Natural language search.** Ask things like *"business Madrid to Tokyo in March under 80k"*, *"ida y vuelta de Barcelona a Nueva York en junio, 7–10 noches"*, *"where can I fly in business from Europe with Aeroplan?"*, *"how many Avios London to Tokyo in business?"* or *"Hyatt hotels in Paris April 10–14"*. Answers come back as interactive result widgets with follow-up chips: *what about first?*, *nonstop only*, *flip it*, *show calendar*.
- **Two engines.**
  - **Offline AI (always on, no key needed):** a built-in EN/ES parser and agent. It understands cities, metro codes, countries and regions, relative dates, cabins, programs, passengers, nonstop, round trips, watches, and follow-ups that refine the previous search.
  - **LLM agent (optional):** Claude or any OpenAI-compatible endpoint, with tool calling. Tools: `search_flights`, `get_flight_details`, `search_hotels`, `create_watch`, `list_watches`, `get_programs`, `avios_quote`, `price_history`, `lookup_place`, `get_quota`, `set_home_airports`, `ba_live_availability`.
  - *Auto* mode uses the LLM when one is configured and falls back to offline otherwise.
- **Live BA and Iberia seats on request.** Say *"live BA seats London to Madrid in December"*, *"check British Airways live LHR to MAD on 12 December in business"*, *"plazas en vivo en BA de Madrid a Londres en enero"*, *"live BA seats London to Madrid in December, returning in January"* or *"check that live on BA"* (reuses the last route). Both engines then read BA's reward finder live (see [Live British Airways and Iberia seats](#live-british-airways-and-iberia-seats-optional)). They do this only when you ask, since each search takes about 30 s (about 1 min for a round trip). Name Iberia (*"live Iberia seats Madrid to New York next month"*, *"plazas en vivo en Iberia de Madrid a Nueva York"*) to search Iberia's finder instead. Finnair can't be searched live, so asking for it returns a link to Finnair's own award search.
- Streaming replies, saved conversations (rename, delete, filter), voice input, read-aloud, copy and retry.

### Search
- **Flight search:**
  - **I'm feeling lucky** requests one small Seats.aero deals sample from known airports in Spain, Italy, Portugal, France, Germany and the UK when clicked, and filters out any other origins returned by Seats.aero. Results use the flight table layout; fields not supplied by the sample are shown as unknown. The default sample favors recent nonstop business awards up to 120,000 miles; it ignores the current search form and is not exhaustive. These are inspiration, not confirmed availability. Each click uses an authenticated MCP request; searching a selected route can use additional Partner API calls. Confirm price, seats and availability with the airline.
    Taxes are shown in USD using approximate reference exchange rates; hover over converted amounts for the original currency. Unrecognized or missing amounts are shown as unknown.
  - Hover or focus a miles amount in the Cabin / Miles column to see its USD purchase estimate using the saved best-promotion benchmark, per passenger and excluding flight taxes. Avios uses the cheapest saved Avios programme rate. Purchase tiers, eligibility and limits still apply; this is not a current purchase quote. The hover preserves award-chart references where available and reads only locally stored offers, without Seats.aero requests.
    Benchmarks for Flying Blue, LifeMiles, British Airways, Delta, Emirates, Etihad, Finnair, Qatar, United and Virgin Atlantic use the user-supplied comparison screenshot, including its typical promotions and annual-limit notes. WestJet's CAD benchmark is not included because WestJet is not a supported programme and saved purchase rates are USD-only.
  - Flight, Explore and hub searches reuse the configured local API cache (30 minutes by default). **Refresh** in Flight search or Explore explicitly bypasses it; API callers can use `force: true`. Selected program/cabin/nonstop filters still reach the API, and availability observations older than the maximum data age (or with invalid update timestamps) are hidden even on cache hits. Flight search's **Max data age** selector, between Programs and Max miles, defaults to five days and offers limits from one hour to 30 days. It is saved with the form and shared search links, and applies to both outbound and return results. Other searches default to five days. The API is an observations feed and may still lag behind the Seats.aero website; hidden records are reported in the results. A fresh API request does not guarantee live airline availability or exactly match the website's results.
  - Seats.aero live results also use the configured cache duration, scoped to the linked account connection, route, date, program, passenger count, stops and cabin percentage. Identical concurrent live requests share one upstream search; successful empty responses are cached, but errors are not. Cached itinerary ages increase with elapsed time rather than appearing newly observed. Flight search **Refresh** refreshes cached availability only; it does not launch live checks. Setting the cache duration to zero disables result reuse, but concurrent identical live requests still share work. Refreshing locally cannot force Seats.aero to discard its own observations.
  - MCP `list_routes` directory lookups are saved in SQLite for 30 days, independently of flight-result cache settings. Each filter combination and pagination page is cached separately, including empty results; identical concurrent lookups share one request. Errors and malformed responses are not cached. Expired entries refresh only when requested, not on a background schedule. Clearing the app cache also removes this directory cache. Tracked routes are not proof of award availability, nonstop service, or live-search support.
  - **Live enrichment** checks only routes tracked by Seats.aero. Clicking it automatically fetches missing route-directory pages (which can use API calls) and then runs eligible live checks if there are at most 200; it does not ask for a separate confirmation. Untracked combinations are skipped, so some routes may be missed. Directory entries do not guarantee live-search support.
  - Origins and destinations can be multiple airports, metro codes (TYO, NYC, LON), cities, countries or regions.
  - Dynamic award results are included by default, equivalent to Seats.aero's **Show all dynamic results**. Search and Explore request `include_filtered=true` and display raw availability/prices (including raw nonstop prices); flight details also include these fares. Maximum data age and your other filters still apply.
  - Hover or keyboard-focus an Avios amount to see a styled reference card with the applicable award chart, route, off-peak/peak prices and the unchanged search price. References appear only when all listed airlines match the programme's own metal; partner-operated flights (such as AA booked through Iberia), mixed-operator observations and unknown operators have no chart annotation. Chart details stay out of the results columns; Escape dismisses the card.
  - Sort results by programme, cabin or duration using the table headings. Duration sorting uses the shortest returned itinerary in each row, and keeps unknown durations last; a displayed range can include itineraries with different prices.
  - Country and state selections expand to a limited representative set of airports, not every airport. Generated selections prioritize the curated major-hub list and other airports in those hubs' metro areas; some countries and regions have their own curated lists. Re-select a previously saved country or state chip to refresh its airport list.
  - Round trips with min/max nights. Outbound and return panels each have airport selectors and a paired date window on one line, with a per-leg Reset. For a single destination only the outbound origin and return arrival airport are selectable. Setting an outbound start date sets the return start to that date plus minimum nights, keeping the return end valid; return dates remain manually editable. These filter loaded flights and suggested combinations without a new API search; hiding a selected outbound clears its selection. Every data column in the suggested combinations table is sortable: outbound, return, nights, cabin, programmes, total miles and taxes. Click again to reverse the order; unknown taxes remain last. Updated itinerary fees do not move rows until the next sort.
  - The combinations table's **Details** button opens a full-width panel below the compact row, with outbound and return cards side by side (stacked on mobile). Each card shows journey duration, individual flight durations and layovers when provided, with the selected itinerary's miles plus taxes (in their original currency, or explicitly unknown) alongside cash comparison in its footer. Missing segment details are fetched only on expansion, with explicit loading/errors; collapsing and reopening keeps the selected itinerary and cash results. If multiple itineraries match the displayed miles and filters, choose one from the selector. Click its dollar button to check the selected one-way cash equivalent, then hover the price for the best-bonus points purchase cost plus known award fees. These two one-way fares are not a confirmed round-trip cash quote; unknown durations and fees are not invented.
  - BA/Iberia live-search waits randomly choose one of five travel animations: takeoff, luggage carousel, round-the-world flight, train ride or tropical island. The scene stays fixed during each request and respects reduced-motion preferences.
  - Live monthly results pair a centered, muted-color calendar with a selected-day flight panel. On narrow screens the panels stack; choose a date to see its flights and booking action.
  - Seats.aero live checks show compact responsive itinerary rows with flight, time, mileage-price, observation age and seat details aligned side by side on desktop. The live dialog respects the search's selected cabins; checks opened from flight details use that detail's cabin. Filtering is local and does not add API calls. Dates are repeated only for departures or arrivals on a different day. Repeated result headings, quota boilerplate and unknown-seat warnings are omitted. Retry is offered only on errors. Their dialog is rendered outside the results table so table alignment and no-wrap styles cannot clip its contents.
  - Euro tax text omits a redundant EUR code when the euro symbol is already present (for example, €755.03 rather than €755.03 EUR); amounts and source data are unchanged.
  - The flight list centers headings and values, sizing columns automatically around their content while distributing spare space across the full panel width. Narrow screens retain horizontal scrolling.
  - Flight-list rows group the same date, airport pair and mileage program into compact rows with small cabin-price pills. With only one cabin selected, the miles amount is shown without a pill. Selecting a pill updates the row's duration, taxes, seats, carriers, age and actions for that cabin. Pagination counts grouped rows; CSV exports retain individual cabin records.
  - An empty live check is labeled as unconfirmed availability, not an unavailable flight. It does not invalidate stored observations, and stored results are never substituted as live results.
  - Enrichment notices distinguish an upstream response with no itineraries from returned itineraries removed by your search filters, showing the upstream itinerary count in the latter case.
  - Itinerary details respect the selected cabin and passenger count, retaining unknown seat counts rather than assuming unavailability. The header uses the cheapest matching itinerary's price, native-currency taxes and seats together; when no itinerary matches, it does not display the route summary as a qualifying offer.
  - Available cached fares with a zero reported seat count are treated as having unknown seats, including Miles & More, rather than being hidden by passenger-count filters. Positive counts below the requested party size are still excluded. Unknown counts do not confirm availability for the whole party; verify with the airline.
  - For searches with multiple passengers, itinerary details are requested and the cheapest itinerary with enough seats determines each row's mileage and suggested round-trip price when available. A route's highest seat count is not combined with a cheaper one-seat itinerary.
  - Hub alternatives also support Iberia via Madrid (MAD) and British Airways via London Heathrow (LHR), using the same separate-ticket checks and local time-zone handling.
  - **Separate-ticket alternatives via hubs:** below normal one-way connecting results, select a departure date and program, then choose **Search via hubs**. Flying Blue checks CDG/AMS; Emirates DXB; Etihad AUH; Turkish IST; Qatar DOH. Each check makes up to two cached Partner API searches (one page each, including raw dynamic availability and itinerary details), not live searches. At most four airports on either side are supported. Only individual direct itineraries in the same cabin with sufficient known seats are paired; summary mileage/seat counts are never used as a substitute. Missing taxes do not hide a pair: they are marked unknown, and any tax limit is marked unverified. Known or estimated totals above the tax limit are excluded. For potentially compatible Qatar-operated legs with missing taxes, the AwardsPlanner checker described below is consulted per directional leg and cabin; unavailable estimates remain unknown and lookup failures are displayed for retry. Estimated taxes for the two separate tickets are added, not replaced by a through-ticket estimate. Onward dates include up to three days after the first departure to cover long-haul arrival rollover and a 4–24h same-airport self-transfer. Hub time zones and DST are respected; ambiguous DST times are omitted. Mileage/tax/duration/stops filters apply to the combined journey, departure hours and weekdays to its first departure. The cheapest 50 pairs are shown with each leg's dates, flights, price, seats and observation time. Totals are per passenger and taxes in USD are approximate. These remain separate tickets outside the normal results count, calendars and through-fare comparisons; availability is not live-verified, baggage/visa requirements and missed-connection risk remain the traveler's responsibility, and the connection buffer is not a guarantee. A per-leg search link allows independent checking before booking.
  - Recent-date schedule examples are ranked internally by how closely their flight durations plus UTC-based layovers match Seats.aero's total journey duration, rather than taking the first possible connection. The UI omits the source-date summary, duration-comparison diagnostics and schedule source links, retaining the concise approximation warning.
  - Schedule lookup treats zero-padded flight numbers such as AF0201 and AF201 as equivalent. When FlightStats' ±3-day window has no recent match (such as seasonal flight numbers), it falls back to FlightAware's last recorded flight for the corresponding ICAO flight identifier, aligns connecting legs by local time (including same-metro airport changes such as CDG/ORY), and labels the result approximate.
  - Expanding an itinerary without segments looks up free public FlightStats schedules on demand by flight number and departure date. Exact-date segments must form a unique connected itinerary matching the route, overall local times and elapsed duration. These are labeled **scheduled**, not confirmed award details, with source links. If there is no exact match, it tries recent dates (today plus/minus two days, with connections within three days of today and layovers up to 48 hours). The flight numbers and airport chain must still match. This fallback is explicitly labeled **approximate** and leaves award-search summary times unchanged. Example layovers and aircraft are not promises for the travel date; seasonal schedules can differ. If neither lookup succeeds, details show **unavailable**. No subscription or API key is required. Public-page changes and request failures are displayed explicitly; lookups are cached for 30 minutes.
  - **Live enrichment:** searches initially use cached availability only. Clicking **Live enrichment** loads missing route-directory data and checks eligible tracked route/date/program combinations sequentially, skipping known unsupported routes and, for direct-only searches, pairs absent from the bundled connectivity snapshot. A plan above the hard maximum of **200 checks per batch** shows a warning and runs no live checks; narrow airports, dates or programs to proceed. Directory lookups may already have used API calls before this warning. The progress total is an upper bound on live-search calls because cached results may be reused and newly discovered unsupported routes are skipped on subsequent attempts; it is not a total API-quota estimate. Successful filtered live observations merge into the table without replacing newer observations; failed or empty checks preserve stored rows. Stop-after-current and per-check notices remain available. Refresh does not automatically launch enrichment or force its cached results to refresh. Individual result lightning buttons still check one route/date/program in a separate dialog. Round-trip and aircraft-filtered searches do not offer batch enrichment.
  - **Direct-only route pruning:** the bundled open-source connection snapshot removes origins/destinations with no listed connection to any airport on the opposite side before a direct-only flight search, including return searches. If no pairs remain, no availability request is made. Remaining airports stay in a single batched request rather than splitting into more calls. Explore can similarly skip a wholly disconnected explicit airport selection. Direct-only live checks also skip individual pairs absent from the snapshot, including checks opened from itinerary details. Airports without departure coverage remain eligible; connecting searches are unchanged. Skips are explained in warnings. This is airport connectivity, not program award availability or a date-specific timetable; seasonal and newly added routes may differ.
  - Explicit `ERROR_LIVE_SEARCH_UNSUPPORTED_ROUTE` responses are remembered in the local database for 30 days per account connection, program and directional airport pair, across dates and passenger filters. Existing unexpired seven-day entries are extended to 30 days from their original observation. Repeated attempts show a skipped-call explanation without another live search. Empty results and temporary failures never mark a route unsupported, and cached award searches remain available. Entries expire automatically; clearing the cache or an API request with `force: true` allows an earlier retry. A successful retry removes the unsupported marker. No quota is spent probing routes in advance.
    If no return window is specified, the search starts at the earliest outbound date plus the minimum stay and ends at the latest outbound date plus the maximum stay (default 60 nights), within the seats.aero search horizon. In the round-trip view, select an outbound to highlight it and show returns with the reverse airport pair, matching cabin and allowed stay length. On wide screens the return panel stays visible while scrolling outbound flights; long return lists scroll within the panel. On mobile it remains in normal page flow. Each return shows the difference in calendar dates (nights); selecting it opens two airline booking tabs. Allow pop-ups for AwardScout. Qatar, BA, Iberia and Finnair use prefilled searches when supported; other programs use an available seats.aero booking link, which may not be prefilled and may require a flight-details API call. Check cabin, passengers, dates and availability on the airline sites. The suggested combinations below are separate and may include other routes. Results are Seats.aero observations, not live airline availability.
  - **Check live:** link a Pro account in Settings → Live seats.aero, then use **Check live** on a result or its details to start the search immediately. The seats.aero MCP server currently supports a subset of programs; its supported list is discovered from the connected server, and buttons for known unsupported programs are hidden. Each check is for one specific airport pair, date and mileage program; it consumes live-search and API allowances. It returns all cabins, with observation ages, passenger count, stops, taxes when supplied and mixed-cabin warnings. Seats.aero may reuse observations for hours. Verify everything with the airline. The original observation-based results remain visible, and return legs must be checked separately. The assistant can also check an explicitly requested supported program, specific airports and date. The existing BA/Iberia finder remains separate; Qatar, BA, Iberia and Finnair were not in the MCP live-search list when last checked.
    Flight searches from the search page and route-specific assistant searches request itinerary details to show total journey durations where available, including connections. This can make searches slower; the search page's advanced settings can disable details for one-way searches. A range covers returned itineraries and does not necessarily correspond to the displayed lowest price. The last-updated timestamp is when seats.aero last observed the availability.
  - Filters: cabins, programs (include or exclude), carriers, aircraft, max miles/taxes/stops/duration, departure window, weekdays and seats.
  - Views: list, calendar heatmap, best-per-program, and a map.
  - Trip details include segments, aircraft and fare classes.
  - Qatar Privilege Club booking links open Qatar's one-way Avios search with the route, date and cabin filled in. The selected minimum seat count is used as the number of adults (one if unspecified); adjust passenger types on Qatar's site if needed. Qatar may require login; availability, taxes and booking are confirmed on its site. If the route, date, cabin or passenger count cannot be mapped, the original seats.aero link is retained.
  - CSV export, shareable deep links, and *Describe it instead* natural-language form fill. Running Search or Refresh updates the URL to the submitted criteria, so browser reload restores that search. The one-time forced-refresh flag is not saved in the URL.
- **Explore:** bulk availability by region and program ("everything Europe → Asia on Aeroplan in business"), shown on a destinations map and in a route table.
  Origin and destination airport selections are temporary in both Explore modes:
  leaving the page clears them for the next visit. Other saved preferences and
  the home airport are retained; explicit chart-map `from`/`to` deep links still work.
- **Hotels (rooms.aero):** Hyatt, Hilton, Marriott, IHG, Choice, Wyndham and more. Points versus cash with ¢/point, a per-hotel availability calendar, and a map view.

### Track
- **Watchlist:** flight and hotel alerts that the server re-runs on a schedule. Both scheduled checks and **Run now** bypass the app's response cache to request updated availability; Seats.aero's own data can still lag behind airline availability. Scheduled checks respect the quota reserve (150 calls by default); **Run now** bypasses the reserve, but neither bypasses the API's daily limit. The backend must be running for scheduled checks. New matches trigger in-app and desktop notifications plus a live SSE feed, and each watch keeps a match history. Your existing seats.aero alerts are listed too.
  - **Include live check** (flight watches only) is a per-watch toggle next to **Run now** (and in the watch editor). When enabled, both scheduled background runs and **Run now** run **Live enrichment** on the watch's routes using your linked Seats.aero account, subject to the same limits (tracked routes only, known unsupported routes skipped, at most **200 checks**, and scheduled runs still respect the quota reserve). Progress and **Stop** appear while a manual run is executing live checks. Newer live awards replace older cached observations of the same day, route, program and cabin and keep the cached award's identity so later cached-only runs do not re-alert. The saved outcome says whether live search added new or cheaper matching flights compared with that run's cached search (estimated cost for best-cost watches), followed by unsuccessful checks as **X/Y**; failed and unattempted checks both count towards X. Technical failures are available under **Details**. Empty or failed live checks never remove cached matches; planning errors or limit warnings are shown on the watch card. Toggling this option does not clear existing matches.
  Flight watches can be edited to set nonstop, minimum seats, and a maximum estimated per-passenger purchase cost including flight taxes. The estimate uses saved purchase benchmarks; Avios uses Boost x3 and requires eligible existing Avios whose acquisition cost is excluded. Unknown seat counts or costs are included and labeled, and unknown cost cannot be compared to the limit. The optional best-cost mode establishes a baseline on its first successful check, then alerts only when the lowest known estimated cost improves compared with the previous check. Editing conditions resets the baseline. Checks still use the search's page limit and may not see every available award.
  When availability includes a different-priced nonstop option, the watch shows it as a separate marked result if it meets the watch conditions. A nonstop badge means a nonstop option exists at the displayed miles and taxes; a row can still summarize multiple itineraries.
- **Saved & history:** favorites (star any flight or hotel) and deduplicated search history; any entry re-runs with one click.

### Know
- **Origin result filtering:** the airport multiselect beside Programs filters loaded awards across the map, list, calendar and program views without additional API calls. Select several origins, or clear the selection to show all.
- **Nonstop result filtering:** prices, taxes, carriers and seat counts switch to the separate nonstop fare before applying price/seat filters. A record merely indicating that a nonstop flight exists is not enough to display its cheaper connecting fare as nonstop. Flight details respect the selected maximum stops, including the nonstop-only filter.
- **Programs & wallet:** track balances in airline programs, grouped under Avios where applicable. Add programs as needed and update all supported accounts with one button. Successful updates are saved automatically; unsupported accounts and failures are shown explicitly. Saved bank balances remain stored but are not used in search or affordability calculations.
  **Award release windows** shows a three-month calendar combining all airlines in the imported observations, with airline search and no program filter. Each airline appears once at **today + its maximum observed days ahead across all programs**, advancing daily in the browser's local date. Ties use the most recent latest-date observation. These are not confirmed availability or guaranteed release schedules, and individual booking programs may have shorter windows. The default months surround the 330–360-day range. Navigate by month or select an out-of-range airline to jump to its date. Hover/focus logos for details; the collapsible source table preserves the selected original observed days ahead and latest dates independently. The underlying data is a dated snapshot from [Seats.aero Award Release Dates](https://seats.aero/tools/releases), not a live feed. Viewing the calendar uses no API calls.
  Refresh the snapshot with `npm run build:releases`, then `npm run build`. The importer validates all 30 source programs before replacing the snapshot. If direct requests are blocked, it stops with an error; it can also import a JSON export from the publicly accessible browser page using `npm run build:releases -- /path/to/export.json`. That export must contain `capturedAt` (ISO timestamp) and `programs` (each source code mapped to the source response's raw `rows` array). This is a manual snapshot import, not an automatic refresh or a documented Partner API endpoint.
- **Flight search → Browse availability:** defaults to all 30 supplied Explore programs, the next 365 days and the home airport from the Explore home pill (otherwise the first configured home airport, or MAD). Normal route-search program choices are unchanged. Nothing loads automatically. **Load availability** sequentially retrieves one bulk page per selected program (up to 1,000 availability records each), merging awards across programs as they arrive. The initial all-program load normally costs 30 calls before cache hits; retries may cost extra. Individual errors are shown and can be retried without reloading successful programs; **Stop after current** preserves progress. **Load more** continues one page per unfinished program, retaining each program's independent cursor and deduplicating overlapping awards. Bulk requests filter regions upstream; airport filters apply locally to retrieved pages, so one page per program is not an exhaustive home-airport search. The normal local response cache is reused. Results filters operate on loaded awards only. Editing the browse form requires a new load before pagination is enabled again. Coverage and freshness remain limited to Seats.aero's data and the app's existing freshness policy.
  Destination region is a multi-select dropdown with **Exclude / Include** tabs
  across the top. Each tab has independent selections, applied together:
  an empty Include list allows all regions, and Exclude always takes precedence.
  For example, exclude Europe
  to omit intra-European destinations from a European origin. Exclusion filters
  each fetched page locally because the upstream API has no region-exclusion
  parameter; multiple included regions are also filtered locally in one page,
  rather than issuing a request per region. Filtered records still count toward page limits. **Load more**
  retains the exclusion, and shared Browse URLs preserve the selected mode.
- **Avios calculator** (`#/avios`): off-peak and peak Avios for any route on the British Airways, Iberia, Qatar Airways and Finnair award charts, plus the BA and Iberia partner charts.
  - Each airline is priced its own way. BA and Iberia price per flight by distance band, Qatar prices the whole journey via Doha, and Finnair uses destination zones. Connections go via each airline's hubs (LHR, MAD/BCN, DOH, HEL), and band exceptions such as BA Cairo or Iberia's Madrid–Barcelona shuttle are applied.
  - Options: return trips, travellers, the BA companion voucher, the BA upgrade voucher, and your Avios balance (covered/short).
  - With travel dates, peak or off-peak comes from the BA, Iberia and Qatar calendars. You also get warnings when a route sits just over a band edge, and tips for nearby airports that price cheaper.
  - An *Award charts* tab shows every band table, exception and peak calendar.
  - Iberia follows the official Iberia Plus chart. Basic economy is the headline price, and the Comfort fare and the Avios price to upgrade a paid ticket (economy → premium → business) are shown alongside it.
  - **Award-chart map** (Explore → *Fixed award charts*): a world map of the British Airways, Iberia, Qatar and Finnair networks, priced on their fixed charts (nonstop, or one connection via the airline's hub). It works three ways:
    - Explore defaults to the map; the existing toggle returns to the availability search. With no endpoint selected, the map shows all airports in the app's reference data; the airport-size selector narrows them. Airport codes appear as space allows, with other airports shown as dots; zoom in to see more labels. Once an origin or destination is selected, it shows only directional direct connections from the all-airline snapshot and selected endpoints. Click an airport and choose **From** or **To**, or use the fields. Home is edited using the small pill below From. Chart comparisons and their off-peak/peak switch appear beside the map, or below it on smaller screens.
    - Choose a single destination and a **Home airport** to compare theoretical one-way prices from home without changing the map's starting-point search. The home field is stored in this browser (initially the first configured home airport, or MAD). Airline options come from the network snapshot; they are not award availability. The selected cabin and off-peak/peak switch apply to the comparison. Chart prices are estimates and exclude taxes.
    - For a single destination served by Qatar via Doha, Explore checks airports in the **Major hubs** filter that have a direct connection to the destination in the all-airline snapshot and are also served by Qatar via Doha. It also checks the configured home airport if Qatar serves it, even if it is not directly connected to the destination. It checks both sampled seasons for each directional origin–destination pair sequentially, reuses saved observations, and updates the ranking as results arrive. Qatar prices are hidden until a matching calculator result is available; checked prices show the sample date. Individual failures are listed and can be retried; access blocks and missing runtime stop the batch. Stopping, changing destination or leaving the page stops scheduling further lookups, though an in-flight lookup may finish and be saved. Qatar prices outside this lookup set are not shown in the ranking. Other airlines' chart estimates remain visible. Direct and connecting prices are not required to have a monotonic relationship.
    - For a Qatar route in the snapshot, saved directional observations from `data/qatar-calculator-observations.json` or the local database are shown with the sample date. For an unseen combination AwardScout opens a local Chromium window (not headless), minimizes it before opening the calculator, rejects cookies, checks one selectable off-peak and peak date, and permanently saves successful results locally. Depending on the desktop, the blank window may briefly appear while it is being minimized. It uses no account and does not bypass blocks or CAPTCHAs. The Qatar calculator can change or fail; failures are displayed and can be retried. Prices are reference values, not availability; a listed cabin need not be offered. These observations do not replace the chart prices elsewhere in the app.
    - The Qatar lookup uses the same local Python/Playwright runtime as cash comparisons (see setup below), or `QATAR_CALCULATOR_PYTHON` to select another Python with Playwright and its Chromium installed. It requires a desktop display.
    - **Nothing chosen:** all reference airports are shown; they need not have chart routes.
    - **Destination chosen** (`#/explore?view=charts&to=Tokyo&from=Europe`): places you could start from, cheapest first, so you can see where to begin for the lowest price. Qatar-served major hubs include connections via Doha; for other airlines, connections through another place on the list are left out: ARN–HEL–HND is just HEL–HND with a flight to Helsinki first. *From* can narrow the start points to a city, country or region. Continents cover every airport the airlines serve there.
    - **Origin chosen** (`#/explore?view=charts&from=MAD`): everywhere you can go.

    Choose a ranked result for cabin details, a *Find seats* button, and a jump to the reverse view. Chart comparisons may include connecting flights even though the map only shows direct connections. A list view is also available. Chart comparisons use no seats.aero API calls, and prices exclude taxes and any positioning flight to the start airport. Route data comes from [airline-route-data](https://github.com/Jonty/airline-route-data) (scraped from flightsfrom.com) plus routes seen on seats.aero; refresh it with `npm run build:routes`. The assistant can use it too: "where can I go in business from Madrid for under 60k Avios?" or "where in Europe should I start to fly to Tokyo cheapest?".
    - Selecting an endpoint automatically displays directional nonstop routes from all airlines. Grey dashed lines and the expandable list show airlines where supplied. These connections are independent of the chart comparisons and are not Avios prices or award availability. The route snapshot can be incomplete, seasonal or outdated; confirm current schedules with airlines. Airports missing from AwardScout's airport reference are omitted. Refresh the snapshot with `npm run build:direct-routes` and restart the server; the source commit date is shown in the app. This uses no seats.aero API calls. The upstream repository has no published licence; obtain the necessary permission before using or redistributing its data.
    - The **Route & partners** viewer shows direct airlines first, followed by expandable **One-stop routes**, using the same local snapshot without API quota. One-stop routes open automatically when no direct route is listed, and remain manually collapsible. It shows connections only when the same airline code is listed on both legs and the combined great-circle distance is no more than 150% of the nonstop distance. Connecting airlines are listed once with possible stopovers ordered by approximate total flying distance. These are connectivity possibilities, not validated operating carriers, timetables, layover durations, through tickets or award seats; confirm baggage, entry requirements and booking arrangements separately.
    - Direct and connecting airlines are grouped under oneworld, Star Alliance and SkyTeam with programme links listed once per group as clickable airline icons. Hover text and accessible labels identify the programme and the airlines for which it is suggested; a carrier code is shown when its logo is unavailable. No-alliance and unknown airlines have separate groups, but programme suggestions are associated only with matching airlines rather than treating those groups as alliances. Alliance grouping does not establish a valid connection or through-ticket award.
    - Airline names appear as wrapping pills on direct and connecting routes, with theme-aware bundled logos where available and a labeled fallback otherwise.
    - Air Europa (UX) and Condor (DE) pills use locally bundled app icons from their respective [Air Europa](https://play.google.com/store/apps/details?id=com.aireuropa.mobile) and [Condor](https://play.google.com/store/apps/details?id=com.condor.buchung) Google Play listings, available in both themes.
    - Alliance headings include the supplied Star Alliance, SkyTeam and oneworld logos, bundled locally from [Wikipedia](https://es.wikipedia.org/wiki/Archivo:Logo_Star_Alliance_cropped.png), [1000logos](https://1000logos.net/skyteam-logo/) and [PNGEgg](https://www.pngegg.com/es/png-etabl), respectively. Logos identify their respective trademark owners; source availability does not grant unrestricted redistribution rights.
    - Selecting a single origin and destination opens **Route and alliance partners**; it can also be reopened from the results or from a direct route's line or list entry. It lists airlines in the directional snapshot, their best-effort alliance classification, and airline programmes in the same alliance as starting points for award searches. Bilateral leads include Emirates Skywards and Etihad Guest partners from [WhatFliesWhere's Emirates list](https://whatflieswhere.com/points/emirates-skywards) and [Etihad list](https://whatflieswhere.com/points/etihad-guest), updated 2026-12-03, for airlines in the supplied lists. Flying Blue, Aeroplan and AAdvantage are suggested for Etihad, and Aeroplan and Qantas Frequent Flyer for Emirates, based on the corresponding [Flying Blue](https://whatflieswhere.com/points/flying-blue), [Aeroplan](https://whatflieswhere.com/points/aeroplan), [AAdvantage](https://whatflieswhere.com/points/aadvantage) and [Qantas](https://whatflieswhere.com/points/qantas-frequent-flyer) lists. These leads are directional; reciprocal partnerships are listed only when independently supported. Codeshare-only relationships and unverified suggestions are not included. Other bilateral partnerships are not comprehensively modelled. The links go to programme websites without prefilled travel details. A suggestion does not confirm route eligibility, online bookability, availability or price, and reference data can be outdated.
    - **Airports** filters the map, ranking and direct-route list. The default is **All sizes**; **Major hubs** is a curated selection of international and major regional connecting airports, not a passenger or route-volume ranking. You can also filter by OurAirports' large/medium/small classifications. Selected endpoints stay visible; network reach counts still include all airports. SYX, for example, is classified as large but is not in the curated hub list.
  - **On every search result** priced in Avios (the British Airways, Iberia, Qatar and Finnair programs), a separate *Award chart* column aligns the off-peak and peak reference prices beside the search price. The season stays under the search price; an asterisk means it was inferred from that price. Fixed-price charts show a single reference amount, and *Below chart* identifies a price under the chart. Results and assistant summaries use factual comparisons, without promotional deal badges.
  - Chart data (`server/reference/avios.ts`) is dated in the UI. It was cross-checked against live seats.aero prices, the [Points Well Made calculator](https://www.pointswellmade.co.uk/avios-calculator) and [Avios Intelligence zones](https://www.aviosintelligence.com/zones). Prices extrapolated from a chart rather than seen live are labelled *Estimate*.
- **Insights:** price history per route, by cabin or program, from cached observations. The charts have outlier-robust axes.
- **Spanish transfer profiles:** Programs & wallet and search filters distinguish Amex Spain from Amex US and include Revolut Spain. Amex Spain ratios come from its Spanish Membership Rewards catalogue (Delta 3:2, SAS 5:4, other listed airline programmes 1:1); Revolut Spain's nine partners and 1:1 ratios were supplied by the user. Air Europa SUMA, AerClub, Vueling Club and TAP Miles&Go are shown as additional direct partners but are not included in AwardScout's supported search sources or balance calculations. Direct transfers only are modelled; indirect Avios transfers are not assumed. Partners, transfer rules, minimums and timing can change; confirm before transferring.
- **Settings:**
  - Language, theme and date order.
  - Home airports, default cabins and passengers.
  - ¢/mile valuations per program.
  - LLM provider/key/model, with a connection test.
  - Search and watch tuning: search window, pages per search, watch interval and quota reserve.
  - Cache TTL and clear, plus JSON data export.

### Everywhere
- Command palette (**Ctrl/⌘ K**): ask the AI, jump to pages, or type a place to search flights or hotels there.
- Keyboard: **g** then **0–9** switches pages; **/** focuses the chat box.
- Live quota meter, dark and light themes, full English/Spanish UI, and a responsive mobile layout.

## Configuration

The backend loads the ignored `.env` file from the project root at startup.
Existing environment variables take precedence. No API credentials are bundled;
without a Seats.aero key, features that need the Partner API report a configuration
error, while local features and the offline assistant remain available.
Tests use a dummy key and do not load your local configuration.

Environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address (keep it local; see *Security*) |
| `DB_PATH` | `data/app.db` | SQLite database (cache, history, watches, settings) |
| `SEATS_AERO_API_KEY` | — | Your Seats.aero Pro key (also used for rooms.aero) |
| `ANTHROPIC_API_KEY` / `ANTHROPIC_BASE_URL` | — | Enable the Claude agent |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` | — | Enable an OpenAI-compatible agent (OpenAI, OpenRouter, Ollama, LM Studio…) |
| `LLM_MODEL` | provider default | Model name for either provider |
| `AVIOS_PYTHON` | `~/.local/share/pipx/venvs/avios-cli/bin/python` | Python that has [avios-cli](https://github.com/alexechoi/avios-cli) installed (live BA seats) |

LLM settings can also be entered in **Settings → AI assistant**. Keys are stored server-side and never sent back to the browser.

## Gmail Watchlist emails (optional)

Email alerts supplement in-app notifications for initial Watchlist matches, newly found awards and price drops. They apply to flight and hotel watches. The backend must remain running on an awake computer or hosted server; email does not make the checks run while it is off.

1. Enable Google **2-Step Verification** at <https://myaccount.google.com/security>.
2. Create an **app password** named AwardScout at <https://myaccount.google.com/apppasswords>. Use this 16-character password, not your usual Gmail password. Some managed accounts and Advanced Protection do not support app passwords.
3. In the project root:

   ```bash
   cp .env.email.example .env.email
   chmod 600 .env.email
   ```

4. Edit `.env.email` locally: set `ALERT_EMAIL_ENABLED=1`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, and optionally `ALERT_EMAIL_TO` (defaults to the Gmail account). Never paste credentials into chat or commit this file.
5. Restart the backend. Open **Settings → Email alerts (Gmail)** and click **Send test email**. The test does not use Seats.aero quota. Check spam too: Gmail acceptance does not guarantee inbox delivery.

The backend loads `.env.email` at startup, with existing environment variables taking precedence. Credentials are not stored in browser settings or included in settings exports. SMTP uses TLS to `smtp.gmail.com:465`. Outgoing emails contain match details and are sent using your Gmail account to the configured recipient.

Delivery is queued persistently in SQLite, retried with exponential backoff (5 minutes up to 6 hours), and failures/pending counts are visible in Settings. Tests are limited to one per minute. Already-sent notifications are not resent during normal polling; like most SMTP queues, an interruption after Gmail accepts a message but before the sent marker is saved can cause a duplicate. Pending emails survive restarts; disabling `ALERT_EMAIL_ENABLED` pauses delivery. Only notifications generated while email is enabled are queued; old notifications are not automatically emailed. Deleting a watch cancels its pending emails. Gmail sending limits still apply.

## Quota

The seats.aero Pro plan allows 1,000 calls per day. The app:
- caches responses in SQLite;
- bulk `/availability` pages (Browse/Explore) are reused for 24 hours, including
  repeated Load requests; program, date, region, cabin and pagination parameters
  identify each cached page. Concurrent identical loads share one request.
  Normal route-search caching is unchanged. Clearing the cache explicitly removes
  these pages too; refreshing the UI does not bypass their 24-hour lifetime.
  Browse and availability Explore have a **Max data age** filter (five days by
  default, up to 30 days). Change it and load again to re-filter cached pages
  without spending calls, as long as those exact pages are still cached; invalid
  observation timestamps remain hidden. Older results may no longer be bookable.
- shows calls used in the current quota period in the header, sidebar and quota details, based on the latest API limit and remaining count; usage is unknown until both are available;
- reports API vs. cached calls for every search;
- keeps a reserve for watches.

*Clear cache* in Settings forces fresh data.

## Live British Airways and Iberia seats (optional)

seats.aero data can be hours old. For British Airways and Iberia, the server can also read their own reward finders on avios.com live through [avios-cli](https://github.com/alexechoi/avios-cli). BA's finder also lists Iberia-operated flights, and Iberia's lists BA flights; each prices them on its own chart.

Finnair live search isn't supported here: avios-cli has no Finnair reward search, and Finnair's bot protection blocked our automated requests. Finnair results instead get an **Award search on Finnair** link that opens finnair.com's award search prefilled for that flight (one way). BA and Iberia searches use those programmes' availability and prices, not Finnair Plus.

The Finnair link uses one adult and a mixed-cabin search. Sign in to Finnair in your browser first, then open the link; verify the cabin and passenger count on Finnair.

**Set up once:**
1. Install it: `pipx install avios-cli`. It drives your installed Google Chrome, or downloads Playwright's Chromium on first login if Chrome is missing.
2. Log in under **Settings → Avios logins → British Airways → Log in**. A Chrome window opens on this computer's desktop. Sign in to your BA account, then complete BA's second (reward flights) sign-in, and leave the window open until it closes by itself. The session lasts about a month. You can also run `avios login ba` in a terminal.
3. For Iberia, do the same under **Iberia → Log in** (or `npm run avios-login iberia` in a terminal; avios-cli's own `avios login iberia` opens iberia-avios.com, which no longer exists). You only need the programme(s) you want to search.

**In the app:**
- A **Show live availability** button appears once avios-cli is installed. You'll find it:
  - on British Airways and Iberia search results, and in their trip details (Iberia results open Iberia's finder when you're logged in to Iberia);
  - when a single-route BA/Iberia search comes back empty;
  - on BA and Iberia rows in the Avios calculator. The award-chart map instead links to seats.aero's cached search.
  - If you're only logged in to one of the two, the button uses that one.
- It opens a month calendar of live seats with a cabin switch, plus a **BA / Iberia** switch once you're logged in to Iberia. On BA, select a day to automatically recheck availability and request BA's actual one-way Avios prices for one adult, before taxes. No date is priced automatically when the calendar opens. The date check uses additional live requests and the same queue, cooldown and block protection. Prices returned by BA are labelled; prices BA didn't return, including connections, are shown as unavailable rather than chart prices. Results with actual prices are cached for ten minutes; unsuccessful checks can be retried. Iberia live pricing is not yet verified, so its calendar continues to show chart prices.
  - On BA, unavailable prices are not replaced with award-chart estimates.
  - On Iberia, Iberia Group flights (IB, Iberia Express, Air Nostrum) use Iberia's chart, with economy at the Basic fare. Each flight in a connection keeps its own peak/off-peak flag. Other airlines are *Estimates* on Iberia's oneworld chart, and Vueling isn't priced.
- It has a **One way / Return** switch. *Return* searches the way back too, in the same programme's session and in a return month you choose. Both calendars are shown. On BA, select each leg's day to check its one-way prices separately; these are not a confirmed round-trip quote. On Iberia, the cheapest chart-based pair and its total are shown. It opens in *Return* mode from round-trip flight results and from the Avios calculator's *Return* mode.
- After selecting a date, **Book on British Airways** or **Book on Iberia** opens that airline's reward search with the leg's route and date. Each leg is a separate one-way search for one adult; check the cabin and passenger count on the airline's site. The airlines may ask you to sign in; BA's booking session may reject multiple BA tabs. The BA form currently opens in Spanish; Iberia's link uses its English-language US site.
- **Settings → Live reward seats** shows the install state and each programme's login, and has a quick programme/route/month search.
- **Settings → Avios logins** manages avios-cli's saved logins for British Airways, Iberia, Aer Lingus and Finnair Plus:
  - **Log in** opens a sign-in window on this computer's desktop (one at a time; *Cancel* closes it and saves nothing). Live searches on a programme wait while that programme's login runs, because both use the same browser profile.
  - **Import from browser** copies an avios.com session you are already signed in to in Chrome, Chromium, Brave, Edge or Firefox (pick the profile). It doesn't work for Finnair, which uses a token. An imported BA session may still need one window login for BA's reward-flight sign-in.
  - **Log out** deletes that saved login.
  - The BA and Iberia logins power live search. Aer Lingus and Finnair logins do not power live award searches.
  - In **Programs & wallet**, **Update balances** fetches the balances of added British Airways, Iberia and Finnair accounts using their saved logins. Successful updates are saved automatically; failures leave their previous balances unchanged. Other programmes cannot currently be refreshed. When a British Airways or Iberia account belongs to a household, the wallet shows both the personal and household figures and uses the household balance for the Avios total, affordability and the Avios calculator, even when it is below the personal balance. Accounts without a household use their personal balance. Finnair only reports a personal balance.
  - Iberia's own login link in avios-cli no longer resolves, so Iberia and Aer Lingus logins start from avios.com with the programme pinned. That leads to accounts.iberia.com and accounts.aerlingus.com.
- **In the assistant:** ask for it explicitly with "live", "real-time", "on ba.com", "on iberia.com", "en vivo" or "en tiempo real" (e.g. *"live BA seats London to Madrid next month"*). Mention Iberia to search Iberia's finder; mentioning Finnair gets a finnair.com award-search link instead.
  - The reply is a card with that month's cheapest Avios per cabin, a day heatmap and, if you gave a date, that day's flights. Clicking a day opens the full live calendar from cache.
  - Round trips (*"…returning in January"*, *"ida y vuelta"*, or a return date) also search the way back. You get a second card and the cheapest round trip per cabin. If only the return leg fails, the outbound is still shown.
  - Cities and metro codes work (London → LON); countries and regions don't.
  - The LLM agent's `ba_live_availability` tool (with an optional `programme` of `ba` or `iberia`, and `return_month`/`return_date`) runs at most 2 live searches per message and never retries on errors. With `programme: "finnair"` it returns the finnair.com link and doesn't count as a search.

**Endpoints:**
- `GET /api/ba/status` returns whether avios-cli is installed and logged in, when the session expires, and the queue/cooldown state. `programmes` has the login state for `ba` and `iberia`; the top-level fields are BA's.
- `GET /api/ba/live?from=LON&to=MAD&month=2027-01[&programme=iberia][&return=2027-02][&refresh=1]` returns one month of live reward seats per day and flight for every cabin (about 12 months ahead). `programme` is `ba` (default) or `iberia`. Each seat is priced on our Avios chart: the programme's own flights use its chart with the finder's peak flag, and other airlines use its partner chart (BA partner or Iberia oneworld). Companion-voucher-only business seats are flagged and are never counted as the best price.
  - With `return`, the reply also has `inbound` (the MAD→LON month), or `inboundError` if only that leg failed. Each leg is cached on its own (per programme), so a cached leg isn't searched again.
- `GET /api/ba/accounts` lists each programme's login state. `GET /api/ba/profiles` lists the browser profiles to import from.
- `POST /api/ba/login` with `{"programme":"ba","method":"window"}` or `{"programme":"iberia","method":"browser","browser":"chrome","profile":"Default"}` starts a login. `GET /api/ba/login` polls its state (`running`, `done`, `failed`, `cancelled`), and `DELETE /api/ba/login` cancels it.
- `DELETE /api/ba/accounts/:programme` logs that programme out.

**How it behaves:**
- Each search opens the finder in a background Chrome and takes about 30 s. For BA searches, the app also attempts to minimize the window; it may appear briefly or remain visible if the desktop does not support minimizing it. Login windows remain visible. [server/ba/bridge.py](server/ba/bridge.py) pins the BA programme and waits for BA's sign-in redirect.
- avios-cli's reward search only targets BA, so for Iberia the bridge points that same client at Iberia's side of the avios.com finder (Iberia's segment and pages, `es-ES`) and uses the saved Iberia browser profile.
- BA's exact-price step is broken upstream (BA changed it), so prices come from the charts. Taxes are not included.
- avios.com's bot protection blocks connections that search too often, so the server:
  - runs one search at a time across BA and Iberia, with a 30 s cooldown and room for one search waiting;
  - caches results for 10 minutes;
  - pauses live searching for 15 minutes after a block, including searches already queued for either programme.
- Errors come back with a `code` (`not_installed`, `not_logged_in`, `expired`, `busy`, `blocked`, `login_in_progress`, `not_signed_in`…). A 429 also includes `retryAfter` and a `Retry-After` header.
- This automates your own BA and Iberia accounts on avios.com. Use it sparingly and at your own risk.

## Alaska Airlines live calendar

Alaska award rows and trip details offer **Live on Alaska**, opening a Business
award calendar for that route and month. It searches only when requested, using
one visible Chrome/Chromium window. Set the number of adults (initially the
search's minimum seats, or one) and press Search after changing it or the month.
Only one Alaska search can run at a time. Closing the dialog cancels the search.

The calendar shows Alaska's displayed lowest one-way Business fares in points
and USD per person, which may be rounded. It does not verify flights, actual seat
counts, nonstop service, or the cabin of each segment. Blank dates and failed
checks do not establish that no awards exist. Confirm on Alaska before booking.
Calendar results are not merged into Seats.aero observations or cached.

The backend uses Playwright in the avios-cli Python environment by default
(`pipx install avios-cli`); set `ALASKA_CALENDAR_PYTHON` to another Python with
Playwright installed if needed. A desktop display and Chrome/Chromium are
required. Session cookies are stored in a dedicated persistent browser profile
at `~/.local/share/awardscout/alaska-browser` (override with
`ALASKA_CALENDAR_PROFILE` or `--profile`); do not share or commit that profile.
If Alaska presents a CAPTCHA, resolve it manually in the browser window within
10 minutes; AwardScout does not disguise automation, solve, or bypass CAPTCHAs,
and Alaska may still challenge subsequent searches. Airline availability and
site automation can change or fail.

The same browser workflow can be run as a standalone prototype:

```bash
$HOME/.local/share/pipx/venvs/avios-cli/bin/python scripts/alaska-calendar-poc.py \
  MAD JFK 2026-12 --date 2026-12-12 --adults 2 --cabin business
```

## Cash fare comparison (experimental, free)

### Historical purchase-offer tracker

**Programs & wallet → Best purchase offers** displays historical purchase
benchmarks separately from redemption valuations and flight pricing. The initial
14 entries are user-reported, not independently verified records or live offers.
Rates are effective USD cents per point (purchase CPM); points per USD are
calculated as `100 / CPM`. All supported programmes are listed; unknown rates
remain unregistered. The table shows programme, purchase CPM, points per USD and
promotion, with current wallet balances alongside it on wide screens.
The top-left pencil enables editing across all programmes: purchase CPM or its
reciprocal points-per-dollar rate, promotion, notes and source URLs. Save offers
persists changed rows; Cancel discards unsaved edits. Blank unregistered rows are
left untouched. Notes and sources are only displayed in edit mode.

Stored promotion details retain the supplied discount/bonus tiers, fee basis, targeting,
currency caveats and source links. Finnair's 1.09 CPM is the top qualifying tier;
Aeroplan's approximately 1.25 CPM is before taxes; Flying Blue's USD rate uses the
user-supplied conversion, not the app's FX table.
Qantas's 50% bonus benchmark likewise uses the supplied approximately 86.2
points/USD (56.3 points/AUD), about 1.16 USD CPM. Alaska's best rate uses
USD 3,762.50 / 220,000 points, including the reported 7.5% fee. Ranges use their
best supplied endpoint without implying that rate applies to every purchase.
Purchase eligibility, Boost eligibility and quantity limits still apply.

Updates to CPM, promotion, notes and source URLs persist in the existing local
SQLite key/value store via `GET/PUT /api/purchase-offers`. They do not change
wallet balances, redemption valuations, award mileage or cash-comparison CPM.

Hover or keyboard-focus a matched cash price to compare buying the required
points at the stored historical benchmark plus that matched award's known fees.
Avios uses the stored BA Boost rate under the user's 1:1 transfer assumption.
Boost x3 requires one existing eligible Avios for every three purchased: only
75% of the award Avios are charged, excluding acquisition cost of the existing
25%. Whole four-Avios blocks round up to cover the award. The pill identifies the
existing eligible balance required; it does not verify Boost eligibility or
wallet sufficiency. Other currencies purchase the full amount at their own
programme's offer. The purchase-offer tracker keeps its original per-purchased-
Avios rate (1.20 CPM by default), not the blended 0.90 CPM.
The pill shows purchase cost, taxes/fees, total and `100 × (1 − total / cash)`
discount (or a premium when buying costs more). Unknown fees or unsupported FX
leave total and savings unknown, never zero. Non-USD fees use approximate
reference FX. This is a one-adult benchmark estimate, not a purchase quote:
tiers, limits, eligibility and additional purchase taxes still apply.

When a Qatar award itinerary has no reported taxes, matching entries from
`data/qatar-award-fees.json` are used in USD for details, cash comparisons,
search filters and pricing totals. They are labeled as estimates, not booking
quotes. Matching requires the exact directional route, connections, QR flight
and carrier codes, cabin and (where supplied) travel year. Mixed-cabin
itineraries and missing route details remain unknown. Published fees take
precedence; estimates are per passenger and may omit long-layover charges.
First-class estimates are used only for routes with an explicitly provided
first-class amount; business estimates are not otherwise assumed to apply.
For searches of up to 30 airport pairs that include a saved Qatar route, full
itineraries are requested when available. A summary uses an estimate only when
all matching-price itineraries agree; otherwise the fee stays unknown. In the
round-trip table, an unambiguous saved route can also supply a provisional
estimate from minified QR itineraries before details are opened. The connection
is unverified until itinerary details load; hover the amount for this caveat.
The table shows the amount without an estimate label; expanding a combination
shows estimated fees on the relevant itinerary and uses its fees in the total.

Opening flight details or a round-trip leg also checks the AwardsPlanner Qatar
fee checker when a qualifying QR itinerary still has unknown taxes and no saved
estimate. Automated access was explicitly authorized by the user on 2026-12-08.
The lookup opens the public checker page in a minimized local Chromium window
via Playwright (the same runtime and display requirement as the Qatar Avios
calculator), does not use Seats.aero quota, and matches the exact directional
routing and cabin. Successful estimates are saved permanently
in SQLite for every returned cabin (including economy even when business details
trigger the lookup), with their source and retrieval date; unavailable routes are cached for
five minutes. Concurrent requests for the same route share one lookup, and
different routes are checked sequentially. No lookup runs just from browsing
search results; explicitly searching for hub alternatives also looks up eligible
potentially matching Qatar legs. These estimates apply to 2026 and 2027 travel (based on 2027
rates; 2026 taxes may be slightly lower), one adult, one way; mixed cabins,
Reported taxes are never overwritten. Lookup failures are shown with a retry
button. Long Doha layovers can add fees not included in the estimate.

In the flight-results table, **Cash price** replaces the old estimated Value column.
Itinerary headers in the flight-details popup have the same manual Google
Flights cash check, including itinerary matching, errors and the points-purchase
tooltip, to the right of miles and award fees. Each check compares only that
itinerary, not other options in the popup.
Opening details alone does not run a cash search.
If the through-fare check fails or finds no comparable itinerary, cash checks
fall back to pricing each exact segment separately, using its own departure date
(including overnight connections). Every segment must match its flight number,
airports and departure/arrival times; partial sums are never displayed. The sum
is labeled **Separate tickets** only in the tooltip, alongside per-flight prices
and Google search links. Through-search errors are collapsed there by default.
It is not a through-ticket quote and connection protection can
differ. Errors remain visible when no complete fallback can be obtained.
Click a row's **$** icon to check just that row immediately; it shows
a spinner while checking and can retry failed or unmatched searches.
Cash checks run one row at a time and may request Seats.aero itinerary details
when those are missing. Outbound and return tables both work.
Google's broad result list can omit departures. If no eligible award matches,
the check retries each distinct eligible first-departure hour, stopping on a
match. Each hourly search is cached separately; the same exact first-flight,
departure minute, carrier and connection checks still apply. This can take
longer and makes additional Google searches, not additional award-detail calls.
If strict matching still fails, a labelled `≈` alternative can use another
airport in the same registered metro, the same airline set and connecting
airports, and a first departure within 60 minutes on the same date. When all
flight numbers and endpoint airports match, the same departure date can differ
by up to 120 minutes; the popup shows both departure times and asks for airline
confirmation. A wider same-route time window is searched if necessary. If an award
does not provide its connection airports, a same-first-flight alternative with
the same number of stops may still be shown, explicitly marked as an unverified
connection. Searches expand the departure window and check metro airport
combinations; strict matches remain preferred. All non-identical itineraries
are marked `≈`. The hover pill shows both flight numbers and journey durations
so a different connection or layover is visible; points/fees still refer to
the original award, excluding airport transfer costs. If a later search fails
after an alternative is found, the result stays visible with an error warning.
CSV distinguishes unverified connections and same-city alternatives.

Set up the local Python runtime:

```bash
python3 -m venv ~/.local/share/awardscout/cash-venv
~/.local/share/awardscout/cash-venv/bin/pip install -r scripts/cash-flight-poc-requirements.txt
~/.local/share/awardscout/cash-venv/bin/python -m playwright install chromium
```

Restart the app after setup. Override the interpreter with `CASH_FLIGHTS_PYTHON`
if needed. The browser uses `~/.local/share/awardscout/cash-poc-browser`, selects
**Reject all** on consent, and never logs in or bypasses CAPTCHA. This is unofficial
Google Flights extraction, not a guaranteed price/booking API. Errors are shown
in the table. Successful searches are cached locally for 30 minutes and
`POST /api/flights/cash` serializes browser access with a 100-second search timeout.
Google itineraries with no displayed fare are excluded without discarding other priced results; if none have a price, the search reports an error instead of inventing one. Expand **Cash search failed** to see the underlying error.
On desktops, a visible local Chromium window opens and closes for each uncached
search; the headless browser returned Google errors during testing. Set
`CASH_FLIGHTS_HEADLESS=1` to opt into headless mode (also used without a desktop).

Cash searches initially use **one adult only**, even when award seat filters require
more seats; multi-passenger Google fare totals have not been verified. Matching
requires the same date, cabin search, first departure minute and first flight
number, airline codes and connecting airports, and an eligible award itinerary
priced at the table's mileage. A shorter layover or different onward flight is
labelled **comparable**, not identical. Google may offer mixed-cabin flights:
verify the cabin on every cash segment before relying on the comparison.

Cash fares are requested directly in USD. The column shows the fare and valuation
on two lines, e.g. `$ 7,304` above `(14.36 CPM)`, in the table's muted colour;
matching and valuation caveats are available in hover text.
Valuation in cents per mile (CPM) is `100 * (cash USD - matching award itinerary taxes USD) / miles`.
Unreported zero taxes, explicitly unknown taxes, and unsupported tax currencies
use **gross** `cash / miles` instead. Known non-USD taxes use the app's approximate
reference FX rates; the valuation hover marks `≈ FX`. Fare links include observation time
and cabin caveats in their hover text. CSV export includes cash fares, cents per mile,
valuation basis, matching level, observation time and Google URL.

## Security

Keep credentials in `.env`, `.env.email`, or environment variables, never in source
code. Both local files are ignored by Git; only the placeholder `.example` files
belong in the repository. Restrict credential files to your user (`chmod 600`).

The local database contains sensitive settings, optional LLM keys, OAuth tokens,
wallet balances, conversations and watches. Databases (including SQLite journals),
logs, exports, browser profiles, and Python caches are ignored. Only the four
explicitly allowlisted public reference JSON files in `data/` are publishable.
Avios login sessions and the cash-search browser profile may also live outside the
project in your user data directories; never copy them into the repository.

Before pushing to GitHub, inspect `git status --short --untracked-files=all`,
`git diff --cached`, and `git ls-files`. Do not force-add ignored local files.
Rotate any key that has previously been shared or committed; removing it from the
current source does not remove it from existing Git history.

The application name is **AwardScout** (npm package name: `awardscout`).
Use **AwardScout** as the GitHub repository name. No remote or publishing account
is preconfigured.

The server binds to localhost and rejects requests with foreign `Host` headers, which blocks DNS-rebinding attacks. That way other sites can't use it as an open proxy for your key.

The login endpoints open windows on your desktop and change saved logins. They also refuse cross-site requests, detected through the `Sec-Fetch-Site` and `Origin` headers, so another web page (or another app on a different localhost port) can't trigger them.

## Credits

Award data © seats.aero / rooms.aero. Live BA seats via [avios-cli](https://github.com/alexechoi/avios-cli) (MIT). Map tiles © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, via [Leaflet](https://leafletjs.com). Icons by [Lucide](https://lucide.dev).
