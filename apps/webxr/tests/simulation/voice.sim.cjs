// Spoken control against the real Trail API. Only the paid provider is replaced, by a local WebRTC peer.
const fs=require('node:fs'),path=require('node:path');
const {scenario,assert}=require('./headset.cjs');

scenario({},async(s,check)=>{
  let sessions=0,refuse=false;const steps=[];
  await s.run(()=>{
    window.model={
      answer:async sdp=>{
        const peer=model.peer=new RTCPeerConnection();model.sent=[];
        peer.ondatachannel=({channel})=>{model.channel=channel;channel.onmessage=m=>model.sent.push(JSON.parse(m.data));const start=()=>model.emit({type:'session.started',session:{id:'simulated'}});channel.readyState==='open'?start():channel.onopen=start;};
        await peer.setRemoteDescription({type:'offer',sdp});await peer.setLocalDescription(await peer.createAnswer());
        while(peer.iceGatheringState!=='complete')await sim.sleep(20);return peer.localDescription.sdp;
      },
      emit:event=>model.channel.send(JSON.stringify({event_id:crypto.randomUUID(),...event})),
      call:(id,action)=>{model.emit({type:'session.delegation.created',delegation:{id}});model.emit({type:'response.event',delegation_id:id,event:{type:'response.output_item.done',item:{type:'function_call',name:'trail_action',call_id:id,arguments:JSON.stringify({action})}}});},
    };
  });
  await s.context.route('**/api/live/sessions**',async route=>{
    const request=route.request(),url=request.url();
    if(url.endsWith('/step'))steps.push(request.postDataJSON());
    if(/\/(step|greeting)$/.test(url)||request.method()==='DELETE')return route.fulfill({status:204});
    sessions++;if(refuse)return route.fulfill({status:503,json:{error:'live_unavailable',message:'Busy'}});
    const sdp=await s.run(sdp=>model.answer(sdp),request.postDataJSON().sdp);
    await route.fulfill({status:201,json:{schemaVersion:1,sessionId:`simulated-${sessions}`,sdp,liveModel:'simulated'}});
  });
  const say=async(text,wait=900)=>{await s.run(delta=>model.emit({type:'session.input_transcript.delta',delta}),text);await s.sleep(wait);};
  const index=()=>s.run(()=>trail.guide.player.index),paused=()=>s.run(()=>trail.guide.gatePaused),live=()=>s.run(()=>trail.voice.active);
  const enable=async()=>{await s.press('voice-open');await s.until('voice');await s.press('voice-enable');};
  await s.importTutorial();await s.enter();await s.open();await s.follow();
  await check('unpaired: explains, and opens no session',async()=>{await enable();await s.sleep(1500);assert.equal(await live(),false);assert.equal(sessions,0);assert.match(await s.run(()=>trail.voice.message),/Pair this browser/);await s.press('voice-back');await s.until('learn');});
  await check('pairs with the server code, starts on Enable and returns to the task',async()=>{
    const {code}=JSON.parse(fs.readFileSync(path.join(process.env.SIM_DATA_DIR,'pairing.json')));
    assert.equal((await s.run(code=>trail.coach.pair(code),code)).ok,true);assert.equal(sessions,0);await enable();await s.until('learn');assert.equal(await live(),true);assert.equal(sessions,1);
  });
  await check('a question about the next step moves nothing',async()=>{await say('What is the next step?');assert.equal(await index(),0);});
  await check('"next step" moves once, even when the model repeats it, and tells the coach',async()=>{
    await say('Okay, next step please.');assert.equal(await index(),1);await s.run(()=>model.call('echo','next'));await s.sleep(500);
    assert.equal(await index(),1);assert.equal(await s.mode(),'learn');assert.equal(steps.at(-1).currentStepId,await s.run(()=>trail.guide.player.step.id));
  });
  await check('"go back", "pause" and "resume" act on the guide',async()=>{await say('go back');assert.equal(await index(),0);await say('pause');assert.equal(await paused(),true);await say('resume');assert.equal(await paused(),false);});
  await check('the model cannot complete, confirm, delete or save',async()=>{
    await s.sleep(4500);await s.run(()=>['confirm','complete','delete-tutorial','save'].forEach(action=>model.call(action,action)));await s.sleep(600);
    assert.equal(await index(),0);assert.equal(await s.mode(),'learn');
    assert.deepEqual(await s.run(()=>model.sent.filter(m=>m.type==='response.item.create').slice(-4).map(m=>JSON.parse(m.item.output).ok)),[false,false,false,false]);
  });
  await check('a dropped session stays off and guidance continues',async()=>{
    const before=sessions;await s.run(()=>model.peer.close());await s.page.waitForFunction(()=>!trail.voice.active,null,{timeout:15000});await s.sleep(2000);
    assert.equal(sessions,before);const time=()=>s.run(()=>trail.guide.player.time),t=await time();await s.sleep(500);assert.notEqual(await time(),t);
  });
  await check('taking the headset off releases the microphone for good',async()=>{await enable();await s.until('learn');await s.headset('hidden');await s.sleep(500);assert.equal(await live(),false);await s.headset('visible');await s.sleep(1500);assert.equal(await live(),false);});
  await check('a refused session is tried once',async()=>{refuse=true;const before=sessions;await enable();await s.sleep(2500);assert.equal(await live(),false);assert.equal(sessions,before+1);await s.press('voice-back');await s.until('learn');});
  await check('another tutorial still works after voice was refused',async()=>{
    await s.press('home','left');await s.until('home');await s.exit();await s.importTutorial({title:'Second lesson',instruction:'Second lesson step'});await s.enter();await s.open('Synthetic lesson');await s.follow();
    await enable();await s.sleep(2500);await s.press('voice-back');await s.until('learn');await s.press('home','left');await s.until('home');await s.open('Second lesson');await s.follow();
    assert.match(await s.run(()=>trail.guide.note),/Second lesson step 1/);await s.press('watch-next');await s.sleep(300);assert.equal(await index(),1);
  });
  refuse=false;
  await check('a whole recording can be controlled by voice',async()=>{
    await s.press('home','left');await s.until('home');await s.create();await enable();await s.until('author');await say('start recording',0);await s.until('capture');await s.move({right:[.08,1,-.55]},1300);
    await say('save it now',0);await s.until('step-ready');assert.equal((await s.saved()).steps.length,1);await say('finish tutorial',0);await s.until('saved');assert((await s.saved()).completion);
  });
});
