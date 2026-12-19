'use strict';
/* Design Grid enhancements (Dec 19, 2026): walkthrough library, recognition
   index, failure injection + predict mode, estimation drills, scaling ladders,
   mobile narration strip. Vanilla JS, no external requests.
   Pure logic first (tested in node), DOM registration guarded at the bottom. */

/* ---------- pure logic ---------- */
function gradeEstimate(guess, actual){
  if(!(guess>0)||!(actual>0))return{verdict:'invalid',ratio:Infinity};
  const ratio=Math.max(guess/actual,actual/guess);
  return{ratio,verdict:ratio<=2?'within 2× — interview-ready':ratio<=5?'within 5× — right order of magnitude':'off by more than 5× — check the arithmetic'};
}
function parseEstimate(s){
  if(typeof s==='number')return s;
  const m=String(s).trim().toLowerCase().replace(/,/g,'').match(/^([\d.]+)\s*([kmbt]|thousand|million|billion|trillion)?/);
  if(!m)return NaN;
  const mult={k:1e3,thousand:1e3,m:1e6,million:1e6,b:1e9,billion:1e9,t:1e12,trillion:1e12}[m[2]]||1;
  return parseFloat(m[1])*mult;
}
/* deterministic RNG so drills are reproducible in tests */
function mulberry32(seed){let a=seed>>>0;return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const DRILL_PRODUCTS=['a photo-sharing app','a chat app','a news site','a ride-hailing app','a music streaming service','a food-delivery app','a social feed','a video site'];
function makeDrill(rng){
  const dau=[1e5,5e5,1e6,5e6,1e7,5e7,1e8][Math.floor(rng()*7)];
  const actions=[2,5,10,20,50][Math.floor(rng()*5)];
  const readRatio=[1,4,9,19,99][Math.floor(rng()*5)]; /* reads per write */
  const payloadKB=[1,2,10,50,200,1000][Math.floor(rng()*6)];
  const product=DRILL_PRODUCTS[Math.floor(rng()*DRILL_PRODUCTS.length)];
  const totalPerDay=dau*actions;
  const writesPerDay=totalPerDay/(readRatio+1);
  const readsPerDay=totalPerDay-writesPerDay;
  return{product,dau,actions,readRatio,payloadKB,
    readQps:readsPerDay/86400,writeQps:writesPerDay/86400,
    peakReadQps:readsPerDay/86400*3,
    storagePerYearBytes:writesPerDay*payloadKB*1000*365};
}
const LATENCY=[
  {q:'Read from RAM (main memory)',ns:100,display:'~100 ns'},
  {q:'Read 1 MB sequentially from RAM',ns:250000,display:'~0.25 ms'},
  {q:'SSD random read',ns:100000,display:'~0.1 ms'},
  {q:'Read 1 MB sequentially from SSD',ns:1000000,display:'~1 ms'},
  {q:'Round trip within the same datacenter',ns:500000,display:'~0.5 ms'},
  {q:'Disk seek (spinning HDD)',ns:10000000,display:'~10 ms'},
  {q:'Read 1 MB sequentially from disk',ns:20000000,display:'~20 ms'},
  {q:'Packet round trip, US coast to coast',ns:40000000,display:'~40 ms'},
  {q:'Packet round trip, US to Europe',ns:80000000,display:'~80 ms'},
  {q:'Packet round trip, US to Asia',ns:150000000,display:'~150 ms'}];
function latencyChoices(rng,item){
  const opts=new Set([item.display]);
  while(opts.size<4){opts.add(LATENCY[Math.floor(rng()*LATENCY.length)].display)}
  const arr=[...opts];
  for(let i=arr.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[arr[i],arr[j]]=[arr[j],arr[i]]}
  return arr;
}
const PHASES=['Requirements','Estimation','API','Data model','Deep dive','Bottlenecks'];

/* ---------- walkthrough library ---------- */
/* steps: [phaseIndex, title, body, [hotNodeIds]] ; nodes: [id,label] */
const WALKTHROUGHS=[
{id:'news-feed',title:'News Feed',tag:'Walkthrough · Hard',
 nodes:[['client','Client'],['lb','Load balancer'],['api','API servers'],['cache','Feed cache'],['db','Posts DB'],['queue','Fanout queue'],['workers','Fanout workers'],['graph','Social graph']],
 steps:[
 [0,'Clarify the product','Users post, follow others, and read a ranked feed of recent posts from people they follow. Ask: chronological or ranked? Photo/video or text? How fresh must a post be — seconds or minutes? Those answers decide the architecture more than any component does.',['client','api']],
 [1,'Estimate','Say 200M DAU, each reading 20 feed pages a day and posting 0.1 times: reads = 4B/day ≈ 46,000/sec average, ~140,000 peak. Writes = 20M/day ≈ 230/sec. Reads outnumber writes 200:1 — precompute feeds on write, serve reads from cache.',['api','cache']],
 [2,'API','GET /feed?cursor=… returns a page of post IDs plus content. POST /posts creates a post. Cursor pagination, not offsets: the feed shifts under the reader, and offsets would repeat or skip posts.',['client','lb','api']],
 [3,'Data model','Posts table keyed by post ID (author, text, timestamp, media refs). Follows as an adjacency list. Feed cache: per user, a list of recent post IDs in Redis, capped at a few hundred entries. 200M users × 500 IDs × 8 bytes ≈ 800 GB of cache — shard it.',['db','cache','graph']],
 [4,'Fanout on write','When a normal user posts, workers push the post ID into every follower\u2019s feed list. Average 200 followers × 230 posts/sec = 46,000 cache writes/sec — cheap. Reads become one cache lookup.',['queue','workers','cache']],
 [4,'The celebrity problem','A user with 50M followers posting would trigger 50M cache writes for one post. Hybrid: fanout on write for ordinary users, fanout on read for celebrities — merge their recent posts into the feed at read time. This is the answer interviewers are fishing for.',['api','cache','db']],
 [5,'Ranking and freshness','Rank the merged candidate IDs with a scoring model (recency, affinity, engagement), keep it cheap enough for 140k reads/sec: precompute features, score a few hundred candidates, not millions. Accept seconds of staleness; nobody can tell.',['api','cache']],
 [5,'Bottlenecks','Hot partitions from celebrity reads, cache memory cost, ranking latency. Mitigations: replicate hot feed lists, cap cached feed length, degrade to chronological under load. State what you would measure first: feed read p99 and fanout lag.',['lb','cache','workers']]]},
{id:'chat',title:'Chat / Messaging',tag:'Walkthrough · Hard',
 nodes:[['client','Client'],['gateway','WS gateways'],['api','Chat service'],['queue','Message queue'],['db','Message store'],['presence','Presence'],['push','Push service'],['media','Media store']],
 steps:[
 [0,'Clarify the product','One-to-one and group chat, delivery and read receipts, online presence, media attachments, history sync across devices. Ask about group size limits and whether messages must arrive in order — ordering is where the difficulty hides.',['client','gateway']],
 [1,'Estimate','100M DAU sending 40 messages a day = 4B messages/day ≈ 46,000/sec average, ~140,000 peak. At 200 bytes of text each, storage grows ~800 GB/day before replication. Connections matter more than requests: tens of millions of idle WebSockets.',['gateway','api']],
 [2,'API','Persistent WebSocket per device for sending and receiving; REST for history and media upload. Every message carries a client-generated ID so retries are idempotent — the same send twice must not post twice.',['client','gateway','api']],
 [3,'Data model','Messages partitioned by conversation ID, ordered by a per-conversation sequence number assigned by the server. Wide-column store (Cassandra-style) fits: append-heavy, read by conversation, no joins. Media goes to object storage; the message holds a reference.',['db','media']],
 [4,'Delivery path','Sender → gateway → chat service assigns sequence, persists, then routes to each recipient\u2019s gateway via a session registry (user → gateway). Offline recipients get a push notification and sync on reconnect using their last-seen sequence.',['gateway','api','queue']],
 [4,'Presence and receipts','Presence is soft state: heartbeats into Redis with TTLs, broadcast sparingly — presence for 100M users can cost more traffic than messages. Delivered/read receipts ride the same socket, batched.',['presence','gateway']],
 [5,'Ordering and groups','Per-conversation sequence gives total order where users can see it; global order is unnecessary and expensive. Large groups break fanout: cap group size, or switch big rooms to a broadcast model with read-time assembly.',['api','db']],
 [5,'Bottlenecks','Gateway connection count and memory, hot conversations, reconnect storms after a deploy (every client at once). Mitigations: connection draining, jittered reconnect backoff, per-conversation rate limits.',['gateway','push']]]},
{id:'notifications',title:'Notification System',tag:'Walkthrough · Medium',
 nodes:[['producers','Producers'],['api','Notify API'],['queue','Priority queues'],['workers','Workers'],['prefs','Preferences'],['apns','APNs / FCM'],['email','Email / SMS'],['db','Delivery log']],
 steps:[
 [0,'Clarify the product','Other services trigger notifications; users receive push, email, or SMS according to preferences. Ask: transactional vs marketing, latency expectations, opt-out and quiet-hours rules, deduplication. Compliance is a requirement, not a footnote.',['producers','api']],
 [1,'Estimate','50M notifications a day ≈ 580/sec average, but campaigns spike to 50,000/sec. The system is a shock absorber: accept fast, deliver at the rate providers and users tolerate. Storage is small; throughput variance is the problem.',['api','queue']],
 [2,'API','POST /notify with user, template, payload, priority, and an idempotency key. The API validates, checks preferences, enqueues, and returns immediately — producers never wait on Apple or Google.',['producers','api','prefs']],
 [3,'Data model','Preferences and device tokens per user; templates versioned; a delivery log recording every attempt and provider response. The log is what you debug with when a user says "I never got it."',['prefs','db']],
 [4,'Queues by priority','Separate queues: password resets and security alerts jump ahead of marketing. Workers pull at provider rate limits, retry with exponential backoff, and dead-letter after N attempts for inspection.',['queue','workers']],
 [4,'Provider reality','APNs and FCM drop invalid tokens, throttle, and occasionally fail for hours. Handle token invalidation callbacks, keep per-provider circuit breakers, and never let one provider\u2019s outage block the others.',['workers','apns','email']],
 [5,'Dedupe and collapse','The same event can fire twice upstream. Idempotency keys plus a short dedupe window in Redis stop double-sends. Collapse keys merge "5 people liked your post" into one notification instead of five.',['api','queue']],
 [5,'Bottlenecks','Campaign spikes, provider throttling, preference-check latency on the hot path. Cache preferences, shed marketing load first, and report delivery rate per priority — that graph is the product\u2019s health.',['queue','db']]]},
{id:'autocomplete',title:'Search Autocomplete',tag:'Walkthrough · Medium',
 nodes:[['client','Client'],['lb','Load balancer'],['api','Suggest API'],['trie','Trie service'],['cache','Result cache'],['logs','Query logs'],['agg','Aggregator'],['db','Term store']],
 steps:[
 [0,'Clarify the product','As the user types, show the top 5 completions ranked by popularity, personalized or global? Ask about languages, typo tolerance, and how fresh trends must be — a breaking-news term should appear within the hour, not the week.',['client','api']],
 [1,'Estimate','10M DAU × 20 searches × ~5 keystrokes that trigger suggestions = 1B requests/day ≈ 12,000/sec average, 36,000 peak. Each response is tiny. Latency budget: under 100 ms end to end or the suggestion arrives after the next keystroke.',['lb','api','cache']],
 [2,'API','GET /suggest?q=face returns ranked completions. Debounce on the client, cache aggressively at the edge: prefixes repeat enormously, so a CDN or in-memory cache absorbs most traffic.',['client','cache']],
 [3,'Data model','A trie where each node stores its top-k completions precomputed — lookup is walking the prefix, then reading a list. Shard tries by prefix range. Term frequencies live in a store the aggregator updates.',['trie','db']],
 [4,'Building the trie','Query logs stream into an aggregator that counts term frequency with decay (recent counts weigh more), filters abuse and profanity, and rebuilds trie snapshots periodically. Serving reads snapshots; building never blocks serving.',['logs','agg','trie']],
 [4,'Ranking','Frequency is the base signal; add recency boost for trending terms and, if personalization is required, blend user history at read time from a small per-user list. Keep ranking explainable — debugging "why is this suggested" will happen.',['api','trie']],
 [5,'Freshness vs cost','Rebuilding tries every few minutes costs compute; every hour misses trends. Compromise: fast path inserts breaking terms into a small overlay trie merged at read time, full rebuild on a slower cadence.',['agg','cache']],
 [5,'Bottlenecks','Hot prefixes ("a", "the") concentrate traffic — replicate those shards and lean on edge caching. Watch p99 latency per prefix length; single-character prefixes are the worst case.',['lb','cache','trie']]]},
{id:'pastebin',title:'Pastebin',tag:'Walkthrough · Medium',
 nodes:[['client','Client'],['lb','Load balancer'],['api','API servers'],['idgen','ID generator'],['db','Metadata DB'],['blob','Object storage'],['cache','Cache'],['cdn','CDN']],
 steps:[
 [0,'Clarify the product','Paste text, get a short link, anyone with the link reads it. Ask: expiration, private pastes, size limits, syntax highlighting, edit or immutable? Immutability makes everything else easier — push for it.',['client','api']],
 [1,'Estimate','10M pastes/month ≈ 4 writes/sec — trivial. Reads at 10:1 ≈ 40/sec. Average paste 10 KB → storage 100 GB/month, 1.2 TB/year. This system is small; saying so, with numbers, is a senior move. The interesting parts are abuse and expiry.',['api','blob']],
 [2,'API','POST /pastes returns a code; GET /p/{code} returns content. Same ID generation as the URL shortener: counter plus base62, or random codes with collision checks if guessability matters.',['client','lb','api','idgen']],
 [3,'Data model','Metadata (code, owner, expiry, size, hash) in a relational table keyed by code; content in object storage, never as a DB blob at scale. Content-hash dedupe: identical pastes share one object.',['db','blob']],
 [4,'Read path','Cache hot pastes; serve public pastes through a CDN with long TTLs since content never changes. Private pastes skip the CDN and check authorization on every read.',['cache','cdn','blob']],
 [4,'Expiry and deletion','A background sweeper deletes expired metadata and objects; reads check expiry lazily too, so a paste dies on time even if the sweeper lags. Tombstone codes briefly so a recycled code never serves the old paste\u2019s cached copy.',['db','blob']],
 [5,'Abuse','Pastebin is a malware and spam magnet: rate-limit creation by IP and account, scan content, honor takedown requests fast, and make reporting one click. Budget real design time for this — interviewers notice.',['api','db']],
 [5,'Bottlenecks','Honestly: none at this scale until a paste goes viral, and the CDN absorbs that. Name the first thing that would break at 100× — metadata DB writes — and the shard-by-code answer, then stop. Over-engineering is also a failure mode.',['lb','cdn']]]},
{id:'rate-limiter-service',title:'Rate Limiter as a Service',tag:'Walkthrough · Hard',
 nodes:[['clients','Client services'],['gateway','API gateway'],['limiter','Limiter nodes'],['redis','Redis counters'],['rules','Rules store'],['config','Config push'],['metrics','Metrics'],['fallback','Local fallback']],
 steps:[
 [0,'Clarify the product','Many internal services ask "may this user/IP/API key proceed?" and need an answer in single-digit milliseconds. Ask: hard or soft limits, per-user or per-IP, accuracy tolerance, and what happens when the limiter itself is down.',['clients','limiter']],
 [1,'Estimate','100 services × 5,000 checks/sec = 500,000 checks/sec. Each check is a counter increment — the data is tiny, the request rate is the design problem. Budget: under 5 ms added latency or teams will bypass you.',['gateway','limiter','redis']],
 [2,'API','allow(key, limit, window) → {allowed, remaining, reset_at}. Return headers clients can surface (X-RateLimit-Remaining) so well-behaved clients self-throttle before hitting the wall.',['clients','gateway']],
 [3,'Algorithm choice','Token bucket for smooth bursts, sliding-window counter for accuracy at boundaries, fixed window for simplicity. Say the trade-off out loud: fixed window allows 2× bursts at window edges; sliding log is exact but memory-heavy.',['limiter','redis']],
 [4,'Where counters live','Redis with atomic increment-and-expire (Lua script) is the standard answer. Shard by key hash; a hot key (one abusive IP) lands on one shard — acceptable, and arguably correct. Replicate for availability, accept slight over-admission during failover.',['redis','limiter']],
 [4,'Rules and config','Limits change during incidents, so rules live in a store and push to limiter nodes via pub/sub with versioning. A bad rule deploy must roll back in seconds — treat config like code, with review and audit.',['rules','config','limiter']],
 [5,'Fail open or closed','When Redis dies: fail open and traffic flows unlimited (availability wins, abuse risk), or fail closed and you become the outage. Most products fail open with a local in-memory fallback bucket per node as a coarse safety net. Decide per client tier.',['fallback','limiter']],
 [5,'Bottlenecks','Network hop per check, hot keys, clock skew across nodes for window math. Mitigations: co-locate limiter with gateway, batch counters locally and sync periodically for soft limits, use server time only.',['gateway','metrics']]]}];

/* ---------- recognition index ---------- */
/* [prompt wording, component, moduleId, why] */
const RECOGNITION=[
['"Users in Asia complain it\u2019s slow, US users are fine."','CDN / edge caching','cdn','Distance is latency. Serve copies near users instead of optimizing the origin.'],
['"One celebrity account melts the system when they post."','Hot-key / hot-shard handling','db-scaling','Skew, not volume. Split, replicate, or special-case the hot key.'],
['"The same expensive query runs thousands of times a minute."','Cache (cache-aside)','cache-strategies','Read-heavy repetition is what caches exist for.'],
['"Memory is bounded; evict something when full."','LRU cache','lru','Recency predicts reuse; map plus linked list gives O(1) operations.'],
['"Nodes join and leave; minimize data movement."','Consistent hashing','consistent-hashing','Only keys near the changed node move, unlike modulo hashing.'],
['"One server is the bottleneck and a single point of failure."','Load balancer','load-balancer','Spread traffic, health-check, pull dead servers from rotation.'],
['"Abusers hammer the API; cap each user."','Rate limiter','rate-limiter','Token bucket per key; decide fail-open vs fail-closed up front.'],
['"How many servers / how much storage do we need?"','Capacity estimation','capacity','DAU × actions ÷ 100k ≈ average QPS. Numbers force architecture.'],
['"Reads are 100× writes and the database is drowning."','Read replicas + cache','db-scaling','Replicas scale reads; accept replication lag or pay for strong reads.'],
['"Writes no longer fit on one machine."','Sharding','db-scaling','Split by key. Shard-key choice is the decision that haunts you.'],
['"A user read their own update and saw the old value."','Replication lag / read-your-writes','db-scaling','Route that user\u2019s reads to the leader briefly, or use session consistency.'],
['"Send emails without slowing down checkout."','Message queue','message-queue','Decouple producer from consumer; absorb spikes, retry safely.'],
['"Check membership in a huge set, tiny memory, rare false alarms OK."','Bloom filter','bloom-filter','Probabilistic membership: no false negatives, tunable false positives.'],
['"Unique, sortable IDs with no central counter."','Snowflake IDs','snowflake','Timestamp plus worker plus sequence, generated locally.'],
['"Turn this long URL into a short code."','URL shortener pattern','url-shortener','Counter plus base62, cache the redirect path, queue the analytics.'],
['"A hot cache key expires and the database falls over."','Stampede protection','cache-strategies','TTL jitter and request coalescing: one loader, others wait.'],
['"Static assets and video for a global audience."','CDN','cdn','High hit ratio content belongs at the edge with long TTLs.'],
['"Sessions must stick to the same server."','Consistent hashing / sticky LB','load-balancer','Hash the client to a server, or move session state out of the server.'],
['"Traffic spikes 10× for one hour a day."','Queue + autoscaling','message-queue','Buffer the spike, scale workers, shed low-priority work first.'],
['"Is this username taken? Millions of checks, few writes."','Bloom filter + cache','bloom-filter','Filter the definite-no answers before touching the database.'],
['"Order of processing matters per user, not globally."','Partitioned queue','message-queue','Partition by user ID: order inside a partition, parallelism across them.'],
['"Cache hit rate is 40% and nobody knows why."','Key design / capacity review','lru','Low hit rate means wrong keys, wrong TTL, or too little memory.'],
['"Two users edited the same record at once."','Consistency model choice','db-scaling','Last-write-wins, versioning, or locking — name the trade-off explicitly.'],
['"Generate IDs that sort by creation time in the index."','Snowflake IDs','snowflake','Time-ordered IDs make B-tree inserts append-mostly.']];

/* ---------- scaling ladders ---------- */
/* moduleId -> [ [scale, whatChanges, whatBreaks, roughCost], ... , whenNot ] */
const LADDERS={
'lru':[['1k users','In-process cache in the app server.','Nothing; a Map is enough.','Free'],
['100k users','Shared Redis so every app server sees the same cache.','Per-server caches disagree; hit rate drops.','~$50–200/mo'],
['10M users','Sharded cache cluster, sampled eviction, hot-key replication.','One hot key saturates a shard; memory bill dominates.','Thousands/mo'],
'Skip a shared cache when data fits in process memory and staleness across servers does not matter.'],
'cache-strategies':[['1k users','Cache-aside with a TTL, maybe in-process.','Cold cache after deploy.','Free'],
['100k users','Redis tier, TTL jitter, request coalescing on hot keys.','Stampede on expiry; stale reads confuse users.','~$100–500/mo'],
['10M users','Multi-tier cache (edge + regional + origin), early refresh.','Invalidation bugs become correctness bugs.','Thousands/mo'],
'Skip caching when reads are rare or data changes every second — you pay complexity for misses.'],
'consistent-hashing':[['1k users','One node, no ring needed.','Nothing.','Free'],
['100k users','A handful of cache/DB nodes; ring with virtual nodes.','Uneven arcs without vnodes; hot servers.','Built into the store'],
['10M users','Hundreds of nodes, replication factor 3, automated rebalancing.','Rebalancing storms; hot partitions from skew.','Operational time'],
'Skip it when node count is fixed and small — modulo hashing with a planned migration is simpler.'],
'load-balancer':[['1k users','One server, maybe a cloud LB for TLS.','Deploys cause downtime.','~$20/mo'],
['100k users','LB plus 3–10 app servers, health checks, autoscaling.','Sticky sessions block balancing.','Hundreds/mo'],
['10M users','Regional LBs, anycast, connection draining, WAF rules.','LB itself becomes the target of attacks and spikes.','Thousands/mo'],
'Skip extra layers when one well-sized server plus a managed LB covers peak with headroom.'],
'rate-limiter':[['1k users','In-process token bucket per server.','Limits multiply by server count.','Free'],
['100k users','Redis counters shared across servers.','Redis latency on every request.','~$50–200/mo'],
['10M users','Dedicated limiter tier, local fallback buckets, per-tier rules.','Hot keys; fail-open vs closed becomes a product decision.','Thousands/mo'],
'Skip distributed limiting when approximate per-server limits are acceptable.'],
'capacity':[['1k users','One server, one database. Estimation takes a minute.','Nothing structural.','Tens/mo'],
['100k users','Read replicas, cache, object storage for media.','Database reads; bandwidth bills.','Hundreds–thousands/mo'],
['10M users','Sharding, queues, CDN, multi-region reads.','Coordination and consistency, not raw throughput.','Tens of thousands/mo'],
'Skip elaborate estimation for prototypes — but never skip it in an interview answer.'],
'db-scaling':[['1k users','Single Postgres/MySQL, good indexes, backups.','Slow queries from missing indexes.','~$50/mo'],
['100k users','Read replicas, connection pooling, cache in front.','Replication lag; write throughput ceiling.','Hundreds–thousands/mo'],
['10M users','Sharding by user/tenant, cross-shard query avoidance.','Hot shards, painful migrations, no global joins.','Thousands+/mo'],
'Skip sharding until writes or storage force it — it is the most expensive decision to undo.'],
'message-queue':[['1k users','Database table as a queue, or in-process jobs.','Polling load; lost jobs on crash.','Free'],
['100k users','Managed queue (SQS/Kafka), retries with backoff, DLQ.','Poison messages; duplicate delivery.','Tens–hundreds/mo'],
['10M users','Partitioned streaming, schema registry, exactly-once illusions managed.','Consumer lag during spikes; ordering constraints.','Thousands/mo'],
'Skip a queue when the work is fast and the caller needs the result synchronously.'],
'bloom-filter':[['1k users','A Set in memory.','Nothing.','Free'],
['100k users','Bloom filter in front of DB lookups for negative checks.','False positives add DB reads.','Negligible'],
['10M users','Sharded/counting filters, rebuild pipelines.','Stale filters after deletions (plain Bloom cannot delete).','Negligible'],
'Skip it when the set fits in memory comfortably — exact answers beat probabilistic ones.'],
'url-shortener':[['1k users','One server, one table, counter plus base62.','Nothing.','Tens/mo'],
['100k users','Cache redirects, queue click analytics.','Viral link stampedes the DB.','Hundreds/mo'],
['10M users','Shard by code, ID ranges per server, multi-region reads.','Abuse and spam links; guessable codes.','Thousands/mo'],
'Skip the distributed ID service until write volume proves a single counter is the bottleneck.'],
'snowflake':[['1k users','Database auto-increment.','Nothing.','Free'],
['100k users','Snowflake IDs when multiple writers appear.','Clock skew creates duplicates or disorder.','Negligible'],
['10M users','Worker-ID assignment service, clock monitoring, sequence waits.','NTP jumps; exhausted sequence in a hot millisecond.','Operational time'],
'Skip Snowflake when a single database generates IDs fine — sortable is not always required.'],
'cdn':[['1k users','Serve from origin; gzip and cache headers.','Slow for distant users.','Free'],
['100k users','CDN for static assets, long TTLs, hashed filenames.','Invalidation mistakes serve stale JS.','Tens–hundreds/mo'],
['10M users','Edge caching of HTML/API where safe, origin shielding.','Personalized content leaks between users if keys are wrong.','Thousands/mo'],
'Skip a CDN for a local-only audience with dynamic, personalized pages.']};

/* ---------- failure injection + predict ---------- */
/* moduleId -> {scenario, choices:[...], answer:index, reveal, trigger:selector?} */
const FAILURES={
'lru':{scenario:'Traffic pattern shifts: a one-time scan reads 10,000 cold keys through your 1,000-entry LRU cache. What happens to your hot set?',
 choices:['Hot keys survive; LRU protects frequently used entries','The scan evicts the entire hot set; hit rate craters until it rewarms','Cache rejects scan keys automatically'],
 answer:1,reveal:'LRU only knows recency, so a scan flushes the hot set — scan resistance is why real caches use segmented LRU or admission policies (only cache on second access). Predict-then-check: watch the preset sequence evict B after A is touched.'},
'cache-strategies':{scenario:'Your hottest key expires at peak traffic. 24 requests arrive in the same instant, protection off. How many hit the database?',
 choices:['One — the first request reloads it for everyone','About half, the rest wait','All 24 — every request misses simultaneously'],
 answer:2,reveal:'That is the stampede. Request coalescing makes one loader and 23 waiters; TTL jitter stops keys expiring in sync.',trigger:'#cs-stampede'},
'consistent-hashing':{scenario:'One of 10 cache nodes dies. Roughly what fraction of keys remap with consistent hashing vs modulo hashing?',
 choices:['~10% with the ring, ~90% with modulo','~50% either way','~10% either way'],
 answer:0,reveal:'The ring only remaps keys that belonged to the dead node. Modulo hashing changes almost every key\u2019s home when N changes — that difference is the entire reason the ring exists.'},
'load-balancer':{scenario:'You kill a server mid-traffic. What happens to requests already in flight on it?',
 choices:['They migrate to another server automatically','They fail; clients must retry','The load balancer replays them'],
 answer:1,reveal:'In-flight requests die with the server. Health checks stop new traffic, but retries — safe only for idempotent requests — are the client\u2019s job.',trigger:'#lb-kill'},
'rate-limiter':{scenario:'The Redis holding your rate-limit counters goes down. Your limiter fails open. What is the immediate risk?',
 choices:['All traffic stops','Abuse and downstream overload until Redis returns','Limits become stricter'],
 answer:1,reveal:'Fail-open trades protection for availability. Fail-closed trades availability for protection — and makes the limiter your outage. A local fallback bucket per node is the middle path.'},
'capacity':{scenario:'Traffic spikes 10× for one hour (a launch, a viral post). Your average-based sizing assumed peak = 3× average. What breaks first?',
 choices:['Storage','The tier sized closest to its ceiling — usually the database','Bandwidth'],
 answer:1,reveal:'Databases scale slowest, so they break first. Queues and caches exist to absorb exactly this gap between average and peak.'},
'db-scaling':{scenario:'The leader database dies. A follower is promoted, but it was 2 seconds behind. What did you just lose?',
 choices:['Nothing — replication is synchronous by default','Up to 2 seconds of acknowledged writes','All data since the last backup'],
 answer:1,reveal:'Async replication means acknowledged writes can vanish on failover. Sync replication prevents the loss and pays with write latency and availability. There is no free version.'},
'message-queue':{scenario:'A consumer crashes after processing a message but before acknowledging it. What happens?',
 choices:['The message is lost','The message is redelivered and processed again','The queue pauses until manual intervention'],
 answer:1,reveal:'At-least-once delivery means duplicates are normal. Consumers must be idempotent — dedupe keys, upserts, or conditional writes.'},
'bloom-filter':{scenario:'You delete an item from the underlying set. What does a plain Bloom filter say about it now?',
 choices:['Definitely absent','Still "maybe present" — bits are never cleared','It depends on the hash count'],
 answer:1,reveal:'Plain Bloom filters cannot delete; clearing bits would create false negatives for other items. Counting Bloom filters or periodic rebuilds are the fixes.'},
'url-shortener':{scenario:'A shortened link goes viral and its cache entry expires. What protects the database?',
 choices:['The 302 redirect','Request coalescing plus TTL jitter','Base62 encoding'],
 answer:1,reveal:'Same stampede as any hot key. Coalescing collapses concurrent misses into one DB load; jitter desynchronizes expirations.'},
'snowflake':{scenario:'NTP correction moves a server clock backwards 50 ms. What must the ID generator do?',
 choices:['Keep generating; sequence numbers cover it','Refuse to generate until the clock catches up','Reset the sequence to zero'],
 answer:1,reveal:'Generating with a past timestamp risks duplicate IDs. Production implementations wait or throw — availability traded for uniqueness, deliberately.'},
'cdn':{scenario:'You deploy new JavaScript but forget to change the filename; the CDN TTL is 7 days. What do users get?',
 choices:['New JS — CDNs check origin on every request','Old JS for up to 7 days, unless you purge','An error page'],
 answer:1,reveal:'Long TTLs demand cache-busting filenames (app.a1b2c3.js) or explicit purges. Invalidation is the operational price of edge caching.'}};

if(typeof module!=='undefined'&&module.exports){
  module.exports={gradeEstimate,parseEstimate,makeDrill,mulberry32,latencyChoices,LATENCY,WALKTHROUGHS,RECOGNITION,LADDERS,FAILURES,PHASES};}

/* ---------- DOM registration (browser only) ---------- */
if(typeof document!=='undefined'&&typeof MODULES!=='undefined'){

/* mobile narration strip: mirror api.say into a fixed bottom bar */
const strip=document.createElement('div');
strip.id='mobile-narration';strip.setAttribute('aria-live','polite');
strip.innerHTML='<div id="mn-text"></div><button id="mn-close" aria-label="Dismiss narration">✕</button>';
document.body.appendChild(strip);
let stripDismissed=false;
strip.querySelector('#mn-close').onclick=()=>{stripDismissed=true;strip.classList.remove('show')};
const origSay=api.say.bind(api);
api.say=html=>{origSay(html);
  if(!stripDismissed){strip.querySelector('#mn-text').innerHTML=html;strip.classList.add('show')}};

/* scaling ladder + failure/predict panel appended to each original module */
function ladderHTML(id){
  const L=LADDERS[id];if(!L)return'';
  const rows=L.slice(0,3).map(r=>`<tr><td><b>${r[0]}</b></td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join('');
  return `<div class="enhance-block"><h3>Scaling ladder</h3>
    <div class="table-scroll"><table><tr><th>Scale</th><th>What changes</th><th>What breaks</th><th>Rough cost</th></tr>${rows}</table></div>
    <p class="note"><b>When not to add it:</b> ${L[3]}</p></div>`;
}
function failureHTML(id){
  const f=FAILURES[id];if(!f)return'';
  return `<div class="enhance-block" id="fail-${id}"><h3>Break it: predict first</h3>
    <p>${f.scenario}</p>
    <div class="predict-choices">${f.choices.map((c,i)=>
      `<button class="btn predict-choice" data-choice="${i}">${c}</button>`).join('')}</div>
    <div class="controls"><button class="btn danger" data-inject="1">Inject failure without predicting</button></div>
    <div class="predict-reveal" hidden></div></div>`;
}
function wireFailure(stage,id){
  const f=FAILURES[id];if(!f)return;
  const block=stage.querySelector('#fail-'+id);if(!block)return;
  const reveal=block.querySelector('.predict-reveal');
  function show(picked){
    reveal.hidden=false;
    const verdict=picked===null?'':(picked===f.answer
      ?'<b>Correct.</b> ':'<b>Not quite.</b> ');
    reveal.innerHTML=`<p>${verdict}${f.reveal}</p>`;
    api.say(`<b>Failure injected.</b> ${f.reveal}`);
    if(f.trigger){const btn=stage.querySelector(f.trigger);if(btn)btn.click()}
  }
  block.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>{
    const picked=+b.dataset.choice;
    block.querySelectorAll('[data-choice]').forEach((x,i)=>{
      x.classList.toggle('choice-right',i===f.answer);
      x.classList.toggle('choice-wrong',i===picked&&picked!==f.answer);
      x.disabled=true});
    show(picked)});
  block.querySelector('[data-inject]').onclick=()=>show(null);
}
MODULES.slice().forEach(mod=>{
  const origMount=mod.mount;
  mod.mount=stage=>{
    origMount(stage);
    const extra=document.createElement('div');
    extra.innerHTML=failureHTML(mod.id)+ladderHTML(mod.id);
    stage.appendChild(extra);
    wireFailure(stage,mod.id);
  };
});
/* URL shortener joins the walkthrough group */
const us=MODULES.find(m=>m.id==='url-shortener');if(us)us.group='Walkthroughs';

/* walkthrough renderer */
function mountWalkthrough(w){
  return stage=>{
    let step=0,timerId=null,secondsLeft=45*60;
    const cols=4,boxW=170,boxH=54,gapX=18,gapY=34;
    const rows=Math.ceil(w.nodes.length/cols);
    const W=cols*boxW+(cols-1)*gapX+20,H=rows*boxH+(rows-1)*gapY+20;
    const pos={};w.nodes.forEach(([id],i)=>{pos[id]=[10+(i%cols)*(boxW+gapX),10+Math.floor(i/cols)*(boxH+gapY)]});
    stage.innerHTML=`
      <div class="checklist">${PHASES.map((p,i)=>`<span class="phase" data-phase="${i}">${i+1}. ${p}</span>`).join('')}</div>
      <svg class="stage-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${w.title} architecture">
        ${w.nodes.map(([id,label])=>{const[x,y]=pos[id];
          return `<g id="wt-${w.id}-${id}"><rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="10" fill="#1c2330" stroke="#2a3342" stroke-width="2"/>
          <text x="${x+boxW/2}" y="${y+boxH/2+5}" text-anchor="middle" font-size="15" font-weight="700" fill="#e6edf3">${label}</text></g>`}).join('')}
      </svg>
      <div class="controls">
        <button class="btn" id="wt-prev">← Prev</button>
        <button class="btn primary" id="wt-next">Next step →</button>
        <span class="note" id="wt-count"></span>
        <button class="btn small" id="wt-timer">Start 45:00 timer</button>
        <span class="note mono" id="wt-clock"></span>
      </div>
      <h3 id="wt-title" style="margin:8px 0 4px"></h3>
      <p class="note" id="wt-body" style="font-size:1rem;color:var(--text)"></p>`;
    function render(){
      const[phase,title,body,hot]=w.steps[step];
      w.nodes.forEach(([id])=>{
        const rect=stage.querySelector(`#wt-${w.id}-${id} rect`);
        const on=hot.includes(id);
        rect.setAttribute('stroke',on?'#f0b429':'#2a3342');
        rect.setAttribute('fill',on?'#2a2110':'#1c2330')});
      stage.querySelectorAll('.phase').forEach(el=>{
        const i=+el.dataset.phase;
        el.classList.toggle('phase-now',i===phase);
        el.classList.toggle('phase-done',i<phase)});
      stage.querySelector('#wt-title').textContent=`${PHASES[phase]} · ${title}`;
      stage.querySelector('#wt-body').textContent=body;
      stage.querySelector('#wt-count').textContent=`Step ${step+1} of ${w.steps.length}`;
      stage.querySelector('#wt-prev').disabled=step===0;
      stage.querySelector('#wt-next').disabled=step===w.steps.length-1;
      api.say(`<b>${PHASES[phase]} — ${title}.</b> ${body}`);
    }
    stage.querySelector('#wt-next').onclick=()=>{if(step<w.steps.length-1){step++;render()}};
    stage.querySelector('#wt-prev').onclick=()=>{if(step>0){step--;render()}};
    stage.querySelector('#wt-timer').onclick=e=>{
      if(timerId){clearInterval(timerId);timerId=null;e.target.textContent='Start 45:00 timer';return}
      secondsLeft=45*60;e.target.textContent='Stop timer';
      timerId=every(1000,()=>{secondsLeft=Math.max(0,secondsLeft-1);
        const mm=String(Math.floor(secondsLeft/60)).padStart(2,'0'),ss=String(secondsLeft%60).padStart(2,'0');
        const clock=stage.querySelector('#wt-clock');if(clock)clock.textContent=mm+':'+ss;
        if(secondsLeft===0){clearInterval(timerId);timerId=null;
          api.say('<b>Time.</b> In a real interview you would now summarize trade-offs and name what you would do with another hour.')}})};
    render();
  };
}
WALKTHROUGHS.forEach(w=>{
  def('Walkthroughs','walk-'+w.id,w.title+' Walkthrough',w.tag,
   `<p><b>End-to-end interview walkthrough.</b> Step through requirements, estimation, API, data model, deep dive, and bottlenecks. Say each step out loud before clicking next — narration under time pressure is the skill being trained. The optional 45-minute timer matches a real interview slot.</p>`,
   mountWalkthrough(w));
});

