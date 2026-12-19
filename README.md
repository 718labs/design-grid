# Design Grid

Interactive system-design simulators — sibling to DP Grid and Algo Grid.
Live at https://718labs.github.io/design-grid/ (GitHub Pages, deploy from `main` root).

12 simulator modules in 5 groups: Caching (LRU, cache strategies), Scaling
(consistent hashing, load balancer, snowflake IDs), Traffic (rate limiter,
CDN), Data (database scaling, message queue, bloom filter), Estimation
(capacity calculator). Every simulator also carries a scaling ladder
(1k/100k/10M users) and a break-it panel: predict the failure consequence,
then inject it.

Walkthroughs group: 7 stepped end-to-end interview designs (URL shortener,
news feed, chat, notifications, autocomplete, Pastebin, rate limiter as a
service) structured requirements → estimation → API → data model → deep
dive → bottlenecks, with an optional 45-minute timer and structure checklist.

Interview group: a searchable recognition index (requirement wording →
component) and estimation drills with latency-numbers trainer, graded within
tolerance bands.

Vanilla JS, zero external requests, phone-first responsive with a sticky
mobile narration strip. Assets are cache-busted (`?v=1`). Pure logic in
`app.js` and `enhance.js` is exported for node tests:
`node test-enhance.js`.
