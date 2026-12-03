'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(process.env.XIAOMU_PLAYWRIGHT_MODULE||'playwright');
let browser,bundle;
before(async()=>{
  bundle=fs.readFileSync(path.join(__dirname,'native-skin.js'),'utf8');
  browser=await chromium.launch({headless:true,...(process.env.XIAOMU_CHROMIUM_PATH?{executablePath:process.env.XIAOMU_CHROMIUM_PATH}:{})});
});
after(async()=>{await browser?.close();});
async function fixture(){
  const page=await browser.newPage({viewport:{width:1100,height:820}}),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.abort());
  await page.setContent(`<!doctype html><html><head><style>
    *{box-sizing:border-box}body{display:flex;margin:0;font:16px sans-serif}aside{width:160px;height:800px}
    main{width:440px;height:750px;overflow:auto;padding:12px}.composer-surface-chrome{height:150px;margin-top:40px}
    [contenteditable],textarea,input{display:block;width:260px;min-height:32px}[hidden]{display:none!important}
  </style></head><body><aside class="app-shell-left-panel"><button>Conversation</button></aside>
  <main data-app-shell-main-surface="default" id="first"><h1>Conversation</h1>
    <div class="composer-surface-chrome"><div id="editor" contenteditable="true">draft</div><textarea id="textarea">native draft</textarea><input id="input" value="unchanged"></div>
  </main></body></html>`);
  await page.evaluate(()=>{
    window.__XIAOMU_INSTALLED_SESSION_V1__={capabilities:{core:true,sidebar:true,pages:true,panels:true,overlays:true,contextMenus:true}};
    window.fullFrames=0;
    const nativeRAF=requestAnimationFrame;
    window.requestAnimationFrame=fn=>nativeRAF.call(window,time=>{if(fn.name==='sync')fullFrames++;fn(time);});
    window.originalEditor=document.querySelector('#editor');
    window.originalTextarea=document.querySelector('#textarea');
  });
  await page.addScriptTag({content:bundle});await settle(page);
  assert.equal(await page.locator('#first').getAttribute('data-xiaomu-native-part'),'main');
  return {page,async close(){await page.close();assert.deepEqual(errors,[]);}};
}
async function settle(page){await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));}

test('streamed prose and syntax tokens avoid full sync while embedded controls and new replies still trigger it',async()=>{
  const f=await fixture();
  try {
    await f.page.evaluate(()=>{
      const reply=document.createElement('article');
      reply.setAttribute('data-markdown-text-style','assistant-message');
      reply.innerHTML='<p><span id="prose">stream</span></p><pre><code><span id="token">let</span></code></pre><button><span id="label">Copy</span></button>';
      document.querySelector('main').append(reply);
    });
    await settle(f.page);
    const result=await f.page.evaluate(async()=>{
      const next=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const prose=document.getElementById('prose'),token=document.getElementById('token');
      fullFrames=0;
      for(let i=0;i<6;i++){
        prose.replaceChildren(document.createTextNode(String(i)));
        await next();
        const emphasis=document.createElement('strong');
        emphasis.textContent='delta';
        prose.replaceChildren(emphasis);
        await next();
        token.className=i%2?'hljs-keyword':'hljs-string';
        await next();
      }
      const stream=fullFrames;
      document.getElementById('label').textContent='Copied';
      await next();
      const button=fullFrames-stream;
      const popup=document.createElement('span');
      popup.setAttribute('role','menu');
      prose.append(popup);
      await next();
      const menu=fullFrames-stream-button;
      const nested=document.createElement('span');
      nested.innerHTML='<button>Open</button>';
      prose.append(nested);
      await next();
      const subtree=fullFrames-stream-button-menu;
      const reply=document.createElement('article');
      reply.setAttribute('data-markdown-text-style','assistant-message');
      document.querySelector('main').append(reply);
      await next();
      return {stream,button,menu,subtree,newReply:fullFrames-stream-button-menu-subtree};
    });
    assert.equal(result.stream,0);
    for(const key of ['button','menu','subtree','newReply']) assert.ok(result[key]>0,key);
  }finally{await f.close();}
});

