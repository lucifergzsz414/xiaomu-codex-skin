'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.XIAOMU_PLAYWRIGHT_MODULE||'playwright');

test('long chat measures each row once and only walks ancestors of onscreen replies',async t=>{
  const browser=await chromium.launch({headless:true,...(process.env.XIAOMU_CHROMIUM_PATH?{executablePath:process.env.XIAOMU_CHROMIUM_PATH}:{})});
  try {
    const page=await browser.newPage({viewport:{width:380,height:600}});
    await page.setContent('<style>*{box-sizing:border-box}body{margin:0}main{height:100vh;overflow:auto;direction:rtl}article{height:200px}</style><main></main>');
    await page.addScriptTag({content:fs.readFileSync(path.join(__dirname,'pages.js'),'utf8')});
    const result=await page.evaluate(()=>{
      const main=document.querySelector('main');
      main.innerHTML=Array.from({length:1000},(_,i)=>'<article id="r'+i+'" data-markdown-text-style="assistant-message">item</article>').join('');
      window.config={homeCards:[{},{},{image:'data:,'}]};
      window.element=tag=>document.createElement(tag);
      window.sidebarSkin={decorate(){}};
      let reads=0,ancestors=0;
      const closest=Element.prototype.closest;
      Element.prototype.closest=function(selector) {
        if(selector.startsWith('.messaging-root,') || selector==='[data-markdown-text-style="assistant-message"]')ancestors++;
        return closest.call(this,selector);
      };
      window.visible=node=>{
        reads++;
        const rect=node.getBoundingClientRect();
        return rect.width>0 && rect.height>0 && rect.top<innerHeight && rect.bottom>0 &&
          rect.left<innerWidth && rect.right>0 && !node.closest('[hidden],[inert],[aria-hidden="true"]');
      };
      const skin=createPageSkin();
      const ids=()=>[...main.querySelectorAll('[data-xiaomu-native-page-part="reply"]')].map(n=>n.id);
      function position(y){
        reads=0;ancestors=0;
        main.scrollTop=y;
        skin.refreshReplies(main);
        return {reads,ancestors,ids:ids()};
      }
      const middle=position(100000),bottom=position(main.scrollHeight);
      // DOM order and on-screen positions need not agree.
      const pinned=document.getElementById('r2');
      pinned.style.cssText='position:fixed;left:0;top:16px;width:40px;height:16px';
      document.querySelector('#r999').hidden=true;
      document.querySelector('#r998').remove();
      main.insertAdjacentHTML('beforeend','<article id="added" data-markdown-text-style="assistant-message">new</article>');
      const changed=position(main.scrollHeight);
      skin.clear();
      return {middle,bottom,changed,remaining:main.querySelectorAll('[data-xiaomu-native-page-part],[data-xiaomu-native-decoration]').length};
    });
    t.diagnostic(JSON.stringify(result));
    for(const [name,ids] of [['middle',['r500','r501','r502']],['bottom',['r997','r998','r999']]]) {
      assert.deepEqual(result[name].ids,ids);
      assert.equal(result[name].reads,1000);
      assert.equal(result[name].ancestors,6);
    }
    assert.deepEqual(result.changed.ids,['r2','r996','r997','added']);
    assert.equal(result.remaining,0);
  } finally {await browser.close();}
});

test('opening a native menu keeps long-chat portraits until cancel, even when the transcript scrolls',async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.XIAOMU_CHROMIUM_PATH?{executablePath:process.env.XIAOMU_CHROMIUM_PATH}:{})});
  try {
    const page=await browser.newPage({viewport:{width:1000,height:600}});
    await page.route('**/*',route=>route.abort());
    await page.setContent('<style>*{box-sizing:border-box}body{margin:0;display:flex}aside{width:180px}main{flex:1;height:100vh;overflow:auto}article{height:200px}.composer-surface-chrome{position:fixed;right:20px;bottom:5px;z-index:4}#menu{position:fixed;left:90px;top:35px;background:white}</style>'+
      '<aside class="app-shell-left-panel"><button id="other" data-app-action-sidebar-thread-row data-app-action-sidebar-thread-id="other">Other</button></aside>'+
      '<main data-app-shell-main-surface="default"><div class="composer-surface-chrome"><textarea>Draft</textarea></div></main>');
    await page.evaluate(()=>{
      const main=document.querySelector('main'),other=document.getElementById('other');
      main.insertAdjacentHTML('beforeend',Array.from({length:50},(_,i)=>'<article id="r'+i+'" data-markdown-text-style="assistant-message">reply</article>').join(''));
      window.ids=()=>Array.from(main.querySelectorAll('[data-xiaomu-native-page-part="reply"]'),n=>n.id);
      window.settle=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      window.__XIAOMU_INSTALLED_SESSION_V1__={capabilities:{core:true,sidebar:true,pages:true,panels:true,overlays:true,contextMenus:true}};
      other.addEventListener('contextmenu',e=>{
        e.preventDefault();
        main.setAttribute('aria-hidden','true');
        document.body.insertAdjacentHTML('beforeend','<div id="menu" data-radix-menu-content data-state="open" role="menu"><button role="menuitem">Rename</button></div>');
      });
      document.addEventListener('keydown',e=>{
        if(e.key==='Escape'){document.querySelector('#menu')?.remove();main.removeAttribute('aria-hidden');}
      });
    });
    await page.addScriptTag({content:fs.readFileSync(path.join(__dirname,'native-skin.js'),'utf8')});
    await page.waitForFunction(()=>ids().length>0);
    const before=await page.evaluate(()=>ids());
    await page.locator('#other').click({button:'right'});
    await page.waitForSelector('[role="menu"][data-state="open"]');
    await page.evaluate(()=>{document.querySelector('main').scrollTop=5000;});
    await page.waitForTimeout(180);
    assert.deepEqual(await page.evaluate(()=>ids()),before);
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>ids().includes('r25')&&!ids().includes('r0'));
    assert.equal(await page.locator('textarea').inputValue(),'Draft');
    await page.evaluate(()=>window.__XIAOMU_NATIVE_SKIN_V1__.cleanup());
    assert.equal(await page.locator('[data-xiaomu-native-decoration]').count(),0);
  } finally {await browser.close();}
});
