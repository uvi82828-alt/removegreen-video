# Site events QA evidence

## Data-line review

- **POST `/api/_site/events` route: PASS (source inspection).** `worker-entry.js` contains a handler for this path. It accepts POST requests, checks the `DB` binding, validates the event payload, and inserts into `shipsite_events`. Other methods receive HTTP 405.
- **Implementation code reads `analyticsTags`: NOT VERIFIED / FAIL.** No `analyticsTags` reference or source file is present in the supplied repository file index or loaded contents. The supplied `src/ClientApp.jsx` uses `trackEvent` at the observed event call sites, but that does not establish that implementation code reads `analyticsTags`.

## Repository tests

- **`npm test`: NOT RUN.** This QA review had no tools to execute commands. No test result or failure output is available; the runtime or repository CI must run the required check and record its result.

## Limits of this review

Evidence is based only on the supplied source snapshot. No live deployment, production database, or production event data was checked.