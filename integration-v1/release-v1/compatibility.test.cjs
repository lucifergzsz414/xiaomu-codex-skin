'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {assessSources,inspectArchive}=require('./compatibility.cjs');
const productionContract=require('./compatibility-contract.json');
const sampleContract={schema:1,features:{core:[['fixture-core']],contextMenus:[['disableNative'],['showContextMenu']]}};

function withArchive(files,run,changeHeader=()=>{}){
 const root=fs.mkdtempSync(path.join(__dirname,'.compatibility-test-'));
 try{
  const header={files:{}},payload=[];let offset=0;
  for(const [file,value] of Object.entries(files)){
   const bytes=Buffer.from(value);const parts=file.split('/');let node=header;
   for(const part of parts.slice(0,-1))node=(node.files[part]??={files:{}});
   node.files[parts.at(-1)]={size:bytes.length,offset:String(offset)};payload.push(bytes);offset+=bytes.length;
  }
  changeHeader(header);
  const json=Buffer.from(JSON.stringify(header)),padding=Buffer.alloc((4-json.length%4)%4);
  const prefix=Buffer.alloc(16),headerSize=8+json.length+padding.length;
  prefix.writeUInt32LE(4,0);prefix.writeUInt32LE(headerSize,4);prefix.writeUInt32LE(headerSize-4,8);prefix.writeUInt32LE(json.length,12);
  const archive=path.join(root,'fixture.asar');fs.writeFileSync(archive,Buffer.concat([prefix,json,padding,...payload]));
  return run(archive);
 }finally{
  if(path.dirname(path.resolve(root))!==path.resolve(__dirname)||!path.basename(root).startsWith('.compatibility-test-'))throw Error('Unsafe fixture cleanup path');
  fs.rmSync(root,{recursive:true,force:true});
 }
}
function rspack(changes={}){
 return {
  'webview/index.html':'<!doctype html><script defer src="/assets/100.aaaaaaaaaa.js"></script>',
  'webview/assets/100.aaaaaaaaaa.js':'var r={};r.u=e=>"assets/async/"+e+"."+({200:"bbbbbbbbbb",300:"cccccccccc",400:"dddddddddd"})[e]+".js";r.miniCssF=e=>"assets/async/"+({500:"eeeeeeeeeeee"})[e]+".css";if(false){}else if(/^(500)$/.test(e))s[e]=0;else{load(r.u(e))};r.e(200);r.e(500);',
  'webview/assets/async/200.bbbbbbbbbb.js':'Promise.all([q.e(300)]).then(q.bind(q,123));',
  'webview/assets/async/300.cccccccccc.js':'/* fixture-core */ q.e(400);',
  'webview/assets/async/400.dddddddddd.js':'throw Error("DEPTH THREE MUST NOT BE READ OR EXECUTED")',
  'webview/assets/async/eeeeeeeeeeee.css':'/* fixture-css */',
  ...changes,
 };
}

test('legacy named Vite runtime assets retain the existing assessment',()=>withArchive({
 'webview/assets/app-initial-legacy.js':'fixture-core',
 'webview/assets/index-legacy.css':'fixture-css',
 'webview/assets/unrelated.js':'throw Error("must not execute")',
},archive=>{const result=inspectArchive(archive,sampleContract);assert.equal(result.core,true);assert.equal(result.assetsChecked,2);}));

test('numeric Rspack imports are inspected as data without executing lazy source',()=>withArchive(rspack(),archive=>{
 const result=inspectArchive(archive,sampleContract);assert.equal(result.core,true);assert.equal(result.assetsChecked,5);
 assert.equal(result.capabilities.contextMenus,false);
}));

