'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const vm=require('node:vm');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {createHash}=require('node:crypto');
const {chromium}=require(process.env.XIAOMU_PLAYWRIGHT_MODULE||'playwright');
const release=path.resolve(__dirname,'../integration-v1/release-v1');
const {assessSources}=require(path.join(release,'compatibility.cjs'));

test('offline skin -> status.json -> manager and clean-environment reader', {timeout:45000},async t=>{
 const root=fs.mkdtempSync(path.join(__dirname,'.flow-'));
 const file=name=>path.join(root,name);
 const shell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
 const monitor=spawn(shell,['-NoProfile','-NonInteractive','-File',path.join(__dirname,'xm16-l4-runtime.ps1'),'-Observe',path.basename(root)],
  {windowsHide:true,stdio:['pipe','pipe','inherit']});
 const finished=new Promise(resolve=>monitor.once('close',resolve));
 const lines=createInterface({input:monitor.stdout})[Symbol.asyncIterator]();
 t.after(async()=>{
  monitor.stdin.end();
  const code=await finished;
  fs.rmSync(root,{recursive:true});
  assert.equal(code,0);
 });
 assert.equal((await lines.next()).value,'locked');
 const browser=await chromium.launch({headless:true,executablePath:process.env.XIAOMU_CHROMIUM_PATH});
 t.after(()=>browser.close());
 const page=await browser.newPage({offline:true,serviceWorkers:'block'});
 await page.route('**/*',route=>route.abort());
 await page.setContent(`<!doctype html><html data-theme="dark"><style>
   body{display:flex;background:white} aside{width:200px} main{width:600px}
   aside,main{height:600px} .composer-surface-chrome{height:80px}
   </style><aside class="app-shell-left-panel"></aside><main data-app-shell-main-surface>
   <div class="composer-surface-chrome"><textarea>fixture</textarea></div></main></html>`);
 await page.evaluate(()=>{window.original=document.querySelector('main').cloneNode(true)});
 const steps=[
  ['dark',false,()=>{}],
  ['light',true,()=>{document.documentElement.dataset.theme='light'}],
  ['remount',true,()=>{document.querySelector('main').replaceWith(original.cloneNode(true))}],
  ['disabled',false,()=>{document.getElementById('xiaomu-native-style-v1').sheet.disabled=true}],
  ['restored',true,()=>{document.getElementById('xiaomu-native-style-v1').sheet.disabled=false}],
  ['dark again',false,()=>{document.documentElement.dataset.theme='dark'}],
  ['light again',true,()=>{document.documentElement.dataset.theme='light'}],
 ];
 const archive=file('resources/app.asar');
 fs.mkdirSync(file('resources'));
 fs.writeFileSync(archive,'fixture');
 const stat=fs.statSync(archive,{bigint:true});
 const identity={pid:123,session:1,startUtc:new Date().toISOString(),executable:file('fixture.exe')};
 const contract=fs.readFileSync(path.join(release,'compatibility-contract.json'));
 const sample=Object.values(JSON.parse(contract).features).flat().map(group=>group[0]).join(' ');
 const compatibility=assessSources([sample],JSON.parse(contract));
 assert.equal(compatibility.mode,'compatible');
 fs.writeFileSync(file('compatibility-contract.json'),contract);
 fs.writeFileSync(file('compatibility.json'),JSON.stringify({...compatibility,packageVersion:'26.1209.5187.0',
  archiveSize:String(stat.size),archiveMtimeFileTimeUtc:String(stat.mtimeNs/100n+116444736000000000n),
  contractSha256:createHash('sha256').update(contract).digest('hex')}));
 fs.writeFileSync(file('manifest.json'),'{"version":"fixture"}');
 fs.copyFileSync(path.join(release,'../native-v1/native-skin.js'),file('skin.js'));
 for(const script of ['caption-contrast.cjs','guardian-compat.cjs'])fs.copyFileSync(path.join(release,script),file(script));

 // Substitute only the host process, transport and clock. No listener or real client.
 const target={id:'fixture',type:'page',url:'app://fixture/workspace',webSocketDebuggerUrl:'ws://127.0.0.1:9335/devtools/page/fixture'};
 const transport={open:true,close(){this.open=false},async call(method,{expression}){
  assert.equal(method,'Runtime.evaluate');
  return {result:{value:await page.evaluate(expression)}};
 }};
 const snapshots=[];
 let index=0;
 const context={module:{exports:{}},__dirname:root,Buffer,URL,AbortSignal,console,
  process:{pid:345,argv:['node','fixture',Buffer.from(JSON.stringify(identity)).toString('base64')],kill(){throw Error('Unexpected owner query')}},
  require:name=>name==='node:child_process'?{execFileSync(){return 'verified'}}:require(name),
  transport,
  fetch:async()=>({ok:true,json:async()=>[target]}),
  setTimeout(done){
   if(index>=steps.length)throw Error('Unexpected poll');
   snapshots.push(JSON.parse(fs.readFileSync(file('status.json'))));
   observe(index++).then(done,err=>{failure=err;fs.writeFileSync(file('stop.flag'),'stop');done()});
  }
 };
 let failure;
 async function observe(i){
  const [name,active]=steps[i],state=snapshots[i];
  const color=await page.evaluate(()=>getComputedStyle(document.body).backgroundColor);
  monitor.stdin.write('read\n');
  const result=(await lines.next()).value;
  t.diagnostic([name,color,state.status,state.activePages,result].join(' | '));
  assert.equal(state.compatibility,'compatible');
  assert.equal(color,active?'rgb(237, 243, 231)':'rgb(255, 255, 255)');
  assert.equal(state.activePages,Number(active));
  assert.equal(state.status,active?'active':'waiting-for-native-workspace');
  assert.equal(result,active?'active,active':'waiting-for-native-workspace,checking');
  if(i===steps.length-1){fs.writeFileSync(file('stop.flag'),'stop');return}
  await page.evaluate(steps[i+1][2]);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
 }
 const code=fs.readFileSync(path.join(release,'engine.cjs'),'utf8');
 vm.runInNewContext(code+'\nconnect=async()=>transport; module.exports.runFixture=run;',context);
 await context.module.exports.runFixture();
 if(failure)throw failure;
 assert.equal(snapshots.length,steps.length);
 const final=JSON.parse(fs.readFileSync(file('status.json')));
 assert.equal(final.status,'disabled');
 assert.equal(final.restoredPages,1);
 assert.equal(await page.locator('textarea').inputValue(),'fixture');
 assert.equal(await page.locator('#xiaomu-native-style-v1,[data-xiaomu-native-part],[data-xiaomu-native-skin]').count(),0);
 assert.equal(await page.evaluate(()=>getComputedStyle(document.body).backgroundColor),'rgb(255, 255, 255)');
 monitor.stdin.write('read\n');
 assert.equal((await lines.next()).value,'stopping,stopping');
});
