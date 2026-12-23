'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {assessSources}=require('../integration-v1/release-v1/compatibility.cjs');
const contract=require('../integration-v1/release-v1/compatibility-contract.json');
const filename=require.resolve('../integration-v1/release-v1/engine.cjs');
const engine={exports:{}};
// Exercise the production probe without running the controller or opening a socket.
vm.runInNewContext(fs.readFileSync(filename,'utf8')+'\nmodule.exports.probe=managedStatus;',{
  module:engine,require,__dirname:path.dirname(filename),
});
const {applyExpression,probe,cleanupExpression}=engine.exports;
const compatible=assessSources([Object.values(contract.features).flat().map(group=>group[0]).join(' ')],contract);
const bundle='state.attached=true;window.__XIAOMU_NATIVE_SKIN_V1__={inspect:()=>({active:true}),cleanup(){delete window.__XIAOMU_NATIVE_SKIN_V1__}};';
function page(){
 const state={attached:false,marker:true,style:{isConnected:true,sheet:{disabled:false,cssRules:[{}],media:{mediaText:''}}},notice:''};
 const window={};
 const document={
  documentElement:{getAttribute:key=>key==='data-xiaomu-native-skin'&&state.attached&&state.marker?'v1':null},
  querySelectorAll:selector=>selector==='aside.app-shell-left-panel'?[{}]:[],
  querySelector:selector=>selector.startsWith('main:')||(state.attached&&selector.startsWith('#xiaomu-native-style-v1'))?{}:null,
  head:{contains:node=>node===state.style&&node.isConnected},
  getElementById:id=>state.attached&&id==='xiaomu-native-style-v1'?state.style:null,
  createElement:()=>({style:{},setAttribute(){},append(text){state.notice=text.textContent},remove(){state.notice=''}}),
  body:{append(){}},
 };
 const run=source=>vm.runInNewContext(source,{window,document,state});
 return {state,window,run,status:()=>run(probe('owner')),
  apply:(source=bundle,caps=compatible.capabilities)=>run(applyExpression(source,'owner',caps))};
}

test('static compatibility and a workspace are insufficient without an attached runtime',()=>{
 assert.equal(compatible.mode,'compatible');
 const p=page();
 assert.equal(p.status().ready,true);
 assert.equal(p.status().active,false);
 assert.equal(p.apply().painted,true);
 assert.equal(p.status().active,true);
 assert.equal(p.run(probe('foreign')).active,false);
 assert.equal(p.run(cleanupExpression('owner')),true);
 assert.equal(p.status().active,false);
});

for(const [name,mutate] of [
 ['missing runtime',p=>{delete p.window.__XIAOMU_NATIVE_SKIN_V1__}],
 ['inactive runtime',p=>{p.window.__XIAOMU_NATIVE_SKIN_V1__.inspect=()=>({active:false})}],
 ['replacement runtime',p=>{p.window.__XIAOMU_NATIVE_SKIN_V1__={...p.window.__XIAOMU_NATIVE_SKIN_V1__}}],
 ['detached style',p=>{p.state.style.isConnected=false}],
 ['replacement style',p=>{p.state.style={isConnected:true,sheet:{disabled:false}}}],
 ['missing stylesheet',p=>{p.state.style.sheet=null}],
 ['disabled stylesheet',p=>{p.state.style.sheet.disabled=true}],
 ['no palette marker',p=>{p.state.marker=false}],
]){
 test('ready shell does not prove loaded with '+name,()=>{
  const p=page();
  p.apply();
  mutate(p);
  const result=p.status();
  assert.equal(result.ready,true);
  assert.equal(result.owned,true);
  assert.equal(result.active,false,'steady state');
  assert.equal(p.apply().painted,false,'repeat attachment');
 });
}

test('a failed stylesheet on first attachment cannot report painted',()=>{
 const p=page();
 p.state.style.isConnected=false;
 assert.equal(p.apply().painted,false);
});

const partial={...compatible.capabilities,contextMenus:false};
test('a skipped bundle cannot announce a successful load',()=>{
 const p=page();
 p.state.marker=false;
 p.state.style=null;
 assert.equal(p.apply('',partial).active,false);
 assert.equal(p.state.notice,'');
});

test('an unpainted degraded page names the disabled module without claiming success',()=>{
 const p=page();
 p.state.marker=false;
 assert.equal(p.apply(bundle,partial).painted,false);
 assert.match(p.state.notice,/右键菜单/);
 assert.doesNotMatch(p.state.notice,/已加载/);
 p.state.marker=true;
 assert.equal(p.status().active,true);
});

test('painted degraded page still announces the disabled module and cleans up',()=>{
 const p=page();
 assert.equal(p.apply(bundle,partial).painted,true);
 assert.match(p.state.notice,/已加载.*右键菜单/);
 assert.equal(p.run(cleanupExpression('owner')),true);
 assert.equal(p.state.notice,'');
});
