'use strict';
/* Design Grid — system-design simulators. Vanilla JS, no external requests. */

/* ---------- pure logic (tested in node) ---------- */
function hashStr(s){let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return h>>>0}
class LRU{
  constructor(cap){this.cap=cap;this.map=new Map();this.hits=0;this.misses=0;this.evicted=null}
  get(k){if(!this.map.has(k)){this.misses++;return null}this.hits++;const v=this.map.get(k);this.map.delete(k);this.map.set(k,v);return v}
  put(k,v){this.evicted=null;if(this.map.has(k))this.map.delete(k);this.map.set(k,v);
    if(this.map.size>this.cap){const lru=this.map.keys().next().value;this.map.delete(lru);this.evicted=lru}return this.evicted}
  order(){return [...this.map.entries()].reverse()} /* MRU -> LRU */
}
function ringPositions(servers,vnodes){const pts=[];servers.forEach(s=>{for(let i=0;i<vnodes;i++)pts.push({pos:hashStr(s+'#'+i)/4294967296,server:s})});return pts.sort((a,b)=>a.pos-b.pos)}
function ringOwner(pts,keyPos){for(const p of pts)if(keyPos<=p.pos)return p.server;return pts[0].server}
function remapFraction(before,after,keys,vnodes){
  const pb=ringPositions(before,vnodes),pa=ringPositions(after,vnodes);let moved=0;
  keys.forEach(k=>{const kp=hashStr(k)/4294967296;if(ringOwner(pb,kp)!==ringOwner(pa,kp))moved++});
  return moved/keys.length}
function moduloRemapFraction(nBefore,nAfter,keys){let moved=0;keys.forEach(k=>{const h=hashStr(k);if(h%nBefore!==h%nAfter)moved++});return moved/keys.length}
class TokenBucket{
  constructor(cap,refillPerSec){this.cap=cap;this.rate=refillPerSec;this.tokens=cap;this.last=0}
  allow(nowMs){const dt=(nowMs-this.last)/1000;this.last=nowMs;this.tokens=Math.min(this.cap,this.tokens+dt*this.rate);
    if(this.tokens>=1){this.tokens-=1;return true}return false}
}
function capacityCalc(o){
  const readsPerDay=o.dau*o.actions*o.readRatio/(1+o.readRatio);
  const writesPerDay=o.dau*o.actions/(1+o.readRatio);
  const readQps=readsPerDay/86400,writeQps=writesPerDay/86400;
  const storagePerDay=writesPerDay*o.payloadBytes;
  return{readsPerDay,writesPerDay,readQps,writeQps,peakReadQps:readQps*3,peakWriteQps:writeQps*3,
    storagePerDay,storagePerYear:storagePerDay*365,retentionStorage:storagePerDay*o.retentionDays,
    bandwidthBps:(readQps+writeQps)*o.payloadBytes,
    cacheBytes:readsPerDay*0.2*o.payloadBytes} /* rule of thumb: cache ~20% of a day's read volume */
}
class Bloom{
  constructor(m,k){this.m=m;this.k=k;this.bits=new Uint8Array(m);this.n=0}
  positions(x){const mix=h=>{h^=h>>>16;h=Math.imul(h,2246822519);h^=h>>>13;h=Math.imul(h,3266489917);h^=h>>>16;return h>>>0};
    const h1=mix(hashStr(x)),h2=mix(hashStr('salt:'+x))|1,out=[];
    for(let i=0;i<this.k;i++)out.push(((h1+Math.imul(i,h2))>>>0)%this.m);return out}
  add(x){this.positions(x).forEach(p=>this.bits[p]=1);this.n++}
  has(x){return this.positions(x).every(p=>this.bits[p]===1)}
  fpTheory(){return Math.pow(1-Math.exp(-this.k*this.n/this.m),this.k)}
}
const B62='0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
function base62Encode(n){if(n===0)return'0';let s='';while(n>0){s=B62[n%62]+s;n=Math.floor(n/62)}return s}
function base62Decode(s){let n=0;for(const c of s)n=n*62+B62.indexOf(c);return n}
const SNOW_EPOCH=1704067200000; /* 2024-01-01 */
function snowflake(nowMs,datacenter,worker,seq){
  const ts=BigInt(nowMs-SNOW_EPOCH);
  return (ts<<22n)|(BigInt(datacenter&31)<<17n)|(BigInt(worker&31)<<12n)|BigInt(seq&4095)}
function snowDecode(id){
  return{timestampMs:Number(id>>22n)+SNOW_EPOCH,datacenter:Number((id>>17n)&31n),worker:Number((id>>12n)&31n),seq:Number(id&4095n)}}
if(typeof module!=='undefined'&&module.exports){
  module.exports={LRU,TokenBucket,capacityCalc,Bloom,base62Encode,base62Decode,snowflake,snowDecode,remapFraction,moduloRemapFraction,hashStr};}

/* ---------- framework ---------- */
const $=s=>document.querySelector(s);
const fmt=n=>Math.round(n).toLocaleString('en-US');
const fmtBytes=b=>{const u=['B','KB','MB','GB','TB','PB'];let i=0;while(b>=1024&&i<u.length-1){b/=1024;i++}return b.toFixed(b>=100?0:1)+' '+u[i]};
let timers=[];
function every(ms,fn){const id=setInterval(fn,ms);timers.push(id);return id}
function later(ms,fn){const id=setTimeout(fn,ms);timers.push(id);return id}
function clearTimers(){timers.forEach(id=>{clearInterval(id);clearTimeout(id)});timers=[]}
const api={
  say(html){$('#explain').innerHTML=html;const d=document.createElement('div');d.innerHTML=html;const log=$('#log');log.prepend(d);while(log.children.length>30)log.lastChild.remove()},
  resetLog(){$('#log').innerHTML='';$('#explain').innerHTML='Press something — the explanation lands here.'}
};
function ctl(label,inner,val){return `<div class="ctl"><label>${label}</label>${inner}${val!==undefined?`<span class="val">${val}</span>`:''}</div>`}
function slider(id,min,max,step,val){return `<input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}">`}
function stats(items){return `<div class="stats">${items.map(([n,l])=>`<div class="stat"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('')}</div>`}

const MODULES=[];
function def(group,id,title,tag,statement,mount){MODULES.push({group,id,title,tag,statement,mount})}

/* ================= CACHING ================= */
def('Caching','lru','LRU Cache','Caching · Medium',
`<p><b>What it is.</b> A fixed-size cache that evicts the <b>least recently used</b> entry when full. The classic implementation pairs a <b>hash map</b> (O(1) lookup) with a <b>doubly linked list</b> (O(1) move-to-front and evict-from-tail).</p>
<p><b>When interviews ask it.</b> As a coding question (LeetCode 146) and inside system design ("how does your cache evict?"). Both <code>get</code> and <code>put</code> must be O(1) — that constraint is the whole problem.</p>
<p><b>Tradeoffs.</b> LRU assumes recency predicts reuse. Alternatives: LFU (frequency — better for skewed hot sets, more bookkeeping), FIFO (simple, ignores use), TTL expiry (freshness, not space). Real systems (Redis, Memcached) use sampled/segmented LRU approximations.</p>
<p><b>Numbers to know.</b> Cache hit ~0.1–1 ms vs database ~5–50 ms. A 90%+ hit rate is healthy; below ~80% question your key design or capacity.</p>
<p><b>Recognition signals.</b> "Bounded memory", "evict", "recently accessed", "O(1) get/put".</p>`,
stage=>{
  let cap=3,cache=new LRU(cap),seqIdx=0,playing=false;
  const SEQ=[['put','A',1],['put','B',2],['put','C',3],['get','A'],['put','D',4],['get','B'],['get','C'],['put','E',5],['get','A'],['get','D']];
  stage.innerHTML=`
    ${ctl('Capacity',slider('lru-cap',2,6,1,cap),cap+' entries')}
    <div class="controls">
      <button class="btn primary" id="lru-step">Step preset sequence</button>
      <button class="btn" id="lru-play">▶ Play</button>
      <button class="btn" id="lru-reset">Reset</button>
    </div>
    <div class="controls">
      <input type="text" id="lru-key" placeholder="key (e.g. F)" maxlength="6" style="width:130px">
      <button class="btn" id="lru-get">get</button>
      <button class="btn" id="lru-put">put</button>
    </div>
    <p class="note">Doubly linked list — most recently used on the left, eviction candidate on the right:</p>
    <div class="dll" id="lru-dll"></div>
    <div id="lru-stats"></div>
    <p class="note">Hash map (key → list node) gives O(1) lookup; the list gives O(1) reorder. Neither alone is enough.</p>`;
  function render(flashKey,evicted){
    const ord=cache.order();
    $('#lru-dll').innerHTML=ord.length?ord.map(([k,v],i)=>
      `${i?'<span class="link">⇄</span>':''}<div class="node ${i===0?'mru':''} ${i===ord.length-1&&ord.length===cap?'lru':''} ${k===flashKey?'hot':''}" style="${k===flashKey?'border-color:var(--accent);background:#2a2110':''}"><div class="k">${k}</div><div class="v">= ${v}${i===0?' · MRU':''}${i===ord.length-1&&ord.length===cap?' · LRU':''}</div></div>`).join('')
      :'<span class="note">Cache is empty.</span>';
    const total=cache.hits+cache.misses;
    $('#lru-stats').innerHTML=stats([[cache.hits,'hits'],[cache.misses,'misses'],
      [total?Math.round(cache.hits/total*100)+'%':'—','hit rate'],[cache.map.size+' / '+cap,'entries']]);
  }
  function doGet(k){const v=cache.get(k);
    api.say(v===null?`<b>get(${k}) → miss.</b> Not in the map. In production you'd now query the database (~10 ms instead of ~0.5 ms) and put the result in the cache.`
      :`<b>get(${k}) → ${v}, hit.</b> The node moves to the front (MRU) — that's what protects it from eviction. Recency is the bet.`);
    render(k)}
  function doPut(k,v){const ev=cache.put(k,v);
    api.say(ev?`<b>put(${k}, ${v})</b> — cache was full, so <b>${ev}</b> (least recently used, tail of the list) was evicted. Eviction is O(1): pop the tail, delete from map.`
      :`<b>put(${k}, ${v})</b> inserted at the front. ${cache.map.size} of ${cap} slots used.`);
    render(k,ev)}
  function step(){if(seqIdx>=SEQ.length){api.say('<b>Sequence finished.</b> Reset to run it again, or try your own keys. Notice get(A) early on is what saved A when D arrived — B paid instead.');stopPlay();return}
    const [op,k,v]=SEQ[seqIdx++];op==='get'?doGet(k):doPut(k,v)}
  function stopPlay(){playing=false;$('#lru-play').textContent='▶ Play'}
  $('#lru-step').onclick=step;
  $('#lru-play').onclick=e=>{if(playing){clearTimers();stopPlay();return}playing=true;e.target.textContent='⏸ Pause';every(1100,step)};
  $('#lru-reset').onclick=()=>{clearTimers();stopPlay();cache=new LRU(cap);seqIdx=0;render();api.say('Cache cleared. Step through the preset: watch how a single <b>get(A)</b> changes who gets evicted later.')};
  $('#lru-cap').oninput=e=>{cap=+e.target.value;e.target.nextElementSibling.textContent=cap+' entries';cache=new LRU(cap);seqIdx=0;render()};
  $('#lru-get').onclick=()=>{const k=($('#lru-key').value||'').trim().toUpperCase();if(k)doGet(k)};
  $('#lru-put').onclick=()=>{const k=($('#lru-key').value||'').trim().toUpperCase();if(k)doPut(k,Math.floor(Math.random()*90+10))};
  render();api.say('Press <b>Step preset sequence</b>. Capacity is 3; the sequence puts A, B, C, touches A, then adds D — someone has to go.');
});