/* recognition index */
def('Interview','recognition','Recognition Index','Interview · Pattern matching',
`<p><b>What it is.</b> The freeze moment in a system-design interview is hearing a requirement and not knowing which component it points to. Each entry below pairs concrete prompt wording with the component it signals. Search by keyword, or read top to bottom before an interview.</p>`,
stage=>{
  stage.innerHTML=`
    <div class="controls"><input type="text" id="rec-search" placeholder="Search wording or component… (e.g. slow, celebrity, queue)" style="flex:1;min-width:220px"></div>
    <div id="rec-list"></div>`;
  function render(q){
    const needle=(q||'').toLowerCase();
    const hits=RECOGNITION.filter(r=>!needle||r.join(' ').toLowerCase().includes(needle));
    stage.querySelector('#rec-list').innerHTML=hits.length?hits.map(r=>{
      const mod=MODULES.find(m=>m.id===r[2]);
      return `<div class="rec-row"><div class="rec-prompt">${r[0]}</div>
        <div class="rec-answer">→ <a href="#${r[2]}" data-open="${r[2]}">${r[1]}</a><span class="note"> — ${r[3]}</span></div></div>`}).join('')
      :'<p class="note">No matches. Try "slow", "hot", "queue", or "unique".</p>';
    stage.querySelectorAll('[data-open]').forEach(a=>a.onclick=e=>{
      e.preventDefault();location.hash=a.dataset.open;location.reload()});
  }
  stage.querySelector('#rec-search').oninput=e=>render(e.target.value);
  render('');
  api.say(`${RECOGNITION.length} requirement-to-component mappings. Cover the right side, read the prompt, name the component out loud — that reflex is the point.`);
});

