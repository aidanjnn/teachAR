// Expert records by hand; a learner elsewhere follows it. Nothing but real movement may complete a guided step.
const {scenario,assert,A,REST}=require('./headset.cjs');
const FIRST={left:[-.05,1,-.42],right:[.10,1,-.55]},SECOND={left:[-.25,1,-.55],right:[.30,1.12,-.40]};
const AWAY={left:[-.6,1.4,-.2],right:[.6,1.4,-.2]};
// The learner's table: moved, lower, wider and turned 25 degrees.
const turn=25*Math.PI/180,A2=[-.1,.9,-.4],B2=[A2[0]+.5*Math.cos(turn),.9,A2[2]-.5*Math.sin(turn)];
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i])),delta=(a,b)=>b.map((v,i)=>v-a[i]);

scenario({},async(s,check)=>{
  await s.enter();
  await check('placement matches the touched table points',async()=>{
    await s.create();const w=await s.run(()=>({origin:trail.guide.workspace.origin,span:trail.guide.workspace.span}));
    // IWER's local space starts at 1.6 m.
    assert(distance(w.origin,[A[0],A[1]-1.6,A[2]])<.005,`origin ${w.origin}`);assert(Math.abs(w.span-.4)<.005,`span ${w.span}`);
  });
  await check('holding saves a step and returning to rest starts the next, hands-free',async()=>{
    await s.press('primary');await s.demonstrate(FIRST);await s.move(REST,900);await s.demonstrate(SECOND);
    assert.equal((await s.saved()).steps.length,2);
  });
  await check('finishing is durable, with narration on each step',async()=>{
    await s.press('finish-tutorial');await s.until('saved',30000);const t=await s.saved();
    assert.equal(t.completion.revision,t.revision);
    for(const step of t.steps){assert(step.narration,step.narration_issue);assert(Math.abs(step.narration.duration_ms-step.duration_ms)<150);}
  });
  await check('recorded motion equals the real motion in metres',async()=>{
    const palms=await s.run(async()=>{const {palm}=await import('/tutorial-assist.mjs');return (await trail.store.loadTutorial()).steps.map(({frames})=>['left','right'].map(side=>[palm(frames[0][side]),palm(frames.at(-1)[side])]));});
    [FIRST,SECOND].forEach((target,step)=>['left','right'].forEach((side,i)=>{
      const error=distance(delta(...palms[step][i]),delta(REST[side],target[side]));assert(error<.015,`step ${step+1} ${side}: ${error*1000} mm`);
    }));
  });
  await s.exit();await s.reload();await s.enter();
  await check('after a reload the learner places it at another position and heading',async()=>{
    await s.open();await s.follow(A2,B2);const w=await s.run(()=>({origin:trail.guide.workspace.origin,x:trail.guide.workspace.x}));
    assert(distance(w.origin,[A2[0],A2[1]-1.6,A2[2]])<.005,`origin ${w.origin}`);assert(distance(w.x,[Math.cos(turn),0,-Math.sin(turn)])<.02,`heading ${w.x}`);
  });
  const recording=JSON.stringify(await s.saved());

  // Hand positions that put the learner's palms on a recorded frame.
  const aim=frame=>s.run(async frame=>{
    const g=trail.guide,{palm}=await import('/tutorial-assist.mjs'),{toWorld}=await import('/motion-core.mjs'),frames=g.player.step.frames;
    const target=frame==='gate'?g.followEngine.target:frames.at(frame==='first'?0:-1);
    return Object.fromEntries(['left','right'].map(side=>{const to=toWorld(palm(target[side]),g.workspace),from=toWorld(palm(g.currentHands[side]),g.workspace);return [side,sim.hands[side].p.map((v,i)=>v+to[i]-from[i])];}));
  },frame);
  await check('the demonstrated movement keeps its size and turns with the table',async()=>{
    const first=await aim('first'),last=await aim('last');
    for(const side of ['left','right']){
      const [x,y,z]=delta(REST[side],FIRST[side]),expected=[x*Math.cos(turn)+z*Math.sin(turn),y,z*Math.cos(turn)-x*Math.sin(turn)],actual=delta(first[side],last[side]);
      assert(distance(actual,expected)<.02,`${side}: ${actual}, expected ${expected}`);
    }
  });
  await check('Repeat & practise loops with sound and never completes by itself',async()=>{
    const r=await s.run(async()=>{const g=trail.guide,end=performance.now()+12000;let loops=0,last=0,audio=false,ghosts=false;
      while(performance.now()<end){const t=g.player.time;if(t<last-500)loops++;last=t;audio||=!!g.audioPlayer?.node;ghosts||=g.ghost.visible&&g.leftGhost.ghost.visible;await sim.sleep(30);}
      return {loops,audio,ghosts,index:g.player.index,mode:g.mode,confirmed:g.player.confirmations.length};});
    assert(r.loops>=2,JSON.stringify(r));assert.deepEqual({...r,loops:0},{loops:0,audio:true,ghosts:true,index:0,mode:'learn',confirmed:0});
  });
  await check('hands near the path match it; hands away do not',async()=>{
    const match=()=>s.run(()=>trail.guide.loopMatch?.state);
    await s.move(await aim('last'),500);await s.sleep(300);assert.equal(await match(),'inside');
    await s.place(AWAY);await s.sleep(300);assert.equal(await match(),'outside');
  });
  await check('Next to the end is practice, not a completed movement',async()=>{
    await s.press('watch-next');await s.press('watch-next');await s.until('finished');
    assert.match((await s.view()).text,/Check your physical result/);
    assert.equal(await s.run(()=>trail.guide.events.filter(e=>e.event==='movement_step_completed').length),0);
  });

  const ready=()=>s.page.waitForFunction(()=>trail.guide.practice?.phase==='ready',null,{timeout:20000});
  const progress=()=>s.run(()=>{const g=trail.guide;return {index:g.player.index,gate:g.followEngine.index,started:g.followEngine.started,done:g.followEngine.done};});
  const unfinished=async()=>{const p=await progress();assert(!p.done&&p.index===0,JSON.stringify(p));return p;};
  await s.press('home');await s.until('home');await s.open();await s.press('toggle-practice');await s.follow(A2,B2);await ready();
  await check('Guided: hands away from the start never start it',async()=>{await s.place(AWAY);await s.sleep(2500);assert.equal((await unfinished()).started,false);});
  await check('Guided: holding still at the start never completes it',async()=>{await s.move(await aim('first'),700);await s.sleep(5000);assert.equal((await unfinished()).started,true);});
  await check('Guided: one hand alone never completes a two-hand step',async()=>{await s.move({right:(await aim('last')).right},1500);await s.sleep(2000);await unfinished();});
  await check('Guided: losing tracking holds progress and reappearing elsewhere is not movement',async()=>{
    const before=await progress(),end=await aim('last');await s.show({left:false,right:false});await s.sleep(800);assert.match((await s.view()).title,/Show your hands/);
    await s.place(end);await s.show({left:true,right:true});await s.sleep(1500);assert.equal((await unfinished()).gate,before.gate);
  });
  const perform=async index=>{
    await ready();await s.move(await aim('first'),700);await s.sleep(900);
    for(let i=0;i<12;i++){const p=await progress().catch(()=>null);if(!p||p.done||p.index!==index)break;await s.move(await aim('gate'),700);await s.sleep(900);}
  };
  await check('Guided: performing the movement advances hands-free',async()=>{await s.press('restart-follow');await perform(0);await s.page.waitForFunction(()=>trail.guide.player.index===1,null,{timeout:8000});});
  await check('Guided: the end is movement-only, with the physical result unverified',async()=>{
    await s.run(()=>{window.player=trail.guide.player;});await perform(1);await s.until('finished');const v=await s.view();
    assert.equal(v.title,'Movements finished');assert.match(v.text,/not been verified/);
    const r=await s.run(()=>({confirmed:player.confirmations.length,results:trail.guide.events.filter(e=>e.event==='movement_step_completed').map(e=>e.physical_result)}));
    assert.deepEqual(r,{confirmed:0,results:['unverified','unverified']});
  });
  await check('following never alters the recording',async()=>assert.equal(JSON.stringify(await s.saved()),recording));
});
