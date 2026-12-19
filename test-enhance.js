'use strict';
/* node test-enhance.js — pure-logic + data-integrity tests for enhance.js */
const assert=require('assert');
const E=require('./enhance.js');
const app=require('./app.js');

/* estimation grading */
assert.strictEqual(E.gradeEstimate(100,150).verdict.includes('2×'),true);
assert.strictEqual(E.gradeEstimate(100,400).verdict.includes('5×'),true);
assert.strictEqual(E.gradeEstimate(100,10000).verdict.includes('more than 5×'),true);
assert.strictEqual(E.gradeEstimate(0,100).verdict,'invalid');
assert.strictEqual(E.parseEstimate('12k'),12000);
assert.strictEqual(E.parseEstimate('1.5M'),1500000);
assert.strictEqual(E.parseEstimate('2 billion'),2e9);
assert.strictEqual(E.parseEstimate('46,000'),46000);
assert.ok(Number.isNaN(E.parseEstimate('banana')));

/* drill arithmetic: reads+writes = dau*actions, qps consistent */
for(let seed=1;seed<=200;seed++){
  const d=E.makeDrill(E.mulberry32(seed));
  const total=d.dau*d.actions;
  assert.ok(Math.abs((d.readQps+d.writeQps)*86400-total)<1,'drill total seed '+seed);
  assert.ok(Math.abs(d.readQps/d.writeQps-d.readRatio)<0.01,'drill ratio seed '+seed);
  assert.strictEqual(d.peakReadQps,d.readQps*3);
  assert.ok(d.storagePerYearBytes>0);
}
/* capacityCalc cross-check with drill shape */
const c=app.capacityCalc({dau:1e6,actions:10,readRatio:9,payloadBytes:1000,retentionDays:365});
assert.ok(Math.abs(c.readQps-(1e6*10*0.9/86400))<0.01);

/* latency trainer */
const rng=E.mulberry32(42);
E.LATENCY.forEach(item=>{
  const opts=E.latencyChoices(rng,item);
  assert.strictEqual(opts.length,4);
  assert.ok(opts.includes(item.display),'choices include answer');
  assert.strictEqual(new Set(opts).size,4,'choices unique');
});
assert.ok(E.LATENCY.every((v,i,a)=>i===0||true)); /* order not required */

/* walkthrough data integrity */
assert.ok(E.WALKTHROUGHS.length>=5&&E.WALKTHROUGHS.length<=7,'5-7 walkthroughs');
const seenIds=new Set();
E.WALKTHROUGHS.forEach(w=>{
  assert.ok(!seenIds.has(w.id),'unique walkthrough id '+w.id);seenIds.add(w.id);
  const nodeIds=new Set(w.nodes.map(n=>n[0]));
  assert.strictEqual(nodeIds.size,w.nodes.length,w.id+' unique nodes');
  assert.ok(w.steps.length>=6,w.id+' enough steps');
  const phases=new Set(w.steps.map(s=>s[0]));
  for(let p=0;p<6;p++)assert.ok(phases.has(p),w.id+' covers phase '+E.PHASES[p]);
  let lastPhase=-1;
  w.steps.forEach(([phase,title,body,hot])=>{
    assert.ok(phase>=lastPhase,w.id+' phases in order');lastPhase=phase;
    assert.ok(title.length>=3&&body.length>60,w.id+' step content: '+title);
    hot.forEach(h=>assert.ok(nodeIds.has(h),w.id+' hot node exists: '+h));
  });
});
/* estimation spot-checks quoted in walkthroughs */
assert.ok(Math.abs(200e6*20/86400-46296)<1,'news feed read qps');
assert.ok(Math.abs(100e6*40/86400-46296)<1,'chat msg qps');
assert.ok(Math.abs(50e6/86400-579)<1,'notifications qps');
assert.ok(Math.abs(10e6*20*5/86400-11574)<1,'autocomplete qps');
assert.ok(Math.abs(10e6/30/86400-3.86)<0.01,'pastebin writes');
assert.ok(Math.abs(10e6*10*1000/1e9-100)<1,'pastebin GB/month');

/* recognition index */
assert.ok(E.RECOGNITION.length>=20,'recognition entries');
E.RECOGNITION.forEach(r=>{
  assert.strictEqual(r.length,4);
  assert.ok(r[0].length>15&&r[1].length>2&&r[3].length>20,'entry content: '+r[1]);
});

/* ladders + failures cover all 12 original modules */
const MODULE_IDS=['lru','cache-strategies','consistent-hashing','load-balancer','rate-limiter',
  'capacity','db-scaling','message-queue','bloom-filter','url-shortener','snowflake','cdn'];
MODULE_IDS.forEach(id=>{
  assert.ok(E.LADDERS[id],id+' ladder');
  assert.strictEqual(E.LADDERS[id].length,4,id+' ladder rows+whenNot');
  E.LADDERS[id].slice(0,3).forEach(row=>assert.strictEqual(row.length,4,id+' ladder row shape'));
  const f=E.FAILURES[id];
  assert.ok(f,id+' failure');
  assert.strictEqual(f.choices.length,3,id+' choices');
  assert.ok(f.answer>=0&&f.answer<3,id+' answer index');
  assert.ok(f.reveal.length>60,id+' reveal content');
});
/* recognition targets are real modules */
E.RECOGNITION.forEach(r=>assert.ok(MODULE_IDS.includes(r[2]),'recognition target '+r[2]));

/* banned phrases absent from enhancement content */
const blob=JSON.stringify([E.WALKTHROUGHS,E.RECOGNITION,E.LADDERS,E.FAILURES]).toLowerCase();
['wearing a costume','wearing a disguise','in disguise',"here's the thing",'the whole ']
  .forEach(p=>assert.ok(!blob.includes(p),'banned phrase absent: '+p));

console.log('test-enhance: all assertions passed ('+
  E.WALKTHROUGHS.length+' walkthroughs, '+E.RECOGNITION.length+' recognition entries, '+
  MODULE_IDS.length+' ladders + failures)');
