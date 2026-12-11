# Site events inputs and analytics paths

Repository snapshot reviewed at base `9d52029e1cd6d1a571d24a17adaa92b324eca1b`. This is a source inspection report, not evidence of live behavior or deployment.

## Analytics settings and loading

- `lib/site-config.json` contains `analyticsTags`: GA4 `G-VSN9P74PE5`, Clarity `z8ghtq79bz`, Cloudflare token `52185e7a40934429b1240197eef05a93`, GTM `GTM-M3P979ZP`, and Plausible source/domain `https://plausible.shipsolo.io/js/script.js` / `removegreen.video`.
- `src/components/AnalyticsTags.jsx` imports that JSON and loads the configured scripts in production. `src/app/layout.jsx` mounts `AnalyticsTags` in the root layout.
- `src/analytics.js` separately hard-codes GA4, Clarity, and Plausible identifiers and uses consent stored under `removegreen_cookie_consent`. Its `trackEvent` requires analytics/all consent, records to `window.__shipsiteEvents`, dispatches a browser event, and calls available third-party analytics functions. It also POSTs to `/api/_site/events`, preferring `sendBeacon` and cancelling a fetch response body as fallback. This helper does not load its IDs from `lib/site-config.json`.
- `src/ClientApp.jsx` imports `trackEvent`; its local `initAnalytics` only dispatches configured-tag events if `window.analyticsTags` is an array. `src/components/AnalyticsTags.jsx` reads the JSON config directly; the snapshot does not show it assigning `window.analyticsTags`.

## Existing event helper and observed call sites

The existing helper is `trackEvent(name, params)` in `src/analytics.js`. Observed call sites in `src/ClientApp.jsx` include:

- `App` reports `page_view` when the route path changes, with entrance/referrer/UTM properties where available.
- `HomePage` reports `tool_upload` after a valid file selection; this is not a page-load event.
- The editor lifecycle reports `task_start`, `task_complete`, and `export` in export/AI workflow branches. `task_start` is called when server work starts; completion and export are called on the corresponding successful paths.
- Pricing and credit-gate plan links report `select_plan` on click.
- `AccountPage` reports `checkout_started` on checkout initiation, `checkout_created` on approval URL, and `checkout_failed` on unsuccessful response; it reports `subscription_active` when an active subscription is observed, with a session-storage guard.
- `PaymentResultPage` reports `checkout_cancelled` or `subscription_returned` from its effect.

These are observed names and triggers, not a claim that all required plan events are implemented. The helper requires consent even for its site-event POST, and its POST body contains name, path, and filtered props but no `sid`.

## Event plan and supplied IDs availability

- The repository file index and supplied repository contents do **not** include `owner-accounts.md`; the plan is not available in the repository context and cannot be verified as a repository document.
- The Change message supplies the text of the Events contract outside the repository. It names generic tool events `task_start`, `task_complete`, `export`, plus `task_error` and `tool_job`; for a site that sells, it also names `checkout` and `purchase`, alongside the selling-funnel events described there. The source has observed event names listed above, but that does not establish coverage of this supplied plan. No additional site-specific core metric or key-event definition is present in the inspected repository context, so none is inferred here.
- The analytics IDs are available in the repository: the values listed under `lib/site-config.json` above. They are not missing; the separate hard-coded values in `src/analytics.js` overlap only GA4, Clarity, and Plausible and do not include the config's GTM or Cloudflare values.

## Related event storage evidence

`worker-entry.js` contains a POST `/api/_site/events` handler that validates events and writes to `shipsite_events` through `env.DB`. `wrangler.jsonc` binds D1 as `DB`. `migrations/0001_site_events.sql` defines the table including `id`, `name`, `path`, `props`, `occurred_at`, and `sid`; `migrations/0002_site_events.sql` is also present in the index but its contents were not supplied, so its details are not assessed here. This report does not claim migrations were applied or that a live endpoint was checked.
