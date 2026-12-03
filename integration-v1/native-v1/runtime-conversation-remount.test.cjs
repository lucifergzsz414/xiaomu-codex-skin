'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.XIAOMU_PLAYWRIGHT_MODULE||'playwright');

test('ordinary conversation remounts retain native rail artwork and discover composers once',async t=>{
  const browser=await chromium.launch({headless:true,...(process.env.XIAOMU_CHROMIUM_PATH?{executablePath:process.env.XIAOMU_CHROMIUM_PATH}:{})});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    await page.route('**/*',route=>route.abort());
    const destinations=['home','space','pull-requests','automations','customize','sites'];
    const buttons=destinations.map(id=>`<button data-sidebar-destination="builtin:${id}"><svg width="20" height="20"></svg></button>`).join('');
    await page.setContent(`<!doctype html><html><head><style>
      body{display:flex} aside{width:250px;height:820px} main{width:700px;height:820px;overflow:auto}
      .composer-surface-chrome{height:100px} article{height:42px} button{min-width:30px;min-height:32px}
    </style></head><body><aside class="app-shell-left-panel"><nav data-app-navigation-rail>
      <div><div><button aria-label="Switch mode"></button></div></div>${buttons}</nav></aside></body></html>`);
    await page.evaluate(()=>{
      window.__XIAOMU_INSTALLED_SESSION_V1__={capabilities:{core:true,sidebar:true,pages:true,panels:true,overlays:true,contextMenus:true}};
      window.template=document.createElement('main');
      template.setAttribute('data-app-shell-main-surface','default');
      template.innerHTML='<div class="composer-surface-chrome"><textarea></textarea></div>'+
        '<article><div data-markdown-text-style="assistant-message"><p>synthetic</p></div></article>'.repeat(256);
      document.body.append(template.cloneNode(true));
      window.metrics={queries:0,frames:[],recreated:0};
      const query=Element.prototype.querySelectorAll;
      Element.prototype.querySelectorAll=function(selector){
        if(this.tagName==='MAIN'&&selector.includes('_ComposerLayoutRoot_'))metrics.queries++;
        return query.call(this,selector);
      };
      const raf=window.requestAnimationFrame;
      window.requestAnimationFrame=fn=>raf.call(window,time=>{
        const start=performance.now();
        fn(time);
        if(fn.name==='sync')metrics.frames.push(performance.now()-start);
      });
      window.settle=()=>new Promise(resolve=>raf(()=>raf(()=>raf(resolve))));
    });
    const bundle=fs.readFileSync(path.join(__dirname,'native-skin.js'),'utf8');
    await page.addScriptTag({content:bundle});
    await page.evaluate(()=>settle());
    const result=await page.evaluate(async()=>{
      const decorations=()=>[...document.querySelectorAll('aside [data-xiaomu-native-decoration]')];
      const initial=decorations();
      metrics.frames.length=0;metrics.queries=0;
      for(let i=0;i<20;i++){
        const previous=decorations(),old=document.querySelector('main'),next=template.cloneNode(true);
        old.replaceWith(next);
        await settle();
        if(next.getAttribute('data-xiaomu-native-part')!=='main'||old.hasAttribute('data-xiaomu-native-part'))throw Error('main ownership');
        metrics.recreated+=previous.filter(node=>!node.isConnected).length;
      }
      const times=[...metrics.frames].sort((a,b)=>a-b);
      const results={initial:initial.length,frames:times.length,queries:metrics.queries,recreated:metrics.recreated,medianMs:times[Math.floor(times.length/2)]};
      const rail=document.querySelector('nav[data-app-navigation-rail]'),home=rail.querySelector('[data-sidebar-destination="builtin:home"]');
      home.setAttribute('data-sidebar-destination','builtin:unknown');
      document.querySelector('main').replaceWith(template.cloneNode(true));
      await settle();
      results.staleIcon=!!home.querySelector('[data-xiaomu-native-decoration]');
      const newRail=rail.cloneNode(false);newRail.innerHTML='<button data-sidebar-destination="builtin:home"><svg width="20" height="20"></svg></button>';
      rail.replaceWith(newRail);document.querySelector('main').replaceWith(template.cloneNode(true));
      await settle();
      results.newRail=!!newRail.querySelector('[data-xiaomu-native-decoration="sidebar-icon"]');
      results.oldRailDecorations=rail.querySelectorAll('[data-xiaomu-native-decoration]').length;
      __XIAOMU_NATIVE_SKIN_V1__.cleanup();
      results.afterCleanup=document.querySelectorAll('[data-xiaomu-native-part],[data-xiaomu-native-original-icon],[data-xiaomu-native-decoration]').length;
      return results;
    });
    t.diagnostic(JSON.stringify(result));
    assert.equal(result.initial,8);
    assert.equal(result.frames,20);
    assert.equal(result.queries,20);
    assert.equal(result.recreated,0);
    assert.equal(result.staleIcon,false);
    assert.equal(result.newRail,true);
    assert.equal(result.oldRailDecorations,0);
    assert.equal(result.afterCleanup,0);
  }finally{await browser.close();}
});
