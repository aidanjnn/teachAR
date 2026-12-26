import test from 'node:test';import assert from 'node:assert/strict';import {LiveVoiceControls} from '../public/live-voice.mjs';

test('exact spoken controls act from the transcript at once, both dedup directions hold, and questions are left to the model',async()=>{
 let handlers=null,onAction=null;const shown=[];
 const runtime={sessionState:async()=>({status:'no-pairing'}),createCoach:options=>{onAction=options.onAction;return {connect:async()=>'listening',onState(){},onTranscript(h){handlers=h;},onAnswer(){},onLiveError(){},dispose(){}};}};
 const steps=[{id:'s1',title:'First',instruction:'Move forward'},{id:'s2',title:'Second',instruction:'Move back'},{id:'s3',title:'Third',instruction:'Hold'}];
 const guide={activeSession:true,mode:'learn',epoch:1,takeGeneration:1,gatePaused:false,tutorial:{id:'t',revision:2,completion:{revision:2},title:'Real tutorial',steps},player:{index:0,step:steps[0],confirm(){assert.fail('voice must never confirm a step');}},audioPlayer:{stop(){}},coach:{onAttempt(){}},log(){},notify(){},showStep(){this.player.step=steps[this.player.index];shown.push(this.player.index);}};
 const voice=new LiveVoiceControls(guide,{runtime,visible:()=>true});
 try{
  await voice.start();assert.ok(handlers,'the live voice subscribes to transcripts');
  const say=text=>handlers({role:'learner',delta:text,stepRevision:0,stale:false});
  const coachSays=text=>handlers({role:'coach',delta:text,stepRevision:0,stale:false});
  // A question containing a command word does nothing, and neither does its fragmented tail.
  say(' Is the next step harder');say(' than this one?');
  await new Promise(r=>setTimeout(r,20));
  assert.equal(guide.player.index,0);
  // The exact command applies as soon as the sentence ends, without any model or tool call.
  say(' Next step.');
  assert.equal(guide.player.index,1);assert.deepEqual(shown,[1]);
  // The same phrase again at once is transcript stutter, not a second request.
  say(' Next step.');
  assert.equal(guide.player.index,1);
  // The model heard it too and delegates the same action: confirmed with the same message, not applied again, even though the view changed.
  const echo=await onAction('next','stale-context');
  assert.equal(echo.ok,true);assert.equal(guide.player.index,1);
  // A tool call for a different action still needs a current context.
  assert.equal((await onAction('previous','stale-context')).ok,false);
  // The other direction: the tool acts first, then the lagging transcript of the same request arrives.
  voice.recent=null;
  const applied=await onAction('previous',guide.mode&&[guide.takeGeneration,guide.tutorial.id,guide.tutorial.revision,guide.mode,guide.player.index,guide.epoch,guide.gatePaused].join('|'));
  assert.equal(applied.ok,true);assert.equal(guide.player.index,0);
  say(' Go back.');
  assert.equal(guide.player.index,0,'the lagging transcript did not apply the tool action twice');
  // A different utterance ends the echo window, so a genuine new request applies.
  say(' Okay.');await new Promise(r=>setTimeout(r,20));
  say(' Next step.');
  assert.equal(guide.player.index,1);
  // A command the coach interrupts before the quiet timer is judged on the speaker change, not dropped.
  say(' Go back');coachSays('Sure');
  assert.equal(guide.player.index,0);
  // A guide failure inside the local path is caught and reported, never thrown into the transcript event.
  guide.showStep=()=>{throw Error('renderer gone');};voice.recent=null;
  say(' Next step.');
  assert.match(voice.message,/Could not apply next/);
 }finally{voice.stop();}
});

test('one live voice adapts Home to the selected tutorial, without publishing a phantom local step',async()=>{
 const contexts=[];let disposed=0;
 const runtime={sessionState:async()=>({status:'no-pairing'}),createCoach:options=>{contexts.push(options);return {connect:async()=> 'listening',onState(){},onTranscript(){},onAnswer(){},onLiveError(){},dispose(){disposed++;}};}};
 const guide={mode:'home',epoch:1,tutorial:{id:'t',revision:2,completion:{revision:2},title:'Real tutorial',steps:[{id:'s1',title:'First',instruction:'Move forward'}]},notify(){}};
 const voice=new LiveVoiceControls(guide,{runtime,visible:()=>true});
 try{await voice.start();assert.equal(voice.authoring,true);assert.equal(contexts.length,1);assert.equal(guide.tutorial.steps.length,1);
  guide.mode='learn';await voice.observe();assert.equal(voice.authoring,false);assert.equal(contexts[1].context.steps[0].instruction,'Move forward');assert.equal(contexts[1].continuous,true);
  await voice.observe();assert.equal(contexts.length,2);voice.stop();guide.tutorial.revision++;await voice.observe();assert.equal(contexts.length,2);assert.ok(disposed>=2);
 }finally{voice.stop();}
});