def('Caching','cache-strategies','Cache Strategies','Caching · Medium',
`<p><b>What it is.</b> Where reads and writes touch the cache relative to the database: <b>cache-aside</b> (app checks cache, falls back to DB, populates cache), <b>write-through</b> (write cache + DB together), <b>write-back</b> (write cache, flush to DB later), <b>write-around</b> (write DB only, cache fills on read).</p>
<p><b>When interviews ask it.</b> Any read-heavy design: feeds, profiles, product pages. They want the read path, the write path, and what happens when the cache is cold or a hot key expires.</p>
<p><b>Tradeoffs.</b> Write-through: consistent, slower writes. Write-back: fast writes, data loss if cache dies before flush. Write-around: cache only holds what's read, first read always misses. Cache-aside: simple and resilient, but stale data possible and thundering herds on expiry.</p>
<p><b>Numbers to know.</b> Cache read ~0.5 ms, DB read ~10 ms, DB write ~10–20 ms. A hot key expiring can send thousands of requests to the DB at once — the <b>stampede</b>. Fixes: TTL jitter, request coalescing (one loader, others wait), early refresh.</p>
<p><b>Recognition signals.</b> "Read-heavy", "stale data acceptable?", "what if the cache goes down?", "hot key".</p>`,
stage=>{
  stage.innerHTML=`
    <div class="controls">
      <select id="cs-strategy">
        <option value="aside">Cache-aside (read)</option>
        <option value="through">Write-through</option>
        <option value="back">Write-back</option>
        <option value="around">Write-around</option>
      </select>
      <button class="btn primary" id="cs-run">Send request</button>
    </div>
    <div class="boxes">
      <div class="box" id="cs-client"><div class="t">Client</div><div class="s">app server</div></div><div class="arrow">→</div>
      <div class="box" id="cs-cache"><div class="t">Cache</div><div class="s" id="cs-cache-s">empty</div></div><div class="arrow">→</div>
      <div class="box" id="cs-db"><div class="t">Database</div><div class="s">user:42 = "Ada"</div></div>
    </div>
    <div id="cs-stats"></div>
    <h3 style="margin:18px 0 4px">The stampede</h3>
    <p class="note">A hot key expires. 24 requests arrive in the same instant. Without protection every one misses and hits the DB.</p>
    <div class="controls">
      <label style="min-height:48px;display:flex;align-items:center;gap:8px"><input type="checkbox" id="cs-jitter" style="width:22px;height:22px"> TTL jitter + request coalescing</label>
      <button class="btn" id="cs-stampede">Expire hot key</button>
    </div>
    <div class="timeline" id="cs-stamp"></div>
    <div id="cs-stamp-stats"></div>`;
  let cached=false,totalMs=0,reqs=0;
  const flash=(id,cls)=>{const e=$(id);e.classList.add(cls);later(650,()=>e.classList.remove(cls))};
  function showStats(){$('#cs-stats').innerHTML=stats([[reqs,'requests'],[reqs?Math.round(totalMs/reqs)+' ms':'—','avg latency'],[cached?'warm':'cold','cache']])}
  $('#cs-run').onclick=()=>{
    const s=$('#cs-strategy').value;reqs++;flash('#cs-client','hot');
    if(s==='aside'){
      if(cached){totalMs+=1;later(250,()=>flash('#cs-cache','good'));
        api.say('<b>Cache-aside, hit.</b> Served from cache in ~1 ms. The database never saw this request — that is the entire point.')}
      else{totalMs+=12;later(250,()=>flash('#cs-cache','bad'));later(600,()=>flash('#cs-db','frontier'));
        later(1000,()=>{cached=true;$('#cs-cache-s').textContent='user:42 = "Ada"';flash('#cs-cache','good');showStats()});
        api.say('<b>Cache-aside, miss.</b> App queries the DB (~10 ms), returns the value, and <b>populates the cache</b> for next time. First read pays; the rest are cheap.')}
    }else if(s==='through'){totalMs+=12;cached=true;$('#cs-cache-s').textContent='user:42 = "Ada"';
      later(250,()=>flash('#cs-cache','good'));later(600,()=>flash('#cs-db','good'));
      api.say('<b>Write-through.</b> Cache and DB are written together (~12 ms). Reads are never stale, but every write pays both costs — and you cache data nobody may read.')}
    else if(s==='back'){totalMs+=1;cached=true;$('#cs-cache-s').textContent='user:42 = "Grace" (dirty)';
      later(250,()=>flash('#cs-cache','good'));
      later(2200,()=>{flash('#cs-db','frontier');$('#cs-cache-s').textContent='user:42 = "Grace" (flushed)';
        api.say('<b>Flush happened</b> — seconds after the write was acknowledged. If the cache had crashed in that window, "Grace" would be gone. That risk is the price of write-back speed.')});
      api.say('<b>Write-back.</b> Acknowledged after the cache write only (~1 ms). The DB flush happens asynchronously. Fast, but a cache crash loses acknowledged writes.')}
    else{totalMs+=11;later(300,()=>flash('#cs-db','good'));flash('#cs-cache','bad');
      api.say('<b>Write-around.</b> Write goes straight to the DB; cache untouched. Good when writes are rarely re-read (logs, imports) — the cache stays full of things people actually read. First read of this key will miss.')}
    showStats()};
  $('#cs-stampede').onclick=()=>{
    const protectedMode=$('#cs-jitter').checked;const el=$('#cs-stamp');el.innerHTML='';
    let dbHits=0;
    for(let i=0;i<24;i++){later(i*70,()=>{const d=document.createElement('div');
      const hitDb=protectedMode?i===0:true;if(hitDb)dbHits++;
      d.className='req'+(hitDb?'':'');d.style.background=hitDb?'var(--danger)':'var(--path)';
      d.title=hitDb?'hit the DB':'served/coalesced';el.appendChild(d);
      if(i===23)$('#cs-stamp-stats').innerHTML=stats([[dbHits,'requests hit DB'],[24-dbHits,'absorbed by cache']])})}
    api.say(protectedMode?'<b>Protected.</b> TTL jitter spreads expiries out, and request coalescing lets one request load the value while the other 23 wait for it. DB sees <b>1</b> query.'
      :'<b>Stampede.</b> The hot key expired and all 24 concurrent requests missed simultaneously — <b>24 identical DB queries</b>. At real scale this is how a cache expiry takes down a database.');
  };
  showStats();api.say('Send a cache-aside request twice: first is a miss (~12 ms), second a hit (~1 ms). Then try the write strategies, and expire the hot key with protection off and on.');
});

