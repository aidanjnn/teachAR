import test from 'node:test';
import assert from 'node:assert/strict';
import {coachContextFor,createTutorCoach,GUIDE_MAP_KEY} from '../public/tutorial-coach.mjs';

const tutorial=(revision=3)=>({id:'tut_1',revision,title:'Record player',setup:'Sleeve on the left. '.repeat(40),steps:[
  {id:'s1',title:'',instruction:'Slide the record out of the sleeve by its edges.'},
  {id:'s2',title:'Place it on the platter',instruction:''},
]});
const memoryStorage=()=>{const m=new Map();return {getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};

let lastApi=null;
const coachApi=()=>lastApi;
function fakeRuntime({session={status:'paired',role:'author',sessionId:'sess'},publish={status:200,body:{id:'11111111-1111-4111-8111-111111111111',revision:1}},connectMode='text'}={}){
  const calls={createCoach:[],setStep:[],setAttempt:[],dispose:0,ask:0,askText:[],fetch:[]};
  const fetchImpl=async(url,init={})=>{
    calls.fetch.push({url,init});
    if(url==='/api/coach-guides')return {ok:publish.status<400,status:publish.status,json:async()=>publish.body};
    if(/^\/api\/coach-guides\/[^/]+\/query$/.test(url))return {ok:true,status:200,json:async()=>({id:publish.body.id,revision:publish.body.revision})};
    throw Error('unexpected fetch '+url);
  };
  const runtime={
    sessionState:async()=>session,
    pairBrowser:async code=>code==='12345678'?{ok:true,role:'author'}:{ok:false,message:'Code not accepted.'},
    createCoach:options=>{
      calls.createCoach.push(options);
      const handlers={state:new Set(),transcript:new Set(),answer:new Set(),error:new Set()};
      return lastApi={
        context:options.context,state:{mode:'idle'},
        connect:async()=>{handlers.state.forEach(h=>h({mode:connectMode}));return connectMode;},
        ask:()=>{calls.ask++;},
        askText:async q=>{calls.askText.push(q);const answer={answer:'Answer for '+options.context.currentStepId,source:'text'};handlers.answer.forEach(h=>h(answer));return answer;},
        // The real coach throws for a step outside its own context.
        setStep:(id,rev)=>{if(!options.context.steps.some(s=>s.id===id))throw Error(`Unknown step ${id}`);calls.setStep.push([id,rev]);},
        setAttempt:id=>calls.setAttempt.push(id),
        dispose:()=>{calls.dispose++;},
        onState:h=>{handlers.state.add(h);return()=>handlers.state.delete(h);},
        onTranscript:h=>{handlers.transcript.add(h);return()=>handlers.transcript.delete(h);},
        onAnswer:h=>{handlers.answer.add(h);return()=>handlers.answer.delete(h);},
        onLiveError:h=>{handlers.error.add(h);return()=>handlers.error.delete(h);},
        _handlers:handlers,
      };
    },
  };
  return {runtime,fetchImpl,calls};
}

test('coach context fills titles and instructions the prototype leaves empty and bounds layout notes',()=>{
  const context=coachContextFor(tutorial(),{id:'guide-1',revision:4},{runId:'run',attemptId:'att',stepId:'s2',epoch:7});
  assert.equal(context.tutorialId,'guide-1');assert.equal(context.tutorialRevision,4);
  assert.equal(context.currentStepId,'s2');assert.equal(context.stepRevision,7);
  assert.equal(context.steps[0].title,'Slide the record out of the sleeve by its edges.'.slice(0,60));
  assert.equal(context.steps[1].instruction,'Follow the ghost hand for this step.');
  assert.ok(context.layoutNotes.length<=500);
  assert.equal(context.title,'Record player');
  assert.throws(()=>coachContextFor(tutorial(),{id:'g',revision:1},{runId:'run',attemptId:'att',stepId:'missing',epoch:0}),/current step/i);
});

test('start publishes a coach guide once per tutorial revision and grounds the coach on it',async()=>{
  const storage=memoryStorage();
  const {runtime,fetchImpl,calls}=fakeRuntime();
  const coach=createTutorCoach({runtime,fetchImpl,storage});
  const state=await coach.start(tutorial(),tutorial().steps[0],2);
  assert.equal(state.mode,'text');assert.equal(state.grounded,true);assert.equal(state.pairing,'paired');
  assert.equal(calls.fetch.filter(c=>c.url==='/api/coach-guides').length,1);
  const published=JSON.parse(calls.fetch[0].init.body);
  assert.equal(published.sourceId,'tut_1');assert.equal(published.steps.length,2);assert.equal(published.schemaVersion,1);
  assert.equal(calls.createCoach[0].context.tutorialId,'11111111-1111-4111-8111-111111111111');
  assert.equal(calls.createCoach[0].context.tutorialRevision,1);
  assert.deepEqual(JSON.parse(storage.getItem(GUIDE_MAP_KEY)),{tut_1:{revision:3,id:'11111111-1111-4111-8111-111111111111',guideRevision:1}});
  // Same revision again: no second publish.
  await coach.start(tutorial(),tutorial().steps[1],3);
  assert.equal(calls.fetch.filter(c=>c.url==='/api/coach-guides').length,1);
  assert.equal(calls.dispose,1,'restarting disposes the previous coach');
  // A new tutorial revision republishes.
  await coach.start(tutorial(4),tutorial(4).steps[0],4);
  assert.equal(calls.fetch.filter(c=>c.url==='/api/coach-guides').length,2);
});

test('step and attempt changes reach the coach with the tutor epoch, and stop disposes it',async()=>{
  const {runtime,fetchImpl,calls}=fakeRuntime();
  const coach=createTutorCoach({runtime,fetchImpl,storage:memoryStorage()});
  await coach.start(tutorial(),tutorial().steps[0],1);
  coach.onStep(tutorial().steps[1],5);
  assert.deepEqual(calls.setStep,[['s2',5]]);
  coach.onAttempt();coach.onAttempt();
  assert.equal(calls.setAttempt.length,2);assert.notEqual(calls.setAttempt[0],calls.setAttempt[1]);
  coach.ask();assert.equal(calls.ask,1);
  const captions=[];coach.onCaption(c=>captions.push(c));
  const answer=await coach.askText('what now');
  assert.equal(answer.answer,'Answer for s1');assert.equal(captions.at(-1).role,'coach');
  assert.equal(coach.tutorialId,'tut_1');assert.equal(coach.tutorialRevision,3);assert.equal(coach.mode,'text');
  coach.stop();assert.equal(calls.dispose,1);assert.equal(coach.active,false);assert.equal(coach.tutorialId,null);assert.equal(coach.mode,'idle');
  coach.onStep(tutorial().steps[0],6);assert.equal(calls.setStep.length,1,'no calls after stop');
});

test('a text coach left from another tutorial steps aside instead of breaking guidance',async()=>{
  const {runtime,fetchImpl,calls}=fakeRuntime();
  const coach=createTutorCoach({runtime,fetchImpl,storage:memoryStorage()});
  await coach.start(tutorial(),tutorial().steps[0],1);
  assert.equal(coach.mode,'text');
  coach.onStep({id:'other-tutorial-step'},2);
  assert.equal(coach.active,false);assert.equal(coach.tutorialId,null);assert.equal(calls.dispose,1);
});

test('step changes still reach a live coach after the learner has spoken',async()=>{
  const {runtime,fetchImpl,calls}=fakeRuntime({connectMode:'listening'});
  const coach=createTutorCoach({runtime,fetchImpl,storage:memoryStorage(),continuous:true});
  await coach.start(tutorial(),tutorial().steps[0],1);
  coachApi()._handlers.transcript.forEach(h=>h({role:'learner',delta:'next step.',stale:false}));
  coach.onStep(tutorial().steps[1],2);
  assert.deepEqual(calls.setStep,[['s2',2]]);assert.equal(coach.mode,'listening');
});

test('another tutorial does not cancel a session that is still connecting',async()=>{
  const {runtime,fetchImpl,calls}=fakeRuntime();let connect;
  const create=runtime.createCoach;runtime.createCoach=options=>Object.assign(create(options),{connect:()=>new Promise(resolve=>{connect=resolve;})});
  const coach=createTutorCoach({runtime,fetchImpl,storage:memoryStorage()});
  const starting=coach.start(tutorial(),tutorial().steps[0],1);while(!connect)await new Promise(r=>setTimeout(r));
  coach.onStep({id:'other-tutorial-step'},2);connect('listening');await starting;
  assert.equal(coach.mode,'listening');assert.equal(calls.dispose,0);
});

test('a session that fails to connect after the tutorial changed leaves no text coach for the old one',async()=>{
  const {runtime,fetchImpl,calls}=fakeRuntime();let connect;
  const create=runtime.createCoach;runtime.createCoach=options=>Object.assign(create(options),{connect:()=>new Promise(resolve=>{connect=resolve;})});
  const coach=createTutorCoach({runtime,fetchImpl,storage:memoryStorage()});
  const starting=coach.start(tutorial(),tutorial().steps[0],1);while(!connect)await new Promise(r=>setTimeout(r));
  coach.onStep({id:'other-tutorial-step'},2);connect('text');const result=await starting;
  assert.equal(result.mode,'idle');assert.equal(coach.active,false);assert.equal(calls.dispose,1);
});

test('an unpaired browser gets a reason instead of a coach, and pairing clears it',async()=>{
  const {runtime,fetchImpl,calls}=fakeRuntime({session:{status:'unpaired',message:'Pair first'}});
  const coach=createTutorCoach({runtime,fetchImpl,storage:memoryStorage()});
  const state=await coach.start(tutorial(),tutorial().steps[0],0);
  assert.equal(state.mode,'idle');assert.equal(state.reason,'unpaired');assert.equal(calls.createCoach.length,0);
  assert.equal((await coach.pair('00000000')).ok,false);
  const paired=await coach.pair('12345678');assert.equal(paired.ok,true);assert.equal(coach.state.pairing,'paired');
});

test('a server without pairing coaches from client steps, and a refused publish falls back to ungrounded text',async()=>{
  const open=fakeRuntime({session:{status:'no-pairing'}});
  const coachOpen=createTutorCoach({runtime:open.runtime,fetchImpl:open.fetchImpl,storage:memoryStorage()});
  const stateOpen=await coachOpen.start(tutorial(),tutorial().steps[0],0);
  assert.equal(stateOpen.grounded,false);assert.equal(stateOpen.reason,'no-pairing');
  assert.equal(open.calls.fetch.length,0,'no publish without pairing');
  assert.equal(open.calls.createCoach[0].context.tutorialId,'tut_1');
  const refused=fakeRuntime({session:{status:'paired',role:'learner',sessionId:'s'},publish:{status:403,body:{error:'forbidden'}}});
  const coachRefused=createTutorCoach({runtime:refused.runtime,fetchImpl:refused.fetchImpl,storage:memoryStorage()});
  const stateRefused=await coachRefused.start(tutorial(),tutorial().steps[0],0);
  assert.equal(stateRefused.grounded,false);assert.equal(stateRefused.reason,'publish_403');
  assert.equal(refused.calls.createCoach.length,1);
});

test('stop during a pending start cancels it: nothing is created or connected afterwards',async()=>{
  let releasePublish;const gate=new Promise(r=>{releasePublish=r;});
  const {runtime,calls}=fakeRuntime();
  const fetchImpl=async(url,init={})=>{calls.fetch.push({url,init});if(url==='/api/coach-guides'){await gate;return {ok:true,status:200,json:async()=>({id:'11111111-1111-4111-8111-111111111111',revision:1})};}throw Error('unexpected '+url);};
  const coach=createTutorCoach({runtime,fetchImpl,storage:memoryStorage()});
  const pending=coach.start(tutorial(),tutorial().steps[0],1);
  await Promise.resolve();await Promise.resolve();
  coach.stop();
  releasePublish();const state=await pending;
  assert.equal(calls.createCoach.length,0,'no runtime created after stop');
  assert.equal(coach.active,false);assert.equal(state.mode,'idle');assert.equal(coach.tutorialId,null);
});

test('a newer start supersedes a pending one and only the newer coach survives',async()=>{
  let releaseFirst;const first=new Promise(r=>{releaseFirst=r;});let publishes=0;
  const {runtime,calls}=fakeRuntime();
  const fetchImpl=async(url,init={})=>{calls.fetch.push({url,init});if(url==='/api/coach-guides'){publishes++;if(publishes===1)await first;return {ok:true,status:200,json:async()=>({id:'11111111-1111-4111-8111-111111111111',revision:publishes})};}throw Error('unexpected '+url);};
  const coach=createTutorCoach({runtime,fetchImpl,storage:memoryStorage()});
  const stale=coach.start(tutorial(),tutorial().steps[0],1);
  await Promise.resolve();await Promise.resolve();
  const fresh=coach.start(tutorial(4),tutorial(4).steps[1],2);
  releaseFirst();await stale;await fresh;
  assert.equal(calls.createCoach.length,1,'only the newer start created a coach');
  assert.equal(calls.createCoach[0].context.currentStepId,'s2');assert.equal(coach.tutorialRevision,4);
});

test('a mapping the server no longer knows is dropped and the guide republished; a server error is not a pairing problem',async()=>{
  const storage=memoryStorage();storage.setItem(GUIDE_MAP_KEY,JSON.stringify({tut_1:{revision:3,id:'dead-dead',guideRevision:1}}));
  const calls=[];let publishes=0;
  const fetchImpl=async(url,init={})=>{calls.push(url);
    if(url==='/api/coach-guides/dead-dead/query')return {ok:false,status:404,json:async()=>({error:'unknown_guide'})};
    if(url==='/api/coach-guides'){publishes++;return {ok:true,status:200,json:async()=>({id:'22222222-2222-4222-8222-222222222222',revision:1})};}
    throw Error('unexpected '+url);};
  const {runtime}=fakeRuntime();
  const coach=createTutorCoach({runtime,fetchImpl,storage});
  const state=await coach.start(tutorial(),tutorial().steps[0],0);
  assert.equal(publishes,1);assert.equal(state.grounded,true);
  assert.equal(JSON.parse(storage.getItem(GUIDE_MAP_KEY)).tut_1.id,'22222222-2222-4222-8222-222222222222');
  const down=fakeRuntime({session:{status:'unavailable',message:'The server answered 503.'}});
  const coachDown=createTutorCoach({runtime:down.runtime,fetchImpl:down.fetchImpl,storage:memoryStorage()});
  const stateDown=await coachDown.start(tutorial(),tutorial().steps[0],0);
  assert.equal(stateDown.reason,'server_unavailable');assert.notEqual(stateDown.pairing,'unpaired');assert.equal(down.calls.createCoach.length,0);
});

test('live transcript deltas grow one caption per coach turn, even with the learner\'s words interleaved',async()=>{
  const realNow=Date.now;let now=1_000_000;Date.now=()=>now;
  try{
    const {runtime,fetchImpl,calls}=fakeRuntime();
    const coach=createTutorCoach({runtime,fetchImpl,storage:memoryStorage()});
    await coach.start(tutorial(),tutorial().steps[0],0);
    const api=coachApi(calls);
    const say=(role,delta)=>api._handlers.transcript.forEach(h=>h({role,delta,stepRevision:0,stale:false}));
    say('learner','what now');
    say('coach','Lower');say('coach',' the');say('learner','uh huh');say('coach',' record');say('coach','.');
    assert.equal(coach.caption,'Lower the record.','a learner delta mid-turn does not split the coach caption');
    now+=3_000;
    say('coach','Next');
    assert.equal(coach.caption,'Next','a pause longer than the turn gap starts a fresh caption');
    // A question that arrives well after the coach's last words starts a fresh caption for the answer, even inside the gap.
    now+=1_000;say('learner','and then');now+=500;say('coach','Lift');
    assert.equal(coach.caption,'Lift','a new learner turn starts a fresh caption');
    api._handlers.state.forEach(h=>h({mode:'live',listenRequested:true}));
    assert.equal(coach.listenRequested,true,'a queued Ask is visible to the headset panel');
    assert.equal(coach.state.listenRequested,true);
  }finally{Date.now=realNow;}
});

test('a step change while the coach is still starting coaches the step on screen',async()=>{
  let release;const gate=new Promise(r=>{release=r;});
  const {runtime,fetchImpl,calls}=fakeRuntime();
  const coach=createTutorCoach({runtime,fetchImpl:async(url,init)=>{await gate;return fetchImpl(url,init);},storage:memoryStorage()});
  const pending=coach.start(tutorial(),tutorial().steps[0],1);
  coach.onStep(tutorial().steps[1],2);release();await pending;
  assert.equal(calls.createCoach[0].context.currentStepId,'s2');assert.equal(calls.createCoach[0].context.stepRevision,2);
});