test('built runtime: editor typing and internal focus cause zero full frames and preserve native draft nodes',async()=>{
  const f=await fixture();try{
    await f.page.locator('#editor').focus();await settle(f.page);
    await f.page.evaluate(()=>{fullFrames=0;});
    await f.page.keyboard.type(' natural typing',{delay:20});
    await f.page.evaluate(async()=>{
      for(let i=0;i<10;i++){
        originalEditor.classList.toggle('ime-composing');originalEditor.dispatchEvent(new CompositionEvent('compositionupdate',{data:'字'}));
        await new Promise(resolve=>requestAnimationFrame(resolve));
      }
      document.querySelector('#textarea').focus();document.querySelector('#input').focus();originalEditor.focus();
    });
    await settle(f.page);
    assert.deepEqual(await f.page.evaluate(()=>({frames:fullFrames,editor:originalEditor===document.querySelector('#editor'),textarea:originalTextarea===document.querySelector('#textarea'),draft:originalTextarea.value,root:document.documentElement.getAttribute('data-xiaomu-native-skin')})),{frames:0,editor:true,textarea:true,draft:'native draft',root:'v1'});
  }finally{await f.close();}
});
test('built runtime: switching conversations and removing a main still performs full discovery',async()=>{
  const f=await fixture();try{
    await f.page.evaluate(()=>{
      fullFrames=0;window.oldMain=document.querySelector('#first');
      const next=oldMain.cloneNode(true);next.id='next';
      next.removeAttribute('data-xiaomu-native-part');
      for(const node of next.querySelectorAll('[data-xiaomu-native-part]'))node.removeAttribute('data-xiaomu-native-part');
      for(const node of next.querySelectorAll('[data-xiaomu-native-decoration]'))node.remove();
      oldMain.replaceWith(next);
    });
    await settle(f.page);
    const state=await f.page.evaluate(()=>({frames:fullFrames,main:document.querySelector('#next').getAttribute('data-xiaomu-native-part'),oldMarked:oldMain.hasAttribute('data-xiaomu-native-part'),editor:originalEditor===document.querySelector('#editor'),owned:__XIAOMU_NATIVE_SKIN_V1__.inspect().decoratedParts}));
    assert.ok(state.frames>0);assert.equal(state.main,'main');assert.equal(state.oldMarked,false);assert.equal(state.editor,false,'native replacement is recognized without retaining stale main');
    assert.ok(state.owned.includes('main'));assert.ok(state.owned.includes('composer'));
    await f.page.evaluate(()=>{fullFrames=0;document.querySelector('#next').dispatchEvent(new Event('scroll'));});
    await f.page.waitForTimeout(160);await settle(f.page);assert.equal(await f.page.evaluate(()=>fullFrames),0,'the replaced main uses the lightweight scroll path');
  }finally{await f.close();}
});
test('built runtime: split-main focus selects the active surface and native dark mode stays undecorated',async()=>{
  const f=await fixture();try{
    await f.page.evaluate(()=>{
      const second=document.querySelector('#first').cloneNode(true);second.id='second';
      second.removeAttribute('data-xiaomu-native-part');for(const part of second.querySelectorAll('[data-xiaomu-native-part]'))part.removeAttribute('data-xiaomu-native-part');
      for(const editor of second.querySelectorAll('[id]'))editor.id+='-second';document.body.append(second);
    });
    await settle(f.page);
    await f.page.locator('#editor-second').focus();await settle(f.page);
    assert.equal(await f.page.locator('#second').getAttribute('data-xiaomu-native-part'),'main');
    assert.equal(await f.page.locator('#first').getAttribute('data-xiaomu-native-part'),null);
    await f.page.locator('#editor').focus();await settle(f.page);
    assert.equal(await f.page.locator('#first').getAttribute('data-xiaomu-native-part'),'main');
    await f.page.evaluate(()=>document.documentElement.classList.add('dark'));await settle(f.page);
    assert.equal(await f.page.locator('html').getAttribute('data-xiaomu-native-skin'),null);
    assert.equal(await f.page.locator('#textarea').inputValue(),'native draft');
  }finally{await f.close();}
});
test('built runtime: scroll-only bursts stay light and cleanup cancels pending work',async()=>{
  const f=await fixture();try{
    await f.page.evaluate(()=>{fullFrames=0;for(let i=0;i<100;i++)document.querySelector('#first').dispatchEvent(new Event('scroll'));});
    await f.page.waitForTimeout(160);await settle(f.page);
    assert.equal(await f.page.evaluate(()=>fullFrames),0);
    await f.page.evaluate(()=>{
      document.querySelector('#first').dispatchEvent(new Event('scroll'));
      __XIAOMU_NATIVE_SKIN_V1__.cleanup();
    });
    await f.page.waitForTimeout(160);
    assert.deepEqual(await f.page.evaluate(()=>({frames:fullFrames,root:document.documentElement.getAttribute('data-xiaomu-native-skin'),parts:document.querySelectorAll('[data-xiaomu-native-part],[data-xiaomu-native-decoration]').length,editor:originalEditor===document.querySelector('#editor'),draft:originalTextarea.value})),{frames:0,root:null,parts:0,editor:true,draft:'native draft'});
  }finally{await f.close();}
});