/* estimation drills + latency trainer */
def('Interview','drills','Estimation Drills','Interview · Core skill',
`<p><b>What it is.</b> The capacity calculator computes for you; an interview makes you produce the number out loud in about 30 seconds. These drills grade your estimate within a tolerance band — order of magnitude is the skill, not precision. The latency trainer covers the figures worth memorizing cold.</p>`,
stage=>{
  let rng=mulberry32((Math.random()*1e9)|0),drill=makeDrill(rng),score={asked:0,good:0};
  let latItem=null,latScore={asked:0,good:0};
  stage.innerHTML=`
    <h3 style="margin:4px 0">Estimation drill</h3>
    <p id="drill-q"></p>
    <div class="controls">
      <input type="text" id="drill-input" placeholder="Your estimate (e.g. 12000, 12k, 1.5M)" style="width:240px">
      <button class="btn primary" id="drill-check">Check</button>
      <button class="btn" id="drill-new">New scenario</button>
      <span class="note" id="drill-score"></span>
    </div>
    <div id="drill-feedback"></div>
    <h3 style="margin:22px 0 4px">Latency numbers trainer</h3>
    <p id="lat-q"></p>
    <div class="predict-choices" id="lat-choices"></div>
    <div class="controls"><button class="btn" id="lat-new">Next latency question</button>
    <span class="note" id="lat-score"></span></div>
    <div id="lat-feedback"></div>`;
  const fmtN=n=>n>=1e6?(n/1e6).toFixed(1)+'M':n>=1e3?(n/1e3).toFixed(1)+'k':String(Math.round(n));
  function askDrill(){
    drill=makeDrill(rng);
    stage.querySelector('#drill-q').innerHTML=
      `Design ${drill.product}: <b>${fmtN(drill.dau)} DAU</b>, <b>${drill.actions} actions/user/day</b>, `+
      `read:write = <b>${drill.readRatio}:1</b>, average payload <b>${drill.payloadKB} KB</b>. `+
      `Estimate <b>average read QPS</b>. (Peak is roughly 3× — mention it, but grade on average.)`;
    stage.querySelector('#drill-input').value='';
    stage.querySelector('#drill-feedback').innerHTML='';
    stage.querySelector('#drill-score').textContent=score.asked?`Score: ${score.good}/${score.asked} within 2×`:'';
  }
  stage.querySelector('#drill-check').onclick=()=>{
    const guess=parseEstimate(stage.querySelector('#drill-input').value);
    if(!(guess>0)){stage.querySelector('#drill-feedback').innerHTML='<p class="note">Enter a number first — 12000, 12k, and 1.5M all work.</p>';return}
    const g=gradeEstimate(guess,drill.readQps);
    score.asked++;if(g.ratio<=2)score.good++;
    const total=drill.dau*drill.actions,reads=total*drill.readRatio/(drill.readRatio+1);
    stage.querySelector('#drill-feedback').innerHTML=
      `<p><b>${g.verdict}.</b> Actual average read QPS ≈ <b>${fmtN(drill.readQps)}</b> `+
      `(peak ≈ ${fmtN(drill.peakReadQps)}). Arithmetic: ${fmtN(drill.dau)} DAU × ${drill.actions} actions = ${fmtN(total)}/day; `+
      `reads are ${drill.readRatio}/${drill.readRatio+1} of that ≈ ${fmtN(reads)}/day; ÷ 86,400 ≈ ${fmtN(drill.readQps)}/sec. `+
      `Writes ≈ ${fmtN(drill.writeQps)}/sec; storage grows ≈ ${(drill.storagePerYearBytes/1e12).toFixed(2)} TB/year at ${drill.payloadKB} KB/write.</p>`;
    stage.querySelector('#drill-score').textContent=`Score: ${score.good}/${score.asked} within 2×`;
    api.say(`Estimate graded: <b>${g.verdict}</b>. Actual ≈ ${fmtN(drill.readQps)} read QPS.`);
  };
  stage.querySelector('#drill-new').onclick=askDrill;
  function askLatency(){
    latItem=LATENCY[Math.floor(rng()*LATENCY.length)];
    stage.querySelector('#lat-q').innerHTML=`How long does this take: <b>${latItem.q}</b>?`;
    stage.querySelector('#lat-feedback').innerHTML='';
    const box=stage.querySelector('#lat-choices');
    box.innerHTML=latencyChoices(rng,latItem).map(c=>
      `<button class="btn predict-choice" data-lat="${c}">${c}</button>`).join('');
    box.querySelectorAll('[data-lat]').forEach(b=>b.onclick=()=>{
      latScore.asked++;const right=b.dataset.lat===latItem.display;
      if(right)latScore.good++;
      box.querySelectorAll('[data-lat]').forEach(x=>{
        x.classList.toggle('choice-right',x.dataset.lat===latItem.display);
        x.classList.toggle('choice-wrong',x===b&&!right);x.disabled=true});
      stage.querySelector('#lat-feedback').innerHTML=
        `<p>${right?'<b>Correct.</b>':'<b>Not quite.</b>'} ${latItem.q}: <b>${latItem.display}</b>. `+
        `Anchor points: RAM ~100 ns, SSD ~0.1 ms, same-datacenter round trip ~0.5 ms, cross-continent ~100+ ms. `+
        `Each step is roughly 100–1000× the previous — that ladder is the memorization trick.</p>`;
      stage.querySelector('#lat-score').textContent=`Score: ${latScore.good}/${latScore.asked}`;
    });
    stage.querySelector('#lat-score').textContent=latScore.asked?`Score: ${latScore.good}/${latScore.asked}`:'';
  }
  stage.querySelector('#lat-new').onclick=askLatency;
  askDrill();askLatency();
  api.say('Produce the estimate before checking — out loud, with the arithmetic. Within 2× is interview-ready; exactness is not the skill.');
});
}
