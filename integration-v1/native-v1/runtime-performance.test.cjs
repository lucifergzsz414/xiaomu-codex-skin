'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'runtime.js'),'utf8');
test('opening initialization failure releases the packaged media and still starts the skin',()=>{
  const start=source.indexOf('  window[registry] = api;'),end=source.lastIndexOf('})();');
  const config={openingVideo:'data:video/mp4;base64,fixture'};
  let syncs=0;
  const context={window:{},registry:'test',api:{},config,openingPlayer:null,
    createOpeningPlayer(){throw Error('fixture');},sync(){syncs++;}};
  vm.runInNewContext(source.slice(start,end),context);
  assert.equal(config.openingVideo,null);
  assert.equal(context.openingPlayer.inspect().reason,'initialization-failed');
  assert.equal(syncs,1);
});
function observerFixture(){
  const start=source.indexOf('  function schedule()');
  const end=source.indexOf("  document.addEventListener('focusin'",start);
  assert.ok(start>=0&&end>start);
  const frames=[],listeners=new Map(),timers=new Map(),calls={replies:0,background:0};let callback,observed,timerId=0;
  const root={matches:()=>false,getAttribute:()=> 'v1'};
  const context={stopped:false,frame:0,scrollTimer:0,wakeTimer:0,scrollMain:null,focusAmbiguous:false,owned:new Map(),composerSelector:'.composer',rootAttr:'data-root',sync(){},requestAnimationFrame(fn){frames.push(fn);return frames.length;},
    document:{documentElement:root,addEventListener(type,fn){listeners.set(type,fn);}},
    window:{addEventListener(type,fn){listeners.set(type,fn);},setTimeout(fn,delay){const id=++timerId;timers.set(id,{fn,delay});return id;},clearTimeout(id){timers.delete(id);}},
    visible:()=>true,getComputedStyle:()=>({colorScheme:'light'}),contextMenuSkin:{hasOpenMenu:()=>false},
    pageSkin:{refreshReplies(){calls.replies++;}},homeBackground:{update(){calls.background++;}},MutationObserver:class{
    constructor(fn){callback=fn;}
    observe(target,options){observed={target,options};}
    disconnect(){}
  }};
  const eventEnd=source.indexOf('  const api =',end);
  vm.createContext(context);
  vm.runInContext(source.slice(start,eventEnd),context);
  return {context,frames,observed,listeners,timers,calls,notify(records){callback(records);},flushTimers(){for(const [id,timer] of [...timers]){timers.delete(id);timer.fn();}}};
}
function node({decoration=false,insideDecoration=false,text=false,editor=false,composer=null}={}){
  const element={nodeType:1,hasAttribute(name){return decoration&&name==='data-xiaomu-native-decoration';},closest(selector){
    if(selector==='[data-xiaomu-native-decoration]')return decoration||insideDecoration?this:null;
    if(selector==='[contenteditable="true"],input,textarea')return editor?this:null;
    if(selector==='.composer')return composer;
    return null;
  }};
  return text?{nodeType:3,parentElement:element}:element;
}
test('changes inside owned decorations do not schedule whole-page work',()=>{
  const f=observerFixture();
  f.notify([{type:'attributes',target:node({decoration:true}),attributeName:'style'}]);
  f.notify([{type:'attributes',target:node({insideDecoration:true}),attributeName:'class'}]);
  f.notify([{type:'childList',target:node({insideDecoration:true}),addedNodes:[node({text:true})],removedNodes:[]}]);
  f.notify([{type:'characterData',target:node({insideDecoration:true,text:true})}]);
  assert.equal(f.frames.length,0);
});
test('native content and search or theme changes still coalesce into one frame',()=>{
  const f=observerFixture(),native=node();
  f.notify([{type:'childList',target:native,addedNodes:[node({text:true})],removedNodes:[]}]);
  f.notify([{type:'attributes',target:native,attributeName:'data-command-menu-has-results'}]);
  f.notify([{type:'attributes',target:native,attributeName:'data-theme'}]);
  assert.equal(f.frames.length,1);
  assert.ok(f.observed.options.attributeFilter.includes('data-command-menu-has-results'));
  assert.ok(f.observed.options.attributeFilter.includes('data-command-menu-loading'));
});
test('a batch containing native changes is not discarded with owned decoration changes',()=>{
  const f=observerFixture();
  f.notify([{type:'attributes',target:node({insideDecoration:true}),attributeName:'hidden'},
    {type:'childList',target:node(),addedNodes:[node()],removedNodes:[]}]);
  assert.equal(f.frames.length,1);
});
test('direct decoration insertion remains ignored and cleanup cannot schedule new work',()=>{
  const f=observerFixture();
  f.notify([{type:'childList',target:node(),addedNodes:[node({decoration:true})],removedNodes:[]}]);
  assert.equal(f.frames.length,0);
  f.context.stopped=true;
  f.notify([{type:'attributes',target:node(),attributeName:'style'}]);
  assert.equal(f.frames.length,0);
});

