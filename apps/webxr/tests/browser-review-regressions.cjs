// Review findings exercised against real IndexedDB and synthetic hands only.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'@playwright/test');
const assert=require('node:assert/strict');
(async()=>{
  const browser=await chromium.launch({channel:process.env.TRAIL_BROWSER_CHANNEL||undefined,headless:true,args:['--enable-unsafe-swiftshader']});
  try{
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/api/**',async route=>{
      assert.equal(route.request().method(),'GET');
      await route.fulfill({contentType:'application/json',body:'{"automatic":{"enabled":false}}'});
    });
    await page.goto(`${process.env.TRAIL_TEST_ORIGIN||'http://127.0.0.1:4321'}/tutorial`);
    const result=await page.evaluate(async()=>{
      const THREE=await import('/vendor/three.module.js');
      const {TutorialGuide,tutorialButton}=await import('/tutorial-guide.mjs');
      const {TutorialPlayer,finishTutorial}=await import('/tutorial-core.mjs');
      const {syntheticTutorial}=await import('/tutorial-review.mjs');
      const {tutorialView}=await import('/tutorial-ui.mjs');
      const {loadTutorial,saveTutorial,draftVersion}=await import('/tutorial-store.mjs');
      const check=(condition,message)=>{if(!condition)throw Error(message);};
      const spoken=[];
      async function reviewing(){
        const g=new TutorialGuide({speak:message=>spoken.push(message),exit:()=>{}});
        await g.restore();g.attach(new THREE.Scene());g.begin('create');
        g.tutorial=syntheticTutorial();g.tutorial.steps=g.tutorial.steps.slice(0,1);
        g.tutorial.steps[0].guide_hands='both';g.start=[0,0,0];g.end=[.4,0,0];g.setWorkspace();
        g.mode='review-step';g.player=new TutorialPlayer(g.tutorial.steps);
        await g.persist();return g;
      }

      const g=await reviewing(),before=await loadTutorial();
      const transaction=IDBDatabase.prototype.transaction;
      try{
        IDBDatabase.prototype.transaction=function(stores,mode,...rest){
          if(mode==='readwrite')throw new DOMException('Synthetic quota exhaustion','QuotaExceededError');
          return transaction.call(this,stores,mode,...rest);
        };
        g.action('primary');await g.saveTask;
        check(g.mode==='review-step','Failed approval must keep the recording available for review');
        check(!g.tutorial.completion,'Failed write enabled Follow');
        const failed=tutorialView(g);
        check(failed.text.includes('Local save failed'),'Storage failure hidden from the headset');
        check(failed.buttons.some(b=>b.id==='retry-save'),'No headset retry control');
        const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=560;
        g.draw(canvas.getContext('2d'),performance.now(),'');
        const retry=g.uiButtons.find(b=>b.id==='retry-save');
        check(retry.y+retry.h<=canvas.height,'Retry control rendered outside the headset panel');
        check(tutorialButton((retry.x+5)/1080,1-(retry.y+5)/560,g.uiButtons)==='retry-save','Retry hit target differs from its visible control');
        window.saveFailurePreview=canvas.toDataURL();
        check(!spoken.some(s=>s.includes('Tutorial saved')),'Spoke save success before a durable write');
        check(JSON.stringify(await loadTutorial())===JSON.stringify(before),'Failed write changed the stored draft');
      }finally{IDBDatabase.prototype.transaction=transaction;}

      g.action('retry-save');await g.saveQueue;
      check(g.saveStatus==='saved'&&!g.tutorial.completion,'Retry should save the draft, without inventing completion');
      let release;g.saveQueue=new Promise(resolve=>release=resolve);
      g.action('primary');
      check(g.mode==='saving-tutorial'&&!g.tutorial.completion,'Finalization did not wait for storage');
      check(!tutorialView(g).text.includes('Saved on this device'),'Pending write claimed success');
      g.action('start-follow');check(g.mode==='saving-tutorial','Follow bypassed a pending save');
      g.hide();release();await g.saveTask;
      check(g.mode==='saved'&&g.tutorial.completion,'Successful write did not finish after a focus interruption');
      check((await loadTutorial()).completion?.revision===g.tutorial.revision,'Success preceded the persisted completion');
      g.endSession();

      const conflict=await reviewing(),newer=await loadTutorial();
      const expected=draftVersion(newer);newer.revision++;newer.title='Newer tab edit';await saveTutorial(newer,expected);
      conflict.action('primary');await conflict.saveTask;
      check(conflict.mode==='review-step'&&!conflict.tutorial.completion,'A stale tab claimed save success');
      check(tutorialView(conflict).text.includes('Another tab'),'Conflict recovery instruction hidden');
      check((await loadTutorial()).title==='Newer tab edit','Stale tab overwrote newer data');conflict.endSession();

      const late=await reviewing();let releaseLate;late.saveQueue=new Promise(resolve=>releaseLate=resolve);
      late.action('primary');late.endSession();late.begin('home');releaseLate();await late.saveTask;
      check(late.mode==='home','Late save replaced a new session screen');
      check(!!(await loadTutorial()).completion,'Exiting discarded an already-requested durable save');late.endSession();

      const invalid=await reviewing(),step=invalid.player.step;
      step.guide_hands='recorded';step.frames[10].left=null;
      invalid.action('primary');check(!step.reviewed&&invalid.problem.includes('Required left hand is missing'),'Default-both tracking gap was approved');
      check(invalid.mode==='review-step','Tracking gap should remain in review');invalid.action('choose-hands');invalid.action('hands-left');invalid.action('primary');
      check(!step.reviewed&&invalid.problem.includes('Required left hand is missing'),'Tracking gap was approved');
      check(invalid.mode==='review-step'&&!invalid.tutorial.completion,'Unfollowable recording escaped review');await invalid.saveQueue;invalid.endSession();

      // Persist an old completion without going through the new parser, as an
      // existing browser library would contain it. The library must call it a draft.
      const old=syntheticTutorial();old.title='Legacy automatic hand choice';
      old.steps.forEach(s=>{s.guide_hands='both';s.reviewed=true;});
      const legacy=finishTutorial(old);legacy.steps.forEach(s=>s.guide_hands='recorded');legacy.steps[0].frames[10].left=null;
      await saveTutorial(legacy,draftVersion(await loadTutorial()));
      return {quotaFailure:true,retry:true,pendingSave:true,conflict:true,lateSave:true,requiredHandReview:true};
    });
    require('node:fs').writeFileSync('/tmp/trail-pr17-save-failure.png',Buffer.from((await page.evaluate(()=>window.saveFailurePreview)).split(',')[1],'base64'));
    await page.reload();await page.locator('#browser-tools').evaluate(e=>e.open=true);await page.locator('[data-route=library]').first().click();
    const legacy=page.locator('.library-item').filter({hasText:'Legacy automatic hand choice'});
    await legacy.getByRole('button',{name:'Open tutorial'}).click();await page.locator('#selected-edit').click();
    await page.locator('#guide-hands').selectOption('both');await page.locator('#reviewed').check();
    await page.locator('#save-step-edits').click();
    await page.waitForFunction(()=>document.querySelector('#review-status').textContent.includes('Required left hand is missing'));
    assert.match(await page.locator('#authoring-status').innerText(),/^DRAFT/);
    // Headset findings: every action below is reachable from the visible controls.
    const headset=await page.evaluate(async()=>{
      const THREE=await import('/vendor/three.module.js');
      const {TutorialGuide}=await import('/tutorial-guide.mjs');
      const {finishTutorial}=await import('/tutorial-core.mjs');
      const {syntheticTutorial}=await import('/tutorial-review.mjs');
      const {saveTutorial,wasTutorialDeleted}=await import('/tutorial-store.mjs');
      const failures=[],check=(condition,message)=>{if(!condition)failures.push(message);};
      const ready=()=>{const t=syntheticTutorial();t.steps.forEach(s=>{s.guide_hands='both';s.reviewed=true;});return finishTutorial(t);};
      const make=(options={})=>{const g=new TutorialGuide({speak:()=>{},exit:()=>{},writeTutorial:async()=>{},...options});g.attach(new THREE.Scene());g.begin('home');g.tutorial=ready();return g;};
      const place=g=>{g.start=[0,1,0];g.end=[.5,1,0];g.setWorkspace();};
      const settle=()=>new Promise(resolve=>setTimeout(resolve,0));
      const session={visibilityState:'visible',inputSources:[]};

      // Watching from the menu must start the ghost, and Resume must bring narration back.
      const allowed=[],watch=make({audioPlayer:{stop(){},sync:(player,ok)=>allowed.push(ok)}});let time=performance.now();
      const tick=()=>{time+=40;watch.tick({},session,{},time);};
      place(watch);watch.startLearning();tick();watch.action('learn-options');watch.action('watch-demo');tick();tick();
      check(watch.player.time>0&&!watch.gatePaused,'Watch demonstration stayed paused');
      watch.followStyle='guided';watch.action('restart-follow');watch.action('learn-options');watch.action('watch-demo');tick();
      check(allowed.at(-1),'Guided Watch demonstration was silent');
      watch.action('settings');watch.action('settings-back');watch.action('replay');tick();
      check(!watch.player.paused&&allowed.at(-1),'Resumed Watch demonstration was silent');

      // Without a placed workspace a photo or guide-line countdown can never finish.
      for(const id of ['verify','cue']){
        const g=make();g.action('edit-current');g.player.index=1;g.action('review-options');g.action(id);
        check(!g.pending&&g.mode==='start',`${id} without a workspace hung on a countdown`);
        place(g);g.action('placement-ready');check(g.mode==='review-step'&&g.player.index===1,`${id} placement lost the step under review`);
      }

      const replacing=make();replacing.action('edit-current');replacing.action('review-options');replacing.action('hand');replacing.action('setup-ready');
      place(replacing);replacing.action('redo-placement');place(replacing);replacing.action('placement-ready');
      replacing.mode='capture';replacing.frames=structuredClone(replacing.tutorial.steps[0].frames);replacing.action('primary');
      check(replacing.tutorial.steps.length===2,'Marking again turned a replacement into an extra step');

      for(const path of [['settings','voice-open','settings','settings-back'],['voice-open','settings','voice-open','voice-back'],['settings','boundary-help','voice-open','voice-back']]){
        const g=make();place(g);g.startLearning();path.forEach(id=>g.action(id));
        check(g.mode==='learn',`${path.join(' > ')} did not return to the task`);
      }

      // Losing the viewer pose for one frame hides the guide; it must not strand a waiting screen.
      let rejectSnapshot;const assist=make({snapshot:()=>new Promise((_,reject)=>rejectSnapshot=reject)});
      assist.mode='setup-follow';assist.action('assist-placement');await settle();
      for(const id of ['settings','voice-open']){assist.action(id);check(assist.mode==='assisting-placement',`${id} covered a pending visual setup`);assist.mode='assisting-placement';}
      assist.hide();rejectSnapshot(Error('Camera or session changed.'));await settle();
      check(assist.mode==='setup-follow'&&assist.problem==='Camera or session changed.','Interrupted photo stayed on its waiting screen');
      const photo=document.createElement('canvas');photo.width=photo.height=8;
      const nativeFetch=globalThis.fetch;let respond;globalThis.fetch=()=>new Promise(resolve=>respond=resolve);
      assist.snapshot=async()=>({image:photo.toDataURL('image/jpeg'),captured_at:new Date().toISOString()});
      assist.wasHidden=false;assist.action('assist-placement');await settle();assist.hide();
      respond(new Response(JSON.stringify({status:'suggested',note:'',landmarks:[{label:'Left',uv:[0,0]},{label:'Right',uv:[1,1]}]})));for(let i=0;i<50&&assist.mode==='assisting-placement';i++)await settle();globalThis.fetch=nativeFetch;
      check(assist.mode==='setup-follow'&&assist.problem.includes('interrupted'),'Interrupted suggestions stayed on their waiting screen');
      const stored=ready();await saveTutorial(stored);
      const opening=make();await opening.openLibrary();opening.libraryIndex=opening.library.findIndex(t=>t.id===stored.id);
      opening.instructions=['Other one','Other two','Other three'];
      const opened=opening.openSelected();opening.hide();await opened;
      check(opening.mode==='tutorial-detail'&&opening.tutorial.id===stored.id,'Interrupted open stayed on its loading screen');
      check(!opening.instructions.length,'Opened tutorial kept another tutorial’s instructions');
      const left=make();await left.openLibrary();const leaving=left.openSelected();left.action('home');await leaving;
      check(left.mode==='home','A late open replaced Home');
      const removing=make();removing.tutorial=structuredClone(stored);removing.mode='confirm-delete';
      const removed=removing.removeTutorial();removing.hide();await removed;
      check(removing.mode==='library'&&removing.tutorial.id!==stored.id&&await wasTutorialDeleted(stored.id),'Interrupted delete kept the deleted tutorial open');

      // A failed save must not block opening the library or freeing space afterwards.
      let full=true;const recovered=make({writeTutorial:async tutorial=>{if(full)throw Error('Disk full');await saveTutorial(tutorial);}});
      await recovered.persist().catch(()=>{});full=false;recovered.activeSession=false;const next=ready();await recovered.replaceTutorial(next);
      recovered.begin('home');await recovered.openLibrary();check(recovered.mode==='library','An old failed save blocked the library');
      full=true;await recovered.persist().catch(()=>{});await recovered.removeTutorial();
      check(await wasTutorialDeleted(next.id)&&recovered.mode==='library'&&recovered.saveStatus!=='failed','A failed save blocked deleting the stored tutorial');

      const homeward=make();place(homeward);homeward.stepByStep=homeward.fluidCapture=true;homeward.mode='capture';homeward.frames=[{t:0,left:null,right:null}];
      homeward.action('home');homeward.action('home-save');check(homeward.mode==='capture-paused','A too-short take was accepted');
      homeward.frames=structuredClone(homeward.tutorial.steps[0].frames);homeward.recordElapsed=3000;
      homeward.narrator={take:{},finish:async()=>{throw Error('x'.repeat(300));},pause(){}};
      homeward.action('primary');await Promise.all([...homeward.segmentJobs]);
      check(homeward.mode==='step-ready','A rejected Save & Home sent the next saved step Home');
      check(homeward.tutorial.steps.at(-1).narration_issue.length===240,'A long narration error would make the draft unreadable');
      const stay=make({writeTutorial:async()=>{throw Error('Disk full');}});place(stay);stay.stepByStep=stay.fluidCapture=true;stay.mode='capture';
      stay.frames=structuredClone(stay.tutorial.steps[0].frames);stay.recordElapsed=3000;stay.action('home');stay.action('home-save');await Promise.all([...stay.segmentJobs]);
      check(stay.mode==='step-ready'&&!stay.homeAfterSave&&!/saved/i.test(stay.note||''),'Save & Home left the take after its save failed');
      let failWrite;const finishing=make({writeTutorial:()=>new Promise((_,reject)=>failWrite=reject)});finishing.mode='author';
      const finish=finishing.finishAuthoring();await settle();finishing.action('home');failWrite(Error('Disk full'));await finish;
      check(finishing.mode==='author'&&!finishing.homeAfterSave,'A failed finish kept a pending Home');
      place(finishing);finishing.mode='author';const moved=finishing.finishAuthoring();await settle();finishing.trackingOriginChanged();failWrite(Error('Disk full'));await moved;
      finishing.action('primary');check(finishing.mode==='setup-new','Recording reused a placement from before the tracking reset');

      // Second review pass: sequences that cross a voice overlay, a loop, a failed edit or a tracking reset.
      const {applyVoiceCommand}=await import('/voice-actions.mjs'),{findTutorial,loadTutorial,draftVersion}=await import('/tutorial-store.mjs');
      const waiting=make({snapshot:()=>new Promise(()=>{})});waiting.voiceReturn='learn';waiting.mode='setup-follow';waiting.action('assist-placement');await settle();
      applyVoiceCommand(waiting,'help');check(waiting.mode==='assisting-placement','Spoken help abandoned a pending visual setup');

      const audible=[],looping=make({audioPlayer:{stop(){},sync:(_,ok)=>audible.push(ok)}});place(looping);looping.startLearning();
      let now=performance.now();const pass=()=>{now+=40;looping.tick({},{visibilityState:'visible',inputSources:[]},{},now);};
      for(let i=0;i<3000&&!looping.loopSilent;i++)pass();
      check(looping.loopSilent,'The demonstration never looped');looping.action('learn-options');pass();looping.action('watch-demo');pass();pass();
      check(audible.at(-1),'Watch demonstration was silent after the first loop');

      let blocked=false;const flaky=async()=>{const g=make({writeTutorial:async(...args)=>{if(blocked)throw Error('Disk full');await saveTutorial(...args);}});g.persistedVersion=draftVersion(await loadTutorial());return g;};
      const edited=await flaky();await edited.persist();const freed=edited.tutorial.id;edited.action('edit-current');blocked=true;edited.action('choose-hands');edited.action('hands-left');await edited.saveQueue.catch(()=>{});
      edited.mode='confirm-delete';await edited.removeTutorial();blocked=false;
      check(edited.mode==='library'&&!await findTutorial(freed),'A failed edit blocked deleting the stored tutorial');
      const hasty=await flaky();await hasty.persist();const doomed=hasty.tutorial.id;blocked=true;await hasty.persist().catch(()=>{});blocked=false;
      hasty.mode='confirm-delete';const deleting=hasty.removeTutorial();hasty.action('home');await deleting;
      check(hasty.mode==='home'&&hasty.tutorial.id!==doomed&&hasty.saveStatus!=='failed','Home during a delete kept the deleted tutorial open');

      const again=make();again.action('edit-current');place(again);again.mode='review-step';again.action('hand');again.pending=null;
      again.mode='capture';again.frames=structuredClone(again.tutorial.steps[0].frames);again.trackingOriginChanged();again.action('discard-take');
      check(again.mode==='setup-new'&&again.replaceIndex==null,'A discarded replacement still targeted the saved step after a tracking reset');
      again.action('home');again.action('edit-current');place(again);again.mode='review-step';again.action('hand');again.mode='capture-paused';again.placementLost=true;again.frames=[];again.mode='author';again.action('next-recording');
      check(again.mode==='setup-new'&&again.replaceIndex===0,'Re-placing after a tracking reset would append the replacement');

      let refreshed=0;const quick=await flaky();await quick.persist();quick.onChange=()=>{refreshed++;};quick.mode='confirm-delete';
      const erasing=quick.removeTutorial();quick.action('home');quick.action('create');quick.tutorial=ready();const kept=quick.tutorial.id;await Promise.all([erasing,quick.persist().catch(()=>{})]);await quick.persist().catch(()=>{});
      check(quick.saveStatus==='saved'&&!!await findTutorial(kept),'Creating during a delete left the new tutorial unable to save');
      const watched=await flaky();await watched.persist();watched.mode='confirm-delete';watched.onChange=()=>{refreshed=watched.tutorial.steps.length;};refreshed=-1;await watched.removeTutorial();
      check(refreshed===0,'The page was not told that its tutorial was deleted');

      const planned=ready();await saveTutorial(planned);const desk=make();await desk.openLibrary();desk.tutorial=structuredClone(planned);desk.instructions=['One','Two','Planned third'];
      desk.libraryIndex=desk.library.findIndex(t=>t.id===planned.id);await desk.openSelected();
      check(desk.instructions[2]==='Planned third','Reopening the same draft dropped its planned instructions');
      return failures;
    });
    assert.deepEqual(headset,[]);

    // Desktop findings: instructions follow the open tutorial, older backups restore as copies and failures stay visible.
    page.on('dialog',dialog=>dialog.accept());
    const backup=await page.evaluate(async()=>{
      const {syntheticTutorial}=await import('/tutorial-review.mjs'),{saveTutorial}=await import('/tutorial-store.mjs');
      const current=syntheticTutorial();current.title='Backed up movement';current.steps.forEach((s,i)=>{s.instruction=`Backup step ${i+1}`;});
      const older=structuredClone(current);current.revision=5;await saveTutorial(current);
      const other=syntheticTutorial();other.title='Other movement';await saveTutorial(other);return older;
    });
    const open=async title=>{await page.locator('[data-route=library]').first().click();await page.locator('.library-item').filter({hasText:title}).first().getByRole('button',{name:'Open tutorial'}).click();await page.locator('#selected-edit').waitFor();};
    const storage=broken=>page.evaluate(broken=>{
      window.realTransaction??=IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction=broken?function(stores,mode,...rest){if(mode==='readwrite')throw Error('Synthetic storage failure');return window.realTransaction.call(this,stores,mode,...rest);}:window.realTransaction;
    },broken);
    await page.reload();await page.locator('#browser-tools').evaluate(e=>e.open=true);
    await open('Backed up movement');
    assert.equal(await page.locator('#tutorial-instructions').inputValue(),'Backup step 1\nBackup step 2','Opening kept the previous tutorial’s instructions');
    await page.locator('#tutorial-instructions').evaluate(e=>{e.value+='\nPlanned third';});await open('Backed up movement');
    assert.equal(await page.locator('#tutorial-instructions').inputValue(),'Backup step 1\nBackup step 2\nPlanned third','Reopening the same tutorial dropped planned instructions');
    await open('Other movement');await page.locator('#selected-edit').click();
    await page.locator('#import-tutorial').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
    await page.waitForFunction(()=>/Imported|Another tab/.test(document.querySelector('#review-status').textContent));
    assert.match(await page.locator('#review-status').innerText(),/^Imported/,'An older backup was refused as a tab conflict');
    assert.equal(await page.locator('#tutorial-instructions').inputValue(),'Backup step 1\nBackup step 2','Import kept the previous tutorial’s instructions');
    assert.deepEqual(await page.evaluate(async()=>(await (await import('/tutorial-store.mjs')).listTutorials()).filter(t=>t.title==='Backed up movement').map(t=>t.revision).sort()),[0,5],'Import replaced the newer saved tutorial');
    // A refused reorder must leave the editor on the step whose fields it shows.
    await storage(true);await page.locator('#move-step-down').click();
    await page.waitForFunction(()=>document.querySelector('#review-status').textContent.includes('Synthetic storage failure'));
    await storage(false);await page.locator('#step-title').fill('Still first');await page.locator('#save-step-edits').click();
    await page.waitForFunction(()=>document.querySelector('#review-status').textContent.includes('Instruction and expert review saved'));
    assert.match(await page.locator('#step-list button').first().innerText(),/Still first/,'A failed reorder saved edits to the wrong step');
    await open('Other movement');await storage(true);
    await page.locator('#selected-rename').click();await page.locator('#rename-tutorial-title').fill('Unsaved name');await page.locator('#rename-tutorial-form button[type=submit]').click();
    await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Synthetic storage failure'),null,{timeout:5000});
    assert(await page.locator('#rename-tutorial-form').isVisible(),'A failed rename closed as if it had worked');
    await page.evaluate(()=>{document.querySelector('#notice').textContent='';});
    await page.locator('#selected-delete').click();await page.locator('#selected-delete-confirm').click();
    await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Synthetic storage failure'),null,{timeout:5000});
    assert(await page.locator('#selected-delete-confirm').isVisible(),'A failed delete left the tutorial as if it had worked');
    await storage(false);await page.locator('#selected-delete-confirm').click();
    await page.waitForFunction(()=>!document.querySelector('[data-screen=library]').hidden&&![...document.querySelectorAll('.library-item')].some(e=>e.textContent.includes('Other movement')));
    assert.deepEqual(errors,[]);console.log('PASS review regressions',result);
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
