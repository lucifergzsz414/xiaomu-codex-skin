'use strict';
const fs=require('node:fs');const path=require('node:path');const {execFileSync}=require('node:child_process');const {createHash,randomUUID}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const root=__dirname;const marker='__XIAOMU_INSTALLED_SESSION_V1__';
function writeSessionMetadata(stateRoot,name,value,fileSystem=fs){
 const destination=path.join(stateRoot,name);
 const temporary=path.join(stateRoot,'.'+name+'-'+randomUUID()+'.tmp');
 let owned=false;
 try{
  const descriptor=fileSystem.openSync(temporary,'wx');
  owned=true;
  try{fileSystem.writeFileSync(descriptor,JSON.stringify(value,null,2));}
  finally{fileSystem.closeSync(descriptor);}
  fileSystem.renameSync(temporary,destination);
  owned=false;
  return true;
 }catch(error){reportError('metadata-write',error);return false;}
 finally{if(owned)try{fileSystem.unlinkSync(temporary);}catch(error){reportError('metadata-cleanup',error);}}
}
function createSessionLog({root:stateRoot,startedAtMs=Date.now(),controllerPid=process.pid,now=Date.now,fileSystem=fs}){
 const sessionStartedAtUtc=new Date(startedAtMs).toISOString();
 const events=[];
 const record=(event,details={})=>{
  events.push({atUtc:new Date(now()).toISOString(),event,...details});
  if(events.length>32)events.shift();
  writeSessionMetadata(stateRoot,'session-events.json',events,fileSystem);
 };
 record('started',{controllerPid,sessionStartedAtUtc});
 let checkedFailure=false,startupRecovery=null;
 function applied(){
  if(checkedFailure)return startupRecovery;
  checkedFailure=true;
  try{
   const failure=JSON.parse(fileSystem.readFileSync(path.join(stateRoot,'startup-failure.json'),'utf8'));
   const failureAtMs=typeof failure?.atUtc==='string'?Date.parse(failure.atUtc):NaN;
   if(!Number.isFinite(failureAtMs)||failureAtMs>=startedAtMs||!Number.isInteger(failure.controllerPid)||failure.controllerPid<=0||
    typeof failure.errorCode!=='string'||!failure.errorCode)return null;
   startupRecovery={failureAtUtc:failure.atUtc,failureControllerPid:failure.controllerPid,errorCode:failure.errorCode,
    resolvedAtUtc:new Date(now()).toISOString(),controllerPid,sessionStartedAtUtc};
   // Preserve the original failure: a concurrent launcher may write a newer one.
   record('startup-recovered',startupRecovery);
  }catch(error){if(error.code!=='ENOENT')record('recovery-read-failed',{code:failureCode(error)});}
  return startupRecovery;
 }
 return {record,applied};
}
function failureCode(error){
 const native=typeof error?.stderr==='string'?error.stderr.trim():'';
 const code=/^[A-Z_]{2,50}$/.test(native)?native:error?.code;
 return typeof code==='string'&&/^[A-Z_]{2,50}$/.test(code)?code:error?.name==='SyntaxError'?'INVALID_JSON':'UNAVAILABLE';
}
function reportError(stage,error){console.error('[xiaomu:'+stage+'] '+failureCode(error)+': '+(error?.message||String(error)));}
const workspaceMissingMarkers=Object.freeze([
 'workspace-sidebar-missing','workspace-sidebar-multiple','workspace-main-missing',
 'dot-profile-missing','dot-profile-multiple','dot-artwork-missing',
 'dot-messaging-root-missing','dot-messaging-root-multiple','dot-message-list-missing',
]);
function createStartupTiming({now=()=>performance.now()}={}){
 const phaseNames=['preparation','identity','target-list','connect','eligibility','ownership','opening','apply','cleanup','loop-sleep'];
 const targetPhases=['connect','eligibility','ownership','opening','apply','cleanup'];
 const phaseTimings=Object.fromEntries(phaseNames.map(name=>[name,{calls:0,totalMs:0,failures:0,timeouts:0}]));
 const milestonesMs={firstTargetsMs:null,firstEligibleMs:null,firstApplyStartedMs:null,firstApplyCompletedMs:null};
 const started=now();let stopped=false,sweepCompletedMs=null,targetFailureCount=0,targetTimeoutCount=0;
 const missingCounts=Object.fromEntries(workspaceMissingMarkers.map(marker=>[marker,0]));
 let checks=0,firstCheckMs=null,firstReadySurface=null,lastWaiting=null;
 const round=value=>value===null?null:Math.round(value*1000)/1000;
 const known=(names,name)=>{if(!names.includes(name))throw new TypeError('Unknown startup timing stage');};
 function begin(phase){
  known(phaseNames,phase);if(stopped)return ()=>{};
  const start=now();phaseTimings[phase].calls++;let ended=false;
  return ()=>{if(ended||stopped)return;ended=true;phaseTimings[phase].totalMs+=Math.max(0,now()-start);};
 }
 function sync(phase,action){if(stopped){known(phaseNames,phase);return action();}const end=begin(phase);try{return action();}finally{end();}}
 async function timeAsync(phase,action){if(stopped){known(phaseNames,phase);return action();}const end=begin(phase);try{return await action();}finally{end();}}
 function mark(name){
  known(Object.keys(milestonesMs),name);
  if(!stopped&&milestonesMs[name]===null)milestonesMs[name]=Math.max(0,now()-started);
  return milestonesMs[name];
 }
 function targetFailure(phase,error){
  known(targetPhases,phase);if(stopped)return;
  phaseTimings[phase].failures++;targetFailureCount++;
  if(error?.code==='ETIMEDOUT'||typeof error?.message==='string'&&/\b(?:timeout|timed\s+out)\b/i.test(error.message)){phaseTimings[phase].timeouts++;targetTimeoutCount++;}
 }
 function observeWorkspace(report){
  const {surface,missing}=report||{};
  const ready=surface==='workspace'||surface==='dot';
  if((!ready&&surface!==null)||!Array.isArray(missing)||[...missing].some(marker=>typeof marker!=='string'||!marker))throw Error('Invalid workspace readiness report');
  if(stopped)return ready;
  const atMs=Math.max(0,now()-started);
  checks++;
  if(firstCheckMs===null)firstCheckMs=atMs;
  if(ready){
   if(firstReadySurface===null)firstReadySurface=surface;
  }else{
   lastWaiting={atMs:round(atMs),missing:[...missing]};
   for(const marker of missing)missingCounts[marker]=(missingCounts[marker]||0)+1;
  }
  return ready;
 }
 function workspaceSnapshot(){
  return {checks,firstCheckMs:round(firstCheckMs),firstTargetsMs:round(milestonesMs.firstTargetsMs),
   firstEligibleMs:round(milestonesMs.firstEligibleMs),firstReadySurface,
   lastWaiting:lastWaiting&&{atMs:lastWaiting.atMs,missing:[...lastWaiting.missing]},missingCounts:{...missingCounts}};
 }
 function stop(){
  if(!stopped){sweepCompletedMs=Math.max(0,now()-started);stopped=true;}
  return {timingSchema:3,phaseTimings:Object.fromEntries(phaseNames.map(name=>[name,{...phaseTimings[name],totalMs:round(phaseTimings[name].totalMs)}])),milestonesMs:Object.fromEntries(Object.entries(milestonesMs).map(([name,value])=>[name,round(value)])),sweepCompletedMs:round(sweepCompletedMs),targetFailureCount,targetTimeoutCount,workspaceReadiness:workspaceSnapshot()};
 }
 return {begin,sync,timeAsync,mark,targetFailure,observeWorkspace,workspaceSnapshot,stop};
}
function startupDelay({kind,attempt=1,elapsedMs,firstApplied=false,activePages=0}){
 const startup=!firstApplied&&Number.isFinite(elapsedMs)&&elapsedMs>=0&&elapsedMs<60000;
 if(kind==='endpoint')return startup?Math.min(1500,500*2**Math.min(attempt-1,2)):Math.min(10000,1500*2**Math.min(attempt-1,3));
 if(kind==='poll')return activePages>0?3000:!startup?1500:elapsedMs<15000?120:500;
 throw new TypeError('Unknown startup delay kind');
}
async function waitForTargets({gate,fetchTargets,sleep,stopped,onRetry,getEndpointDelay=attempt=>startupDelay({kind:'endpoint',attempt,firstApplied:true})}){
 let identityFailures=0,endpointFailures=0;
 while(!stopped()){
  try{gate();identityFailures=0;}
  catch(error){
   const code=failureCode(error),temporary=['ETIMEDOUT','TCP_TABLE_CHANGED'].includes(code);
   if(!temporary&&++identityFailures>=3)throw error;
   onRetry({stage:'identity',attempt:temporary?1:identityFailures,code,delayMs:temporary?5000:1500});await sleep(temporary?5000:1500);continue;
  }
  if(stopped())return null;
  try{const targets=await fetchTargets();return stopped()?null:targets;}
  catch(error){gate.invalidate?.();endpointFailures++;const delayMs=getEndpointDelay(endpointFailures);onRetry({stage:'endpoint',attempt:endpointFailures,code:failureCode(error),delayMs});await sleep(delayMs);}
 }
 return null;
}
function validTarget(t){try{const u=new URL(t.url),w=new URL(t.webSocketDebuggerUrl);return typeof t.id==='string'&&/^[A-Za-z0-9._-]{1,200}$/.test(t.id)&&t.type==='page'&&u.protocol==='app:'&&!u.username&&!u.password&&w.protocol==='ws:'&&w.hostname==='127.0.0.1'&&w.port==='9335'&&!w.username&&!w.password&&!w.search&&!w.hash&&/^\/devtools\/page\/[A-Za-z0-9._-]+$/.test(w.pathname);}catch{return false;}}
function createOpeningGate({root:stateRoot,identity,now=Date.now,fileSystem=fs}){
 const launch=typeof identity?.launchRequestedAtUtc==='string'?Date.parse(identity.launchRequestedAtUtc):NaN;
 const valid=identity?.openingEligible===true&&Number.isInteger(identity.pid)&&identity.pid>0&&Number.isInteger(identity.session)&&identity.session>=0&&typeof identity.startUtc==='string'&&Number.isFinite(Date.parse(identity.startUtc))&&Number.isFinite(launch)&&typeof stateRoot==='string'&&path.isAbsolute(stateRoot);
 const hostKey=valid?createHash('sha256').update(JSON.stringify([identity.pid,identity.startUtc,identity.session])).digest('hex'):null;
 const ledger=valid?path.join(stateRoot,'opening-state.json'):null;
 let attempted=false;
 function pending(){
  if(attempted||!valid)return false;
  return now()-launch>=-2000;
 }
 function claim(ordinaryWorkspace){
  if(typeof ordinaryWorkspace!=='boolean'||!pending())return null;
  // The first eligible page consumes the decision, including a deliberate skip.
  // A later target, reconnect or controller must never queue a delayed opening.
  attempted=true;
  let previous;
  try{
   let bytes;try{bytes=fileSystem.readFileSync(ledger,'utf8');}catch(error){if(error.code!=='ENOENT')throw error;}
   if(bytes!==undefined){
    previous=JSON.parse(bytes);
    if(!previous||previous.schema!==1||previous.consumed!==true||typeof previous.hostKey!=='string'||!previous.hostKey)throw Error('Invalid opening ledger');
    if(previous.hostKey===hostKey)return null;
   }
  }catch(error){reportError('opening-ledger-read',error);return null;}
  const temporary=path.join(stateRoot,'opening-state.'+randomUUID()+'.tmp');
  let descriptor=null,temporaryOwned=false;
  try{
   descriptor=fileSystem.openSync(temporary,'wx');temporaryOwned=true;
   fileSystem.writeFileSync(descriptor,JSON.stringify({schema:1,hostKey,consumed:true,claimedAtUtc:new Date(now()).toISOString()}),'utf8');
   fileSystem.fsyncSync(descriptor);fileSystem.closeSync(descriptor);descriptor=null;
   fileSystem.renameSync(temporary,ledger);temporaryOwned=false;
   return ordinaryWorkspace?{eligible:true,hostKey,waitForForeground:true,expiresAt:now()+60000}:null;
  }catch(error){reportError('opening-ledger-write',error);return null;}
  finally{
   if(descriptor!==null)try{fileSystem.closeSync(descriptor);}catch(error){reportError('opening-ledger-close',error);}
   if(temporaryOwned)try{fileSystem.unlinkSync(temporary);}catch(error){reportError('opening-ledger-cleanup',error);}
  }
 }
 return {pending,claim};
}
const openingCheckCodes=['eligible','hidden','unfocused','user-interaction','activation-unavailable',
 'sidebar-not-ready','dot-surface','main-not-visible','dialog-or-busy','composer-occupied','attachments-present','check-unavailable'];