test('typing, caret and composition mutations inside editors schedule zero whole-page frames',()=>{
  for(const text of [false,true]){
    const f=observerFixture(),editor=node({editor:true,text});
    for(let i=0;i<50;i++){
      f.notify([{type:'childList',target:editor,addedNodes:[node({text:true})],removedNodes:[]}]);
      f.context.frame=0;
      f.notify([{type:'attributes',target:editor,attributeName:'class'}]);
      f.context.frame=0;
    }
    assert.equal(f.frames.length,0);
    f.notify([{type:'childList',target:editor,addedNodes:[node()],removedNodes:[]},{type:'attributes',target:node(),attributeName:'data-theme'}]);
    assert.equal(f.frames.length,1,'an editor change must not mask a structural/theme change in the same batch');
  }
});
test('runtime observes structural, state, theme and search attributes without style',()=>{
  assert.deepEqual([...observerFixture().observed.options.attributeFilter],['hidden','inert','aria-hidden','class','data-state','aria-current','data-selected','data-theme','data-color-mode','data-command-menu-loading','data-command-menu-has-results']);
});
test('focus within inputs or the owned composer is quiet, while split mains and outside focus still schedule',()=>{
  const f=observerFixture(),composer=node(),first=node({editor:true,composer}),second=node({composer});f.context.owned.set(composer,'composer');
  const reads={rect:0,style:0};
  Object.assign(composer,{isConnected:true,getBoundingClientRect(){reads.rect++;return {width:500,height:100,bottom:100,right:500,top:0,left:0};}});
  Object.assign(f.context,{innerWidth:1000,innerHeight:800,getComputedStyle(){reads.style++;return {display:'block',visibility:'visible',opacity:'1'};}});
  const start=source.indexOf('  function visible('),end=source.indexOf('  function clear(',start);
  f.context.visible=vm.runInContext(source.slice(start,end)+';visible',f.context);
  for(const type of ['focusin','focusout'])for(let i=0;i<50;i++){
    f.listeners.get(type)({target:first,relatedTarget:second});f.context.frame=0;
    f.listeners.get(type)({target:first,relatedTarget:null});f.context.frame=0;
  }
  assert.equal(f.frames.length,0);
  assert.deepEqual(reads,{rect:0,style:0},'owned focus events must avoid layout and computed-style reads');
  f.listeners.get('focusout')({target:first,relatedTarget:node()});assert.equal(f.frames.length,1);
  f.context.frame=0;f.context.focusAmbiguous=true;
  f.listeners.get('focusin')({target:first,relatedTarget:second});assert.equal(f.frames.length,2);
});
function visibilityFixture(box,hiddenAncestor=false){
  const calls={rect:0,style:0},ancestor={parentElement:null},target={isConnected:true,parentElement:ancestor,closest:()=>null,getBoundingClientRect(){calls.rect++;return box;}};
  const context={innerWidth:1000,innerHeight:800,getComputedStyle(node){calls.style++;return {display:hiddenAncestor&&node===ancestor?'none':'block',visibility:'visible',opacity:'1'};}};
  const start=source.indexOf('  function visible('),end=source.indexOf('  function clear(',start);
  const visible=vm.runInNewContext(source.slice(start,end)+';visible',context);
  return {calls,visible:()=>visible(target)};
}
test('zero-size and offscreen visibility candidates read one rect and zero ancestor styles',()=>{
  for(const box of [{width:0,height:50,bottom:50,right:50,top:0,left:0},{width:50,height:50,bottom:950,right:50,top:900,left:0},{width:50,height:50,bottom:50,right:1100,top:0,left:1050}]){
    const f=visibilityFixture(box);assert.equal(f.visible(),false);assert.deepEqual(f.calls,{rect:1,style:0});
  }
});
test('in-view visibility still rejects hidden ancestors',()=>{
  const f=visibilityFixture({width:50,height:50,bottom:50,right:50,top:0,left:0},true);assert.equal(f.visible(),false);assert.equal(f.calls.rect,1);assert.equal(f.calls.style,2);
});
test('a stable-main scroll burst only refreshes reply portraits and background once per throttle',()=>{
  const f=observerFixture(),main={isConnected:true};f.context.scrollMain=main;f.context.owned.set(main,'main');
  for(let i=0;i<100;i++){f.listeners.get('scroll')();f.context.frame=0;}
  assert.equal(f.frames.length,0);assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,120);
  f.flushTimers();assert.deepEqual(f.calls,{replies:1,background:1});assert.equal(f.frames.length,0);
  f.listeners.get('scroll')();f.flushTimers();assert.deepEqual(f.calls,{replies:2,background:2});
});
test('scroll falls back to full discovery after main removal or ambiguity, and does not duplicate pending sync',()=>{
  for(const changed of ['detached','ambiguous','dark','menu']){
    const f=observerFixture(),main={isConnected:changed!=='detached'};f.context.scrollMain=main;f.context.owned.set(main,'main');
    f.context.focusAmbiguous=changed==='ambiguous';f.context.document.documentElement.matches=()=>changed==='dark';f.context.contextMenuSkin.hasOpenMenu=()=>changed==='menu';
    f.listeners.get('scroll')();f.flushTimers();assert.equal(f.frames.length,1,changed);assert.equal(f.calls.replies,0);
  }
  const f=observerFixture();f.listeners.get('scroll')();f.context.frame=9;f.flushTimers();assert.equal(f.frames.length,0);assert.equal(f.calls.replies,0);
});
test('cleanup cancels pending scroll work and removes the same event handlers',()=>{
  const f=observerFixture(),removed=[];
  f.context.document.removeEventListener=(type,fn)=>removed.push([type,fn]);
  f.context.window.removeEventListener=(type,fn)=>removed.push([type,fn]);
  Object.assign(f.context,{openingPlayer:null,observer:{disconnect(){}},cancelAnimationFrame(){},clear(){},style:{remove(){}},registry:'test'});
  f.context.contextMenuSkin.clear=()=>{};
  const start=source.indexOf('  const api ='),end=source.indexOf('  window[registry] = api;',start);
  const api=vm.runInContext(source.slice(start,end)+';api',f.context);
  f.listeners.get('scroll')();assert.equal(f.timers.size,1);api.cleanup();assert.equal(f.timers.size,0);
  assert.deepEqual(removed.map(([type,fn])=>[type,fn===f.listeners.get(type)]),[['focusin',true],['focusout',true],['resize',true],['scroll',true]]);
});

