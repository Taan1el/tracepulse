# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [1.2.0] - 2026-12-20

### Added
- `/livez` (the process answers) and `/readyz` (pings the database, answers 503 while shutting down). The container image has a health check against `/livez`.
- JSON logs on stdout with a request id on every line, an `X-Request-Id` response header (a well-formed incoming one is reused), redaction of credentials, and `LOG_LEVEL`.
- Rate limits for each client address: 60 trace uploads, 30 simulations and 300 other API requests a minute, answered with 429 and `Retry-After`. Set them with `INGEST_RATE_LIMIT`, `SIMULATE_RATE_LIMIT` and `API_RATE_LIMIT`.
- `TRUST_PROXY` (a proxy hop count, never `true`) and `CORS_ORIGINS` (exact origins).
- Graceful shutdown on SIGTERM and SIGINT: readiness fails, idle connections close, the database closes, and the process exits after at most 10 seconds.
- The traceparent and import dialogs list problems in a summary that takes focus and links to the field, with a message that says what to do next.
- After the first save the page asks the browser to keep the workspace storage and says whether it agreed.

### Changed
- Request bodies are limited to 4 MB for trace uploads (was 10 MB for every route) and 16 KB for everything else. A body that is not JSON now gets 415.
- Errors are `application/problem+json` with `type`, `title`, `status`, `detail` and `instance`. The `success` and `error` fields stay with the same text.
- Requests are checked against allowlists. Unknown fields in span batches and simulation options are rejected, and so are unknown query parameters. A batch holds at most 10,000 spans, and names, messages and attribute values have length caps. A malformed trace ID in the path returns 400 instead of 404, and upper-case IDs are found.
- Cross-origin access is off unless `CORS_ORIGINS` lists origins (the server used to allow every origin).
- SQLite sets `busy_timeout` and `synchronous=NORMAL` on every connection, tracks its schema in `user_version`, and has an index that covers service metrics. Service calls are grouped in SQLite instead of reading every span.
- Workflow actions are pinned to commit SHAs.
- A failed save to browser storage says whether the storage is full and tells you to export a backup and free space. A blocked storage upgrade now shows its own message.

### Fixed
- A trace takes its HTTP status from its root span for sample and server traces, not from the last span.
- The Jaeger export writes each attribute once, so a backup of a file near the 32 MiB limit no longer grows past it. Older exports still import.
- The page served by the Node server no longer has its fonts blocked by the Content-Security-Policy: fonts are always built as separate files.
- Focus no longer falls to the page after clearing the workspace or after confirming or cancelling a replacement.
- The REST client explains an answer that is not JSON instead of failing to parse it.

### Security
- Responses carry HSTS, `nosniff`, a referrer policy, a permissions policy that denies camera, microphone and geolocation, `same-origin` opener and resource policies, a Content-Security-Policy that matches the GitHub Pages build, and no `X-Powered-By`. API responses are `no-store`.
- Error responses never carry stack traces, SQL or file paths.

## [1.1.1] - 2026-11-14

### Fixed
- Line-delimited OpenTelemetry files from the Collector file exporter, and Tempo traces (`batches`), can now be imported. A bad line is reported by line number.
- A file of up to 32 MiB is accepted as stated. The size limit applies to the file you choose, and the saved workspace no longer stores every attribute twice.
- One odd span no longer rejects a whole file. Repeated span IDs and spans deeper than 128 parents are skipped, empty values, empty event names, numeric timestamps and extra `CHILD_OF` references are accepted, and the import lists what was skipped or adjusted.
- The saved workspace is read without parsing a file again, so the page no longer stalls on start with a large workspace. Workspaces saved by version 1.1.0 are converted on first load.
- A saved workspace that cannot be read is reported as unreadable instead of as unavailable browser storage, and Clear workspace is offered so it can be removed.
- Importing over a saved workspace asks first and states how many traces and spans it replaces.
- The timing panel rounds durations to three decimals, and a trace takes its HTTP status from its root span.
- A new version of the offline app is now picked up: the page is fetched from the network first, and a notice offers a Reload button when an update is ready.
- Exporting traces is more reliable: the temporary download link now stays valid for ten seconds instead of being released at once.

