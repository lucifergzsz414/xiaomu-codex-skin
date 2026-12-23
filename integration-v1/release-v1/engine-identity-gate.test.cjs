'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {createHash}=require('node:crypto');
const {createIdentityGate,waitForTargets,validTarget}=require('./engine.cjs');
const host=()=>({pid:123,startUtc:'2026-11-27T09:00:00.000Z',session:1,executable:'C:\\fixture\\Codex.exe'});
const request=gate=>waitForTargets({gate,fetchTargets:async()=>[],sleep:async()=>{},stopped:()=>false,onRetry:()=>{}});

test('6357 identity verification runs once across repeated successful target polls',async()=>{
 let reads=0,hashes=0,ownerChecks=0;
 const gate=createIdentityGate({identity:host(),verify:()=>{reads++;hashes++;ownerChecks++;}});
 for(let poll=0;poll<100;poll++)await request(gate);
 assert.deepEqual({reads,hashes,ownerChecks},{reads:1,hashes:1,ownerChecks:1});
});

test('a failed endpoint invalidates the verified owner before reconnection',async()=>{
 let checks=0,requests=0;const order=[];
 const gate=createIdentityGate({identity:host(),verify:()=>{checks++;order.push('verified');}});
 await request(gate);
 const targets=await waitForTargets({gate,fetchTargets:async()=>{order.push('request');if(++requests===1)throw Error('offline');return ['reconnected'];},sleep:async()=>{},stopped:()=>false,onRetry:()=>{}});
 assert.deepEqual(targets,['reconnected']);assert.equal(checks,2);
 assert.deepEqual(order,['verified','request','verified','request']);
 await request(gate);assert.equal(checks,2);
});

test('CDP disconnection and PID change each require a fresh official owner check',()=>{
 const identity=host();let checks=0;
 const gate=createIdentityGate({identity,verify:()=>{checks++;}});
 gate();gate();assert.equal(checks,1);
 gate.invalidate();gate();gate();assert.equal(checks,2);
 identity.pid++;gate();gate();assert.equal(checks,3);
 identity.startUtc='2026-11-27T10:00:00.000Z';gate();assert.equal(checks,4);
});

test('a rejected owner remains unverified and cannot fetch renderer targets',async()=>{
 let denied=false,checks=0,requests=0;const identity=host();
 const gate=createIdentityGate({identity,verify:()=>{checks++;if(denied)throw Object.assign(Error('wrong owner'),{code:'OWNER_CHANGED'});}});
 gate();identity.pid++;denied=true;
 await assert.rejects(waitForTargets({gate,fetchTargets:async()=>{requests++;return [];},sleep:async()=>{},stopped:()=>false,onRetry:()=>{}}),{code:'OWNER_CHANGED'});
 assert.equal(requests,0);assert.equal(checks,4);
 denied=false;gate();assert.equal(checks,5);
});