function syncFixture(openMenu){
  const calls={menu:0,rect:0,menuSync:0,background:0};
  const main={isConnected:true,matches:()=>true,getBoundingClientRect(){calls.rect++;return {width:500,height:400};}};
  const context={frame:0,stopped:false,focusAmbiguous:false,scrollMain:null,mainSelector:'main',composerSelector:'.composer',part:'data-part',rootAttr:'data-root',paletteTransitionUntil:0,wakeTimer:0,startupUntil:3000,
    document:{documentElement:{matches:()=>false},querySelectorAll:()=>[]},getComputedStyle:()=>({colorScheme:'light'}),
    contextMenuSkin:{hasOpenMenu(){calls.menu++;return openMenu;},sync(){calls.menuSync++;}},
    owned:new Map(openMenu?[[main,'main']]:[]),homeBackground:{update(){calls.background++;}},
    selectDotSurface:()=>null,visible:()=>false,pageSkin:{identifySettings:()=>null,identifyHub:()=>null},
    window:{clearTimeout(){}},performance:{now:()=>0},homeModules:[],portrait:null,clear(){}};
  const start=source.indexOf('  function sync()');
  const end=source.indexOf('  function schedule()',start);
  const sync=vm.runInNewContext(source.slice(start,end)+';sync',context);
  return {calls,sync};
}
test('an owned open menu retains the surface with one rectangle read',()=>{
  const f=syncFixture(true);f.sync();
  assert.deepEqual(f.calls,{menu:1,rect:1,menuSync:1,background:1});
});
test('one surface sync checks native menu state only once',()=>{
  const f=syncFixture(false);f.sync();
  assert.equal(f.calls.menu,1);
});