/* ================= SCALING ================= */
def('Scaling','consistent-hashing','Consistent Hashing','Scaling · Hard',
`<p><b>What it is.</b> Servers and keys are both hashed onto a ring. A key belongs to the first server clockwise from it. Adding or removing a server only remaps the keys in that server's arc — roughly <code>1/N</code> of keys — instead of nearly all of them under <code>hash(key) % N</code>.</p>
<p><b>When interviews ask it.</b> Distributed caches (Memcached, Redis Cluster), sharded databases, CDNs, load balancing. "What happens when a node joins/leaves?" is the trigger question.</p>
<p><b>Tradeoffs.</b> Plain ring = uneven arcs, hot servers. <b>Virtual nodes</b> (each server owns many small arcs) smooth the balance at the cost of more metadata. Replication: walk clockwise to the next distinct servers for copies.</p>
<p><b>Numbers to know.</b> Modulo hashing remaps ~<code>(N-1)/N</code> of keys when N changes (75% going 4→5 servers… actually ~80%). Consistent hashing remaps ~<code>1/(N+1)</code> (~20%). 100–200 vnodes per server is a typical setting.</p>
<p><b>Recognition signals.</b> "Nodes join and leave", "minimize data movement", "partitioning", "hot shard".</p>`,
stage=>{
  let servers=['A','B','C','D'],vnodes=1;const KEYS=Array.from({length:240},(_,i)=>'key-'+i);
  const COLORS=['#f0b429','#58a6ff','#3fb950','#2dd4bf','#f778ba','#a371f7','#ff7b72','#79c0ff'];
  stage.innerHTML=`
    <div class="controls">
      <button class="btn primary" id="ch-add">Add server</button>
      <button class="btn" id="ch-remove">Remove server</button>
      <label style="min-height:48px;display:flex;align-items:center;gap:8px"><input type="checkbox" id="ch-vn" style="width:22px;height:22px"> Virtual nodes (×40)</label>
    </div>
    <svg class="stage-svg" id="ch-svg" viewBox="0 0 520 420" role="img" aria-label="Consistent hash ring"></svg>
    <div id="ch-stats"></div><div id="ch-bars"></div>`;
  function ownerCounts(){const pts=ringPositions(servers,vnodes);const counts={};servers.forEach(s=>counts[s]=0);
    KEYS.forEach(k=>counts[ringOwner(pts,hashStr(k)/4294967296)]++);return counts}
  function render(movedInfo){
    const pts=ringPositions(servers,vnodes),cx=260,cy=205,R=150;
    let svg=`<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="#2a3342" stroke-width="26"/>`;
    KEYS.forEach(k=>{const p=hashStr(k)/4294967296,a=p*Math.PI*2-Math.PI/2;
      const owner=ringOwner(pts,p),ci=servers.indexOf(owner)%COLORS.length;
      svg+=`<circle cx="${cx+Math.cos(a)*R}" cy="${cy+Math.sin(a)*R}" r="3.2" fill="${COLORS[ci]}" opacity="0.85"/>`});
    pts.forEach(p=>{if(vnodes>1)return;const a=p.pos*Math.PI*2-Math.PI/2,ci=servers.indexOf(p.server)%COLORS.length;
      svg+=`<circle cx="${cx+Math.cos(a)*R}" cy="${cy+Math.sin(a)*R}" r="17" fill="#161b22" stroke="${COLORS[ci]}" stroke-width="3"/>
      <text x="${cx+Math.cos(a)*R}" y="${cy+Math.sin(a)*R+5}" text-anchor="middle" font-size="15" font-weight="800" fill="${COLORS[ci]}">${p.server}</text>`});
    if(vnodes>1)servers.forEach((s,i)=>{svg+=`<text x="${70+i*64}" y="398" font-size="14" font-weight="800" fill="${COLORS[i%COLORS.length]}">■ ${s}</text>`});
    svg+=`<text x="${cx}" y="${cy-4}" text-anchor="middle" font-size="15" fill="#9aa7b4">${servers.length} servers · ${KEYS.length} keys</text>
          <text x="${cx}" y="${cy+18}" text-anchor="middle" font-size="13" fill="#9aa7b4">key → first server clockwise</text>`;
    $('#ch-svg').innerHTML=svg;
    const counts=ownerCounts(),vals=Object.values(counts);
    const ideal=KEYS.length/servers.length,spread=Math.round((Math.max(...vals)-Math.min(...vals))/ideal*100);
    $('#ch-bars').innerHTML=servers.map((s,i)=>`<div class="bar-row"><span class="bar-lab" style="color:${COLORS[i%COLORS.length]}">Server ${s}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${counts[s]/KEYS.length*100*servers.length/1.6}%;background:${COLORS[i%COLORS.length]}"></div></div>
      <span class="bar-val">${counts[s]} keys</span></div>`).join('');
    $('#ch-stats').innerHTML=stats([[servers.length,'servers'],[vnodes,'vnodes each'],[spread+'%','load spread vs ideal'],
      ...(movedInfo?[[movedInfo,'keys remapped']]:[])]);
  }
  function change(add){
    const before=[...servers];
    if(add){if(servers.length>=8)return;servers.push('ABCDEFGH'[servers.length])}
    else{if(servers.length<=2)return;servers.pop()}
    const frac=remapFraction(before,servers,KEYS,vnodes);
    const mod=moduloRemapFraction(before.length,servers.length,KEYS);
    render(Math.round(frac*100)+'%');
    api.say(`${add?'Added':'Removed'} a server (${before.length} → ${servers.length}). Consistent hashing remapped <b>${Math.round(frac*100)}%</b> of keys. `+
      `Plain <code>hash % N</code> would have remapped <b>${Math.round(mod*100)}%</b> — in a cache that's a near-total cold start; in a database, a data-movement storm.`);
  }
  $('#ch-add').onclick=()=>change(true);
  $('#ch-remove').onclick=()=>change(false);
  $('#ch-vn').onchange=e=>{vnodes=e.target.checked?40:1;render();
    api.say(vnodes>1?'Virtual nodes on: each server now owns 40 small arcs scattered around the ring. Watch the <b>load spread</b> shrink — balance improves without moving the ring idea.'
      :'Virtual nodes off: one arc per server. Arc sizes are luck of the hash, so load is uneven — some servers carry far more keys than others.')};
  render();api.say('Dots are 240 keys, colored by owner. Add a server and compare remapping against modulo hashing. Then toggle virtual nodes and watch load balance.');
});

def('Scaling','load-balancer','Load Balancer','Scaling · Medium',
`<p><b>What it is.</b> A layer that spreads requests across servers so no single machine is the bottleneck or the single point of failure. Strategies: <b>round-robin</b> (take turns), <b>least-connections</b> (send to the idlest), <b>weighted</b> (bigger servers get more), <b>IP-hash</b> (same client → same server, for session affinity).</p>
<p><b>When interviews ask it.</b> The moment you draw more than one app server. Follow-ups: health checks, what happens when a server dies, L4 vs L7, sticky sessions and why they're usually a smell.</p>
<p><b>Tradeoffs.</b> Round-robin is blind to slow requests; least-connections adapts but needs connection tracking; IP-hash breaks when clients share NATs and unbalances easily. Stateless servers + any strategy beats sticky sessions.</p>
<p><b>Numbers to know.</b> Health checks every few seconds; a dead server should leave rotation in under ~10 s. One modern LB handles 100k+ requests/sec.</p>
<p><b>Recognition signals.</b> "Scale the app tier", "single point of failure", "session affinity", "health check".</p>`,
stage=>{
  const servers=[{name:'S1',w:1,load:0,alive:true,total:0},{name:'S2',w:2,load:0,alive:true,total:0},
    {name:'S3',w:1,load:0,alive:true,total:0},{name:'S4',w:1,load:0,alive:true,total:0}];
  let rr=0,sent=0;
  stage.innerHTML=`
    <div class="controls">
      <select id="lb-strategy"><option value="rr">Round-robin</option><option value="lc">Least-connections</option>
      <option value="w">Weighted (S2 is 2×)</option><option value="ip">IP-hash (sticky)</option></select>
      <button class="btn primary" id="lb-send">Send 10 requests</button>
      <button class="btn" id="lb-burst">Burst 40</button>
      <button class="btn danger" id="lb-kill">Kill a server</button>
      <button class="btn" id="lb-reset">Reset</button>
    </div>
    <div id="lb-servers"></div><div id="lb-stats"></div>
    <p class="note">Each request holds a connection for a random 0.5–3 s (slow requests exist). Bars show live connections.</p>`;
  function render(){
    $('#lb-servers').innerHTML=servers.map(s=>`<div class="bar-row">
      <span class="bar-lab">${s.alive?'🟢':'🔴'} ${s.name}${s.w>1?' (2×)':''}</span>
      <div class="bar-track"><div class="bar-fill ${!s.alive?'bad':s.load>8?'hot':'good'}" style="width:${Math.min(100,s.load*9)}%"></div></div>
      <span class="bar-val">${s.alive?s.load+' conn':s.total+' served'}</span></div>`).join('');
    $('#lb-stats').innerHTML=stats([[sent,'requests sent'],[servers.filter(s=>s.alive).length+' / 4','servers alive'],
      [servers.map(s=>s.total).join(' · '),'served per server']]);
  }
  function pick(clientIp){
    const alive=servers.filter(s=>s.alive);if(!alive.length)return null;
    const strat=$('#lb-strategy').value;
    if(strat==='lc')return alive.reduce((a,b)=>a.load<=b.load?a:b);
    if(strat==='ip')return alive[hashStr(clientIp)%alive.length];
    if(strat==='w'){const bag=[];alive.forEach(s=>{for(let i=0;i<s.w;i++)bag.push(s)});return bag[rr++%bag.length]}
    return alive[rr++%alive.length];
  }
  function send(n){
    for(let i=0;i<n;i++)later(i*60,()=>{
      const s=pick('203.0.113.'+(1+Math.floor(Math.random()*6)));
      if(!s){api.say('<b>All servers dead.</b> The load balancer has nowhere to send traffic — this is why health checks and redundancy exist.');return}
      s.load++;s.total++;sent++;render();
      later(500+Math.random()*2500,()=>{s.load=Math.max(0,s.load-1);render()});
    });
    const strat=$('#lb-strategy').selectedOptions[0].text;
    api.say(`Sending ${n} requests via <b>${strat}</b>. Watch whether live connections stay even when some requests are slow — that's where strategies diverge.`);
  }
  $('#lb-send').onclick=()=>send(10);
  $('#lb-burst').onclick=()=>send(40);
  $('#lb-kill').onclick=()=>{const alive=servers.filter(s=>s.alive);
    if(alive.length<=1){api.say('One server left — killing it ends the demo and, in production, the service.');return}
    const victim=alive[Math.floor(Math.random()*alive.length)];victim.alive=false;victim.load=0;render();
    api.say(`<b>${victim.name} died.</b> Health checks pull it from rotation; new requests go to the survivors. In-flight requests on ${victim.name} fail and clients retry — idempotent requests make that safe.`)};
  $('#lb-reset').onclick=()=>{servers.forEach(s=>{s.load=0;s.total=0;s.alive=true});sent=0;rr=0;render()};
  render();api.say('Send requests with round-robin, then switch to least-connections and burst again. Round-robin is fair in count, blind to slowness.');
});