## [1.1.0] - 2026-10-04

### Added
- Automated accessibility checks for the trace list and waterfall, the Services and Service calls tabs and both dialogs, plus a keyboard test covering the filters, trace rows, spans and the traceparent dialog. The checks found no violations, so no interface changes were needed.
- A test that checks every sideways-scrolling table area is a named, keyboard-focusable region.

### Fixed
- The Services and Service calls tables can now be scrolled sideways with the keyboard, with a visible focus outline.

### Changed
- New visual identity: a dark flight-recorder look with an orange accent, Hanken Grotesk for text and Roboto Mono for numbers and IDs.
- The page now puts the waterfall first. A narrow trace list with filters sits on the left, the waterfall with its time axis is in the center, and a span inspector on the right shows the selected span. Service latency and service calls are tabs under the waterfall.
- Clicking a span selects it and shows its details in the inspector instead of expanding the row.
- The counters moved into a single readout line under the header, and the Refresh button moved to the trace list.

## [1.0.0] - 2026-10-02

### Added
- Express API that ingests OpenTelemetry-style spans, stores them in Node's native SQLite (`node:sqlite`, WAL mode), and rebuilds each trace as a span tree with offsets, durations and a longest-child marker.
- Per-service latency percentiles (P50, P90, P95, P99), error rates, and service-to-service call counts derived from parent and child spans in different services.
- W3C `traceparent` parsing and generation, plus a sample traffic generator for checkout, sign-in and search flows with optional failures.
- Strict input checks: trace query filters, simulation options, span fields and timestamps, trace batch identity, malformed JSON bodies, and cyclic or excessively deep span graphs are rejected with a 400 before anything is stored. Service filters match exact service names.
- React web app with a trace table, a waterfall diagram per trace, a service latency table, a service calls table, and dialogs for generating traffic and inspecting a `traceparent` header.
- In-browser demo mode for GitHub Pages. It runs deterministic sample data through the same pure logic the server uses (`shared/`) and shows a demo bar with "Reset sample data".
- GitHub Actions: CI on Node 22 and 24 (lint, tests, build, Pages build, Docker image build) and a Pages workflow that builds on every push to main and deploys once the repository is public.
- MIT license, package metadata, and `.env.example` files for the client and server.
- Server tests for routes, shared analytics and flow builders, and client tests for the main flows, the demo data layer and the demo bar.

### Changed
- Redesigned the interface: a light paper theme with one orange accent, self-hosted Sora, Geist and Geist Mono fonts, Lucide icons, flat bars instead of gradients and shadows, and numbers set in mono.
- Traces are listed in a table, the waterfall is a flat bar diagram with its durations printed and a text summary, and services and calls are tables. A single stats strip replaces the row of stat cards.
- Every button, input, select and toggle is at least 44px tall, and dialogs trap focus, close on Escape and return focus to the control that opened them.
- Pure trace logic (span validation, tree building, percentiles, `traceparent` handling, flow generation, service metrics and dependencies) moved to `shared/` so the server and the demo run the same code.
- The "errors only" filter and the stats strip now say what they measure: traces that contain an error span, not HTTP status codes.

### Fixed
- The `start` script and the Docker image pointed at `server/dist/index.js`, but the build writes `server/dist/server/src/index.js`, so both failed right after a build.
- `.gitignore` only matched `data/` at the repository root, so the SQLite file written to `server/data/` could be committed.
- Service metrics reported a "throughput" that was the span count divided by a constant 60. The field is removed instead of showing an invented rate.
- "Generate new context" in the traceparent dialog parsed the previous header, because it read state that had not updated yet. It now parses the new header.
- Selecting a trace reloaded the whole trace list, because the list loader depended on the selection. It now loads once per filter change.
- Unexpected server errors returned the raw error message to the client. They are now logged on the server and answered with a fixed message.
- The README, ADRs and interface text claimed sub-millisecond queries, a 40% bottleneck threshold, an interactive topology graph and an 18-test suite that the code or measurements did not support. These claims were removed or corrected.