function lifecycleFixture({extraMainHeight=null,extraSidebar=false}={}){
  let now=0,nextId=0,mainPresent=true,sidebarPresent=true,dark=false,composerHeight=100,mainHeight=400,mainOpacity='1',syncs=0;
  const frames=new Map(),timers=new Map(),listeners=new Map();let notify;
  function element(kind,parent=null){
    const attrs=new Map();
    return {kind,parentElement:parent,isConnected:true,hidden:false,inert:false,attrs,
      getAttribute:name=>attrs.get(name)??null,hasAttribute:name=>attrs.has(name),setAttribute:(name,value)=>attrs.set(name,value),removeAttribute:name=>attrs.delete(name),
      closest(selector){if(selector==='[contenteditable="true"],input,textarea')return kind==='editor'?this:null;if(selector==='.composer')return kind==='composer'?this:parent?.closest(selector)||null;return null;},
      matches:selector=>kind==='root'?dark:kind==='main'&&selector==='main',contains(node){return node===this||node?.parentElement===this;},
      querySelectorAll(selector){return kind==='main'&&selector==='.composer'?[composer]:[];},
      getBoundingClientRect(){return {width:500,height:kind==='composer'?composerHeight:kind==='main'?mainHeight:400,bottom:400,right:500,top:0,left:0};}
    };
  }
  const root=element('root'),main=element('main',root),sidebar=element('sidebar',root),composer=element('composer',main),editor=element('editor',composer);
  const extraMain=extraMainHeight===null?null:element('main',root),extraComposer=extraMain&&element('composer',extraMain),retainedSidebar=extraSidebar&&element('sidebar',root);
  if(extraMain){extraMain.querySelectorAll=selector=>selector==='.composer'?[extraComposer]:[];extraMain.getBoundingClientRect=()=>({width:extraMainHeight?500:0,height:extraMainHeight,bottom:400,right:500,top:0,left:0});}
  if(retainedSidebar)retainedSidebar.getBoundingClientRect=()=>({width:0,height:0,bottom:0,right:0,top:0,left:0});
  const skin=()=>({sync(){},clear(){},reset(){},identifySettings:()=>null,identifyHub:()=>null,hasOpenMenu:()=>false,inspect:()=>({})});
  const context={frame:0,stopped:false,scrollTimer:0,wakeTimer:0,scrollMain:null,focusAmbiguous:false,startupUntil:3000,paletteTransitionUntil:0,
    rootAttr:'data-root',part:'data-part',registry:'test',mainSelector:'main',composerSelector:'.composer',innerWidth:1000,innerHeight:800,
    owned:new Map(),homeModules:[],homeDisposers:[],portrait:null,homeBackground:null,openingPlayer:null,capabilities:{},style:{remove(){}},
    sidebarSkin:skin(),pageSkin:skin(),panelSkin:skin(),reviewSkin:skin(),overlaySkin:skin(),contextMenuSkin:skin(),
    selectDotSurface:()=>null,preserveSemanticColors(){},performance:{now:()=>now},
    getComputedStyle(node){return {display:'block',visibility:'visible',opacity:node===main?mainOpacity:'1',colorScheme:dark?'dark':'light'};},
    document:{documentElement:root,activeElement:null,querySelectorAll(selector){if(selector==='main')return [...(mainPresent?[main]:[]),...(extraMain?[extraMain]:[])];if(selector==='aside.app-shell-left-panel')return [...(sidebarPresent?[sidebar]:[]),...(retainedSidebar?[retainedSidebar]:[])];return [];},addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:(type)=>listeners.delete(type)},
    window:{__XIAOMU_INSTALLED_SESSION_V1__:{},addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:(type)=>listeners.delete(type),setTimeout(fn,delay){const id=++nextId;timers.set(id,{fn,at:now+delay,delay});return id;},clearTimeout:id=>timers.delete(id)},
    requestAnimationFrame(fn){const id=++nextId;frames.set(id,fn);return id;},cancelAnimationFrame:id=>frames.delete(id),
    MutationObserver:class{constructor(fn){notify=fn;}observe(){}disconnect(){}}
  };
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('  function visible('),source.indexOf('  function element(')),context);
  const start=source.indexOf('  function sync()'),end=source.indexOf('  window[registry] = api;',start);
  const runtime=vm.runInContext(source.slice(start,end)+';({sync,api})',context);
  function flushFrames(){const pending=[...frames];frames.clear();for(const [,fn]of pending){syncs++;fn();}}
  return {context,root,main,composer,editor,extraMain,retainedSidebar,frames,timers,listeners,sync:runtime.sync,cleanup:()=>runtime.api.cleanup(),get syncs(){return syncs;},
    layout({height=composerHeight,opacity=mainOpacity,mainHeight:nextMainHeight=mainHeight}={}){composerHeight=height;mainOpacity=opacity;mainHeight=nextMainHeight;},
    setDark(value){dark=value;},setSidebar(value){sidebarPresent=value;},
    setMain(value){mainPresent=value;main.isConnected=value;},
    change(){notify([{type:'childList',target:root,addedNodes:[main],removedNodes:[]}]);},flushFrames,
    advance(ms){const until=now+ms;for(let step=0;step<100;step++){const pending=[...timers].filter(([,timer])=>timer.at<=until).sort((a,b)=>a[1].at-b[1].at)[0];if(!pending)break;now=pending[1].at;timers.delete(pending[0]);pending[1].fn();flushFrames();}now=until;}
  };
}

