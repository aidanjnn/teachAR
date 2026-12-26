// A virtual Quest 3 (IWER) that drives the served tutor with tracked hands and pinches only.
// Emulation proves app behavior, never tracking quality, comfort or a physical result.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'@playwright/test');
const origin=process.env.TRAIL_TEST_ORIGIN;
if(!origin)throw Error('Use pnpm test:simulation, which starts an isolated server.');
const iwer=fs.readFileSync(path.join(path.dirname(require.resolve('iwer')),'../build/iwer.min.js'),'utf8');

// Table points the user touches, and where the hands rest between steps, in metres.
const A=[-.2,.95,-.45],B=[.2,.95,-.45];
const REST={left:[-.22,1.08,-.33],right:[.22,1.08,-.33]};

// Runs in the page before the app: installs the headset and animates both hands every frame.
function installHeadset(){
  const device=new IWER.XRDevice(IWER.metaQuest3,{stereoEnabled:false});
  device.installRuntime({forceInstall:true});device.primaryInputMode='hand';device.position.set(0,1.5,0);
  const level={x:0,y:0,z:0,w:1},hand=x=>({p:[x,1.1,-.35],q:level,vis:true});
  const sim=window.sim={device,tremor:.0008,hands:{left:hand(-.2),right:hand(.2)},motion:null};
  const ease=u=>u*u*u*(10+u*(6*u-15));
  const frame=now=>{
    const m=sim.motion;
    if(m){
      const u=Math.min(1,(now-m.start)/m.ms);
      for(const side in m.to)sim.hands[side].p=m.from[side].map((v,i)=>v+(m.to[side][i]-v)*ease(u));
      if(u===1){sim.motion=null;m.done();}
    }
    for(const side of ['left','right']){
      const h=sim.hands[side],target=device.hands[side];
      const shake=i=>sim.tremor*(Math.sin(now*.031*(i+1)+(side==='left'?1:2))+Math.random()-.5);
      target.connected=h.vis;target.position.set(...h.p.map((v,i)=>v+shake(i)));
      target.quaternion.set(h.q.x,h.q.y,h.q.z,h.q.w);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  sim.sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  sim.move=(to,ms)=>new Promise(done=>{sim.motion={start:performance.now(),ms,to,done,from:Object.fromEntries(Object.keys(to).map(side=>[side,[...sim.hands[side].p]]))};});
  // Head-relative scene coordinates to the headset's global space.
  sim.toGlobal=()=>{
    const {THREE,head}=trail,{position:p,quaternion:q}=device;head.updateMatrixWorld(true);
    return new THREE.Matrix4().compose(new THREE.Vector3(p.x,p.y,p.z),new THREE.Quaternion(q.x,q.y,q.z,q.w),new THREE.Vector3(1,1,1)).multiply(head.matrixWorld.clone().invert());
  };
  sim.aim=(side,target)=>{
    const {THREE}=trail,h=sim.hands[side];
    const q=new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(...h.p),target,new THREE.Vector3(0,1,0)));
    h.q={x:q.x,y:q.y,z:q.z,w:q.w};
  };
  sim.pinch=async(side,closed)=>{device.hands[side].updatePinchValue(closed?1:0);await sim.sleep(120);};
  sim.press=async(id,side)=>{
    const {guide,panel,THREE}=trail,h=sim.hands[side],saved={p:[...h.p],q:h.q};
    const find=()=>guide.uiButtons?.find(b=>b.id===id);let button;
    for(let i=0;i<60&&!(button=find());i++)await sim.sleep(50);
    if(!button)return `no button ${id} on ${guide.mode}: ${guide.uiButtons?.map(b=>b.id)}`;
    for(let i=0;i<60&&(trail.hover!==id||!i);i++){
      button=find()||button;panel.updateMatrixWorld(true);
      const u=(button.x+button.w/2)/1080,v=1-(button.y+button.h/2)/560,size=panel.geometry.parameters;
      sim.aim(side,panel.localToWorld(new THREE.Vector3((u-.5)*size.width,(v-.5)*size.height,0)).applyMatrix4(sim.toGlobal()));
      await sim.sleep(30);
    }
    const hit=trail.hover;await sim.pinch(side,true);await sim.pinch(side,false);h.p=saved.p;h.q=saved.q;
    return hit===id?null:`ray hit ${hit}, not ${id}`;
  };
}
// Appended to the served ar.js so scenarios can observe module state; the app's own code is unchanged.
const observer=`\n;window.trail={guide,voice,coach,THREE,get panel(){return panel},get head(){return head},get session(){return session},get hover(){return hover},get spatial(){return spatial},tutorialView:(await import('/tutorial-ui.mjs')).tutorialView,store:await import('/tutorial-store.mjs')};`;

