'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'context-menus.js'),'utf8');
const registry=require('./native-menu-profiles.json');
function x(){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus useState( useState(';}
const sameNameWrongHash=function x(){return 'an unrelated component';};
const differentLength=function x(){return 'short';};
function Legacy(){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus useState( useState( legacy';}
function profile(layout='codex-3384'){return registry.profiles.find(p=>p.layout===layout);}
class Element {
 constructor(){this.nodeType=1;this.isConnected=true;this.parentElement=null;this.parentNode=null;this.childNodes=[];this.attributes=new Map();this.__reactFiberFixture=null;}
 getAttribute(k){return this.attributes.get(k)||null;} setAttribute(k,v){this.attributes.set(k,v);} hasAttribute(k){return this.attributes.has(k);} removeAttribute(k){this.attributes.delete(k);}
 closest(){return null;} querySelector(){return null;} contains(n){return n===this||this.childNodes.includes(n);} append(...children){for(const c of children){c.parentNode=c.parentElement=this;this.childNodes.push(c);}} prepend(n){n.parentNode=n.parentElement=this;this.childNodes.unshift(n);} remove(){this.isConnected=false;}
 getBoundingClientRect(){return {left:0,bottom:20,width:100,height:20};} focus(){}
}
function skinRoot(){
 const root=new Element();root.setAttribute('data-xiaomu-native-skin','v1');return root;
}
function setup({variants=registry.profiles,type=x,decoys=[],badCache=false,fixtureProfile=profile()}={}) {
 const listeners={contextmenu:[],keydown:[]},frames=[],host=new Element(),menus=[],events=[],queries={seed:0,menus:0};
 let calls=0,closeCalls=0;const closeArguments=[];
 const {cacheLength:length,nativeIndex,closeIndex}=fixtureProfile;
 const cache=Array(length).fill(null);cache[nativeIndex]=true;cache[closeIndex]=(...args)=>{closeArguments.push(args);closeCalls++;menu.memoizedState.next.memoizedState=null;};
 const menu={type,memoizedProps:{children:{props:{}},items:[]},flags:0,updateQueue:{memoCache:{data:[cache]}},child:null,return:null};
 function hook(items){const lastRef={memoizedState:{current:undefined}},actionState={memoizedState:null,queue:{dispatch(){}},next:lastRef};return {memoizedState:items,queue:{dispatch:update=>{calls++;menu.memoizedState=hook(update(menu.memoizedState.memoizedState));cache[nativeIndex]=menu.memoizedProps.disableNative!==true;}},next:{memoizedState:null,queue:{dispatch(){}},next:{memoizedState:{create(){}},next:{memoizedState:{current:null},next:fixtureProfile.actionState?actionState:lastRef}}}};}
 menu.memoizedState=hook([]);if(badCache)cache.pop();
 const root={tag:3,stateNode:{current:null},flags:0};root.stateNode.current=root;menu.return=root;root.child=menu;
 let inner=menu;for(const decoy of decoys){const f={type:decoy,flags:0,return:inner};inner.child=f;inner=f;}
 const dom={type:'div',stateNode:host,flags:0,return:inner};inner.child=dom;host.__reactFiberFixture=dom;
 let seed=host,fiberReads=0;
 for(const fiber of [menu,dom]){let parent=fiber.return;Object.defineProperty(fiber,'return',{configurable:true,get(){fiberReads++;return parent;},set(value){parent=value;}});}
 const document={documentElement:skinRoot(),addEventListener:(name,f)=>listeners[name].push(f),removeEventListener:(name,f)=>{listeners[name]=listeners[name].filter(x=>x!==f);},querySelector:()=>{queries.seed++;return seed;},querySelectorAll:()=>{queries.menus++;return menus;}};
 function fire(e){for(const f of [...listeners[e.type]]){f(e);if(e.stopped)break;}if(!e.stopped&&e.synthetic){events.push(e);menu.memoizedState.next.memoizedState='dropdown';}}
 class MouseEvent {constructor(type,init){Object.assign(this,init);this.type=type;this.target=host;this.synthetic=true;this.prevented=false;}preventDefault(){this.prevented=true;}stopImmediatePropagation(){this.stopped=true;}}
 host.dispatchEvent=fire;
 const context={config:{nativeMenus:variants,portrait:'fixture'},document,window:{getSelection:()=>({isCollapsed:true})},getComputedStyle:()=>({display:'block',visibility:'visible'}),MouseEvent,KeyboardEvent:MouseEvent,innerWidth:1000,innerHeight:800,requestAnimationFrame:f=>{frames.push(f);return frames.length;},schedule(){},element:()=>new Element()};
 const create=vm.runInNewContext(source+';createContextMenuSkin',context);const skin=create();
 function open(keyboard=false){const e={type:keyboard?'keydown':'contextmenu',key:keyboard?'ContextMenu':undefined,target:host,button:2,buttons:2,clientX:8,clientY:8,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}};fire(e);return e;}
 function flushFrames(){for(let i=0;frames.length&&i<30;i++)frames.shift()();assert.equal(frames.length,0);}
 return {skin,menu,host,menus,root:document.documentElement,queries,listeners,events,open,flushFrames,closeArguments,window:context.window,get calls(){return calls;},get closeCalls(){return closeCalls;},get fiberReads(){return fiberReads;},set seed(value){seed=value;}};
}
async function ready(fixture){fixture.skin.sync();await new Promise(resolve=>setImmediate(resolve));fixture.skin.sync();}
test('structural menu layouts share one DOM read per aggregate sync and open check',()=>{
 const f=setup();
 f.skin.sync();
 assert.deepEqual(f.queries,{seed:1,menus:1});
 assert.equal(f.skin.hasOpenMenu(),false);
 assert.deepEqual(f.queries,{seed:1,menus:2});
 f.skin.clear();
});

test('empty menu layouts probe a stable seed once, then perform no Fiber traversal across repeated syncs',()=>{
 const f=setup();f.skin.sync();
 const first=f.fiberReads;assert.ok(first>0);
 for(let round=0;round<100;round++)f.skin.sync();
 console.log(JSON.stringify({metric:'empty-menu-seed-parent-reads',layouts:registry.profiles.length,rounds:100,initial:first,repeated:f.fiberReads-first}));
 assert.equal(f.fiberReads-first,0);assert.equal(f.skin.inspect().ready,true);
 f.open();f.flushFrames();f.menus.push(f.host);f.skin.sync();
 assert.equal(f.skin.inspect().styled,1);assert.equal(f.skin.hasOpenMenu(),true);f.skin.clear();
});

test('closed menu records resolve their current Fiber once per sync and remain reversible',()=>{
 const f=setup();f.skin.sync();
 f.open();f.flushFrames();f.menus.push(f.host);f.skin.sync();
 f.menu.memoizedState.next.memoizedState=null;f.menus.length=0;f.skin.sync();
 const before=f.fiberReads;
 for(let round=0;round<100;round++){assert.equal(f.skin.hasOpenMenu(),false);f.skin.sync();}
 const repeated=f.fiberReads-before;
 console.log(JSON.stringify({metric:'closed-menu-parent-reads',rounds:100,repeated}));
 assert.equal(repeated,200);
 assert.equal(f.open().prevented,undefined);f.menu.memoizedState.next.memoizedState='dropdown';assert.equal(f.skin.hasOpenMenu(),true);
 f.skin.clear();assert.equal(f.menu.memoizedProps.disableNative,undefined);
});

test('a replacement seed or attached host Fiber is probed again without caching unmounted attachments',()=>{
 const f=setup(),attachment=f.host.__reactFiberFixture;
 f.host.__reactFiberFixture=null;f.skin.sync();assert.equal(f.skin.inspect().ready,false);
 f.host.__reactFiberFixture=attachment;f.skin.sync();assert.equal(f.skin.inspect().ready,true);
 const before=f.fiberReads,newSeed=new Element();newSeed.__reactFiberFixture=attachment;f.seed=newSeed;
 f.skin.sync();assert.ok(f.fiberReads>before);
 const replacement={...attachment,stateNode:newSeed};f.menu.child=replacement;newSeed.__reactFiberFixture=replacement;
 const replaced=f.fiberReads;f.skin.sync();assert.ok(f.fiberReads>replaced);
 const stable=f.fiberReads;f.skin.sync();assert.equal(f.fiberReads,stable);f.skin.clear();
});

test('an idle seed probe never substitutes cached component validation for the live opening event',()=>{
 const f=setup({type:sameNameWrongHash});f.skin.sync();
 for(let round=0;round<10;round++)f.skin.sync();
 f.menu.type=x;
 assert.equal(f.open().prevented,true);f.flushFrames();assert.equal(f.events.length,1);f.skin.clear();
});

test('aggregate menu snapshots refresh between calls and retain native replay and cleanup',async()=>{
 const f=setup();await ready(f);
 assert.equal(f.skin.hasOpenMenu(),false);
 assert.equal(f.open().prevented,true);f.flushFrames();
 f.menus.push(f.host);
 assert.equal(f.skin.hasOpenMenu(),true);
 f.skin.sync();assert.equal(f.skin.inspect().styled,1);
 f.menu.memoizedState.next.memoizedState=null;f.menus.length=0;
 assert.equal(f.skin.hasOpenMenu(),false);
 f.skin.sync();assert.equal(f.skin.inspect().styled,0);
 f.skin.clear();assert.equal(f.menu.memoizedProps.disableNative,undefined);
 assert.equal(f.listeners.contextmenu.length,0);assert.equal(f.listeners.keydown.length,0);
});

test('reviewed structural layouts have no version or hash pins',()=>{
 assert.equal(registry.schema,2);
 assert.deepEqual(registry.profiles.map(p=>p.cacheLength),[143,98,98,171,80,175,177,218]);
 for(const profile of registry.profiles)assert.equal(Object.keys(profile).some(k=>/sha256|functionLength|appVersion/.test(k)),false);
});

test('2228 action-state hook keeps native callback payloads and menu cleanup intact',async()=>{
 const type=({t:function(e){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus useState( useState( useState(';}}).t,f=setup({type,fixtureProfile:profile('codex-2228')});
 const onSelect=()=>{},items=[{id:'copy',submenu:[{id:'copy-file',onSelect}]}];f.menu.memoizedProps.items=items;
 await ready(f);assert.equal(f.skin.inspect().ready,true);assert.equal(f.open().prevented,true);f.flushFrames();
 assert.equal(f.events.length,1);assert.equal(f.menu.memoizedProps.items,items);assert.equal(f.menu.memoizedProps.items[0].submenu[0].onSelect,onSelect);
 f.skin.clear();assert.equal(f.closeCalls,1);assert.equal(f.menu.memoizedProps.disableNative,undefined);assert.equal(f.listeners.contextmenu.length,0);
});

test('2228 rejects missing action-state dispatch and a legacy hook chain',async()=>{
 const type=({t:function(e){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus useState( useState( useState(';}}).t;
 for(const malformed of ['dispatch','legacy']){
  const f=setup({type,fixtureProfile:profile('codex-2228')});
  const firstRef=f.menu.memoizedState.next.next.next;
  if(malformed==='dispatch')firstRef.next.queue=null;else firstRef.next=firstRef.next.next;
  await ready(f);assert.equal(f.open().prevented,undefined);assert.equal(f.calls,0);assert.equal(f.menu.memoizedProps.disableNative,undefined);f.skin.clear();
 }
});
test('new menu profile converts once and preserves its own replay and cleanup',async()=>{
 const f=setup();await ready(f);assert.equal(f.skin.inspect().ready,true);const event=f.open();assert.equal(event.prevented,true);f.flushFrames();assert.equal(f.events.length,1);assert.equal(f.skin.inspect().converted,1);assert.equal(f.skin.inspect().switches,1);f.skin.clear();assert.equal(f.menu.memoizedProps.disableNative,undefined);assert.equal(f.closeCalls,1);assert.equal(f.listeners.contextmenu.length,0);assert.equal(f.listeners.keydown.length,0);
});
test('the reviewed property initializer has an inferred name and reuses native menu replay',async()=>{
 const type=({t:function(e){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus useState( useState(';}}).t;assert.equal(type.name,'t');assert.match(type.toString(),/^function\(/);
 const f=setup({type});await ready(f);assert.equal(f.skin.inspect().ready,true);
 assert.equal(f.open().prevented,true);f.flushFrames();assert.equal(f.events.length,1);f.skin.clear();
});

test('same-name components with different source lengths use the same reviewed layout once',async()=>{
 const oldType=({t:function(e){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus useState( useState(';}}).t,newType=({t:function(e){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus useState( useState( changed source';}}).t;
 assert.notEqual(oldType.toString().length,newType.toString().length);
 for(const type of [oldType,newType]){
  const f=setup({type});await ready(f);
  assert.equal(f.open().prevented,true);f.flushFrames();assert.equal(f.calls,1);assert.equal(f.events.length,1);assert.equal(f.skin.inspect().converted,1);
  f.skin.clear();assert.equal(f.listeners.contextmenu.length,0);
 }
});
test('wrong-length same-name descendants never shadow the verified menu ancestor',async()=>{
 const f=setup({decoys:[differentLength]});await ready(f);assert.equal(f.skin.inspect().ready,true);assert.equal(f.open().prevented,true);f.flushFrames();assert.equal(f.events.length,1);f.skin.clear();
});
test('same-name unrelated descendants never shadow a verified ancestor',async()=>{
const f=setup({decoys:[sameNameWrongHash]});await ready(f);assert.equal(f.skin.inspect().ready,true);assert.equal(f.open().prevented,true);f.flushFrames();assert.equal(f.events.length,1);f.skin.clear();
});
test('an unreviewed component preserves the original native event',async()=>{
 const f=setup({type:sameNameWrongHash});await ready(f);assert.equal(f.skin.inspect().ready,false);assert.equal(f.open().prevented,undefined);assert.equal(f.calls,0);assert.equal(f.menu.memoizedProps.disableNative,undefined);f.skin.clear();
});
test('wrong hook cache shape preserves the original native event',async()=>{
 const f=setup({badCache:true});await ready(f);assert.equal(f.open().prevented,undefined);assert.equal(f.calls,0);f.skin.clear();
});
test('6573 retains its own layout and 6621 shares the 3384 layout',async()=>{
 for(const layout of ['codex-6573','codex-3384']){const f=setup({fixtureProfile:profile(layout),type:Legacy});await ready(f);assert.equal(f.skin.inspect().ready,true);assert.equal(f.open().prevented,true);f.flushFrames();assert.equal(f.events.length,1);f.skin.clear();assert.equal(f.closeCalls,1);}
});

test('keyboard opening preserves the original action and submenu payload objects',async()=>{
 const f=setup(),onSelect=()=>{},submenu=[{id:'copy-file',onSelect}],items=[{id:'rename',onSelect},{id:'copy',submenu}],getItems=async()=>items;
 f.menu.memoizedProps.items=items;f.menu.memoizedProps.getItems=getItems;await ready(f);
 assert.equal(f.open(true).prevented,true);f.flushFrames();assert.equal(f.events.length,1);
 assert.equal(f.menu.memoizedProps.items,items);assert.equal(f.menu.memoizedProps.items[1].submenu,submenu);assert.equal(f.menu.memoizedProps.getItems,getItems);f.skin.clear();assert.equal(f.menu.memoizedProps.items,items);
});

test('reviewed fallback retains async preparation, submenu selection and original callbacks',async()=>{
 const type=({t:function(e){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus useState( useState(';}}).t,f=setup({type});
 const callbacks={getItems:async()=>[],onBeforeOpen:async()=>{},onOpenChange(){},onCloseAutoFocus(){},onAfterClose(){},renderItem(){},renderDropdown(){}};
 Object.assign(f.menu.memoizedProps,callbacks,{defaultOpenSubmenuId:'copy',awaitBeforeOpen:false,preserveBrowserContextMenu:true});
 await ready(f);assert.equal(f.open().prevented,true);f.flushFrames();assert.equal(f.events.length,1);
 for(const [key,value]of Object.entries(callbacks))assert.equal(f.menu.memoizedProps[key],value,key);
 assert.equal(f.menu.memoizedProps.defaultOpenSubmenuId,'copy');assert.equal(f.menu.memoizedProps.awaitBeforeOpen,false);assert.equal(f.menu.memoizedProps.preserveBrowserContextMenu,true);
 f.skin.clear();for(const [key,value]of Object.entries(callbacks))assert.equal(f.menu.memoizedProps[key],value,key);
});
test('editing and selected text keep the native menu even after profile verification',async()=>{
 const f=setup();await ready(f);f.host.closest=()=>({});assert.equal(f.open().prevented,undefined);assert.equal(f.calls,0);
 f.host.closest=()=>null;f.window.getSelection=()=>({isCollapsed:false,anchorNode:f.host});assert.equal(f.open().prevented,undefined);assert.equal(f.calls,0);f.skin.clear();
});
test('duplicate reviewed profiles never install duplicate conversion handlers',async()=>{
 const f=setup({variants:[profile(),profile()]});await ready(f);assert.equal(f.listeners.contextmenu.length,1);assert.equal(f.listeners.keydown.length,1);assert.equal(f.open().prevented,true);f.flushFrames();assert.equal(f.events.length,1);assert.equal(f.skin.inspect().switches,1);f.skin.clear();assert.equal(f.listeners.contextmenu.length,0);
});

function popoverFixture({badCache=false,badProps=false,badHooks=false,editable=false}={}){
 const listeners={contextmenu:[],keydown:[]},host=new Element(),menus=[],frames=[];
 let opens=0,closes=0;const closeArguments=[];
 function NativeMenu(){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus openOnPointerDown "popover" "system" useState(';}
 const props={trigger(){},items:[],onBeforeOpen(){},getItems:async()=>[]};
 if(badProps)props.trigger='button';
 const cleanup={memoizedState:{create(){}}},effect={memoizedState:{create(){}},next:cleanup};
 const lastRef={memoizedState:{current:undefined},next:effect},firstRef={memoizedState:{current:null},next:lastRef};
 const hook={memoizedState:null,queue:{dispatch(){}},next:firstRef};
 if(badHooks)hook.next.next=null;
 const cache=Array(80).fill(null);cache[29]=props.disableNative;cache[37]=()=>{};
 cache[21]=()=>{opens++;firstRef.memoizedState.current={kind:'popover',controller:new AbortController()};hook.memoizedState={kind:'popover'};};cache[12]=(...args)=>{closeArguments.push(args);closes++;firstRef.memoizedState.current?.controller.abort();firstRef.memoizedState.current=null;hook.memoizedState=null;};
 if(badCache)cache.pop();
 const root={tag:3,stateNode:{current:null},flags:0};root.stateNode.current=root;
 const menu={type:NativeMenu,memoizedProps:props,memoizedState:hook,updateQueue:{memoCache:{data:[cache]}},flags:0,return:root},dom={type:'button',stateNode:host,flags:0,return:menu};menu.child=dom;root.child=menu;host.__reactFiberFixture=dom;
 host.closest=()=>editable?{}:null;
 const document={documentElement:skinRoot(),addEventListener:(name,fn)=>listeners[name].push(fn),removeEventListener:(name,fn)=>listeners[name]=listeners[name].filter(x=>x!==fn),querySelector:()=>host,querySelectorAll:()=>menus};
 const context={config:{nativeMenus:registry.profiles,portrait:'fixture'},document,window:{getSelection:()=>({isCollapsed:true})},getComputedStyle:()=>({display:'block',visibility:'visible'}),requestAnimationFrame:fn=>frames.push(fn),schedule(){},element:()=>new Element(),innerWidth:1000,innerHeight:800};
 const skin=vm.runInNewContext(source+';createContextMenuSkin',context)();
 const open=(keyboard=false)=>{const event={type:keyboard?'keydown':'contextmenu',key:keyboard?'ContextMenu':undefined,target:host,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;}};for(const f of listeners[event.type]){f(event);if(event.stopped)break;}return event;};
 return {skin,menu,host,menus,root:document.documentElement,props,cache,open,listeners,frames,closeArguments,get opens(){return opens;},get closes(){return closes;}};
}

function RadixAction(){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus useState( useState( useState(';}
function WindowAction(){return 'disableNative window.showNativeContextMenu contextmenu getItems onCloseAutoFocus useState( useState( useState(';}

// Keep fixture slots independent of the production registry.
for(const [layout,type,cacheLength,nativeIndex,closeIndex] of [
 ['codex-6573',Legacy,143,18,63],
 ['codex-3384',x,98,13,51],
 ['codex-2228',RadixAction,98,13,51],
 ['codex-6357-radix',RadixAction,171,2,56],
 ['codex-6357-popover',null,80,null,12],
 ['codex-5006-radix',RadixAction,175,5,59],
 ['codex-2770-radix',WindowAction,177,5,59],
])test(layout+' opens, cancels, reopens and restores when the skin marker disappears',async()=>{
 const popover=layout==='codex-6357-popover';
 const f=popover?popoverFixture():setup({type,fixtureProfile:{cacheLength,nativeIndex,closeIndex,actionState:type===RadixAction||type===WindowAction}});
 const props=f.menu.memoizedProps;
 if(!popover)Object.defineProperty(props,'disableNative',{configurable:true,value:false});
 const original=Object.getOwnPropertyDescriptor(props,'disableNative');
 await ready(f);
 for(const keyboard of [false,true]){
  assert.equal(f.open(keyboard).prevented,true);
  if(!popover)f.flushFrames();
  f.menus.push(f.host);f.skin.sync();
  assert.equal(f.skin.inspect().styled,1);
  assert.equal(f.skin.inspect().converted,1);
  assert.equal(f.host.hasAttribute('data-xiaomu-native-menu'),true);
  assert.equal(f.skin.hasOpenMenu(),true);
  if(!keyboard){
   if(popover)f.cache[closeIndex]();else f.menu.memoizedState.next.memoizedState=null;
   f.menus.length=0;f.skin.sync();
   assert.equal(f.skin.hasOpenMenu(),false);
   assert.equal(f.host.hasAttribute('data-xiaomu-native-menu'),false);
   assert.equal(f.skin.inspect().styled,0);
   f.skin.reset();
  }else{
   f.root.removeAttribute('data-xiaomu-native-skin');
   f.skin.sync();
   assert.equal(f.open().prevented,undefined);
  }
  assert.equal(f.host.hasAttribute('data-xiaomu-native-menu'),false);
  assert.equal(f.skin.inspect().converted,0);
  assert.equal(f.skin.inspect().styled,0);
  assert.deepEqual(Object.getOwnPropertyDescriptor(props,'disableNative'),original);
 }
 f.skin.clear();
 assert.equal(popover?f.opens:f.events.length,2);
 assert.deepEqual(f.closeArguments,popover?[[],[]]:[[false]]);
 assert.equal(f.listeners.contextmenu.length,0);
 assert.equal(f.listeners.keydown.length,0);
});

test('6357 popover reset and clear close without arguments while Radix retains false',async()=>{
 for(const method of ['reset','clear']){
  const popover=popoverFixture();popover.skin.sync();popover.open();popover.skin[method]();
  assert.deepEqual(popover.closeArguments,[[]]);assert.equal(popover.menu.memoizedState.memoizedState,null);popover.skin.clear();
  const radix=setup();await ready(radix);radix.open();radix.flushFrames();radix.skin[method]();
  assert.deepEqual(radix.closeArguments,[[false]]);radix.skin.clear();
 }
});
test('6357 HTML menu invokes original popover opener without mutating props or scheduling replay',()=>{
 const f=popoverFixture(),before={...f.props};f.skin.sync();assert.equal(f.skin.inspect().ready,true);
 assert.equal(f.open().prevented,true);assert.equal(f.opens,1);assert.deepEqual(f.props,before);assert.equal(f.frames.length,0);
 f.menus.push(f.host);f.skin.sync();assert.equal(f.skin.inspect().styled,1);assert.equal(f.skin.hasOpenMenu(),true);
 f.skin.clear();assert.equal(f.closes,1);assert.equal(f.menu.memoizedState.memoizedState,null);assert.deepEqual(f.props,before);assert.equal(f.host.hasAttribute('data-xiaomu-native-menu'),false);
 assert.equal(f.listeners.contextmenu.length,0);assert.equal(f.listeners.keydown.length,0);
});
test('6357 HTML menu supports keyboard opening and retains native action references',()=>{
 const f=popoverFixture(),callback=()=>{},getItems=f.props.getItems;f.props.items=[{id:'copy',submenu:[{id:'copy-path',onSelect:callback}]}];
 f.skin.sync();assert.equal(f.open(true).prevented,true);assert.equal(f.opens,1);assert.equal(f.props.items[0].submenu[0].onSelect,callback);assert.equal(f.props.getItems,getItems);f.skin.clear();
});
test('6357 structure rejects unrelated cache, props, hook roles and editable surfaces',()=>{
 for(const options of [{badCache:true},{badProps:true},{badHooks:true},{editable:true}]){const f=popoverFixture(options);f.skin.sync();assert.equal(f.open().prevented,undefined);assert.equal(f.opens,0);f.skin.clear();}
});
test('nonconfigurable disableNative preserves the original menu',async()=>{
 const f=setup();Object.defineProperty(f.menu.memoizedProps,'disableNative',{value:false,configurable:false});await ready(f);assert.equal(f.open().prevented,undefined);assert.equal(f.calls,0);f.skin.clear();
});
test('6357 Radix layout selects 171 slots and its original close callback',async()=>{
 function Updated(){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus useState( useState( useState(';}
 const f=setup({type:Updated,fixtureProfile:profile('codex-6357-radix')});await ready(f);assert.equal(f.skin.inspect().ready,true);assert.equal(f.open().prevented,true);f.flushFrames();assert.equal(f.events.length,1);f.skin.clear();assert.equal(f.closeCalls,1);assert.equal(f.menu.memoizedProps.disableNative,undefined);
});

test('5006 Radix converts a right-click with the observed cache layout and original callbacks',async()=>{
 function Updated(){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus useState( useState( useState(';}
 const fixtureProfile={cacheLength:175,nativeIndex:5,closeIndex:59,actionState:true};
 const f=setup({type:Updated,fixtureProfile});
 const onSelect=()=>{},items=[{id:'copy',onSelect}],getItems=async()=>items;
 delete f.menu.memoizedProps.items;
 f.menu.memoizedProps.getItems=getItems;
 f.menu.memoizedState.memoizedState=null;
 await ready(f);
 assert.equal(f.skin.inspect().ready,true);
 assert.equal(f.open().prevented,true);
 assert.equal(f.menu.memoizedState.memoizedState,undefined);
 f.flushFrames();
 assert.equal(f.events.length,1);
 f.menus.push(f.host);f.skin.sync();
 assert.equal(f.skin.inspect().styled,1);
 f.skin.clear();
 assert.deepEqual(f.closeArguments,[[false]]);
 assert.equal(f.menu.memoizedProps.disableNative,undefined);
 assert.equal(f.menu.memoizedProps.getItems,getItems);
 assert.equal((await f.menu.memoizedProps.getItems())[0].onSelect,onSelect);
});

test('2770 Radix preserves actions, removes decorations on cancel and restores the trigger on cleanup',async()=>{
 function Updated(){return 'disableNative window.showNativeContextMenu contextmenu getItems onCloseAutoFocus useState( useState( useState(';}
 function WrongBridge(){return 'disableNative showContextMenu contextmenu getItems onCloseAutoFocus useState( useState( useState(';}
 const fixtureProfile={cacheLength:177,nativeIndex:5,closeIndex:59,actionState:true};
 const fixture=type=>setup({type,fixtureProfile});
 const other=fixture(WrongBridge);await ready(other);
 assert.equal(other.open().prevented,undefined);other.skin.clear();
 const f=fixture(Updated),props=f.menu.memoizedProps,action=()=>{};
 delete props.items;
 const getItems=props.getItems=()=>[{id:'copy',submenu:[{onSelect:action}]}];
 await ready(f);
 assert.equal(f.open().prevented,true);f.flushFrames();
 f.menus.push(f.host);f.skin.sync();
 assert.equal(f.skin.hasOpenMenu(),true);assert.equal(f.skin.inspect().styled,1);
 assert.equal(props.getItems()[0].submenu[0].onSelect,action);
 f.menu.memoizedState.next.memoizedState=null;f.menus.length=0;f.skin.sync();
 assert.equal(f.skin.hasOpenMenu(),false);assert.equal(f.skin.inspect().styled,0);
 f.menu.memoizedState.next.memoizedState='dropdown';f.skin.clear();
 assert.deepEqual(f.closeArguments,[[false]]);
 assert.equal(props.getItems,getItems);assert.equal(Object.hasOwn(props,'disableNative'),false);
});

function anchorFixture(){
 function AnchorMenu(){return 'disableNative window.showNativeContextMenu contextmenu getItems onCloseAutoFocus data-context-menu-open nativeLink useState( useState( useState( useState( useState(';}
 const f=setup({type:AnchorMenu,fixtureProfile:{cacheLength:218,nativeIndex:5,closeIndex:64}});
 const {menu,host}=f,cache=menu.updateQueue.memoCache.data[0];
 delete menu.memoizedProps.items;
 menu.memoizedProps.getItems=()=>[{id:'copy'}];
 const ref=current=>({memoizedState:{current}}),effect=()=>({memoizedState:{create(){}}});
 const state=value=>({memoizedState:value,queue:{dispatch(){throw Error('wrong hook')}}});
 function render(items){
  const list=state(items),mode=state(null),anchor=state(null);
  const hooks=[state(undefined),list,mode,anchor,effect(),effect(),ref(null),ref(null),state(null),ref(undefined)];
  hooks.forEach((h,i)=>{h.next=hooks[i+1];});
  list.queue.dispatch=update=>{render(update(f.hooks[1].memoizedState));cache[5]=menu.memoizedProps.disableNative!==true;};
  menu.memoizedState=hooks[0];
  f.hooks=hooks;
 }
 render(undefined);
 host.dispatchEvent=e=>{f.events.push(e);f.hooks[2].memoizedState='dropdown';};
 cache[64]=(...args)=>{f.closeArguments.push(args);f.hooks[2].memoizedState=null;};
 return f;
}

test('9514 uses the items hook, preserves native actions and restores on cancel or reset',async()=>{
 const f=anchorFixture(),props=f.menu.memoizedProps,getItems=props.getItems;
 await ready(f);
 assert.equal(f.skin.inspect().ready,true);
 for(const keyboard of [false,true]){
  assert.equal(f.open(keyboard).prevented,true);
  f.flushFrames();
  assert.equal(f.events.length,keyboard?2:1);
  assert.equal(f.hooks[0].memoizedState,undefined);
  assert.equal(f.hooks[1].memoizedState,null);
  assert.equal(f.skin.hasOpenMenu(),true);
  f.hooks[3].memoizedState=f.host;
  f.menus.push(f.host);f.skin.sync();
  assert.equal(f.skin.inspect().styled,1);
  if(!keyboard){
   f.hooks[2].memoizedState=null;f.menus.length=0;f.skin.sync();
   assert.equal(f.skin.hasOpenMenu(),false);
  }
  f.skin.reset();
  assert.equal(props.getItems,getItems);
  assert.equal(f.hooks[1].memoizedState,undefined);
  assert.equal(Object.hasOwn(props,'disableNative'),false);
  assert.equal(f.host.hasAttribute('data-xiaomu-native-menu'),false);
 }
 assert.deepEqual(f.closeArguments,[[false]]);
 f.skin.clear();
});

test('9514 rejects shifted hooks, wrong refs, non-context triggers and mismatched cache slots',async()=>{
 for(const breakLayout of [
  f=>f.hooks[0].queue=null, f=>f.hooks[1].next=f.hooks[3], f=>f.hooks[3].queue=null,
  f=>f.hooks[5].memoizedState={}, f=>f.hooks[6].memoizedState={}, f=>f.hooks[7].memoizedState={},
  f=>f.hooks[6].memoizedState='shifted', f=>f.hooks[7].memoizedState=1, f=>f.hooks[9].memoizedState=true,
  f=>f.hooks[8].queue=null, f=>f.menu.memoizedProps.trigger='click',
  f=>f.menu.updateQueue.memoCache.data[0][64]=null, f=>f.menu.updateQueue.memoCache.data[0][5]=0,
 ]){
  const f=anchorFixture();breakLayout(f);await ready(f);
  assert.equal(f.open().prevented,undefined);assert.equal(f.skin.inspect().converted,0);
  assert.equal(Object.hasOwn(f.menu.memoizedProps,'disableNative'),false);f.skin.clear();
 }
});

test('9514 drops conversion and restores the native trigger when hooks shift before replay',async()=>{
 const f=anchorFixture();await ready(f);f.open();
 f.hooks[6].memoizedState={};f.flushFrames();
 assert.equal(f.skin.inspect().replays,0);
 assert.equal(f.skin.inspect().fallbacks,1);
 assert.equal(f.events.length,1);
 assert.equal(Object.hasOwn(f.menu.memoizedProps,'disableNative'),false);f.skin.clear();
});

test('9514 reset restores props without calling a mismatched close hook',async()=>{
 const f=anchorFixture();await ready(f);f.open();f.flushFrames();
 f.hooks[9].memoizedState={};f.skin.clear();
 assert.deepEqual(f.closeArguments,[]);
 assert.equal(Object.hasOwn(f.menu.memoizedProps,'disableNative'),false);
});

test('a visible native menu retains its workspace even when its component cannot be converted',()=>{
 const f=setup({type:sameNameWrongHash});f.skin.sync();
 const menu=new Element();menu.setAttribute('data-state','open');f.menus.push(menu);
 assert.equal(f.skin.hasOpenMenu(),true);
 f.skin.sync();assert.equal(f.skin.inspect().styled,0);assert.equal(f.open().prevented,undefined);
 menu.setAttribute('data-state','closed');assert.equal(f.skin.hasOpenMenu(),false);
 menu.setAttribute('data-state','open');menu.isConnected=false;assert.equal(f.skin.hasOpenMenu(),false);
 f.skin.clear();
});

test('hidden, inert and zero-sized retained native menu nodes do not retain the workspace',()=>{
 const f=setup({type:sameNameWrongHash}),menu=new Element();f.menus.push(menu);
 menu.closest=()=>menu;assert.equal(f.skin.hasOpenMenu(),false);
 menu.closest=()=>null;menu.getBoundingClientRect=()=>({width:0,height:20});assert.equal(f.skin.hasOpenMenu(),false);
 f.skin.clear();
});

test('matched pending and open menus bridge a DOM commit gap, then release on native cancellation',async()=>{
 const radix=setup();await ready(radix);radix.open();assert.equal(radix.skin.hasOpenMenu(),true);
 radix.flushFrames();assert.equal(radix.skin.hasOpenMenu(),true);
 radix.menu.memoizedState.next.memoizedState=null;assert.equal(radix.skin.hasOpenMenu(),false);radix.skin.clear();
 const popover=popoverFixture();popover.skin.sync();popover.open();popover.menu.memoizedState.memoizedState=null;
 assert.equal(popover.skin.hasOpenMenu(),true);
 popover.menu.memoizedState.memoizedState={kind:'popover'};popover.cache[12]();
 popover.menu.memoizedState.memoizedState={kind:'popover'};assert.equal(popover.skin.hasOpenMenu(),false);popover.skin.clear();
});

test('a closed native HTML popover is not retained even if its child menu remains mounted',()=>{
 const f=setup({type:sameNameWrongHash}),menu=new Element(),popover=new Element();f.menus.push(menu);
 menu.closest=selector=>selector==='[popover]'?popover:null;popover.matches=()=>false;
 assert.equal(f.skin.hasOpenMenu(),false);popover.matches=()=>true;assert.equal(f.skin.hasOpenMenu(),true);
 f.skin.clear();assert.equal(f.skin.hasOpenMenu(),false);
});