test('engine uses the cached owner gate for socket reconnection without a second artifact hash pass',()=>{
 const source=fs.readFileSync(path.join(__dirname,'engine.cjs'),'utf8');
 assert.match(source,/gate=createIdentityGate\(/);
 assert.match(source,/connect\(target\.webSocketDebuggerUrl,gate\.invalidate\)/);
 assert.match(source,/ws\.addEventListener\('close',\(\)=>\{onDisconnect\(\)/);
 assert.doesNotMatch(source,/manifest\.files\[['"](?:skin\.js|guardian-compat\.cjs|caption-contrast\.cjs|owner-check\.exe)['"]\]/);
 assert.match(source,/execFileSync\(verifier,\['verify'/);
});

test('identity caching does not relax the loopback-only CDP target boundary',()=>{
 const page={id:'fixture',type:'page',url:'app://codex/thread',webSocketDebuggerUrl:'ws://127.0.0.1:9335/devtools/page/fixture'};
 assert.equal(validTarget(page),true);
 for(const endpoint of ['ws://localhost:9335/devtools/page/fixture','ws://127.0.0.1:9336/devtools/page/fixture','ws://192.168.1.2:9335/devtools/page/fixture','ws://127.0.0.1:9335/devtools/page/fixture?other=1'])assert.equal(validTarget({...page,webSocketDebuggerUrl:endpoint}),false);
});

async function exerciseEngineLoop(t,{failAfterApply=false,ownerProbeError=null,stopAfter=41,onPoll=()=>{},onEvaluate=()=>{}}={}){
 const root=fs.mkdtempSync(path.join(__dirname,'.engine-loop-test-'));
 t.after(()=>{for(const name of fs.readdirSync(root))fs.unlinkSync(path.join(root,name));fs.rmdirSync(root);});
 const identity=host();let ownerChecks=0,polls=0,connections=0,closed=0;
 const calls=[],delays=[],heartbeats=[];
 const contract='{}';
 const state={ready:true,painted:false,paintOnApply:true,style:null,applies:0,cleanups:0};
 const renderer=vm.createContext({state,window:{},document:{
  querySelectorAll:selector=>selector==='aside.app-shell-left-panel'&&state.ready?[{}]:[],
  querySelector:selector=>selector.startsWith('main:')&&state.ready?{}:null,
  documentElement:{getAttribute:name=>name==='data-xiaomu-native-skin'&&state.painted?'v1':null},
  getElementById:id=>id==='xiaomu-native-style-v1'?state.style:null,
  head:{contains:node=>node===state.style},
 }});
 fs.writeFileSync(path.join(root,'manifest.json'),JSON.stringify({version:'test'}));
 fs.writeFileSync(path.join(root,'skin.js'),`
  state.applies++;state.painted=state.paintOnApply;state.style={isConnected:true,sheet:{disabled:false,cssRules:[{}],media:{mediaText:''}}};
  window.__XIAOMU_NATIVE_SKIN_V1__={inspect:()=>({active:true}),cleanup(){
   state.cleanups++;state.painted=false;state.style=null;delete window.__XIAOMU_NATIVE_SKIN_V1__;
  }};
 `);
 fs.writeFileSync(path.join(root,'compatibility-contract.json'),contract);
 fs.writeFileSync(path.join(root,'compatibility.json'),JSON.stringify({core:true,mode:'compatible',disabled:[],packageVersion:'26.1120.6357.0',capabilities:{},archiveSize:'10',archiveMtimeFileTimeUtc:'116444736000000000',contractSha256:createHash('sha256').update(contract).digest('hex')}));
 class FakeWebSocket{
  static OPEN=1;
  constructor(){connections++;this.readyState=0;this.events=new Map();queueMicrotask(()=>{this.readyState=FakeWebSocket.OPEN;this.emit('open');});}
  addEventListener(name,handler){const handlers=this.events.get(name)||[];handlers.push(handler);this.events.set(name,handlers);}
  emit(name,event){for(const handler of this.events.get(name)||[])handler(event);}
  send(packet){
   const {id,method,params:{expression}}=JSON.parse(packet);
   assert.equal(method,'Runtime.evaluate');assert.equal(this.readyState,FakeWebSocket.OPEN);
   const kind=expression.includes('if(window[key])')?'apply':expression.includes('owned.token!==')?'cleanup':expression.includes('return {ready:')?'status':expression.includes('window["__XIAOMU_INSTALLED_SESSION_V1__"]?.token')?'ownership':'workspace';
   const call={poll:polls,kind};calls.push(call);
   const failure=onEvaluate(call);
   if(failure==='reject'){
    queueMicrotask(()=>this.emit('message',{data:JSON.stringify({id,error:{code:-32000}})}));return;
   }
   let result;
   try{result={result:{value:vm.runInContext(expression,renderer)}};}
   catch(error){result={exceptionDetails:{text:error.message}};}
   if(failure==='disconnect'){queueMicrotask(()=>this.close());return;}
   queueMicrotask(()=>this.emit('message',{data:JSON.stringify({id,result})}));
  }
  close(){if(this.readyState!==3){closed++;this.readyState=3;this.emit('close');}}
 }
 const localFs={...fs,existsSync(file){if(file===path.join(root,'stop.flag')){if(failAfterApply&&state.applies)throw Object.assign(Error('fixture session failure'),{code:'SESSION_PROBE_FAILED'});return delays.length>=stopAfter;}return fs.existsSync(file);},statSync(file,options){if(file.endsWith(path.join('resources','app.asar')))return {size:10n,mtimeNs:0n};return fs.statSync(file,options);}};
 const context={module:{exports:{}},__dirname:root,Buffer,URL,AbortSignal,WebSocket:FakeWebSocket,console,
  process:{pid:444,argv:['node','engine',Buffer.from(JSON.stringify(identity)).toString('base64')],kill(pid,signal){assert.equal(pid,identity.pid);assert.equal(signal,0);if(ownerProbeError)throw Object.assign(Error('fixture owner probe'),{code:ownerProbeError});}},
  setTimeout(callback,delay){if(delay<4000){
   const {status,activePages}=JSON.parse(fs.readFileSync(path.join(root,'status.json'),'utf8'));
   heartbeats.push([status,activePages]);delays.push(delay);return setTimeout(callback,0);}return setTimeout(callback,delay);},clearTimeout,
  fetch:async()=>{
   const page={id:'fixture',type:'page',url:'app://codex/thread',webSocketDebuggerUrl:'ws://127.0.0.1:9335/devtools/page/fixture'};
   const targets=onPoll(++polls,state,page)??[page];
   return {ok:true,json:async()=>targets};
  },
  require(name){
   if(name==='node:fs')return localFs;
   if(name==='node:child_process')return {execFileSync(file,args){assert.equal(path.basename(file),'owner-check.exe');assert.equal(args[0],'verify');ownerChecks++;return 'verified';}};
   if(name===path.join(root,'guardian-compat.cjs'))return {installGuardianCompatibility:function(){return {cleanup(){}};}};
   if(name===path.join(root,'caption-contrast.cjs'))return {installCaptionContrast:function(){return {cleanup(){}};}};
   return require(name);
  },
 };
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'engine.cjs'),'utf8')+'\nmodule.exports.testRun=run;',context);
 await context.module.exports.testRun();
 return {polls,ownerChecks,applied:state.applies>0,closed:closed===connections,connections,cleanups:state.cleanups,calls,delays,heartbeats,
  exitCode:context.process.exitCode,status:JSON.parse(fs.readFileSync(path.join(root,'status.json'),'utf8')),events:JSON.parse(fs.readFileSync(path.join(root,'session-events.json'),'utf8'))};
}

test('actual engine loop makes one verifier call across forty healthy polls',async(t)=>{
 const result=await exerciseEngineLoop(t);
 assert.equal(result.polls,41);assert.equal(result.ownerChecks,1);assert.equal(result.applied,true);assert.equal(result.closed,true);
 assert.deepEqual(result.calls.filter(call=>call.poll>1),[
  ...Array.from({length:40},(_,index)=>({poll:index+2,kind:'status'})),{poll:41,kind:'cleanup'},
 ]);
 assert.deepEqual(result.delays,Array(41).fill(3000));
 assert.equal(result.status.status,'disabled');assert.notEqual(result.exitCode,1);
});

test('startup waits with one read per poll and cleans immediately if an installed page loses eligibility',async(t)=>{
 const result=await exerciseEngineLoop(t,{stopAfter:39,onPoll(poll,state){
  state.ready=poll===37;
  if(poll===38)state.style.isConnected=false;
 }});
 assert.deepEqual(result.calls.filter(call=>call.poll<=36),Array.from({length:36},(_,index)=>({poll:index+1,kind:'workspace'})));
 assert.deepEqual(result.calls.slice(36),[
  {poll:37,kind:'workspace'},{poll:37,kind:'ownership'},{poll:37,kind:'apply'},
  {poll:38,kind:'status'},{poll:38,kind:'cleanup'},{poll:39,kind:'status'},
 ]);
 assert.deepEqual(result.delays,[...Array(36).fill(120),3000,1500,1500]);
 assert.equal(result.cleanups,1);assert.equal(result.status.restoredPages,0);
});

test('an owned runtime survives an unpainted navigation gap at the recovery cadence',async(t)=>{
 const result=await exerciseEngineLoop(t,{stopAfter:3,onPoll(poll,state){
  if(poll===2){state.ready=false;state.painted=false;}
  if(poll===3){state.ready=true;state.painted=true;}
 }});
 assert.deepEqual(result.calls.slice(3),[{poll:2,kind:'status'},{poll:3,kind:'status'},{poll:3,kind:'cleanup'}]);
 assert.deepEqual(result.delays,[3000,1500,3000]);
 assert.equal(result.status.restoredPages,1);
});

test('an installed runtime uses the recovery cadence until the palette is painted',async(t)=>{
 const result=await exerciseEngineLoop(t,{stopAfter:4,onPoll(poll,state){
  if(poll===1)state.paintOnApply=false;
  if(poll===2)state.painted=true;
  if(poll===3)state.style.isConnected=false;
  if(poll===4)state.style.isConnected=true;
 }});
 const waiting=['waiting-for-native-workspace',0],active=['active',1];
 assert.deepEqual(result.heartbeats,[waiting,active,waiting,active]);
 assert.deepEqual(result.delays,[1500,3000,1500,3000]);
 assert.deepEqual(result.calls.map(call=>call.kind),['workspace','ownership','apply','status','status','status','cleanup']);
});

test('a lost apply reply keeps the cleanup obligation through stop and reattachment',async(t)=>{
 const result=await exerciseEngineLoop(t,{stopAfter:1,onEvaluate:({kind})=>kind==='apply'?'disconnect':undefined});
 assert.equal(result.polls,2);assert.equal(result.connections,2);assert.equal(result.ownerChecks,2);assert.equal(result.closed,true);
 assert.equal(result.cleanups,1);assert.equal(result.status.restoredPages,1);
 assert.deepEqual(result.calls.map(call=>call.kind),['workspace','ownership','apply','cleanup']);
});

test('stop does not reattach to a freshly discovered non-app target after a lost apply reply',async(t)=>{
 const result=await exerciseEngineLoop(t,{stopAfter:1,onPoll(poll,state,page){
  if(poll===2)return [{...page,url:'https://example.invalid/'}];
 },onEvaluate:({kind})=>kind==='apply'?'disconnect':undefined});
 assert.equal(result.polls,2);assert.equal(result.connections,1);assert.equal(result.closed,true);
 assert.deepEqual(result.calls.map(call=>call.kind),['workspace','ownership','apply']);
 assert.equal(result.status.restoredPages,0);
});

test('a lost apply reply retains the unpainted runtime across a workspace gap and shifts to managed polling',async(t)=>{
 const result=await exerciseEngineLoop(t,{stopAfter:3,onPoll(poll,state){
  state.ready=poll!==2;
  if(poll===1)state.paintOnApply=false;
  if(poll===3)state.painted=true;
 },onEvaluate:({kind})=>kind==='apply'?'disconnect':undefined});
 assert.deepEqual(result.calls.slice(3),[{poll:2,kind:'status'},{poll:3,kind:'status'},{poll:3,kind:'cleanup'}]);
 assert.deepEqual(result.delays,[120,1500,3000]);
 assert.equal(result.status.restoredPages,1);
});

test('a still-present ineligible target keeps cleanup pending after a rejected cleanup call',async(t)=>{
 const result=await exerciseEngineLoop(t,{stopAfter:4,onPoll(poll,state,page){
  state.ready=poll===1;
  if(poll===2)return [{...page,url:'https://example.invalid/'}];
  if(poll===3)state.style.isConnected=false;
 },onEvaluate({poll,kind}){
  if(poll===1&&kind==='apply')return 'disconnect';
  if(poll===3&&kind==='cleanup')return 'reject';
 }});
 assert.equal(result.connections,3);assert.equal(result.cleanups,1);assert.equal(result.status.restoredPages,0);
 assert.deepEqual(result.calls.slice(3),[{poll:3,kind:'status'},{poll:3,kind:'cleanup'},{poll:4,kind:'status'},{poll:4,kind:'cleanup'}]);
});

test('a target gone from the successful discovery response has no shutdown cleanup',async(t)=>{
 const result=await exerciseEngineLoop(t,{stopAfter:2,onPoll:poll=>poll===2?[]:undefined});
 assert.equal(result.connections,1);assert.equal(result.closed,true);
 assert.deepEqual(result.calls.map(call=>call.kind),['workspace','ownership','apply']);
 assert.equal(result.status.restoredPages,0);
});

test('a session failure reports nonzero after restoring the page and closing its connection',async(t)=>{
 const result=await exerciseEngineLoop(t,{failAfterApply:true});
 assert.equal(result.applied,true);assert.equal(result.closed,true);assert.equal(result.ownerChecks,1);
 assert.equal(result.status.restoredPages,1);assert.equal(result.status.status,'session-error-SESSION_PROBE_FAILED');
 assert.ok(result.events.some(event=>event.reason==='session-error-SESSION_PROBE_FAILED'));
 assert.equal(result.exitCode,1);
});

test('a confirmed ended Codex owner closes the client normally without further page access',async(t)=>{
 const result=await exerciseEngineLoop(t,{failAfterApply:true,ownerProbeError:'ESRCH'});
 assert.equal(result.applied,true);assert.equal(result.closed,true);assert.equal(result.status.restoredPages,0);
 assert.equal(result.status.status,'disabled');assert.notEqual(result.exitCode,1);
 assert.ok(result.events.some(event=>event.reason==='codex-exited'));
});

test('an inaccessible owner is not mistaken for a normally exited Codex',async(t)=>{
 const result=await exerciseEngineLoop(t,{failAfterApply:true,ownerProbeError:'EPERM'});
 assert.equal(result.status.status,'session-error-SESSION_PROBE_FAILED');assert.equal(result.exitCode,1);
 assert.equal(result.closed,true);
});