/* ================= TRAFFIC ================= */
def('Traffic','rate-limiter','Rate Limiter','Traffic · Medium',
`<p><b>What it is.</b> A gate that caps how many requests a client (or the whole system) may make per unit time — protecting against abuse, runaway clients, and cascading overload. Four classic algorithms: <b>token bucket</b> (bursts allowed up to bucket size), <b>leaky bucket</b> (smooth constant outflow), <b>fixed window</b> (counter per minute — boundary burst flaw), <b>sliding window</b> (rolling count, most accurate).</p>
<p><b>When interviews ask it.</b> API design, "protect the backend", login endpoints, free-tier quotas. Follow-ups: where it lives (gateway vs app), distributed counting (Redis), response shape (429 + Retry-After).</p>
<p><b>Tradeoffs.</b> Token bucket is the usual default: simple, burst-friendly. Fixed window can allow 2× the limit across a boundary. Sliding window log is exact but memory-heavy; sliding window counter approximates it cheaply.</p>
<p><b>Numbers to know.</b> Return <code>429 Too Many Requests</code> with <code>Retry-After</code>. Counters in Redis with TTL; one INCR per request is ~0.1 ms.</p>
<p><b>Recognition signals.</b> "Abuse", "quota", "fair use", "protect downstream", "burst".</p>`,
stage=>{
  let algo='token',limit=10,windowSec=5,accepted=0,rejected=0,streaming=false;
  let bucket=new TokenBucket(limit,limit/windowSec),fixedCount=0,fixedStart=Date.now(),log=[];
  stage.innerHTML=`
    <div class="controls">
      <select id="rl-algo"><option value="token">Token bucket</option><option value="leaky">Leaky bucket</option>
      <option value="fixed">Fixed window</option><option value="sliding">Sliding window</option></select>
      <button class="btn primary" id="rl-send">Send request</button>
      <button class="btn" id="rl-burst">Burst ×15</button>
      <button class="btn" id="rl-stream">▶ Stream</button>
      <button class="btn" id="rl-reset">Reset</button>
    </div>
    ${ctl('Limit',slider('rl-limit',4,30,1,limit),limit+' req')}
    ${ctl('Window',slider('rl-window',2,10,1,windowSec),windowSec+' s')}
    <div id="rl-visual"></div>
    <div class="timeline" id="rl-timeline"></div>
    <div id="rl-stats"></div>
    <p class="note">Green = accepted, red square = rejected with 429. The bucket/window refills in real time.</p>`;
  function resetState(){bucket=new TokenBucket(limit,limit/windowSec);fixedCount=0;fixedStart=Date.now();log=[];accepted=0;rejected=0;
    $('#rl-timeline').innerHTML='';render()}
  function render(){
    const now=Date.now();let vis='';
    if(algo==='token'||algo==='leaky'){
      bucket.allow(now+0); /* refill check without consuming: recompute display */
      const t=Math.min(bucket.cap,bucket.tokens);
      vis=`<div class="bar-row"><span class="bar-lab">${algo==='token'?'Tokens':'Queue room'}</span>
        <div class="bar-track"><div class="bar-fill ${t<2?'bad':'good'}" style="width:${t/bucket.cap*100}%"></div></div>
        <span class="bar-val">${t.toFixed(1)} / ${bucket.cap}</span></div>`;
    }else if(algo==='fixed'){
      const remain=Math.max(0,windowSec-(now-fixedStart)/1000);
      vis=`<div class="bar-row"><span class="bar-lab">Window count</span>
        <div class="bar-track"><div class="bar-fill ${fixedCount>=limit?'bad':'hot'}" style="width:${fixedCount/limit*100}%"></div></div>
        <span class="bar-val">${fixedCount} / ${limit}</span></div>
        <p class="note">Window resets in ${remain.toFixed(1)} s — a burst at the boundary can pass 2× the limit.</p>`;
    }else{
      log=log.filter(t=>now-t<windowSec*1000);
      vis=`<div class="bar-row"><span class="bar-lab">In last ${windowSec}s</span>
        <div class="bar-track"><div class="bar-fill ${log.length>=limit?'bad':'hot'}" style="width:${log.length/limit*100}%"></div></div>
        <span class="bar-val">${log.length} / ${limit}</span></div>`;
    }
    $('#rl-visual').innerHTML=vis;
    $('#rl-stats').innerHTML=stats([[accepted,'accepted'],[rejected,'rejected (429)'],
      [accepted+rejected?Math.round(accepted/(accepted+rejected)*100)+'%':'—','accept rate']]);
  }
  function allow(){
    const now=Date.now();
    if(algo==='token')return bucket.allow(now);
    if(algo==='leaky'){ /* queue: accept if tokens available but drain at fixed rate — same bucket, no burst credit beyond cap */
      return bucket.allow(now)}
    if(algo==='fixed'){if(now-fixedStart>=windowSec*1000){fixedStart=now;fixedCount=0}
      if(fixedCount<limit){fixedCount++;return true}return false}
    log=log.filter(t=>now-t<windowSec*1000);
    if(log.length<limit){log.push(now);return true}return false;
  }
  function send(){const ok=allow();ok?accepted++:rejected++;
    const d=document.createElement('div');d.className='req'+(ok?'':' no');
    const tl=$('#rl-timeline');tl.appendChild(d);while(tl.children.length>60)tl.firstChild.remove();
    render();return ok}
  $('#rl-send').onclick=()=>{const ok=send();
    api.say(ok?'Accepted. The limiter is invisible when clients behave — it only shows up as 429s when they don\'t.'
      :'<b>429 Too Many Requests.</b> Client should back off (exponential backoff + jitter) and honor <code>Retry-After</code>.')};
  $('#rl-burst').onclick=()=>{let ok=0;for(let i=0;i<15;i++)if(send())ok++;
    api.say(`Burst of 15: <b>${ok} accepted, ${15-ok} rejected</b>. ${algo==='token'?'Token bucket absorbs bursts up to the bucket size, then hard-stops — usually the behavior you want.':
      algo==='fixed'?'Fixed window: try bursting again right after the window resets to see the 2× boundary flaw.':
      algo==='sliding'?'Sliding window counts the true last-'+windowSec+'s, so no boundary trick works.':
      'Leaky bucket smooths output to a constant rate — bursts queue or drop, downstream sees a steady stream.'}`)};
  $('#rl-stream').onclick=e=>{if(streaming){clearTimers();streaming=false;e.target.textContent='▶ Stream';return}
    streaming=true;e.target.textContent='⏸ Stream';every(450,()=>{send();render()});every(500,render)};
  $('#rl-reset').onclick=()=>{clearTimers();streaming=false;$('#rl-stream').textContent='▶ Stream';resetState()};
  $('#rl-algo').onchange=e=>{algo=e.target.value;resetState();
    api.say(`Switched to <b>${e.target.selectedOptions[0].text}</b>. Burst it and compare the accept pattern.`)};
  $('#rl-limit').oninput=e=>{limit=+e.target.value;e.target.nextElementSibling.textContent=limit+' req';resetState()};
  $('#rl-window').oninput=e=>{windowSec=+e.target.value;e.target.nextElementSibling.textContent=windowSec+' s';resetState()};
  every(600,render);render();
  api.say('Burst ×15 against the token bucket: the bucket holds 10, so ~10 pass instantly and the rest get 429s while it refills at 2/sec.');
});