test('a failed or dropped start stays off: later navigation never reopens the microphone or replaces the error',async t=>{
 let status='unavailable',mics=0,states=null;
 const runtime={sessionState:async()=>({status,message:'Server down'}),createCoach:options=>({connect:async()=>{await options.getUserMedia({});return 'listening';},onState(h){states=h;},onTranscript(){},onAnswer(){},onLiveError(){},dispose(){}})};
 const guide={mode:'home',epoch:1,tutorial:{id:'t',revision:2,completion:{revision:2},title:'Real tutorial',steps:[{id:'s1',title:'First',instruction:'Move forward'}]},notify(){}};
 const voice=new LiveVoiceControls(guide,{runtime,getUserMedia:async()=>{mics++;return {getTracks:()=>[]};}});
 try{
  t.mock.timers.enable({apis:['setTimeout']});
  await voice.start();assert.equal(voice.active,false);assert.match(voice.message,/Server down/);
  status='no-pairing';guide.mode='learn';await voice.observe();assert.equal(mics,0,'navigation is not a request to listen');
  t.mock.timers.tick(600000);assert.match(voice.message,/Server down/);
  await voice.start();assert.equal(mics,1);assert.equal(voice.active,true);
  states({mode:'text'});assert.equal(voice.active,false);guide.mode='home';await voice.observe();assert.equal(mics,1,'a dropped session waits for Enable');
 }finally{voice.stop();}
});

for(const [name,resume] of [['fails',()=>Promise.reject(Error('no audio device'))],['never starts',()=>new Promise(()=>{})]])test(`a level meter that ${name} neither blocks voice nor strands the microphone`,async t=>{
 let stopped=0;const saved=globalThis.AudioContext;
 globalThis.AudioContext=class{resume(){return resume();}createAnalyser(){return {getFloatTimeDomainData(){}};}createMediaStreamSource(){return {connect(){}};}async close(){}};
 t.after(()=>{globalThis.AudioContext=saved;});
 const runtime={sessionState:async()=>({status:'no-pairing'}),createCoach:options=>{let stream;return {connect:async()=>{stream=await options.getUserMedia({});return 'listening';},onState(){},onTranscript(){},onAnswer(){},onLiveError(){},dispose(){stream?.getTracks().forEach(track=>track.stop());}};}};
 const voice=new LiveVoiceControls({mode:'home',epoch:1,tutorial:{id:'t',revision:1,steps:[]},notify(){}},{runtime,getUserMedia:async()=>({getTracks:()=>[{stop(){stopped++;}}]})});
 void voice.start();await new Promise(r=>setImmediate(r));
 const active=voice.state;voice.stop();
 assert.equal(active,'listening');assert.equal(stopped,1);
});

test('pairing while a start is pending is not a dropped session, and a silent server close says so',async()=>{
 let release=null,created=0,states=null;const gate=new Promise(r=>{release=r;});
 const runtime={pairBrowser:async()=>({status:'paired',role:'learner'}),sessionState:async()=>{await gate;return {status:'no-pairing'};},createCoach:()=>{created++;return {connect:async()=>'listening',onState(h){states=h;},onTranscript(){},onAnswer(){},onLiveError(){},dispose(){}};}};
 const steps=[{id:'s1',title:'First',instruction:'Move forward'}],guide={mode:'learn',epoch:1,tutorial:{id:'a',revision:1,completion:{revision:1},title:'A',steps},notify(){}};
 const voice=new LiveVoiceControls(guide,{runtime});
 try{
  const starting=voice.start();await voice.coach.pair('12345678');assert.equal(voice.active,true,'still starting');release();await starting;
  guide.tutorial={...guide.tutorial,id:'b'};await voice.observe();assert.equal(created,2,'voice follows the newly opened tutorial');
  states({mode:'text'});assert.equal(voice.active,false);assert.match(voice.message,/disconnected/);
 }finally{voice.stop();}
});
