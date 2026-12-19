# Design Grid — SPEC

Live: https://718labs.github.io/design-grid/ (assets `?v=1` as of Dec 19, 2026)

## Purpose / audience
Interactive system-design simulators for interview prep. Audience: candidates preparing for the system-design round, which is hard to practice alone. Trains components and putting them together into a structured interview answer.

## Feature set (as built)
- 12 simulator modules in 5 groups: Caching (LRU, cache strategies/stampede), Scaling (consistent hashing, load balancer, Snowflake IDs), Traffic (rate limiter, CDN), Data (database scaling/replication/sharding, message queue, Bloom filter), Estimation (capacity calculator).
- Each module: concept, when interviews ask it, tradeoffs, numbers to know, recognition signals, live metrics (hit rate, load spread, queue depth, FP rate vs theory), scaling ladder (1k/100k/10M users: what changes, breaks, rough cost, when not to add it), break-it panel (predict failure consequence, then inject: cache stampede, DB leader failover, rate-limiter Redis down fail-open/closed, Snowflake clock skew, CDN invalidation, queue redelivery, kill server, crash consumer, celebrity hot shard, stale read).
- Walkthroughs: 7 stepped end-to-end designs (URL shortener, news feed, chat, notifications, autocomplete, Pastebin, rate limiter as a service), structured requirements → estimation → API → data model → deep dive → bottlenecks, architecture boxes light up per step, structure checklist, optional 45-minute timer.
- Interview group: searchable recognition index (requirement wording → component, 24 entries with concrete prompt wording), estimation drills graded within tolerance with arithmetic shown, latency-numbers trainer.
- Hash deep-linking (`#consistent-hashing`), sticky desktop sidebar, mobile sticky bottom narration strip.
- Not ported by design: brute-vs-optimized code (system design isn't code; LRU/token bucket exceptions only), language notes (adapted form: "in production" choices, e.g. Redis vs Memcached).

## Design / UX rules (718labs family)
- Responsive, modern, clean design; phone-first.
- Dark Grid family look where applicable; PNG favicon/apple-touch-icon (Safari ignores SVG-only favicons).
- No horizontal scrolling for code/content on a 360px phone; short code lines (<=41 chars) where code is shown.
- Content voice: plain, specific, no AI tells. Banned: "wearing a costume", "wearing [x]'s clothes", "in disguise" and that cute-metaphor family; verbal tics ("here's the thing", "the whole ___", "sit with that"); em-dash overuse; antithesis as a default move.

## Tech constraints
- Static site, vanilla JS, no build step, zero external requests.
- Deploy: GitHub Pages from `main` root under 718labs; relative paths only.

## Monetization stance
Free simulators as distribution. Defensible paid layer: timed structured walkthrough practice, cohort licensing (Formation). Not built.

## Tests
`node test-enhance.js` — estimation grading/parsing, drill arithmetic, walkthrough data integrity, ladder/failure coverage, banned phrases.

## Open / next
- p99 latency metrics, real-world anchor per module, learning-path order, new components (search/autocomplete internals, fanout, WebSockets/presence, idempotency, distributed locks) — proposed, not approved.
- Failure injection on some modules reveals narration rather than mutating simulator state.