/* ================= ESTIMATION ================= */
def('Estimation','capacity','Capacity Calculator','Estimation · Core skill',
`<p><b>What it is.</b> Back-of-the-envelope math that turns users into QPS, storage, and bandwidth — the first five minutes of every system-design interview. The skill is not precision; it's knowing which numbers force which architecture.</p>
<p><b>When interviews ask it.</b> Always, implicitly. "100M users" must become "~12k read QPS average, ~35k peak" before you draw boxes, or your design is ungrounded.</p>
<p><b>Rules of thumb.</b> 1 day ≈ 86,400 s ≈ <b>10<sup>5</sup> s</b> (divide daily volume by 100k for avg QPS). Peak ≈ 2–3× average. Read:write is often 10:1 or higher. Cache the hot ~20%. 1M requests/day ≈ 12 QPS — smaller than people fear.</p>
<p><b>Numbers to know.</b> RAM read 100 ns, SSD read 100 µs, same-datacenter round trip 0.5 ms, cross-continent 150 ms. One server: ~10k–100k simple QPS. Twitter-scale writes are famously only ~5k/sec average.</p>
<p><b>Recognition signals.</b> Any "design X for N users" — estimate first, architect second.</p>`,
stage=>{
  const PRESETS={
    shortener:{label:'URL shortener',dau:10e6,actions:2,ratio:100,payload:500,retention:1825},
    twitter:{label:'Twitter-like feed',dau:200e6,actions:20,ratio:10,payload:1000,retention:365},
    chat:{label:'Chat app',dau:50e6,actions:40,ratio:1,payload:300,retention:90},
    custom:{label:'Custom',dau:100e6,actions:11,ratio:10,payload:1000,retention:365}};
  let o={...PRESETS.custom};
  stage.innerHTML=`
    <div class="controls">${Object.entries(PRESETS).map(([k,p])=>`<button class="btn small" data-preset="${k}">${p.label}</button>`).join('')}</div>
    ${ctl('Daily active users',slider('cap-dau',1,500,1,100),'100M')}
    ${ctl('Actions / user / day',slider('cap-act',1,100,1,11),'11')}
    ${ctl('Read : write ratio',slider('cap-ratio',1,100,1,10),'10 : 1')}
    ${ctl('Payload size',slider('cap-pay',100,10000,100,1000),'1 KB')}
    ${ctl('Retention',slider('cap-ret',30,1825,5,365),'365 days')}
    <div id="cap-out"></div>`;
  function render(){
    const c=capacityCalc({dau:o.dau,actions:o.actions,readRatio:o.ratio,payloadBytes:o.payload,retentionDays:o.retention});
    $('#cap-out').innerHTML=`
    ${stats([[fmt(c.readQps),'avg read QPS'],[fmt(c.peakReadQps),'peak read QPS (3×)'],
      [fmt(c.writeQps),'avg write QPS'],[fmtBytes(c.storagePerYear),'storage / year']])}
    <div class="lines">Reads/day   = ${fmt(o.dau)} DAU × ${o.actions} actions × ${o.ratio}/${o.ratio+1} ≈ ${fmt(c.readsPerDay)}
Writes/day  = ${fmt(o.dau)} × ${o.actions} × 1/${o.ratio+1} ≈ ${fmt(c.writesPerDay)}
Avg read QPS  = ${fmt(c.readsPerDay)} ÷ 86,400 ≈ ${fmt(c.readQps)}   (peak ×3 ≈ ${fmt(c.peakReadQps)})
Avg write QPS = ${fmt(c.writesPerDay)} ÷ 86,400 ≈ ${fmt(c.writeQps)}   (peak ×3 ≈ ${fmt(c.peakWriteQps)})
Storage/day   = ${fmt(c.writesPerDay)} writes × ${fmtBytes(o.payload)} ≈ ${fmtBytes(c.storagePerDay)}
Storage/year  ≈ ${fmtBytes(c.storagePerYear)}   ·   retained (${o.retention}d) ≈ ${fmtBytes(c.retentionStorage)}
Bandwidth     ≈ ${fmtBytes(c.bandwidthBps)}/s average
Cache (hot 20% of a day's reads) ≈ ${fmtBytes(c.cacheBytes)}</div>
    <p class="note">${c.peakReadQps>50000?'Peak reads above ~50k QPS: you need a real cache tier and probably read replicas — a single DB will not do this.':
      c.peakReadQps>5000?'Peak reads in the thousands: one good database plus a cache handles this; sharding is premature.':
      'This fits on modest infrastructure. Saying so — with the math — is a strength in interviews, not a lack of ambition.'}
    ${c.storagePerYear>1e12?' Storage grows past a terabyte a year: plan partitioning/archival early.':''}</p>`;
  }
  function syncLabels(){
    const set=(id,txt)=>{$(id).nextElementSibling.textContent=txt};
    set('#cap-dau',fmt(o.dau/1e6)+'M');set('#cap-act',o.actions);set('#cap-ratio',o.ratio+' : 1');
    set('#cap-pay',fmtBytes(o.payload));set('#cap-ret',o.retention+' days');
    $('#cap-dau').value=o.dau/1e6;$('#cap-act').value=o.actions;$('#cap-ratio').value=o.ratio;
    $('#cap-pay').value=o.payload;$('#cap-ret').value=o.retention;
  }
  stage.querySelectorAll('[data-preset]').forEach(b=>b.onclick=()=>{o={...PRESETS[b.dataset.preset]};syncLabels();render();
    api.say(`Preset: <b>${PRESETS[b.dataset.preset].label}</b>. Read the arithmetic top to bottom — that narration, out loud, is the interview skill.`)});
  $('#cap-dau').oninput=e=>{o.dau=+e.target.value*1e6;syncLabels();render()};
  $('#cap-act').oninput=e=>{o.actions=+e.target.value;syncLabels();render()};
  $('#cap-ratio').oninput=e=>{o.ratio=+e.target.value;syncLabels();render()};
  $('#cap-pay').oninput=e=>{o.payload=+e.target.value;syncLabels();render()};
  $('#cap-ret').oninput=e=>{o.retention=+e.target.value;syncLabels();render()};
  syncLabels();render();
  api.say('Default case: 100M DAU × 11 actions at 10:1 read:write ≈ <b>11,574 read QPS</b> average. Try the URL-shortener preset — the write side nearly vanishes at 100:1.');
});

/* ================= DATA ================= */
def('Data','db-scaling','Database Scaling','Data · Hard',
`<p><b>What it is.</b> Two orthogonal moves. <b>Replication</b>: copies of the data (leader takes writes, followers serve reads) — scales reads, adds availability, introduces <b>replication lag</b>. <b>Sharding</b>: split data by key across machines — scales writes and storage, introduces hot shards and painful cross-shard queries.</p>
<p><b>When interviews ask it.</b> When one DB stops being enough — which your capacity math should establish. Follow-ups: read-your-writes, failover, shard key choice, rebalancing.</p>
<p><b>Tradeoffs.</b> Async replication = fast writes, stale reads (eventual consistency). Sync replication = consistent, slower, availability risk. Shard by user ID balances well until a celebrity user melts one shard.</p>
<p><b>Numbers to know.</b> Replication lag: milliseconds healthy, seconds under load. A single Postgres/MySQL handles ~10k–50k simple QPS and terabytes — shard later than you think.</p>
<p><b>Recognition signals.</b> "Read-heavy", "write bottleneck", "hot partition", "stale read", "failover".</p>`,
stage=>{
  let leaderVal='Ada',followerVal='Ada',lag=2,consistency='eventual',hot=false;
  stage.innerHTML=`
    <h3 style="margin:4px 0">Replication &amp; the stale read</h3>
    ${ctl('Replication lag',slider('db-lag',0,6,0.5,lag),'2 s')}
    <div class="controls">
      <select id="db-cons"><option value="eventual">Eventual consistency</option><option value="strong">Strong (read leader)</option></select>
      <button class="btn primary" id="db-write">Write name = "Grace"</button>
      <button class="btn" id="db-read">Read profile</button>
    </div>
    <div class="boxes">
      <div class="box" id="db-leader"><div class="t">Leader</div><div class="s">name = "Ada"</div></div><div class="arrow">→</div>
      <div class="box" id="db-f1"><div class="t">Follower 1</div><div class="s">name = "Ada"</div></div>
      <div class="box" id="db-f2"><div class="t">Follower 2</div><div class="s">name = "Ada"</div></div>
    </div>
    <h3 style="margin:18px 0 4px">Sharding &amp; the hot shard</h3>
    <div class="controls">
      <button class="btn" id="db-traffic">Send 100 requests (normal users)</button>
      <button class="btn danger" id="db-celeb">Celebrity posts 🔥</button>
    </div>
    <div id="db-shards"></div>`;
  const shards=[0,0,0,0];
  function renderShards(){
    const max=Math.max(...shards,1);
    $('#db-shards').innerHTML=shards.map((n,i)=>`<div class="bar-row"><span class="bar-lab">Shard ${i+1}</span>
      <div class="bar-track"><div class="bar-fill ${n>max*0.6&&n>40?'bad':'good'}" style="width:${n/max*100}%"></div></div>
      <span class="bar-val">${n} req</span></div>`).join('')}
  function setBox(id,val,cls){const e=$(id);e.querySelector('.s').textContent=`name = "${val}"`;
    if(cls){e.classList.add(cls);later(800,()=>e.classList.remove(cls))}}
  $('#db-lag').oninput=e=>{lag=+e.target.value;e.target.nextElementSibling.textContent=lag+' s'};
  $('#db-cons').onchange=e=>{consistency=e.target.value;
    api.say(consistency==='strong'?'<b>Strong consistency:</b> reads go to the leader (or wait for replication). Always fresh, but the leader becomes the read bottleneck and a single point of failure.'
      :'<b>Eventual consistency:</b> reads spread across followers. Scales beautifully — until a user reads their own write before it replicates.')};
  $('#db-write').onclick=()=>{
    leaderVal=leaderVal==='Ada'?'Grace':'Ada';setBox('#db-leader',leaderVal,'hot');
    api.say(`Write acknowledged by the leader: name = "<b>${leaderVal}</b>". Followers still say "<b>${followerVal}</b>" for ${lag} s. Read the profile <i>right now</i> to see the stale-read problem.`);
    later(lag*1000,()=>{followerVal=leaderVal;setBox('#db-f1',followerVal,'good');setBox('#db-f2',followerVal,'good');
      api.say('Replication caught up. All copies agree — eventual consistency means "eventually", and the lag window is where bugs live.')})};
  $('#db-read').onclick=()=>{
    if(consistency==='strong'){setBox('#db-leader',leaderVal,'good');
      api.say(`Read served by the <b>leader</b>: "${leaderVal}". Correct, but every read now competes with writes on one machine.`)}
    else{const stale=followerVal!==leaderVal;setBox('#db-f1',followerVal,stale?'bad':'good');
      api.say(stale?`<b>Stale read!</b> Follower returned "${followerVal}" though the user just wrote "${leaderVal}". This breaks read-your-writes — fixes: read from leader for a few seconds after writing, session stickiness, or version checks.`
        :`Follower read: "${followerVal}". Fresh this time — replication had caught up.`)}};
  $('#db-traffic').onclick=()=>{for(let i=0;i<100;i++)shards[hashStr('user-'+Math.floor(Math.random()*10000))%4]++;
    renderShards();api.say('100 requests from random users, sharded by <code>hash(user_id) % 4</code>: load spreads evenly. Hash sharding is great — until one key gets all the traffic.')};
  $('#db-celeb').onclick=()=>{const s=hashStr('celebrity')%4;shards[s]+=100;renderShards();
    api.say(`<b>Hot shard.</b> One celebrity key = 100 requests, all landing on shard ${s+1} because they share a shard key. Fixes: split hot keys (append random suffix, scatter-gather reads), cache aggressively in front, or dedicated capacity for known-hot tenants.`)};
  renderShards();
  api.say('Write a new name, then immediately read it back under eventual consistency. That two-second window is the most-asked replication question in interviews.');
});