test('first activation retries transient composer size or ancestor opacity without a DOM change',()=>{
  for(const layout of [{height:0},{opacity:'0'}]){
    const f=lifecycleFixture();f.layout(layout);f.sync();assert.equal(f.root.getAttribute('data-root'),null);
    assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,250);assert.equal(f.frames.size,0);
    f.layout({height:100,opacity:'1'});f.advance(250);
    assert.equal(f.root.getAttribute('data-root'),'v1');assert.equal(f.context.owned.get(f.composer),'composer');
    assert.equal(f.timers.size,0);f.advance(5000);assert.equal(f.syncs,1,'successful activation stops retrying');
  }
});

test('retained zero-size native mains and sidebars do not prevent initial layout recovery',()=>{
  const f=lifecycleFixture({extraMainHeight:0,extraSidebar:true});f.layout({mainHeight:0});f.sync();
  assert.equal(f.root.getAttribute('data-root'),null);assert.equal(f.timers.size,1);
  f.layout({mainHeight:400});f.advance(250);
  assert.equal(f.root.getAttribute('data-root'),'v1');assert.equal(f.context.owned.get(f.main),'main');assert.equal(f.context.owned.get(f.composer),'composer');
  assert.equal(f.context.owned.has(f.extraMain),false);assert.equal(f.context.owned.has(f.retainedSidebar),false);assert.equal(f.timers.size,0);
});

