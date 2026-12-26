// A full disk, a stale tab, and files that are lossless or hostile.
const {scenario,assert,origin}=require('./headset.cjs');

scenario({media:false,expected:/Quota exceeded/},async(s,check)=>{
  await s.importTutorial();
  await s.run(()=>{const store=IDBObjectStore.prototype,put=store.put;window.diskFull=false;store.put=function(...args){if(diskFull)throw new DOMException('Quota exceeded','QuotaExceededError');return put.apply(this,args);};});
  const disk=full=>s.run(full=>{diskFull=full;},full);
  const refused=async()=>{const v=await s.view();assert.equal(v.title,'Could not save locally');assert(v.buttons.includes('retry-save'));};
  await s.enter();await s.create();await s.press('primary');await s.until('capture');await disk(true);
  await check('full disk: never claims the step is saved',async()=>{await s.move({right:[.1,1,-.55]},1200);await s.sleep(2700);await refused();assert.equal(await s.run(()=>trail.guide.saveStatus),'failed');});
  await check('Retry saves it once there is space',async()=>{await disk(false);await s.press('retry-save','left');await s.page.waitForFunction(()=>trail.guide.saveStatus==='saved');assert.equal((await s.saved()).steps.length,await s.run(()=>trail.guide.tutorial.steps.length));});
  await check('Library waits for Retry while a draft exists only in memory',async()=>{
    await disk(true);await s.press('home','left');await s.sleep(300);if(await s.mode()==='confirm-home')await s.press('home-discard','left');await s.until('home');
    await s.press('create');await s.sleep(500);await s.press('home','left');await s.until('home');await disk(false);await s.press('library');await s.sleep(500);await refused();
    await s.press('retry-save');await s.sleep(400);await s.press('library');await s.until('library');
  });
  await check('finishing can be repeated after a failed save',async()=>{
    await s.press('home');await s.until('home');await s.create();await s.press('primary');await s.demonstrate({right:[.05,1,-.5]},900);await disk(true);await s.press('finish-tutorial');await s.sleep(800);
    await refused();await disk(false);await s.press('retry-save');await s.sleep(500);await s.press('finish-tutorial');await s.until('saved');assert((await s.saved()).completion);
  });
  await check('a stale second tab cannot overwrite newer work',async()=>{
    const other=await s.context.newPage();await other.goto(`${origin}/tutorial`);await other.waitForFunction(()=>window.trail&&!trail.guide.loading);
    await s.press('home');await s.until('home');await s.exit();await s.run(()=>trail.guide.renameTutorial('Newer'));
    assert.equal(await other.evaluate(async()=>{await trail.guide.renameTutorial('Stale');return trail.guide.saveStatus;}),'failed');assert.equal((await s.saved()).title,'Newer');await other.close();
  });
  await check('export and import are lossless',async()=>{
    const [download]=await Promise.all([s.page.waitForEvent('download'),s.run(()=>document.getElementById('download-tutorial').click())]);
    const text=await require('node:fs/promises').readFile(await download.path(),'utf8'),before=await s.saved();assert.deepEqual(JSON.parse(text).steps,before.steps);
    // Leave that tutorial first, so an import that does nothing cannot look like a lossless one.
    await s.importTutorial({title:'Another lesson'});await s.importText(text);
    await s.page.waitForFunction(id=>trail.guide.tutorial.id===id&&trail.guide.saveStatus==='saved',before.id,{timeout:8000});
    const restored=await s.saved();assert.equal(restored.title,before.title);assert.deepEqual(restored.steps,before.steps);
  });
  await check('corrupt and hostile files leave the current work alone',async()=>{
    const before=await s.saved(),frames=[{t:0,left:null,right:[{p:[1e9,null,0]}]}];
    for(const text of ['{','{"schema":"trail.tutorial.prototype.v3"}',JSON.stringify({...before,steps:[{...before.steps[0],frames}]})]){await s.importText(text);await s.sleep(400);}
    assert.deepEqual(await s.saved(),before);
  });
});
