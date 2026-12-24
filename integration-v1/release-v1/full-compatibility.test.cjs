const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {assessSources,inspectArchive}=require('./compatibility.cjs');
const base=()=>({schema:1,features:{core:[['fixture-core']],pages:[['fixture-settings']],contextMenus:[['disableNative'],['showContextMenu']]}});
function area(files,run,change=()=>{}){
 const root=fs.mkdtempSync(path.join(__dirname,'.full-compat-test-'));
 try{
  const h={files:{}},parts=[];let offset=0;
  for(const [name,text]of Object.entries(files)){let node=h;const names=name.split('/'),bytes=Buffer.from(text);for(const part of names.slice(0,-1))node=(node.files[part]??={files:{}});node.files[names.at(-1)]={size:bytes.length,offset:String(offset)};offset+=bytes.length;parts.push(bytes);}
  change(h);const json=Buffer.from(JSON.stringify(h)),pad=Buffer.alloc((4-json.length%4)%4),prefix=Buffer.alloc(16),size=8+json.length+pad.length;
  prefix.writeUInt32LE(4,0);prefix.writeUInt32LE(size,4);prefix.writeUInt32LE(size-4,8);prefix.writeUInt32LE(json.length,12);
  const archive=path.join(root,'sample.asar');fs.writeFileSync(archive,Buffer.concat([prefix,json,pad,...parts]));return run(archive);
 }finally{if(path.dirname(path.resolve(root))!==path.resolve(__dirname)||!path.basename(root).startsWith('.full-compat-test-'))throw Error('Unsafe fixture cleanup');fs.rmSync(root,{recursive:true,force:true});}
}
const entry='webview/assets/app-initial-fixture.js',lazy='webview/assets/async/lazy-new-name.js';
const menu='disableNative showContextMenu';

test('literal lazy imports discover capabilities after renamed or changed builds',()=>{
 for(const name of ['lazy-new-name.js','another-build.js'])area({
  [entry]:`fixture-core;import("./async/${name}");`,
  ['webview/assets/async/'+name]:'/* changed bytes */ fixture-settings '+menu,
 },file=>{
  const result=inspectArchive(file,base());assert.equal(result.mode,'compatible');assert.deepEqual(result.disabled,[]);assert.equal(result.assetsChecked,2);
 });
});

test('literal imports may continue beyond two waves and terminate cycles',()=>area({
 [entry]:'fixture-core;import("./async/one.js");',
 'webview/assets/async/one.js':'export {x} from "./two.js";',
 'webview/assets/async/two.js':'import("./three.js");import("./one.js");',
 'webview/assets/async/three.js':'fixture-settings '+menu,
},file=>{const result=inspectArchive(file,base());assert.equal(result.mode,'compatible');assert.equal(result.assetsChecked,4);}));

test('unreferenced lazy assets are not admitted just because they contain feature tokens',()=>area({
 [entry]:'fixture-core', [lazy]:'fixture-settings '+menu,
},file=>{const result=inspectArchive(file,base());assert.deepEqual(result.disabled,['pages','contextMenus']);assert.equal(result.assetsChecked,1);}));

test('missing or changed capability tokens disable only the affected module',()=>area({
 [entry]:'fixture-core;import("./async/lazy-new-name.js");', [lazy]:'fixture-settings disableNative',
},file=>{const result=inspectArchive(file,base());assert.equal(result.core,true);assert.equal(result.capabilities.pages,true);assert.deepEqual(result.disabled,['contextMenus']);assert.equal(result.mode,'degraded');}));

test('removed byte profiles and small version-count caps are not compatibility gates',()=>{
 const contract={...base(),menu:{variants:Array(20).fill({sha256:'old'})},resourceProfiles:Array(20).fill({id:'historical'})};
 assert.equal(assessSources(['fixture-core fixture-settings '+menu],contract).mode,'compatible');
});

test('archive-relative imports cannot escape assets or select linked or unpacked files',()=>{
 for(const target of ['../../outside.js','./async/../../outside.js','./async/evil\\file.js'])area({
  [entry]:`fixture-core;import("${target}");`,
 },file=>assert.throws(()=>inspectArchive(file,base()),/Invalid runtime import path/));
 for(const change of [{link:'outside.js'},{unpacked:true},{offset:'999999999'}])area({
  [entry]:'fixture-core;import("./async/lazy-new-name.js");',[lazy]:'fixture-settings '+menu,
 },file=>assert.throws(()=>inspectArchive(file,base())),h=>Object.assign(h.files.webview.files.assets.files.async.files['lazy-new-name.js'],change));
});

