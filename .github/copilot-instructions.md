# AwardScout project context

AwardScout is the continuation of the former `seats-aero-app` workspace. This is an established application, not a new scaffold: inspect and extend the existing implementation rather than recreating features from scratch. The README and current code are the source of truth; historical Copilot context is supplementary.

## Architecture and data

- The React frontend talks to a local Node.js/TypeScript backend. The backend proxies Seats.aero requests so API keys stay server-side.
- Persistent app state is local SQLite (`data/app.db` by default, configurable with `DB_PATH`). Credentials may also come from ignored environment files; never copy secrets, tokens, cookies, or local database contents into source control.
- See [README.md](../README.md) for setup, feature behavior, security guidance, and configuration.

## Preserve established behavior

- Natural-language search has an always-available EN/ES offline engine and an optional tool-calling LLM engine. Keep the offline path functional when no LLM is configured.
- Cached observations and user-requested live checks are distinct. Do not present cached results as live, treat empty/failed live checks as proof of no availability, or discard stored observations because a live check returned nothing.
- Live enrichment is explicit and bounded; preserve its quota protections, progress, stop behavior, and error reporting.
- The Qatar calculator is an optional local reference-data workflow. Preserve its local persistence and explicit failures; do not bypass site blocks or CAPTCHAs.

## Verification

Use the repository scripts for targeted validation: `npm test`, `npm run typecheck`, and `npm run build`. Avoid live API calls during tests or inspection unless explicitly needed and authorized.