test('numeric Rspack template loaders use literal chunk maps and matching parameters',()=>{
 const file='webview/assets/100.aaaaaaaaaa.js';
 const js='r.u=e=>`assets/async/${e}.${({200:"bbbbbbbbbb",300:"cccccccccc",400:"dddddddddd"})[e]}.js`;';
 const css='r.miniCssF=e=>`assets/async/${({500:"eeeeeeeeeeee"})[e]}.css`;';
 const imports='if(false){}else if(/^(500)$/.test(e))s[e]=0;else{load(r.u(e))};r.e(200);r.e(500);';
 withArchive(rspack({[file]:js+css+imports}),archive=>{
  const result=inspectArchive(archive,sampleContract);
  assert.equal(result.core,true);
  assert.equal(result.assetsChecked,5);
 });
 withArchive(rspack({[file]:js.replace('${e}','${e+0}')+css+imports}),archive=>{
  assert.throws(()=>inspectArchive(archive,sampleContract),/Unsupported runtime loader/);
 });
 withArchive(rspack({[file]:js+css.replace('[e]','[other]')+imports}),archive=>{
  assert.throws(()=>inspectArchive(archive,sampleContract),/Unsupported runtime CSS map/);
 });

 const runtimes=[js+css+imports,rspack()[file]];
 for(const runtime of runtimes){
  for(const malformed of [
   runtime.replace('r.u=','obj.r.u='),
   runtime.replace(/(\.js["`]);/,'$1+suffix;'),
  ]){
   assert.notEqual(malformed,runtime);
   withArchive(rspack({[file]:malformed}),archive=>{
    assert.throws(()=>inspectArchive(archive,sampleContract),/Unsupported runtime loader/);
   });
  }
  for(const malformed of [
   runtime.replace('r.miniCssF=','other_r.miniCssF='),
   runtime.replace('r.miniCssF=','obj.r.miniCssF='),
   runtime.replace(/(\.css["`]);/,'$1+suffix;'),
  ]){
   assert.notEqual(malformed,runtime);
   withArchive(rspack({[file]:malformed}),archive=>{
    assert.throws(()=>inspectArchive(archive,sampleContract),/Unsupported runtime CSS map/);
   });
  }
 }
});

test('5643 follows cached literal JS and CSS maps without executing the loader',()=>{
 const root='webview/assets/100.aaaaaaaaaa.js';
 const runtime='u.u=e=>542424===e?`assets/${e}.688a397e46.js`:`assets/async/${e}.${((__codex_chunks_21148 ??= {200:"bbbbbbbbbb",300:"cccccccccc",400:"dddddddddd"}))[e]}.js`,u.miniCssF=e=>`assets/async/${((__codex_chunks_206896 ??= {500:"eeeeeeeeeeee"}))[e]}.css`;if(false){}else if(/^(500)$/.test(e))s[e]=0;else{load(u.u(e))};u.e(542424);u.e(200);u.e(500);var __codex_chunks_21148;var __codex_chunks_206896;';
 const files=rspack({[root]:runtime,'webview/assets/542424.688a397e46.js':'throw Error("never execute");disableNative showContextMenu'});
 withArchive(files,archive=>{
  const result=inspectArchive(archive,sampleContract);
  assert.equal(result.mode,'compatible');
  assert.equal(result.assetsChecked,5); // entry, sibling, two async modules and CSS
 });
 for(const invalid of [
  runtime.replace('??=','||='),
  runtime.replace('21148 ??=', '21148.extra ??='),
  runtime.replace('u.miniCssF=', 'v.miniCssF='),
  runtime.replace('206896 ??=', '206896 ='),
  runtime.replace('[e]}.css','[other]}.css'),
  runtime.replace('bbbbbbbbbb','aaaaaaaaaa'),
  runtime.replace('200:"bbbbbbbbbb"', '200:"bbbbbbbbbb",200:"cccccccccc"'),
  runtime.replace('"bbbbbbbbbb"','run()'),
  runtime.replace('var __codex_chunks_21148;', 'var __codex_chunks_21148=other;'),
  runtime.replaceAll('__codex_chunks_206896','__codex_chunks_21148').replace('var __codex_chunks_21148;',''),
  '__codex_chunks_21148=other;'+runtime,
  runtime.replace('var __codex_chunks_21148;', '/* var __codex_chunks_21148; */'),
 ]){
  assert.notEqual(invalid,runtime);
  withArchive({...files,[root]:invalid},archive=>assert.throws(()=>inspectArchive(archive,sampleContract),/runtime/));
 }
});

test('2770 resolves explicit sibling chunks alongside the async map without executing them',()=>{
 const root='webview/assets/100.aaaaaaaaaa.js';
 const direct='webview/assets/361296.a7e8c9d0e0.js';
 const branch='361296===e?`assets/${e}.a7e8c9d0e0.js`:';
 const runtime='r.u=e=>'+branch+'314===e?`assets/${e}.1234567890.js`:`assets/async/${e}.${({200:"bbbbbbbbbb",300:"cccccccccc",400:"dddddddddd"})[e]}.js`,r.miniCssF=e=>`assets/async/${({500:"eeeeeeeeeeee"})[e]}.css`;if(false){}else if(/^(500)$/.test(e))s[e]=0;else{load(r.u(e))};r.e(361296);r.e(200);r.e(500);';
 const files=rspack({[root]:runtime,[direct]:'throw Error("never execute");r.e(314);','webview/assets/314.1234567890.js':'disableNative showContextMenu'});
 withArchive(files,archive=>{
  const result=inspectArchive(archive,sampleContract);
  assert.equal(result.mode,'compatible');
  assert.equal(result.assetsChecked,6);
 });
 for(const invalid of [branch.replace('===e','===x'),branch.replace('${e}','${e+1}'),branch.replace('assets/','assets/../'),branch+branch,branch.replace('361296','200'),branch.replace('a7e8c9d0e0','1111111111')]){
  withArchive({...files,[root]:runtime.replace(branch,invalid)},archive=>assert.throws(()=>inspectArchive(archive,sampleContract),/runtime/));
 }
 const missing={...files};delete missing[direct];
 for(const bad of [missing,{...missing,'webview/assets/async/361296.a7e8c9d0e0.js':files[direct]}]){
  withArchive(bad,archive=>assert.throws(()=>inspectArchive(archive,sampleContract),/runtime chunk/));
 }
});

test('2770 requires the native bridge and disableNative in the same asset',()=>{
 const menus=sources=>assessSources(sources,productionContract).capabilities.contextMenus;
 assert.equal(menus(['disableNative window.showNativeContextMenu']),true);
 assert.equal(menus(['disableNative','window.showNativeContextMenu']),false);
 assert.equal(menus(['disableNative other.showNativeContextMenu']),false);
 assert.equal(menus(['disableNative showContextMenu']),true);
});

test('minified numeric exponent chunk IDs are normalized as bounded integers',()=>{
 const files=rspack();files['webview/assets/100.aaaaaaaaaa.js']=files['webview/assets/100.aaaaaaaaaa.js'].replace('200:"bbbbbbbbbb"','2e2:"bbbbbbbbbb"').replace('r.e(200)','r.e(2e2)');
 withArchive(files,archive=>assert.equal(inspectArchive(archive,sampleContract).core,true));
 const duplicate=rspack();duplicate['webview/assets/100.aaaaaaaaaa.js']=duplicate['webview/assets/100.aaaaaaaaaa.js'].replace('200:"bbbbbbbbbb"','200:"bbbbbbbbbb",2e2:"bbbbbbbbbb"');
 withArchive(duplicate,archive=>assert.throws(()=>inspectArchive(archive,sampleContract)));
});

test('duplicate or cyclic imports are read once and completed capabilities stop traversal',()=>withArchive(rspack({
 'webview/assets/async/200.bbbbbbbbbb.js':'q.e(300);q.e(300);q.e(200);',
 'webview/assets/async/300.cccccccccc.js':'fixture-core disableNative showContextMenu;q.e(999999);',
}),archive=>assert.equal(inspectArchive(archive,sampleContract).assetsChecked,4)));

test('legacy composer signature and the paired new attributes are both supported',()=>{
 const common='app-shell-left-panel main-surface ProseMirror';
 assert.equal(assessSources([common+' _ComposerLayoutRoot_'],productionContract).core,true);
 assert.equal(assessSources([common+' composer-surface-chrome'],productionContract).core,true);
 assert.equal(assessSources([common+' data-composer-surface-variant data-composer-radius-variant'],productionContract).core,true);
 for(const attribute of ['data-composer-surface-variant','data-composer-radius-variant'])assert.equal(assessSources([common+' '+attribute],productionContract).core,false);
});

test('settings markers support the reviewed 3838 panel and keep unknown layouts disabled',()=>{
 for(const marker of ['data-settings-mobile-header','data-settings-panel-slug','data-settings-panel']){
  assert.equal(assessSources([marker+' general-settings'],productionContract).capabilities.pages,true);
 }
 for(const source of ['general-settings','data-settings-panel','unrelated-panel']){
  assert.equal(assessSources([source],productionContract).capabilities.pages,false);
 }
});

test('HTML scripts must be strict local asset paths',()=>{
 for(const src of ['https://example.invalid/assets/100.aaaaaaaaaa.js','//example.invalid/assets/100.aaaaaaaaaa.js','/assets/../100.aaaaaaaaaa.js','/assets/%2e%2e/100.aaaaaaaaaa.js','/assets/100.aaaaaaaaaa.js?x=1','/assets/100.aaaaaaaaaa.js#x']){
  withArchive(rspack({'webview/index.html':'<script src="'+src+'"></script>'}),archive=>assert.throws(()=>inspectArchive(archive,sampleContract)));
 }
});

test('a missing or ambiguous initial dependency fails closed',()=>{
 const missing=rspack();delete missing['webview/assets/async/200.bbbbbbbbbb.js'];
 withArchive(missing,archive=>assert.throws(()=>inspectArchive(archive,sampleContract)));
 withArchive(rspack({'webview/assets/async/200.1111111111.js':'duplicate'}),archive=>assert.throws(()=>inspectArchive(archive,sampleContract)));
});

test('CSS-only dependencies require the CSS map, physical asset and runtime JS-skip declaration',()=>{
 for(const mutate of [files=>{delete files['webview/assets/async/eeeeeeeeeeee.css'];},files=>{files['webview/assets/100.aaaaaaaaaa.js']=files['webview/assets/100.aaaaaaaaaa.js'].replace('/^(500)$/','/^(501)$/');},files=>{files['webview/assets/100.aaaaaaaaaa.js']=files['webview/assets/100.aaaaaaaaaa.js'].replace('500:"eeeeeeeeeeee"','501:"eeeeeeeeeeee"');}]){
  const files=rspack();mutate(files);withArchive(files,archive=>assert.throws(()=>inspectArchive(archive,sampleContract)));
 }
});

test('unrecognized startup loader formats and mismatched mapped hashes fail closed',()=>{
 withArchive(rspack({'webview/assets/100.aaaaaaaaaa.js':'r.e(200);'}),archive=>assert.throws(()=>inspectArchive(archive,sampleContract)));
 const wrong=rspack();wrong['webview/assets/100.aaaaaaaaaa.js']=wrong['webview/assets/100.aaaaaaaaaa.js'].replace('200:"bbbbbbbbbb"','200:"1111111111"');
 withArchive(wrong,archive=>assert.throws(()=>inspectArchive(archive,sampleContract)));
});

test('unpacked, linked, out-of-bounds and oversized selected files fail before reading contents',()=>{
 for(const changes of [{unpacked:true},{link:'elsewhere'},{offset:'999999999'},{size:24*1024*1024+1},{offset:'9007199254740992'},{size:-1}]){
  withArchive(rspack(),archive=>assert.throws(()=>inspectArchive(archive,sampleContract)),header=>Object.assign(header.files.webview.files.assets.files['100.aaaaaaaaaa.js'],changes));
 }
});

test('invalid ASAR names and oversized headers remain rejected',()=>{
 withArchive(rspack(),archive=>assert.throws(()=>inspectArchive(archive,sampleContract)),header=>{header.files.webview.files.assets.files['..']={size:0,offset:'0'};});
 withArchive(rspack(),archive=>{const fd=fs.openSync(archive,'r+');try{const size=Buffer.alloc(4);size.writeUInt32LE(16*1024*1024+1);fs.writeSync(fd,size,0,4,4);}finally{fs.closeSync(fd);}assert.throws(()=>inspectArchive(archive,sampleContract));});
});

test('selection is bounded by the existing asset count ceiling',()=>{
 const files=rspack(),ids=[];
 for(let id=1000;id<1260;id++){ids.push('r.e('+id+')');files['webview/assets/async/'+id+'.ffffffffff.js']='fixture-core';}
 files['webview/assets/100.aaaaaaaaaa.js']=files['webview/assets/100.aaaaaaaaaa.js'].replace('r.e(200);r.e(500);',ids.join(';')+';');
 const map=ids.map((_,index)=>(1000+index)+':"ffffffffff"').join(',');
 files['webview/assets/100.aaaaaaaaaa.js']=files['webview/assets/100.aaaaaaaaaa.js'].replace('200:"bbbbbbbbbb",300:"cccccccccc",400:"dddddddddd"',map);
 withArchive(files,archive=>assert.throws(()=>inspectArchive(archive,sampleContract)));
});

test('menu capability uses co-located feature tokens, independent of minified names or bytes',()=>{
 for(const source of ['function old(){return "disableNative showContextMenu"}', '({renamed:function(p){ /* changed implementation */ return p.disableNative&&bridge.showContextMenu(p.items)}})']){
  assert.equal(assessSources(['fixture-core',source],sampleContract).capabilities.contextMenus,true);
 }
 assert.equal(assessSources(['fixture-core disableNative','showContextMenu'],sampleContract).capabilities.contextMenus,false);
 for(const token of ['disableNative','showContextMenu'])assert.equal(assessSources(['fixture-core '+token],sampleContract).capabilities.contextMenus,false);
});

test('CLI reports the actual inspection error to stderr',()=>{
 const result=require('node:child_process').spawnSync(process.execPath,[path.join(__dirname,'compatibility.cjs'),path.join(__dirname,'does-not-exist.asar')],{encoding:'utf8'});
 assert.equal(result.status,1);assert.match(result.stderr,/Compatibility inspection failed: ENOENT/);assert.match(result.stderr,/does-not-exist\.asar/);
});