async function launch({media=true}={}){
  const browser=await chromium.launch({channel:process.env.TRAIL_BROWSER_CHANNEL||undefined,args:['--enable-unsafe-swiftshader','--mute-audio','--autoplay-policy=no-user-gesture-required',...(media?['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']:[])]});
  const context=await browser.newContext({viewport:{width:420,height:320},permissions:media?['camera','microphone']:[]});
  await context.addInitScript({content:`${iwer};window.IWER=window.IWER||IWER;(${installHeadset})();`});
  await context.route('**/ar.js',async route=>{const response=await route.fetch();await route.fulfill({response,body:await response.text()+observer});});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',dialog=>dialog.accept());
  page.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource/.test(m.text()))errors.push(`console: ${m.text()}`);});

  const run=(fn,arg)=>page.evaluate(fn,arg),sleep=ms=>page.waitForTimeout(ms);
  const mode=()=>run(()=>trail.guide.mode);
  const view=()=>run(()=>{const g=trail.guide,v=trail.tutorialView(g);return {mode:g.mode,title:v.title,text:v.text,detail:v.detail,buttons:v.buttons.map(b=>b.id),problem:g.problem};});
  const until=async(wanted,timeout=20000)=>{
    try{await page.waitForFunction(modes=>modes.includes(trail.guide.mode),[].concat(wanted),{timeout,polling:50});}
    catch{throw Error(`Expected ${wanted}, got ${JSON.stringify(await view())}`);}
  };
  const press=async(id,side='right')=>{const failure=await run(([id,side])=>sim.press(id,side),[id,side]);if(failure)throw Error(failure);};
  const move=(to,ms)=>run(([to,ms])=>sim.move(to,ms),[to,ms]);
  const place=hands=>run(hands=>{for(const side in hands)sim.hands[side].p=hands[side];},hands);
  const show=hands=>run(hands=>{for(const side in hands)sim.hands[side].vis=hands[side];},hands);
  const headset=state=>run(state=>sim.device.updateVisibilityState(state),state);
  const touch=point=>run(async point=>{
    const {THREE}=trail,{q}=sim.hands.right,offset=new THREE.Vector3(...sim.device.hands.right.anchorOffset('index-finger-tip')).applyQuaternion(new THREE.Quaternion(q.x,q.y,q.z,q.w));
    await sim.move({right:[point[0]-offset.x,point[1]-offset.y,point[2]-offset.z]},500);
  },point);
  const mark=async(a=A,b=B)=>{await touch(a);await press('primary','left');await until('end');await touch(b);await press('primary','left');await until('placement');};
  const saved=()=>run(()=>trail.store.loadTutorial());
  const loaded=()=>page.waitForFunction(()=>window.trail&&!trail.guide.loading);
  const reload=async()=>{await page.reload();await loaded();};
  const exit=async()=>{await press('exit');await page.waitForFunction(()=>!trail.session);};
  const enter=async()=>{await page.locator('#enter').click();await until('home');await sleep(300);};

  // Create up to the first "Start recording".
  const create=async()=>{
    await press('create');await until('create-intro');await press('create-continue');await until('media-setup');
    await press(media?'media-enable':'media-skip');await until('save-home');await place(REST);
    await press('set-save-position');await until('setup-new');await press('setup-ready');await until('start');
    await mark();await press('placement-ready');await until('author');await place(REST);
  };
  // Move from rest and hold still until the step saves itself.
  const demonstrate=async(to,ms=1500)=>{await until('capture');await move(to,ms);await until('step-ready');};
  // The repository's synthetic two-step tutorial, finished and imported through the page.
  const importTutorial=async({title='Synthetic lesson',instruction='Step'}={})=>{
    const text=await run(async({title,instruction})=>{
      const {syntheticTutorial}=await import('/tutorial-review.mjs'),{finishTutorial}=await import('/tutorial-core.mjs');
      const t=syntheticTutorial();t.title=title;t.steps.forEach((step,i)=>{step.guide_hands='both';step.reviewed=true;step.instruction=`${instruction} ${i+1}`;});
      return JSON.stringify(finishTutorial(t));
    },{title,instruction});
    await importText(text);await page.waitForFunction(title=>trail.guide.tutorial.title===title&&trail.guide.saveStatus==='saved',title);
    return text;
  };
  const importText=text=>page.setInputFiles('#import-tutorial',{name:'tutorial.json',mimeType:'application/json',buffer:Buffer.from(text)});
  const open=async title=>{
    await press('library');await until('library');
    const index=title?await run(title=>trail.guide.libraryItems().findIndex(t=>t.title===title),title):0;
    await press(`library-item-${index}`);await until('tutorial-detail');
  };
  const follow=async(a,b)=>{await press('start-follow');await until('setup-follow');await press('setup-ready');await until('start');await mark(a,b);await press('placement-ready');await until('learn');};

  await page.goto(`${origin}/tutorial`);await loaded();
  return {browser,context,page,errors,run,sleep,mode,view,until,press,move,place,show,headset,mark,saved,loaded,reload,exit,enter,create,demonstrate,importTutorial,importText,open,follow};
}

// Runs one scenario file: every check is reported, and one failure does not hide the next.
async function scenario(options,body){
  let failed=0,passed=0;
  const check=async(name,fn)=>{
    try{await fn();passed++;console.log(`PASS ${name}`);}
    catch(e){failed++;console.log(`FAIL ${name}\n     ${e.message.split('\n').slice(0,6).join('\n     ')}`);}
  };
  const s=await launch(options);
  try{await body(s,check);await check('no page errors',()=>assert.deepEqual(s.errors.filter(e=>!options.expected?.test(e)),[]));}
  catch(e){failed++;console.log(`FAIL scenario stopped\n     ${e.stack}`);}
  finally{await s.context.unrouteAll({behavior:'ignoreErrors'});await s.browser.close();}
  console.log(`${passed} passed, ${failed} failed`);process.exitCode=failed?1:0;
}
module.exports={scenario,assert,origin,A,B,REST};