def('Data','message-queue','Message Queue','Data · Medium',
`<p><b>What it is.</b> A buffer between producers and consumers that decouples them in time: producers enqueue and move on; consumers process at their own pace. Absorbs spikes, enables retries, and turns synchronous chains into resilient pipelines.</p>
<p><b>When interviews ask it.</b> Notifications, image processing, order pipelines, anything "do it later" or "don't lose it". Follow-ups: delivery guarantees, ordering, dead-letter queues, backpressure.</p>
<p><b>Tradeoffs.</b> <b>At-least-once</b> delivery (default almost everywhere) means duplicates — consumers must be <b>idempotent</b>. Exactly-once is expensive and usually means "effectively once" via dedupe keys. Queues add latency and operational surface.</p>
<p><b>Numbers to know.</b> Kafka: millions of msgs/sec per cluster. SQS: effectively unbounded. Queue depth growing = consumers under-provisioned or a poison message.</p>
<p><b>Recognition signals.</b> "Async", "spike", "retry", "decouple", "don't block the request".</p>`,
stage=>{
  let producers=2,consumers=2,queue=0,processed=0,redelivered=0,running=false,history=[];
  stage.innerHTML=`
    ${ctl('Producers',slider('mq-prod',0,6,1,producers),'2')}
    ${ctl('Consumers',slider('mq-cons',0,6,1,consumers),'2')}
    <div class="controls">
      <button class="btn primary" id="mq-run">▶ Run</button>
      <button class="btn danger" id="mq-crash">Crash a consumer</button>
      <button class="btn" id="mq-reset">Reset</button>
    </div>
    <div class="boxes">
      <div class="box"><div class="t" id="mq-p">2 producers</div><div class="s">~3 msg/s each</div></div><div class="arrow">→</div>
      <div class="box" id="mq-q"><div class="t" id="mq-depth">0</div><div class="s">messages queued</div></div><div class="arrow">→</div>
      <div class="box"><div class="t" id="mq-c">2 consumers</div><div class="s">~4 msg/s each</div></div>
    </div>
    <svg class="stage-svg" id="mq-graph" viewBox="0 0 720 160" role="img" aria-label="Queue depth over time"></svg>
    <div id="mq-stats"></div>
    <p class="note">Queue depth over time. Flat = balanced. Climbing = backpressure building; the fix is more consumers, faster consumers, or shedding load — never a bigger queue alone.</p>`;
  function render(){
    $('#mq-depth').textContent=queue;
    $('#mq-q').className='box'+(queue>60?' bad':queue>25?' hot':'');
    $('#mq-p').textContent=producers+' producers';$('#mq-c').textContent=consumers+' consumers';
    const max=Math.max(...history,10);
    const pts=history.map((v,i)=>`${i/(Math.max(history.length-1,1))*700+10},${145-v/max*125}`).join(' ');
    $('#mq-graph').innerHTML=`<polyline points="${pts}" fill="none" stroke="#f0b429" stroke-width="2.5"/>
      <text x="12" y="18" font-size="13" fill="#9aa7b4">depth (max ${max})</text>`;
    $('#mq-stats').innerHTML=stats([[queue,'queued'],[processed,'processed'],[redelivered,'redelivered'],
      [producers*3+' vs '+consumers*4,'msg/s in vs out']]);
  }
  function tick(){
    queue+=producers*3;
    const done=Math.min(queue,consumers*4);queue-=done;processed+=done;
    history.push(queue);if(history.length>90)history.shift();
    render();
    if(queue>80&&consumers>0)api.say('<b>Backpressure.</b> Producers outpace consumers and depth climbs without bound. Options: scale consumers, slow producers (rate limit), drop low-priority work, or partition so parallelism actually helps.');
  }
  $('#mq-run').onclick=e=>{if(running){clearTimers();running=false;e.target.textContent='▶ Run';return}
    running=true;e.target.textContent='⏸ Pause';every(700,tick)};
  $('#mq-crash').onclick=()=>{if(consumers===0){api.say('No consumers left to crash. The queue just grows — messages are safe, but nothing progresses.');return}
    consumers--;$('#mq-cons').value=consumers;$('#mq-cons').nextElementSibling.textContent=consumers;
    const inFlight=3;queue+=inFlight;redelivered+=inFlight;render();
    api.say(`<b>Consumer crashed</b> holding ${inFlight} unacked messages. After the visibility timeout they return to the queue and another consumer picks them up — <b>at-least-once</b> delivery. If the crashed consumer had actually finished one, it gets processed twice: consumers must be idempotent.`)};
  $('#mq-reset').onclick=()=>{clearTimers();running=false;$('#mq-run').textContent='▶ Run';
    queue=0;processed=0;redelivered=0;history=[];render()};
  $('#mq-prod').oninput=e=>{producers=+e.target.value;e.target.nextElementSibling.textContent=producers;render()};
  $('#mq-cons').oninput=e=>{consumers=+e.target.value;e.target.nextElementSibling.textContent=consumers;render()};
  render();api.say('Run it balanced (2 producers ≈ 2 consumers), then raise producers to 5 and watch depth climb. Crash a consumer to see redelivery.');
});

def('Data','bloom-filter','Bloom Filter','Data · Medium',
`<p><b>What it is.</b> A bit array plus <code>k</code> hash functions. Insert sets <code>k</code> bits; check tests them. All set = "probably present"; any unset = "definitely absent". <b>No false negatives, ever.</b> False positives at a tunable rate.</p>
<p><b>When interviews ask it.</b> "Check existence without hitting the DB": username taken?, URL already crawled?, cache penetration protection, LSM-tree SSTable lookups (Cassandra, RocksDB).</p>
<p><b>Tradeoffs.</b> Tiny memory (~10 bits/element for 1% FP) vs no deletions (counting variants exist), no enumeration, FP rate climbs as it fills past design capacity.</p>
<p><b>Numbers to know.</b> Optimal <code>k = (m/n)·ln 2</code>. 1M elements at 1% FP ≈ 1.2 MB. Theory: <code>FP ≈ (1 − e<sup>−kn/m</sup>)<sup>k</sup></code>.</p>
<p><b>Recognition signals.</b> "Probably seen", "avoid DB lookup", "memory is tight", "false positive OK, false negative not".</p>`,
stage=>{
  let m=128,k=3,bloom=new Bloom(m,k);const inserted=new Set();
  stage.innerHTML=`
    ${ctl('Bits (m)',slider('bf-m',32,512,32,m),'128 bits')}
    ${ctl('Hash functions (k)',slider('bf-k',1,8,1,k),'3')}
    <div class="controls">
      <input type="text" id="bf-word" placeholder="word" value="ada" style="width:150px">
      <button class="btn primary" id="bf-add">Insert</button>
      <button class="btn" id="bf-check">Check</button>
      <button class="btn" id="bf-fill">Insert 40 random</button>
      <button class="btn" id="bf-test">Measure FP rate</button>
      <button class="btn" id="bf-reset">Reset</button>
    </div>
    <div class="bits" id="bf-bits"></div>
    <div id="bf-stats"></div>`;
  function render(hot){
    $('#bf-bits').innerHTML=Array.from(bloom.bits).map((b,i)=>
      `<div class="bit ${b?'on':''} ${hot&&hot.includes(i)?'hot':''}">${b}</div>`).join('');
    const set=bloom.bits.reduce((a,b)=>a+b,0);
    $('#bf-stats').innerHTML=stats([[bloom.n,'inserted'],[set+' / '+m,'bits set'],
      [(bloom.fpTheory()*100).toFixed(2)+'%','theoretical FP rate']]);
  }
  function reset(){bloom=new Bloom(m,k);inserted.clear();render()}
  $('#bf-add').onclick=()=>{const w=$('#bf-word').value.trim();if(!w)return;
    const pos=bloom.positions(w);bloom.add(w);inserted.add(w);render(pos);
    api.say(`Inserted "<b>${w}</b>": ${k} hashes set bits ${pos.join(', ')}. The word itself is stored nowhere — only its fingerprints in the bit array.`)};
  $('#bf-check').onclick=()=>{const w=$('#bf-word').value.trim();if(!w)return;
    const pos=bloom.positions(w),present=bloom.has(w),really=inserted.has(w);render(pos);
    api.say(!present?`"<b>${w}</b>": bit ${pos.find(p=>!bloom.bits[p])} is 0 → <b>definitely not present</b>. No DB lookup needed. This certainty is the product.`
      :really?`"<b>${w}</b>": all ${k} bits set, and it really was inserted. Probably-present, confirmed.`
      :`"<b>${w}</b>": all ${k} bits set but it was <b>never inserted</b> — a false positive. Other words' bits conspired. You'd now do the DB lookup and find nothing: wasted work, never wrong data.`)};
  $('#bf-fill').onclick=()=>{for(let i=0;i<40;i++){const w='user-'+Math.floor(Math.random()*1e9);bloom.add(w);inserted.add(w)}
    render();api.say(`Inserted 40 more (total ${bloom.n}). Theoretical FP rate is now <b>${(bloom.fpTheory()*100).toFixed(2)}%</b>. Overfill past design capacity and FP climbs fast — size for your n.`)};
  $('#bf-test').onclick=()=>{let fp=0;const trials=2000;
    for(let i=0;i<trials;i++){const w='probe-'+i+'-'+Math.floor(Math.random()*1e9);if(bloom.has(w))fp++}
    api.say(`Probed ${fmt(trials)} never-inserted words: <b>${fp} false positives (${(fp/trials*100).toFixed(2)}%)</b> vs theory ${(bloom.fpTheory()*100).toFixed(2)}%. Zero false negatives is guaranteed by construction.`)};
  $('#bf-reset').onclick=reset;
  $('#bf-m').oninput=e=>{m=+e.target.value;e.target.nextElementSibling.textContent=m+' bits';reset()};
  $('#bf-k').oninput=e=>{k=+e.target.value;e.target.nextElementSibling.textContent=k;reset()};
  render();api.say('Insert "ada", check "ada", then check something you never inserted. Fill it with 40 random words and measure the false-positive rate against theory.');
});

