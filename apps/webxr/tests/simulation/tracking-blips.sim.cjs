// One lost frame is normal on a headset; it must not strand a screen or stop a demonstration.
const {scenario,assert}=require('./headset.cjs');

scenario({media:false},async(s,check)=>{
  const blip=()=>s.run(async()=>{sim.hands.left.vis=false;await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));sim.hands.left.vis=true;});
  const flicker=async()=>{await s.headset('hidden');await s.sleep(60);await s.headset('visible');};
  await s.importTutorial();await s.enter();
  await check('opening the library and a tutorial survives a blip',async()=>{await s.press('library');await blip();await s.until('library');await flicker();await s.press('library-item-0');await flicker();await s.until('tutorial-detail');});
  await check('the demonstration keeps playing through blips',async()=>{await s.follow();for(let i=0;i<5;i++){await blip();await s.sleep(200);}assert.deepEqual(await s.run(()=>[trail.guide.gatePaused,trail.guide.mode]),[false,'learn']);});
  await check('a blip while recording is kept as a gap, not filled in',async()=>{
    await s.press('home');await s.until('home');await s.create();await s.press('primary');await s.until('capture');const moving=s.move({right:[.1,1,-.55]},1500);await s.sleep(700);
    // The recorder samples every 33 ms, so hide the hand across two samples rather than two display frames.
    await s.run(async()=>{const seen=trail.guide.frames.length;sim.hands.left.vis=false;while(trail.guide.frames.length<seen+2)await sim.sleep(5);sim.hands.left.vis=true;});await moving;await s.until('step-ready');
    const [step]=(await s.saved()).steps;assert(step.frames.some(f=>!f.left||f.left.some(joint=>!joint)));assert.equal(step.acceptance,null);
  });
});