test('capability discovery never executes application source',()=>area({
 [entry]:'fixture-core;import("./async/lazy-new-name.js");',
 [lazy]:'fixture-settings '+menu+';globalThis.__FULL_COMPAT_OFFICIAL_EXECUTED__=true;throw Error("do not execute");',
},file=>{assert.equal(inspectArchive(file,base()).mode,'compatible');assert.equal(globalThis.__FULL_COMPAT_OFFICIAL_EXECUTED__,undefined);}));

test('ASAR total read budget applies equally to feature-based discovery',()=>{
 const source=' '.repeat(20*1024*1024),files={[entry]:'fixture-core;import("./async/0.js");'};
 for(let index=0;index<5;index++)files['webview/assets/async/'+index+'.js']=source+`import("./${index+1}.js");`;
 area(files,file=>assert.throws(()=>inspectArchive(file,base()),/ASAR asset limit/));
});

// Exercise the PowerShell receipt writer and the Node verifier against the same files.
test('Store renderer archive selection and receipt validation agree on legacy and split packages',{skip:process.platform!=='win32'},t=>{
 const contract=require('./compatibility-contract.json');
 const markers=Object.values(contract.features).flat().map(group=>group[0]).join(' ');
 area({[entry]:markers},seed=>{
  const root=path.dirname(seed),resources=path.join(root,'resources');
  fs.mkdirSync(resources);
  const app=path.join(resources,'app.asar'),webview=path.join(resources,'webview.asar');
  const cache=path.join(root,'compatibility.json');
  fs.copyFileSync(seed,app);
  for(const file of ['compatibility-contract.json','compatibility.cjs'])fs.copyFileSync(path.join(__dirname,file),path.join(root,file));
  const quote=value=>"'"+value.replaceAll("'","''")+"'";
  function manager(command){
   const script=`$ErrorActionPreference='Stop'
    $env:PSModulePath=Join-Path $PSHOME 'Modules'
    $ProgressPreference='SilentlyContinue'
    $root=${quote(root)}
    $node=${quote(process.execPath)}
    $hostArchive=${quote(app)}
    $compatibilityFile=${quote(cache)}
    $codex=[pscustomobject]@{PackageFullName='fixture';Version='test'}
    $exeHash='fixture-hash'
    $tokens=$null;$errors=$null
    $ast=[Management.Automation.Language.Parser]::ParseFile(${quote(path.join(__dirname,'manager.ps1'))},[ref]$tokens,[ref]$errors)
    if($errors.Count){throw 'Manager syntax error'}
    foreach($name in @('Write-ManagerDiagnostic','Get-RendererArchive','Test-ArchiveIdentity','Test-CompatibilityIdentity','Get-Compatibility')){
     $definition=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -ceq $name},$true)
     . ([scriptblock]::Create($definition.Extent.Text))
    }
    ${command} | ConvertTo-Json -Depth 6 -Compress`;
   const shell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
   const output=require('node:child_process').execFileSync(shell,['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,timeout:15000,stdio:'pipe'});
   return JSON.parse(output);
  }
  const context={module:{exports:{}},__dirname,require(name){
   if(name==='node:child_process')return {execFileSync(file){assert.equal(file,path.join(root,'owner-check.exe'));return 'verified';}};
   return require(name);
  }};
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'engine.cjs'),'utf8'),context);
  const verify=receipt=>context.module.exports.verifyIdentity(root,{executable:path.join(root,'Codex.exe')},receipt);
  function checkBoth(receipt,valid){
   fs.writeFileSync(cache,JSON.stringify(receipt));
   assert.equal(manager('Test-CompatibilityIdentity (Get-Content -LiteralPath $compatibilityFile -Raw|ConvertFrom-Json)'),valid);
   if(valid)verify(receipt);else assert.throws(()=>verify(receipt),{code:'COMPONENT_CHANGED'});
  }
  const legacy=manager('Get-Compatibility');
  assert.equal(legacy.mode,'compatible');assert.equal(legacy.hostArchive,undefined);checkBoth(legacy,true);
  fs.mkdirSync(webview);checkBoth(legacy,true);fs.rmdirSync(webview);
  try{fs.symlinkSync(seed,webview,'file');}
  catch(error){
   if(error.code!=='EPERM')throw error;
   t.diagnostic('File symlinks require a Windows privilege. Checking a real NTFS junction.');
   const target=path.join(root,'junction-target');fs.mkdirSync(target);fs.symlinkSync(target,webview,'junction');
  }
  checkBoth(legacy,true);fs.unlinkSync(webview);
  fs.copyFileSync(seed,webview);
  // Some Windows versions expose WOF files with ReparsePoint set and no link type.
  const wofSelection=manager(`function Get-Item($LiteralPath,[switch]$Force,$ErrorAction){
   $info=Microsoft.PowerShell.Management\\Get-Item @PSBoundParameters
   if($info.Name -ceq 'webview.asar'){
    $info|Add-Member -Force -NotePropertyName Attributes -NotePropertyValue ([IO.FileAttributes]::ReparsePoint)
    if($null -ne $info.LinkType){throw 'WOF fixture must be a regular file'}
   }
   $info
  }
  (Get-RendererArchive).Name`);
  assert.equal(wofSelection,'webview.asar');
  checkBoth(legacy,false);
  // This host no longer contains renderer assets. Only webview.asar can pass the contract.
  fs.writeFileSync(app,'host');
  const split=manager('Get-Compatibility');
  assert.equal(split.mode,'compatible');assert.equal(split.archiveSize,fs.statSync(webview).size);
  assert.equal(split.hostArchive.size,4);checkBoth(split,true);
  // A receipt path must never redirect either verifier.
  const redirected={...split,archivePath:seed,hostArchive:{...split.hostArchive,path:seed}};
  fs.appendFileSync(webview,'changed');
  checkBoth(redirected,false);
  const updated=manager('Get-Compatibility');
  checkBoth(updated,true);
  fs.utimesSync(app,new Date(),new Date(Date.now()-60_000));checkBoth(updated,false);
  fs.unlinkSync(webview);
  checkBoth(split,false);
 });
});
const installedArchives=[
 ['26.1218.6710.0','C:/Program Files/WindowsApps/OpenAI.Codex_26.1218.6710.0_x64__2p2nqsd0c76g0/app/resources/webview.asar'],
 ['26.1218.5643.0','C:/Program Files/WindowsApps/OpenAI.Codex_26.1218.5643.0_x64__2p2nqsd0c76g0/app/resources/webview.asar'],
 ['26.1215.9514.0','C:/Program Files/WindowsApps/OpenAI.Codex_26.1215.9514.0_x64__2p2nqsd0c76g0/app/resources/webview.asar'],
 ['26.1120.6357.0','C:/Program Files/WindowsApps/OpenAI.Codex_26.1120.6357.0_x64__2p2nqsd0c76g0/app/resources/app.asar'],
 ['26.1123.13983.0','C:/Program Files/WindowsApps/OpenAI.Codex_26.1123.13983.0_x64__2p2nqsd0c76g0/app/resources/webview.asar'],
 ['26.1201.5006.0','C:/Program Files/WindowsApps/OpenAI.Codex_26.1201.5006.0_x64__2p2nqsd0c76g0/app/resources/webview.asar'],
 ['26.1209.2770.0','C:/Program Files/WindowsApps/OpenAI.Codex_26.1209.2770.0_x64__2p2nqsd0c76g0/app/resources/webview.asar'],
 ['26.1209.5187.0','C:/Program Files/WindowsApps/OpenAI.Codex_26.1209.5187.0_x64__2p2nqsd0c76g0/app/resources/webview.asar'],
];
const validatedVersion=process.env.XIAOMU_CODEX_VALIDATED_VERSION;
const activeArchives=validatedVersion?installedArchives.filter(([version])=>version===validatedVersion):installedArchives;
assert.ok(activeArchives.length,'No compatibility archive fixture for Store Codex '+validatedVersion);
for(const [version,installed] of activeArchives){
 const build=version.split('.')[2];
 const supplied=process.env['XIAOMU_CODEX_'+build+'_ASAR'];
 const archive=supplied||installed;
 if(!validatedVersion&&!supplied&&!fs.existsSync(archive))continue;
 test('Store '+build+' renderer archive satisfies every static capability',()=>{
  const result=inspectArchive(archive,require('./compatibility-contract.json'));
  assert.equal(result.core,true);
  assert.deepEqual(result.capabilities,{
   core:true,sidebar:true,pages:true,panels:true,overlays:true,contextMenus:true,
  });
  assert.equal(result.mode,'compatible');
  assert.deepEqual(result.disabled,[]);
 });
}