/* ================= ESTIMATION / WALKTHROUGH ================= */
def('Estimation','url-shortener','URL Shortener Walkthrough','Design walkthrough · Classic',
`<p><b>What it is.</b> The canonical first system-design question: turn long URLs into short codes, redirect fast. It exercises estimation, ID generation, caching, and read-heavy scaling in one small system.</p>
<p><b>When interviews ask it.</b> Entry-level to senior warm-up. Depth expected scales with level: base62 and a DB at junior; counter ranges, cache stampedes, analytics pipelines at senior.</p>
<p><b>Tradeoffs.</b> Counter + base62: short, sequential (guessable, leaks volume). Hash of URL: deterministic, collisions need handling, same URL → same code (feature or bug?). Random codes: collision checks on write.</p>
<p><b>Numbers to know.</b> 62<sup>7</sup> ≈ 3.5 trillion codes. 100:1 read:write typical. Redirect = 301 (cacheable, fewer analytics) vs 302 (counted every time).</p>
<p><b>Recognition signals.</b> It <i>is</i> the signal — this walkthrough is the template for structuring any design answer: clarify → estimate → API → data model → scale → bottlenecks.</p>`,
stage=>{
  const STEPS=[
    {hot:['client','api'],t:'1 · Clarify & estimate',d:'100M new URLs/month, 100:1 read:write. Writes ≈ 40/sec, reads ≈ 4,000/sec average, ~12k peak. Storage: 100M × 500 B × 12 × 5 years ≈ 3 TB. Small writes, serious reads — the architecture follows from that.'},
    {hot:['api','idgen'],t:'2 · Generate the code',d:'A counter (or distributed ID service) hands out numbers; base62-encode them: 123456789 → "8m0Kx". 7 characters cover 3.5 trillion URLs. Sequential codes are guessable — shuffle or offset if that matters.'},
    {hot:['api','db'],t:'3 · Store the mapping',d:'One table: code → long URL, created_at, owner. Primary key is the code, so lookups are point queries. 3 TB shards cleanly by code hash when one machine stops being enough.'},
    {hot:['client','cache'],t:'4 · Redirect path',d:'GET /8m0Kx → check cache (Redis) → 302 redirect. Viral links live in cache; the DB sees a fraction of read traffic. 302 (not 301) if you want click analytics on every hit.'},
    {hot:['cache','db'],t:'5 · Cache miss & stampede',d:'On miss, load from DB and populate cache. A viral link expiring can stampede the DB — request coalescing + TTL jitter (see Cache Strategies module).'},
    {hot:['api','queue','analytics'],t:'6 · Analytics, async',d:'Click events go to a queue, never blocking the redirect. Consumers aggregate counts, referrers, geography. The redirect path stays ~1 ms; analytics can lag seconds.'},
    {hot:['lb','api'],t:'7 · Scale the tier',d:'Stateless API servers behind a load balancer; add machines for peak. The counter is the only coordination point — hand out ID ranges (blocks of 10k) to each server to avoid a hot row.'},
    {hot:['client','lb','cache','db'],t:'8 · Bottlenecks & abuse',d:'Rate-limit creation (spam/malware links), scan destinations, expire or tombstone deleted codes. Multi-region: replicate reads, accept eventual consistency on new links.'}];
  let step=0;
  stage.innerHTML=`
    <svg class="stage-svg" viewBox="0 0 760 300" role="img" aria-label="URL shortener architecture">
      ${[['client',20,120,'Client'],['lb',150,120,'Load balancer'],['api',300,120,'API servers'],
         ['idgen',300,20,'ID generator'],['cache',470,60,'Cache (Redis)'],['db',620,60,'Database'],
         ['queue',470,200,'Click queue'],['analytics',620,200,'Analytics']]
        .map(([id,x,y,label])=>`<g id="us-${id}"><rect x="${x}" y="${y}" width="120" height="52" rx="10" fill="#1c2330" stroke="#2a3342" stroke-width="2"/>
        <text x="${x+60}" y="${y+31}" text-anchor="middle" font-size="14" font-weight="700" fill="#e6edf3">${label}</text></g>`).join('')}
      ${[[140,146,150,146],[270,146,300,146],[360,120,360,72],[420,130,470,92],[590,86,620,86],[420,160,470,216],[590,226,620,226]]
        .map(([x1,y1,x2,y2])=>`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#2a3342" stroke-width="2.5"/>`).join('')}
    </svg>
    <div class="controls">
      <button class="btn" id="us-prev">← Prev</button>
      <button class="btn primary" id="us-next">Next step →</button>
      <span class="note" id="us-count"></span>
    </div>
    <h3 id="us-title" style="margin:8px 0 4px"></h3><p class="note" id="us-body" style="font-size:1rem;color:var(--text)"></p>
    <h3 style="margin:18px 0 4px">Try base62</h3>
    <div class="controls">
      <input type="number" id="us-num" value="123456789" style="width:170px">
      <button class="btn" id="us-enc">Encode</button>
      <span class="mono" id="us-enc-out" style="font-size:1.2rem;color:var(--accent);font-weight:800"></span>
    </div>`;
  function render(){
    const s=STEPS[step];
    stage.querySelectorAll('g[id^="us-"]').forEach(g=>{
      const id=g.id.slice(3),rect=g.querySelector('rect');
      rect.setAttribute('stroke',s.hot.includes(id)?'#f0b429':'#2a3342');
      rect.setAttribute('fill',s.hot.includes(id)?'#2a2110':'#1c2330')});
    $('#us-title').textContent=s.t;$('#us-body').textContent=s.d;
    $('#us-count').textContent=`Step ${step+1} of ${STEPS.length}`;
    $('#us-prev').disabled=step===0;$('#us-next').disabled=step===STEPS.length-1;
    api.say(`<b>${s.t}.</b> ${s.d}`);
  }
  $('#us-next').onclick=()=>{if(step<STEPS.length-1){step++;render()}};
  $('#us-prev').onclick=()=>{if(step>0){step--;render()}};
  $('#us-enc').onclick=()=>{const n=Math.max(0,Math.floor(+$('#us-num').value||0));
    const code=base62Encode(n);$('#us-enc-out').textContent=code;
    api.say(`${fmt(n)} in base62 is "<b>${code}</b>" (${code.length} chars). Decode check: ${fmt(base62Decode(code))}. Every extra character multiplies capacity by 62.`)};
  render();
});

def('Scaling','snowflake','Snowflake ID Generator','Scaling · Medium',
`<p><b>What it is.</b> Twitter's recipe for unique, roughly time-ordered 64-bit IDs generated locally on each machine — no central counter bottleneck. Layout: <b>1 sign bit + 41 timestamp + 5 datacenter + 5 worker + 12 sequence</b>.</p>
<p><b>When interviews ask it.</b> "Generate unique IDs at scale" — URL shorteners, order IDs, tweet IDs. Follow-ups: clock skew/backwards clock, sequence exhaustion, why not UUIDs (128-bit, unordered, index-hostile).</p>
<p><b>Tradeoffs.</b> Time-ordered IDs make B-tree inserts append-mostly (fast) and let you sort by ID ≈ sort by time. Costs: clock dependence, worker-ID assignment, IDs leak creation time and volume.</p>
<p><b>Numbers to know.</b> 41 bits of milliseconds ≈ 69 years. 12 sequence bits = 4,096 IDs/ms/worker ≈ 4M/sec/worker. 1,024 workers total (5+5 bits).</p>
<p><b>Recognition signals.</b> "Unique", "sortable", "no central coordination", "64-bit".</p>`,
stage=>{
  let seq=0,lastMs=0,generated=0;
  stage.innerHTML=`
    ${ctl('Datacenter (0–31)',slider('sf-dc',0,31,1,3),'3')}
    ${ctl('Worker (0–31)',slider('sf-wk',0,31,1,7),'7')}
    <div class="controls">
      <button class="btn primary" id="sf-gen">Generate ID</button>
      <button class="btn" id="sf-burst">Generate 100</button>
    </div>
    <div class="legend">
      <span><i class="sw" style="background:#9aa7b4"></i>sign</span>
      <span><i class="sw" style="background:#58a6ff"></i>timestamp 41</span>
      <span><i class="sw" style="background:#2dd4bf"></i>datacenter 5</span>
      <span><i class="sw" style="background:#3fb950"></i>worker 5</span>
      <span><i class="sw" style="background:#f0b429"></i>sequence 12</span>
    </div>
    <div class="bits64" id="sf-bits"></div>
    <div class="mono" id="sf-id" style="font-size:1.15rem;font-weight:800;color:var(--accent)"></div>
    <div id="sf-decode"></div>`;
  function gen(){
    const now=Date.now();
    if(now===lastMs)seq++;else{seq=0;lastMs=now}
    if(seq>4095){api.say('<b>Sequence exhausted</b> — 4,096 IDs in one millisecond on this worker. Real implementations wait for the next millisecond.');return null}
    return snowflake(now,+$('#sf-dc').value,+$('#sf-wk').value,seq);
  }
  function render(id){
    const bin=id.toString(2).padStart(64,'0');
    const seg=(from,to,color)=>bin.slice(from,to).split('').map(b=>`<div class="b64" style="background:${color};opacity:${b==='1'?1:.35}">${b}</div>`).join('');
    $('#sf-bits').innerHTML=seg(0,1,'#9aa7b4')+seg(1,42,'#58a6ff')+seg(42,47,'#2dd4bf')+seg(47,52,'#3fb950')+seg(52,64,'#f0b429');
    $('#sf-id').textContent=id.toString();
    const d=snowDecode(id);
    $('#sf-decode').innerHTML=`<table>
      <tr><th>Field</th><th>Value</th></tr>
      <tr><td>Timestamp</td><td class="num">${new Date(d.timestampMs).toLocaleString()}</td></tr>
      <tr><td>Datacenter / Worker</td><td class="num">${d.datacenter} / ${d.worker}</td></tr>
      <tr><td>Sequence (this ms)</td><td class="num">${d.seq}</td></tr>
      <tr><td>Base62 (URL-safe)</td><td class="num">${base62Encode(Number(id>>22n))}…</td></tr></table>`;
  }
  $('#sf-gen').onclick=()=>{const id=gen();if(id===null)return;generated++;render(id);
    api.say(`Generated locally — no network call, no coordination. Sort a list of these IDs and you've sorted by creation time. Total generated this session: <b>${generated}</b>.`)};
  $('#sf-burst').onclick=()=>{let id=null;for(let i=0;i<100;i++){id=gen()||id;generated++}if(id)render(id);
    api.say('100 IDs minted. Sequence numbers climb within each millisecond, then reset. <b>Clock warning:</b> if the machine clock jumps backwards (NTP correction), IDs can repeat — production code refuses to generate until the clock catches up.')};
  $('#sf-dc').oninput=e=>e.target.nextElementSibling.textContent=e.target.value;
  $('#sf-wk').oninput=e=>e.target.nextElementSibling.textContent=e.target.value;
  const first=gen();if(first)render(first);
  api.say('Each colored segment is a field. Generate a few and watch only the amber sequence bits change within the same millisecond.');
});

