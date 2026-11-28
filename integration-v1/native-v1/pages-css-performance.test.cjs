'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'pages.js'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'native.css'),'utf8');
const terminalSelector='button[aria-label="打开终端"],button[aria-label="显示终端"],button[aria-label="终端"],button[aria-label="Toggle terminal"],button[aria-label="Open terminal"]';

function fixture({withReply=false}={}){
  const counts={attributeReads:0,terminalCandidates:0},queries=[],decorated=[],images=[];
  const labels=['打开终端','显示终端','终端','Toggle terminal','Open terminal'];
  const button=label=>({getAttribute(){counts.attributeReads++;return label;}});
  const terminals=labels.map(button),buttons=[...Array.from({length:5000},(_,i)=>button('Other action '+i)),...terminals];
  const attributes=new Map();
  const reply={isConnected:true,parentElement:{closest:()=>null},closest:()=>null,
    hasAttribute:key=>attributes.has(key),getAttribute:key=>attributes.get(key),setAttribute:(key,value)=>attributes.set(key,value),removeAttribute:key=>attributes.delete(key),prepend(){}};
  const nativeDraft={value:'unchanged native draft'};
  const main={contains:()=>true,querySelectorAll(selector){
    queries.push(selector);
    if(selector==='button[aria-label]'){counts.terminalCandidates+=buttons.length;return buttons;}
    if(selector===terminalSelector){counts.terminalCandidates+=terminals.length;return terminals;}
    if(selector==='[data-markdown-text-style="assistant-message"]')return withReply?[reply]:[];
    return [];
  }};
  const context=vm.createContext({visible:()=>true,config:{homeCards:[{},{},{image:'fixture-portrait'}]},
    element(){const image={isConnected:true,setAttribute(){},remove(){this.isConnected=false;}};images.push(image);return image;},
    sidebarSkin:{decorate(node,icon){decorated.push({node,icon});}}});
  vm.runInContext(source+';globalThis.skin=createPageSkin()',context);
  return {skin:context.skin,main,counts,queries,decorated,terminals,reply,attributes,images,nativeDraft};
}

test('terminal decoration selects only the five exact labels without scanning unrelated buttons',()=>{
  const f=fixture();f.skin.sync(f.main,'main');
  console.log('terminal selector work: '+JSON.stringify(f.counts));
  assert.equal(f.counts.attributeReads,0);assert.equal(f.counts.terminalCandidates,5);
  assert.ok(f.queries.includes(terminalSelector));assert.ok(!f.queries.includes('button[aria-label]'));
  assert.deepEqual(f.decorated.map(row=>row.node),f.terminals);
  assert.ok(f.decorated.every(row=>row.icon==='i-terminal'));
});

test('reply-only refresh does not scan terminal, diff-header or settings controls',()=>{
  const f=fixture({withReply:true});f.skin.refreshReplies(f.main);f.skin.refreshReplies(f.main);
  assert.deepEqual(f.queries,['[data-markdown-text-style="assistant-message"]','[data-markdown-text-style="assistant-message"]']);
  assert.equal(f.images.length,1);assert.equal(f.images[0].isConnected,true);
  assert.equal(f.attributes.get('data-xiaomu-native-page-part'),'reply');
  assert.equal(f.decorated.length,0);assert.equal(f.counts.attributeReads,0);assert.equal(f.nativeDraft.value,'unchanged native draft');
  f.skin.refreshReplies(null);
  assert.equal(f.images[0].isConnected,false);assert.equal(f.attributes.has('data-xiaomu-native-page-part'),false);
});

test('native CSS has no root relational selector and retains all five portrait paints',()=>{
  assert.doesNotMatch(css,/html\[data-xiaomu-native-skin="v1"\]:has\(/);
  assert.equal(css.match(/var\(--xm-native-portrait-image\)/g)?.length,5);
  assert.ok(css.includes('.messaging-root .message-row.assistant:not(.self)'));
  assert.ok(css.includes('[data-xiaomu-native-part="dot"] .message-row:not(.self)'));
});

test('Dot portrait geometry and grouping stay unchanged at wide and narrow widths',async()=>{
  const {chromium}=require(process.env.XIAOMU_PLAYWRIGHT_MODULE||'playwright');
  const browser=await chromium.launch({headless:true,...(process.env.XIAOMU_CHROMIUM_PATH?{executablePath:process.env.XIAOMU_CHROMIUM_PATH}:{})});
  const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="28" height="32"><rect width="28" height="32" fill="#708b64"/></svg>');
  const compiledCss=css.replaceAll('__DOT_PORTRAIT__',image).replaceAll('__BACKGROUND__',image);
  try{for(const width of [920,360]){
    const page=await browser.newPage({viewport:{width,height:760}}),errors=[],requests=[];
    page.on('pageerror',error=>errors.push(error.message));await page.route('**/*',route=>{requests.push(route.request().url());return route.abort();});
    try{
      await page.setContent('<!doctype html><html data-xiaomu-native-skin="v1"><head><style>body{margin:0;font:16px sans-serif}.message-row{min-height:72px}.message-bubble{padding:8px}</style></head><body><div class="group/orbit-profile"><button data-orbit-profile-trigger>Dot</button></div><section class="messaging-root messaging-embedded" data-xiaomu-native-part="dot"><div id="assistant" class="message-row assistant"><div class="message-bubble">A</div></div><div id="grouped" class="message-row assistant grouped-previous"><div class="message-bubble">B</div></div><div id="user" class="message-row self"><div class="message-bubble">U</div></div></section></body></html>');
      await page.addStyleTag({content:compiledCss});
      const result=await page.evaluate(()=>{
        const assistant=document.querySelector('#assistant'),grouped=document.querySelector('#grouped'),user=document.querySelector('#user');
        const portrait=getComputedStyle(assistant,'::before');
        return {padding:getComputedStyle(assistant).paddingInlineStart,width:portrait.width,height:portrait.height,top:portrait.top,content:portrait.content,
          grouped:getComputedStyle(grouped,'::before').content,user:getComputedStyle(user,'::before').content,
          assistantColor:getComputedStyle(assistant.querySelector('.message-bubble')).color,userBackground:getComputedStyle(user.querySelector('.message-bubble')).backgroundColor};
      });
      assert.deepEqual(result,{padding:width>600?'36px':'30px',width:width>600?'28px':'24px',height:width>600?'32px':'28px',top:'2px',content:'""',grouped:'none',user:'none',assistantColor:'rgb(46, 73, 57)',userBackground:'rgb(220, 233, 210)'});
      assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    }finally{await page.close();}
  }}finally{await browser.close();}
});
