# Design Grid

Interactive system-design simulators — sibling to DP Grid and Algo Grid.
Live at https://718labs.github.io/design-grid/ (GitHub Pages, deploy from `main` root).

12 modules in 5 groups: Caching (LRU, cache strategies), Scaling (consistent
hashing, load balancer, snowflake IDs), Traffic (rate limiter, CDN), Data
(database scaling, message queue, bloom filter), Estimation (capacity
calculator, URL shortener walkthrough).

Vanilla JS, zero external requests, phone-first responsive. Pure logic
(LRU, token bucket, consistent hashing, capacity math, bloom filter, base62,
snowflake) is exported for node tests when run outside the browser.
