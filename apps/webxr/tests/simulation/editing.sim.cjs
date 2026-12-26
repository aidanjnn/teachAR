// Review, photo, trim, replacement, playback, panel dragging and deletion from inside the headset.
const {scenario,assert,REST}=require('./headset.cjs');

scenario({},async(s,check)=>{
  await s.importTutorial();await s.page.evaluate(()=>document.getElementById('camera-start').click());
  await s.page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);await s.enter();await s.open();
  await check('Settings and Voice lead back to the task',async()=>{
    await s.press('settings');await s.until('settings');await s.press('voice-open');await s.until('voice');await s.press('voice-back');await s.until('tutorial-detail');
  });
  await s.press('edit-current');await s.until('review-step');
  await check('a photo asked for before placement returns to the step, where it can be taken',async()=>{
    await s.press('review-options');await s.press('verify');await s.until('start');await s.mark();await s.press('placement-ready');await s.until('review-step');
    assert.equal(await s.run(()=>trail.guide.reviewIndex),0);await s.press('review-options');await s.press('verify');
    await s.page.waitForFunction(()=>trail.guide.tutorial.steps[0].reference,null,{timeout:8000});await s.until('review-step');
  });
  await check('trim shortens the saved step and asks for review again',async()=>{
    const before=(await s.saved()).steps[0].duration_ms;await s.press('review-options');await s.press('trim-open');await s.until('trim');
    await s.press('trim-end-less');await s.press('trim-apply');await s.until('review-step');await s.sleep(400);const t=await s.saved();
    assert(Math.abs(before-250-t.steps[0].duration_ms)<60);assert(!t.completion&&!t.steps[0].reviewed);
  });
  await check('Record replacement replaces the step instead of adding one',async()=>{
    const before=(await s.saved()).steps.map(step=>step.id);await s.press('review-options');await s.press('hand');await s.until('capture');
    await s.move({right:[.05,1.05,-.6]},1300);await s.press('primary','left');await s.until('review-step');await s.sleep(400);
    const after=(await s.saved()).steps.map(step=>step.id);assert.equal(after.length,2);assert.notEqual(after[0],before[0]);assert.equal(after[1],before[1]);
  });
  await check('reviewing every step finishes the tutorial again',async()=>{
    for(let i=0;i<4&&await s.mode()==='review-step';i++){await s.press('primary','left');await s.sleep(500);}
    await s.until('saved');assert((await s.saved()).completion);
  });
  const time=()=>s.run(()=>trail.guide.player.time);
  await check('Watch demonstration plays',async()=>{
    await s.follow();await s.press('learn-options');await s.until('learn-options');await s.press('watch-demo');await s.until('learn');
    const start=await time();await s.sleep(700);assert.notEqual(await time(),start);
  });
  await check('Pause freezes the ghost and Resume continues it',async()=>{
    await s.press('restart-follow');await s.sleep(300);await s.press('replay');const paused=await time();await s.sleep(700);assert.equal(await time(),paused);
    await s.press('replay');await s.sleep(500);assert.notEqual(await time(),paused);
  });
  await check('recenter while learning clears placement and progress',async()=>{
    await s.run(()=>sim.device.recenter());await s.until('tutorial-detail');assert.deepEqual(await s.run(()=>[!!trail.guide.workspace,!!trail.guide.player]),[false,false]);
  });
  await check('dragging the panel moves it without changing the task',async()=>{
    const r=await s.run(async()=>{
      const {spatial,panel,THREE}=trail,grip=spatial.handle.getWorldPosition(new THREE.Vector3()).applyMatrix4(sim.toGlobal()),from=panel.position.clone();
      sim.aim('right',grip);await sim.sleep(150);await sim.pinch('right',true);const held=!!spatial.drag;
      sim.aim('right',grip.clone().add(new THREE.Vector3(.2,.1,0)));await sim.sleep(200);await sim.pinch('right',false);
      return {held,moved:panel.position.distanceTo(from)>.1,released:!spatial.drag,mode:trail.guide.mode};
    });
    assert.deepEqual(r,{held:true,moved:true,released:true,mode:'tutorial-detail'});await s.place(REST);
  });
  await check('Delete asks first, then stays deleted after a reload',async()=>{
    await s.press('delete-tutorial');await s.until('confirm-delete');await s.press('delete-cancel');await s.until('tutorial-detail');
    await s.press('delete-tutorial');await s.press('delete-confirm');await s.until('library');await s.reload();
    assert.equal(await s.run(async()=>(await trail.store.listTutorials()).length),0);
  });
});