const openingWaitCodes=['eligible','hidden','unfocused','main-not-visible','sidebar-not-ready'];
function openingReadinessDecision(code){return openingCheckCodes.includes(code)?openingWaitCodes.includes(code):undefined;}
function checkOpeningTarget(waitForForeground=false){try{
 const hidden=document.visibilityState!=='visible'||document.hidden;
 if(!waitForForeground&&hidden)return 'hidden';
 if(document.querySelectorAll('aside.app-shell-left-panel').length!==1)return 'sidebar-not-ready';
 if(document.querySelector('[data-orbit-profile-identity]'))return 'dot-surface';
 const main=document.querySelector('main:is(.main-surface,[data-app-shell-main-surface],[class*="_MainContentSurface_"])');
 const visible=node=>{if(!node||node.closest('[hidden],[inert],[aria-hidden="true"]'))return false;const style=getComputedStyle(node),box=node.getBoundingClientRect();return style.display!=='none'&&style.visibility==='visible'&&Number(style.opacity)!==0&&box.width>0&&box.height>0&&box.bottom>0&&box.right>0&&box.top<innerHeight&&box.left<innerWidth;};
 if(!visible(main))return 'main-not-visible';
 return hidden?'hidden':'eligible';
}catch{return 'check-unavailable';}}
const openingTargetProbe='('+checkOpeningTarget.toString()+')()';
const openingForegroundProbe='('+checkOpeningTarget.toString()+')(true)';
const openingTargetExpression='('+openingTargetProbe+')==="eligible"';
function summarizeOpeningPlayer(player){
 const {state,reason}=player||{};
 return typeof state==='string'&&state&&typeof reason==='string'?{state,reason}:null;
}
const compatibilityNoticeSource=`if(window[key].capabilities){const labels={sidebar:'侧栏图标',pages:'页面装饰',panels:'终端与文件面板',overlays:'搜索与弹窗',contextMenus:'右键菜单'};const disabled=Object.keys(labels).filter(k=>window[key].capabilities[k]===false);if(disabled.length){const note=document.createElement('div');note.setAttribute('role','status');note.setAttribute('data-xiaomu-compatibility-notice','');note.style.cssText='position:fixed;bottom:12px;right:12px;max-width:calc(100vw - 24px);box-sizing:border-box;padding:10px 12px;border:1px solid #bed0b4;border-radius:12px;background:#fbfcf6;color:#2e4939;font:13px/1.5 sans-serif;z-index:100';const text=document.createElement('span');text.textContent=(result.painted?'小睦皮肤已加载；':'小睦皮肤兼容提示：')+disabled.map(k=>labels[k]).join('、')+'暂时保留原样。';const close=document.createElement('button');close.type='button';close.textContent='知道了';close.style.cssText='margin-left:8px;color:inherit;background:transparent;border:0;cursor:pointer';close.onclick=()=>note.remove();note.append(text,close);document.body.append(note);window[key].notice=note;}};`;
function applyExpression(bundle,token,capabilities=null,guardianSource='',captionSource='',opening=null){
 const validHost=opening?.eligible===true&&typeof opening.hostKey==='string'&&/^[a-f0-9]{64}$/.test(opening.hostKey);
 const waitForForeground=opening?.waitForForeground===true;
 const validDeadline=!waitForForeground||(Number.isSafeInteger(opening.expiresAt)&&opening.expiresAt>Date.now()&&opening.expiresAt<=Date.now()+60000);
 const openingContext=validHost&&validDeadline?{eligible:true,hostKey:opening.hostKey,...(waitForForeground?{waitForForeground:true,requireDocumentFocus:false,expiresAt:opening.expiresAt}:{})}:null;
 const openingSetup=openingContext?(waitForForeground?
  JSON.stringify(openingWaitCodes)+'.includes(openingCheck)?(()=>{const checkReady=()=>('+checkOpeningTarget.toString()+')(false);return {...'+JSON.stringify(openingContext)+',checkReady,canStart:()=>checkReady()==="eligible"};})():null':
  'openingCheck==="eligible"?'+JSON.stringify(openingContext)+':null'):'null';
 const openingReport=openingContext?'result.openingDiagnostics={injectionCheck:openingCheck,playerAtApply:window[key].opening?('+summarizeOpeningPlayer.toString()+')(inspected?.opening):null};':'';
 const guardianSetup=guardianSource?'window[key].guardianCompatibility=('+guardianSource+');':'';
 const captionSetup=captionSource?'window[key].captionContrast=('+captionSource+');':'';
 return `(() => {
  const key=${JSON.stringify(marker)},token=${JSON.stringify(token)};
  const painted=inspected=>(${hasOwnedSkin.toString()})(document,window,token,inspected)&&${activeExpression};
  if(window[key])return {owned:window[key].token===token,active:!!window.__XIAOMU_NATIVE_SKIN_V1__,painted:painted()};
  if(window.__XIAOMU_NATIVE_SKIN_V1__||document.querySelector('#xiaomu-native-style-v1,html[data-xiaomu-native-skin]'))return {owned:false,conflict:true};
  const openingCheck=${openingContext?(waitForForeground?openingForegroundProbe:openingTargetProbe):'null'};
  window[key]={token,capabilities:${JSON.stringify(capabilities)},opening:${openingSetup}};
  try{
   if(window[key].capabilities?.core===false)throw Error("Unsupported core");
   ${guardianSetup}${captionSetup}${bundle}
   ;window[key].runtime=window.__XIAOMU_NATIVE_SKIN_V1__;
   window[key].style=document.getElementById?.('xiaomu-native-style-v1')||null;
   const inspected=window.__XIAOMU_NATIVE_SKIN_V1__?.inspect();
   const result={owned:true,active:!!window.__XIAOMU_NATIVE_SKIN_V1__,painted:painted(inspected),parts:inspected?.decoratedParts||[]};
   if(result.active){${compatibilityNoticeSource}}
   ${openingReport}
   return result;
  }catch(e){window[key]?.guardianCompatibility?.cleanup();window[key]?.captionContrast?.cleanup();window[key]?.notice?.remove();window.__XIAOMU_NATIVE_SKIN_V1__?.cleanup();delete window[key];throw e;}
 })()`;
}
function cleanupExpression(token){return `(() => {const key=${JSON.stringify(marker)},owned=window[key];if(!owned||owned.token!==${JSON.stringify(token)})return false;owned.observer?.disconnect();owned.guardianCompatibility?.cleanup();owned.captionContrast?.cleanup();owned.notice?.remove();window.__XIAOMU_NATIVE_SKIN_V1__?.cleanup();delete window[key];return true;})()`;}
async function connect(url,onDisconnect=()=>{}){
 const ws=new WebSocket(url);let serial=0;const pending=new Map();
 ws.addEventListener('message',e=>{
  let r;try{r=JSON.parse(e.data);}catch(error){reportError('cdp-message',error);ws.close();return;}
  const p=pending.get(r.id);if(!p)return;pending.delete(r.id);clearTimeout(p.timer);r.error?p.reject(Object.assign(Error('CDP failed'),{code:'CDP_FAILED'})):p.resolve(r.result);
 });
 ws.addEventListener('close',()=>{onDisconnect();for(const p of pending.values()){clearTimeout(p.timer);p.reject(Object.assign(Error('Disconnected'),{code:'CDP_DISCONNECTED'}));}pending.clear();});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{ws.close();reject(Error('Connection timeout'));},4000);ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('Connection failed'));},{once:true});});
 return {get open(){return ws.readyState===WebSocket.OPEN;},close:()=>ws.close(),call(method,params={}){return new Promise((resolve,reject)=>{const id=++serial;const timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout'));},10000);pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));});}};
}
async function evaluate(client,expression){const r=await client.call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Object.assign(Error('Renderer check failed'),{code:'RENDERER_CHECK_FAILED'});return r.result.value;}
// Keep the regular predicate and the startup observation on the same selectors.
function checkWorkspace(document,window,diagnose){
 const sidebars=document.querySelectorAll('aside.app-shell-left-panel');
 const sidebar=sidebars.length;
 const visible=node=>{try{
  if(!node?.isConnected||node.closest('[hidden],[inert],[aria-hidden="true"]'))return false;
  for(let ancestor=node;ancestor;ancestor=ancestor.parentElement){const style=getComputedStyle(ancestor);if(style.display==='none'||style.visibility!=='visible'||Number(style.opacity)===0)return false;}
  const box=node.getBoundingClientRect();return box.width>0&&box.height>0&&box.bottom>0&&box.right>0&&box.top<innerHeight&&box.left<innerWidth;
 }catch{return false;}};
 // A single responsive sidebar may be hidden. During navigation React can
 // retain the old hidden sidebar beside the one active native settings shell.
 const uniqueSidebar=sidebar===1||(sidebar>1&&Array.from(sidebars).filter(visible).length===1);
 const main=(diagnose||uniqueSidebar)&&(!!document.querySelector('main:is(.main-surface,[data-app-shell-main-surface],[class*="_MainContentSurface_"])')||
  !!(window.__XIAOMU_INSTALLED_SESSION_V1__&&window.__XIAOMU_NATIVE_SKIN_V1__));
 if(uniqueSidebar&&main)return diagnose?{surface:'workspace',missing:[]}:true;

 const profile=document.querySelectorAll('[data-orbit-profile-identity]').length;
 const artwork=(diagnose||profile===1)&&!!document.querySelector('[data-orbit-profile-identity] [data-character-artwork]');
 const messaging=(diagnose||artwork)?document.querySelectorAll('.messaging-root.messaging-embedded').length:0;
 const messageList=(diagnose||messaging===1)&&!!document.querySelector('.messaging-root.messaging-embedded .message-list');
 if(profile===1&&artwork&&messaging===1&&messageList)return diagnose?{surface:'dot',missing:[]}:true;
 if(!diagnose)return false;

 const missing=[];
 if(!uniqueSidebar)missing.push(sidebar===0?'workspace-sidebar-missing':'workspace-sidebar-multiple');
 if(!main)missing.push('workspace-main-missing');
 if(profile!==1)missing.push(profile===0?'dot-profile-missing':'dot-profile-multiple');
 if(!artwork)missing.push('dot-artwork-missing');
 if(messaging!==1)missing.push(messaging===0?'dot-messaging-root-missing':'dot-messaging-root-multiple');
 if(!messageList)missing.push('dot-message-list-missing');
 return {surface:null,missing};
}
const eligible='('+checkWorkspace.toString()+')(document,window,false)';
const workspaceProbe='('+checkWorkspace.toString()+')(document,window,true)';
function hasOwnedSkin(document,window,token,inspected){try{
 const owned=window.__XIAOMU_INSTALLED_SESSION_V1__,runtime=window.__XIAOMU_NATIVE_SKIN_V1__;
 return typeof token==='string'&&!!token&&owned?.token===token&&owned.runtime===runtime&&
  typeof runtime?.inspect==='function'&&typeof runtime.cleanup==='function'&&(inspected??runtime.inspect())?.active===true&&
  !!owned.style?.isConnected&&document.getElementById('xiaomu-native-style-v1')===owned.style&&document.head.contains(owned.style);
}catch{return false;}}
function managedEligibility(token){return '('+managedStatus(token)+').ready';}
const ownedExpression=token=>`window[${JSON.stringify(marker)}]?.token===${JSON.stringify(token)}`;
// Check the retained inline sheet without forcing a computed-style read.
function paletteActive(document,window){
 const sheet=window.__XIAOMU_INSTALLED_SESSION_V1__.style.sheet;
 if(!sheet||sheet.disabled||!sheet.cssRules.length||document.documentElement.getAttribute('data-xiaomu-native-skin')!=='v1')return false;
 const media=sheet.media.mediaText;
 return !media||window.matchMedia(media).matches;
}
const activeExpression='('+paletteActive.toString()+')(document,window)';
function managedStatus(token){return `(() => {
 const owned=${ownedExpression(token)};
 const retained=(${hasOwnedSkin.toString()})(document,window,${JSON.stringify(token)});
 return {ready:retained||(${eligible}),owned,active:retained&&${activeExpression},installed:owned&&!!window.__XIAOMU_NATIVE_SKIN_V1__};
})()`;}
function verifyIdentity(root,identity,compatibility){
 const verifier=path.join(root,'owner-check.exe');
 const resources=path.join(path.dirname(identity.executable),'resources');
 const host=fs.statSync(path.join(resources,'app.asar'),{bigint:true});
 const webview=fs.lstatSync(path.join(resources,'webview.asar'),{bigint:true,throwIfNoEntry:false});
 const split=webview?.isFile()===true;
 function matches(info,size,fileTimeUtc){
  return info.size.toString()===String(size)&&(info.mtimeNs/100n+116444736000000000n).toString()===fileTimeUtc;
 }
 const hostMatches=split?matches(host,compatibility.hostArchive?.size,compatibility.hostArchive?.mtimeFileTimeUtc):compatibility.hostArchive==null;
 const rendererMatches=matches(split?webview:host,compatibility.archiveSize,compatibility.archiveMtimeFileTimeUtc);
 if(!hostMatches||!rendererMatches||createHash('sha256').update(fs.readFileSync(path.join(root,'compatibility-contract.json'))).digest('hex').toUpperCase()!==compatibility.contractSha256.toUpperCase())throw Object.assign(Error('Component identity changed'),{code:'COMPONENT_CHANGED'});
  const answer=execFileSync(verifier,['verify',compatibility.packageFullName,identity.executable,compatibility.executableSha256,String(identity.session),String(identity.pid),identity.startUtc],{encoding:'utf8',timeout:5000,windowsHide:true});if(answer.trim()!=='verified')throw Error('Identity changed');
}
function createIdentityGate({identity,verify}){
 let verified=null;
 const gate=()=>{
  const key=JSON.stringify([identity.pid,identity.startUtc,identity.session,identity.executable]);
  if(key===verified)return;
  verified=null;verify(identity);verified=key;
 };
 gate.invalidate=()=>{verified=null;};
 return gate;
}
async function run(){
 const controllerStartedAtMs=Date.now();let firstApplied=false;let pendingStartupSample=null;
 const sessionLog=createSessionLog({root,startedAtMs:controllerStartedAtMs});
 const startupTiming=createStartupTiming();const preparationDone=startupTiming.begin('preparation');
 const identity=JSON.parse(Buffer.from(process.argv[2]||'','base64').toString('utf8'));
 if(!Number.isInteger(identity.pid)||identity.pid<=0||typeof identity.startUtc!=='string'||!/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(identity.startUtc))throw Error('Invalid identity');
 if(typeof identity.executable!=='string'||!path.isAbsolute(identity.executable)||!Number.isInteger(identity.session))throw Error('Incomplete process identity');
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8'));const bundle=fs.readFileSync(path.join(root,'skin.js'),'utf8');
 const compatibility=JSON.parse(fs.readFileSync(path.join(root,'compatibility.json'),'utf8'));if(!compatibility.core)throw Error('Unsupported core');
 const guardianPath=path.join(root,'guardian-compat.cjs');
 const {installGuardianCompatibility}=require(guardianPath);const guardianSource='('+installGuardianCompatibility.toString()+')(window,'+JSON.stringify(compatibility.packageVersion)+')';
 const captionPath=path.join(root,'caption-contrast.cjs');
 const {installCaptionContrast}=require(captionPath);const captionSource='('+installCaptionContrast.toString()+')(window)';
 const token=randomUUID(),probe=managedStatus(token),cleanup=cleanupExpression(token);
 const pages=new Map();let failed=false,ownerExited=false;let stopReason='stopped';
 const openingGate=createOpeningGate({root,identity});
 const openingDiagnostics={initialCheck:null,grant:'not-requested',injectionCheck:null,playerAtApply:null};
 const gate=createIdentityGate({identity,verify:()=>startupTiming.sync('identity',()=>verifyIdentity(root,identity,compatibility))});
 async function fetchTargetRows(){
  const response=await fetch('http://127.0.0.1:9335/json/list',{redirect:'error',signal:AbortSignal.timeout(4000)});
  if(!response.ok)throw Object.assign(Error('Endpoint HTTP failure'),{code:'ENDPOINT_HTTP'});
  const rows=await response.json();if(!Array.isArray(rows))throw Object.assign(Error('Endpoint format failure'),{code:'ENDPOINT_FORMAT'});
  return rows;
 }
 async function attach(target,page){
  if(!page.client?.open){
   if(page.client)gate.invalidate();
   gate();
   page.client=await startupTiming.timeAsync('connect',()=>connect(target.webSocketDebuggerUrl,gate.invalidate));
  }
  return page.client;
 }
 async function restore(page){
  const restored=await startupTiming.timeAsync('cleanup',()=>evaluate(page.client,cleanup));
  if(typeof restored!=='boolean')throw Error('Invalid cleanup result');
  page.needsCleanup=false;
  return restored;
 }
 const health={recoveryCount:0,lastFailure:null,lastRecoveredAtUtc:null};
 const record=sessionLog.record;
 const status=(state,extra={})=>{
  const readiness=firstApplied?{}:{workspaceReadiness:startupTiming.workspaceSnapshot()};
  writeSessionMetadata(root,'status.json',{atUtc:new Date().toISOString(),status:state,...health,...extra,...readiness});
 };
 preparationDone();
 try{
  status('connecting');
  while(!fs.existsSync(path.join(root,'stop.flag'))){
   let retrying=false;
   const rows=await waitForTargets({gate,fetchTargets:()=>startupTiming.timeAsync('target-list',fetchTargetRows),sleep:ms=>startupTiming.timeAsync('loop-sleep',()=>new Promise(r=>setTimeout(r,ms))),stopped:()=>fs.existsSync(path.join(root,'stop.flag')),onRetry:details=>{
    retrying=true;health.lastFailure={atUtc:new Date().toISOString(),stage:details.stage,code:details.code};
    if(details.attempt===1)record('retrying',details);
    status('retrying-'+details.stage,details);
   },getEndpointDelay:attempt=>startupDelay({kind:'endpoint',attempt,elapsedMs:Date.now()-controllerStartedAtMs,firstApplied})});
   if(rows===null)break;
   const targets=new Map(rows.filter(validTarget).map(target=>[target.id,target]));
   if(targets.size)startupTiming.mark('firstTargetsMs');
   if(retrying){health.recoveryCount++;health.lastRecoveredAtUtc=new Date().toISOString();record('reconnected',{recoveryCount:health.recoveryCount});}
   const present=new Set(rows.map(row=>row?.id));
   for(const [id,page] of pages){
    const target=targets.get(id);
    if(page.client&&target?.webSocketDebuggerUrl!==page.target?.webSocketDebuggerUrl){gate.invalidate();page.client.close();page.client=null;}
    page.target=target;
    if(!present.has(id)||(!target&&!page.needsCleanup))pages.delete(id);
   }
   let activePages=0;let conflicts=0;let installed=false;
   for(const target of targets.values()){
    if(fs.existsSync(path.join(root,'stop.flag')))break;
    let page=pages.get(target.id);
    if(!page){page={target,client:null,needsCleanup:false};pages.set(target.id,page);}
    let phase='connect';
    try{
     const c=await attach(target,page);
     let ready,owned=false,active=false,hasRuntime=false;
     phase='eligibility';
     if(firstApplied||page.needsCleanup){
      ({ready,owned,active,installed:hasRuntime}=await evaluate(c,probe));
     }else{
      const readiness=await startupTiming.timeAsync(phase,()=>evaluate(c,workspaceProbe));
      ready=startupTiming.observeWorkspace(readiness);
      if(ready){
       startupTiming.mark('firstEligibleMs');phase='ownership';
       owned=await startupTiming.timeAsync(phase,()=>evaluate(c,ownedExpression(token)));
       if(owned){
        ({ready,owned,active,installed:hasRuntime}=await startupTiming.timeAsync(phase,()=>evaluate(c,probe)));
       }
      }
     }
     if(owned)page.needsCleanup=true;
     if(page.needsCleanup&&(!ready||!owned)){phase='cleanup';await restore(page);}
     if(!ready)continue;
     if(owned){
      if(hasRuntime){installed=true;startupTiming.mark('firstApplyCompletedMs');}
      if(active)activePages++;
      continue;
     }
     if(fs.existsSync(path.join(root,'stop.flag')))break;
     let opening=null;
     if(!firstApplied&&openingGate.pending()){
      phase='opening';
      let initialCheck='check-unavailable', ordinaryWorkspace=false;
      try{
       const report=await startupTiming.timeAsync(phase,()=>evaluate(c,openingForegroundProbe));
       ordinaryWorkspace=openingReadinessDecision(report);
       if(ordinaryWorkspace!==undefined)initialCheck=report;
      }catch(error){startupTiming.targetFailure(phase,error);record('opening-check-failed',{code:failureCode(error)});}
      opening=openingGate.claim(ordinaryWorkspace);
      openingDiagnostics.initialCheck=initialCheck;
      openingDiagnostics.grant=opening?'issued':ordinaryWorkspace===undefined?'not-requested':'not-issued';
     }
     phase='apply';startupTiming.mark('firstApplyStartedMs');
     // The renderer can install the skin even when the reply never arrives.
     page.needsCleanup=true;
     let result;
     try{result=await startupTiming.timeAsync(phase,()=>evaluate(c,applyExpression(bundle,token,compatibility.capabilities,guardianSource,captionSource,opening)));}
     catch(error){if(opening)openingDiagnostics.injectionCheck='apply-unavailable';throw error;}
     if(result.owned===false)page.needsCleanup=false;
     if(opening){
      const report=result.openingDiagnostics;
      openingDiagnostics.injectionCheck=openingCheckCodes.includes(report?.injectionCheck)?report.injectionCheck:'apply-unavailable';
      openingDiagnostics.playerAtApply=summarizeOpeningPlayer(report?.playerAtApply);
     }
     if(result.owned&&result.active){
      installed=true;startupTiming.mark('firstApplyCompletedMs');
      if(result.painted)activePages++;
     }
     if(result.conflict)conflicts++;
    }catch(error){gate.invalidate();startupTiming.targetFailure(phase,error);record('target-failed',{stage:phase,code:failureCode(error)});page.client?.close();page.client=null;}
   }
   if(installed&&!firstApplied){
    firstApplied=true;const launch=Date.parse(identity.launchRequestedAtUtc||'');
    if(openingDiagnostics.initialCheck===null)openingDiagnostics.initialCheck=identity.openingEligible===true?'launch-window-unavailable':'not-cold-start';
    pendingStartupSample={atUtc:new Date().toISOString(),controllerToFirstApplyMs:Date.now()-controllerStartedAtMs,launchToFirstApplyMs:Number.isFinite(launch)?Date.now()-launch:null,packageVersion:compatibility.packageVersion,metric:'skin injection completed; visual first-paint acceptance is separate',...startupTiming.stop(),openingDiagnostics};
   }
   if(pendingStartupSample&&writeSessionMetadata(root,'startup-timing.json',pendingStartupSample))pendingStartupSample=null;
   if(activePages){const recovery=sessionLog.applied();if(recovery)health.startupRecovery=recovery;}
   status(activePages?'active':'waiting-for-native-workspace',{activePages,conflicts,version:manifest.version,packageVersion:compatibility.packageVersion,compatibility:compatibility.mode,disabled:compatibility.disabled});
   await startupTiming.timeAsync('loop-sleep',()=>new Promise(r=>setTimeout(r,startupDelay({kind:'poll',elapsedMs:Date.now()-controllerStartedAtMs,firstApplied,activePages}))));
  }
 }catch(e){
  // Signal 0 only queries process existence; it never terminates the owner.
  try{process.kill(identity.pid,0);}catch(probeError){ownerExited=probeError.code==='ESRCH';}
  failed=!ownerExited;if(failed)process.exitCode=1;
  stopReason=ownerExited?'codex-exited':'session-error-'+failureCode(e);
  record('stopped',{reason:stopReason,code:failureCode(e)});if(failed)reportError('session',e);
 }
 finally{
  let restored=0;
  if(!ownerExited){
   for(const page of pages.values()){
    if(!page.needsCleanup||!page.target)continue;
    if(!page.client?.open)gate.invalidate();
    try{gate();}catch(error){record('cleanup-identity-failed',{code:failureCode(error)});reportError('cleanup-identity',error);break;}
    try{
     if(!page.client?.open){
      const target=(await fetchTargetRows()).find(row=>validTarget(row)&&row.id===page.target.id&&row.webSocketDebuggerUrl===page.target.webSocketDebuggerUrl);
      if(!target)continue;
      await attach(target,page);
     }
     if(await restore(page))restored++;
    }
    catch(error){gate.invalidate();record('cleanup-failed',{code:failureCode(error)});}
   }
  }
  for(const page of pages.values())page.client?.close();status(failed?stopReason:'disabled',{restoredPages:restored});
 }
}
module.exports={validTarget,applyExpression,cleanupExpression,verifyIdentity,createIdentityGate,waitForTargets,createOpeningGate,openingTargetExpression,openingTargetProbe,openingForegroundProbe,openingReadinessDecision,createStartupTiming,startupDelay,eligible,workspaceProbe,managedEligibility,writeSessionMetadata,createSessionLog};
if(require.main===module)run().catch(error=>{
 const atUtc=new Date().toISOString();
 const code=failureCode(error);
 writeSessionMetadata(root,'session-events.json',[{atUtc,event:'stopped',reason:'startup-error-'+code}]);
 writeSessionMetadata(root,'status.json',{atUtc,status:'failed-before-application',code});
 reportError('startup',error);
 process.exitCode=1;
});