test('initial retries never take over multiple visible native mains without focus',()=>{
  const f=lifecycleFixture({extraMainHeight:400});f.sync();f.advance(3000);
  assert.equal(f.root.getAttribute('data-root'),null);assert.equal(f.context.owned.size,0);assert.equal(f.context.focusAmbiguous,true);assert.equal(f.timers.size,0);
});

test('first editor focus wakes discovery before a composer is owned',()=>{
  const f=lifecycleFixture();f.layout({height:0});f.sync();f.layout({height:100});
  f.listeners.get('focusin')({target:f.editor,relatedTarget:null});assert.equal(f.frames.size,1);
  f.flushFrames();assert.equal(f.root.getAttribute('data-root'),'v1');assert.equal(f.timers.size,0);
});

test('first activation retries are bounded and stop on dark or unmatched pages',()=>{
  const f=lifecycleFixture();f.layout({height:0});f.sync();f.advance(3000);
  assert.equal(f.timers.size,0);assert.equal(f.frames.size,0);assert.ok(f.syncs<=12);assert.equal(f.root.getAttribute('data-root'),null);
  for(const change of [fixture=>fixture.setDark(true),fixture=>fixture.setSidebar(false),fixture=>fixture.setMain(false)]){
    const unmatched=lifecycleFixture();unmatched.layout({height:0});change(unmatched);unmatched.sync();assert.equal(unmatched.timers.size,0);
  }
  const changed=lifecycleFixture();changed.layout({height:0});changed.sync();changed.setDark(true);changed.change();changed.flushFrames();assert.equal(changed.timers.size,0);
});

test('navigation palette grace uses one deadline wake and clears when no main returns',()=>{
  const f=lifecycleFixture();f.sync();f.setMain(false);f.change();f.flushFrames();
  assert.equal(f.root.getAttribute('data-root'),'v1');assert.equal(f.frames.size,0);assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,750);
  f.advance(749);assert.equal(f.syncs,1);assert.equal(f.root.getAttribute('data-root'),'v1');
  f.advance(1);assert.equal(f.syncs,2);assert.equal(f.root.getAttribute('data-root'),null);assert.equal(f.timers.size,0);
});

test('a main returning during navigation grace activates immediately and cancels its deadline',()=>{
  const f=lifecycleFixture();f.sync();f.setMain(false);f.change();f.flushFrames();f.advance(100);
  f.setMain(true);f.change();assert.equal(f.frames.size,1);f.flushFrames();
  assert.equal(f.context.owned.get(f.main),'main');assert.equal(f.timers.size,0);f.advance(1000);assert.equal(f.syncs,2);
});

test('cleanup cancels pending first-activation and navigation wakes',()=>{
  for(const startup of [true,false]){
    const f=lifecycleFixture();if(startup)f.layout({height:0});f.sync();
    if(!startup){f.setMain(false);f.change();f.flushFrames();}
    assert.equal(f.timers.size,1);f.cleanup();assert.equal(f.timers.size,0);assert.equal(f.frames.size,0);
    const syncs=f.syncs;f.advance(5000);assert.equal(f.syncs,syncs);assert.equal(f.root.getAttribute('data-root'),null);
  }
});
