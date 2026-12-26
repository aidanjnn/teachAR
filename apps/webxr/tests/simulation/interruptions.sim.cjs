// Headset removal, tracking resets, lost hands and a killed session while recording.
const {scenario,assert,REST}=require('./headset.cjs');
const OUT={right:[.12,1,-.5]};

scenario({media:false},async(s,check)=>{
  await s.enter();await s.create();
  const state=()=>s.run(()=>({mode:trail.guide.mode,frames:trail.guide.frames.length}));
  const steps=async()=>(await s.saved()).steps.length;
  await check('no hands when the countdown ends: nothing is recorded',async()=>{
    await s.press('primary');await s.show({left:false,right:false});await s.sleep(3500);const v=await s.view();
    assert.equal(v.mode,'author');assert.match(v.problem,/No hands tracked/);await s.show({left:true,right:true});
  });
  await check('headset removed mid-take: pauses and records nothing',async()=>{
    await s.press('primary');await s.until('capture');await s.move(OUT,900);await s.headset('hidden');await s.sleep(300);const before=await state();
    await s.move({right:[.4,1.3,-.2]},500);await s.sleep(800);await s.headset('visible');await s.sleep(400);
    assert.equal(before.mode,'capture-paused');assert.deepEqual(await state(),before);
  });
  await check('resume waits for the hands to return',async()=>{
    await s.press('replay','left');const v=await s.view();assert.equal(v.mode,'capture-paused');assert.match(v.problem,/Return tracked hands/);
    await s.move(OUT,500);await s.press('replay','left');await s.until('capture',2000);
  });
  await check('Home mid-take asks first; keeping it loses nothing',async()=>{
    const before=await state();await s.press('home','left');await s.until('confirm-home');await s.press('keep-take','left');await s.until('capture-paused');
    assert((await state()).frames>=before.frames);
  });
  await check('Save & Home stores the take',async()=>{await s.press('home','left');await s.until('confirm-home');await s.press('home-save','left');await s.until('home');assert.equal(await steps(),1);});
  await check('a new tutorial starts clean',async()=>{await s.create();await s.press('primary');await s.demonstrate({right:[.05,1,-.5]},900);assert.equal(await steps(),1);});
  await check('recenter mid-take: pauses, needs a new placement, saved step safe',async()=>{
    await s.move(REST,600);await s.until('capture');await s.move(OUT,900);await s.run(()=>sim.device.recenter());await s.sleep(500);const v=await s.view();
    assert.equal(v.mode,'capture-paused');assert.match(v.problem,/Tracking space changed/);await s.press('replay','left');assert.equal(await s.mode(),'capture-paused');
    await s.press('home','left');await s.until('confirm-home');await s.press('home-discard','left');await s.until('home');assert.equal(await steps(),1);
  });
  await check('session killed mid-take: saved step survives and AR can be entered again',async()=>{
    await s.create();await s.press('primary');await s.demonstrate({right:[.05,1,-.5]},900);await s.move(REST,600);await s.until('capture');
    await s.run(()=>trail.session.end());await s.page.waitForFunction(()=>!trail.session);assert.equal(await steps(),1);await s.enter();
  });
  await check('a hand lost mid-take is recorded as missing and blocks finishing',async()=>{
    await s.create();await s.press('primary');await s.until('capture');await s.move(OUT,900);await s.show({left:false});await s.sleep(500);await s.show({left:true});await s.sleep(300);
    await s.demonstrate({right:[.02,1,-.5]},700);const [step]=(await s.saved()).steps;
    assert(step.frames.filter(f=>!f.left||f.left.some(joint=>!joint)).length>5);assert.equal(step.acceptance,null);
    await s.press('finish-tutorial');await s.sleep(600);assert(!(await s.saved()).completion);
  });
});
