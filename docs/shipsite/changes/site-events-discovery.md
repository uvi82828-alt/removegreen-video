# Site events discovery

## Scope and plan availability

This is a repository-based discovery report, not an implementation. The supplied repository file index and contents do not include `owner-accounts.md`, so its “Events” section cannot be verified here. In particular, the planned key-event list and any further schema or privacy requirements from that owner plan are unavailable. The change description specifies the intended table and fields (`shipsite_events`, `id`, `name`, `path`, `props`, `occurred_at`) and the `evt_` plus 16-hex ID format, but those details are not independently present in the repository documentation reviewed.

## Existing entrypoints and bindings

- `wrangler.jsonc` configures the site Worker entrypoint as `worker-entry.js` and binds static assets as `ASSETS`. It has no D1 binding.
- `worker-entry.js` sends `/api` and `/api/*` requests to `https://removegreen-video-api.pdf-translate.workers.dev`; other requests are handled by the OpenNext Worker. This is the site-facing API routing entrypoint relevant to `/api/_site/events`.
- `src/worker.js` has a health route and an assets fallback, but it is not the configured `main` in the supplied `wrangler.jsonc`.
- `backend/wrangler.toml` configures the separate API Worker, routes the domain’s `/api/*` paths to it, and binds D1 as `DB` to `removegreen-video`. `backend/src/index.ts` is its configured entrypoint. The API Worker is therefore the repository-evidenced location to inspect for API routing and a D1-backed endpoint. The supplied snapshot does not show the requested site-events route or a `shipsite_events` table in `backend/schema.sql` or the listed migrations.
- The backend configuration has a production `DB` binding. The supplied staging Worker configuration also binds a D1 database as `DB`, but it is for Modal encoder staging; the snapshot does not establish a preview deployment or preview database for the site API. No migration application to preview or production is evidenced by these files.

## Analytics helper and event call sites

`src/analytics.js` exports `initAnalytics`, `setAnalyticsConsent`, and `trackEvent`. Analytics initialization and event reporting require stored analytics consent (`analytics` or `all`). `trackEvent` filters properties to scalar values and sends events to GA4, Plausible, and a `removegreen:analytics` browser event. It does not POST to the site API in the supplied code.

`src/ClientApp.jsx` imports the helper and contains these observed call sites:

- `App` reports `page_view` in an effect when the current route path changes; this is navigation-time reporting, distinct from a top-level call on page load.
- Pricing-plan links and credit-gate plan links report `select_plan` when clicked.
- `AccountPage` reports `checkout_started`, then `checkout_created` on an approval URL or `checkout_failed` on an unsuccessful provider response.
- `AccountPage` reports `subscription_active` when the observed subscription is active, guarded by session storage per plan.
- `PaymentResultPage` reports `checkout_cancelled` or `subscription_returned` when the result page effect runs.

These are the event names and trigger points evidenced in the supplied source. The unavailable owner plan may define a different or additional required key-event set; this report does not infer that its list is complete.

## Evidence for implementation and QA

Repository evidence supports wiring the existing `trackEvent` helper to a site-events POST, adding a Worker/API handler and D1 schema migration, and reporting the already-observed `page_view` and key-action event call sites without inventing additional triggers. The change description supplies the proposed `evt_` ID format and columns, but the owner plan is needed to confirm their exact types, constraints, and authoritative key-event list. The repository snapshot also does not establish the preview database or migration procedure.

The requested QA data check for the route and for code that reads `analyticsTags` cannot be derived from the supplied repository evidence: no `analyticsTags` file or reference appears in the provided file index or loaded contents. The runtime requirement to inspect `analyticsTags` therefore needs that source or a clarification of its exact path and contract. No QA check or migration application is claimed here.