def('Traffic','cdn','CDN / Edge Caching','Traffic · Medium',
`<p><b>What it is.</b> Content Delivery Networks cache copies of your content in edge locations near users. A request hits the nearest edge: <b>hit</b> = served locally in milliseconds; <b>miss</b> = edge fetches from origin, caches, serves.</p>
<p><b>When interviews ask it.</b> Global users, static assets, video, "users in Asia complain it's slow". Follow-ups: cache invalidation, TTLs, dynamic content at the edge, origin shielding.</p>
<p><b>Tradeoffs.</b> Latency and origin offload vs staleness and invalidation complexity. Physics is the argument: light in fiber ≈ 200 km/ms, so distance <i>is</i> latency — no server optimization beats geography.</p>
<p><b>Numbers to know.</b> Same-city edge ~5–20 ms RTT; cross-continent origin ~100–200 ms. Good CDN hit ratio: 90%+ for static, lower for personalized.</p>
<p><b>Recognition signals.</b> "Global", "static assets", "video", "latency by region", "origin overloaded".</p>`,
stage=>{
  let distance=8000,hitRatio=90;
  stage.innerHTML=`
    ${ctl('User → origin distance',slider('cdn-dist',500,16000,100,distance),'8,000 km')}
    ${ctl('Edge cache hit ratio',slider('cdn-hit',0,100,1,hitRatio),'90%')}
    <div class="boxes">
      <div class="box"><div class="t">User</div><div class="s">browser</div></div><div class="arrow">→</div>
      <div class="box frontier"><div class="t">Edge PoP</div><div class="s">~50 km away</div></div><div class="arrow">→</div>
      <div class="box"><div class="t">Origin</div><div class="s" id="cdn-origin-s">8,000 km away</div></div>
    </div>
    <div id="cdn-bars"></div><div id="cdn-stats"></div>
    <p class="note">Latency model: round trip at fiber speed (~200 km/ms) + processing. Edge hit ≈ 15 ms; origin fetch adds the full distance twice.</p>`;
  function render(){
    const originMs=Math.round(distance*2/200+25),edgeMs=15;
    const blended=Math.round(edgeMs*hitRatio/100+originMs*(100-hitRatio)/100);
    const max=Math.max(originMs,blended,1);
    $('#cdn-origin-s').textContent=fmt(distance)+' km away';
    $('#cdn-bars').innerHTML=`
      <div class="bar-row"><span class="bar-lab">No CDN</span><div class="bar-track"><div class="bar-fill bad" style="width:${originMs/max*100}%"></div></div><span class="bar-val">${originMs} ms</span></div>
      <div class="bar-row"><span class="bar-lab">With CDN</span><div class="bar-track"><div class="bar-fill good" style="width:${blended/max*100}%"></div></div><span class="bar-val">${blended} ms</span></div>`;
    $('#cdn-stats').innerHTML=stats([[originMs+' ms','origin RTT'],[edgeMs+' ms','edge hit'],
      [Math.round((1-blended/originMs)*100)+'%','latency saved'],[(100-hitRatio)+'%','requests reach origin']]);
    api.say(`At ${fmt(distance)} km, physics alone costs ~${Math.round(distance*2/200)} ms round trip. With a ${hitRatio}% hit ratio, average latency drops from <b>${originMs} ms to ${blended} ms</b>, and origin traffic falls by ${hitRatio}%.`);
  }
  $('#cdn-dist').oninput=e=>{distance=+e.target.value;e.target.nextElementSibling.textContent=fmt(distance)+' km';render()};
  $('#cdn-hit').oninput=e=>{hitRatio=+e.target.value;e.target.nextElementSibling.textContent=hitRatio+'%';render()};
  render();
});

/* ---------- init / routing ---------- */
function init(){
  const groups=[...new Set(MODULES.map(m=>m.group))];
  let currentGroup=groups[0],current=null;
  const gEl=$('#groups'),tEl=$('#tabs');
  function renderGroups(){
    gEl.innerHTML=groups.map(g=>`<button class="chip ${g===currentGroup?'active':''}" data-group="${g}">${g}</button>`).join('');
    gEl.querySelectorAll('[data-group]').forEach(b=>b.onclick=()=>{currentGroup=b.dataset.group;renderGroups();renderTabs();
      const first=MODULES.find(m=>m.group===currentGroup);if(first)open(first)});
  }
  function renderTabs(){
    const mods=MODULES.filter(m=>m.group===currentGroup);
    tEl.innerHTML=mods.map(m=>`<button class="chip ${current&&m.id===current.id?'active':''}" data-id="${m.id}">${m.title}</button>`).join('');
    tEl.querySelectorAll('[data-id]').forEach(b=>b.onclick=()=>open(MODULES.find(m=>m.id===b.dataset.id)));
  }
  function open(mod){
    clearTimers();current=mod;currentGroup=mod.group;
    renderGroups();renderTabs();
    $('#st-title').textContent=mod.title;$('#st-tag').textContent=mod.tag;
    $('#st-body').innerHTML=mod.statement;
    $('#statement').open=window.innerWidth>=700;
    api.resetLog();
    const stage=$('#stage');stage.innerHTML='';
    mod.mount(stage);
    if(location.hash!=='#'+mod.id)history.replaceState(null,'','#'+mod.id);
  }
  const fromHash=MODULES.find(m=>m.id===location.hash.slice(1));
  open(fromHash||MODULES[0]);
}
if(typeof document!=='undefined')document.addEventListener('DOMContentLoaded',init);
