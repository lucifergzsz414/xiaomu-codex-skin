'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {chromium}=require(process.env.XIAOMU_PLAYWRIGHT_MODULE||'playwright');
const filename=require.resolve('../integration-v1/release-v1/engine.cjs');
const engine={exports:{}};
vm.runInNewContext(fs.readFileSync(filename,'utf8')+'\nmodule.exports.probe=managedStatus;',{
  module:engine,require,__dirname:path.dirname(filename),
});
const {applyExpression,probe,cleanupExpression}=engine.exports;
const bundle=fs.readFileSync(path.join(__dirname,'../integration-v1/native-v1/native-skin.js'),'utf8');
const owner='offline-test';
const html=`<!doctype html><html data-theme="light"><head><style>
 body { margin:0; background-color:white; display:flex; min-height:100vh }
 aside { width:230px } main { width:650px } .composer-surface-chrome { height:88px }
 </style></head><body><aside class="app-shell-left-panel"></aside>
 <main data-app-shell-main-surface><div class="composer-surface-chrome">
 <textarea>synthetic draft</textarea></div></main></body></html>`;

test('offline Chromium: full skin agrees with computed palette and rendered pixels',async t=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.XIAOMU_CHROMIUM_PATH});
 t.after(()=>browser.close());
 const page=await browser.newPage({offline:true,serviceWorkers:'block',viewport:{width:1280,height:800}});
 await page.route('**/*',route=>route.abort());
 const errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 await page.setContent(html);
 await page.evaluate(()=>{window.template=document.querySelector('main').cloneNode(true)});
 const pixels=()=>page.screenshot({clip:{x:1220,y:750,width:8,height:8}});
 const initial=await pixels();
 const status=()=>page.evaluate(probe(owner));
 assert.equal((await status()).active,false);
 const applied=await page.evaluate(applyExpression(bundle,owner,{core:true}));
 assert.equal(applied.painted,true);
 const painted=await pixels();
 assert.ok(!painted.equals(initial),'the skin must visibly change the sample');
 const check=async(name,expected)=>{
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  const actual=await status();
  const color=await page.evaluate(()=>getComputedStyle(document.body).backgroundColor);
  const image=await pixels();
  t.diagnostic(name+' '+color+' active='+actual.active+' pixel='+ (image.equals(painted)?'skin':image.equals(initial)?'default':'other'));
  assert.ok(image.equals(expected?painted:initial),name+' pixels');
  assert.equal(color,expected?'rgb(237, 243, 231)':'rgb(255, 255, 255)',name+' color');
  assert.equal(actual.active,expected,name+' activity');
  assert.equal(await page.locator('textarea').inputValue(),'synthetic draft');
 };
 await check('initial attachment',true);
 await page.evaluate(()=>{document.documentElement.dataset.theme='dark'});
 await check('native dark',false);
 await page.evaluate(()=>{document.documentElement.dataset.theme='light'});
 await check('light again',true);
 await page.evaluate(()=>{const main=document.querySelector('main');main.replaceWith(template.cloneNode(true))});
 await check('conversation remount',true);
 assert.equal(await page.locator('main').getAttribute('data-xiaomu-native-part'),'main');
 await page.evaluate(()=>{window.fixtureStyle=document.getElementById('xiaomu-native-style-v1')});
 await page.evaluate(()=>{fixtureStyle.media='screen'});
 await check('matching media',true);
 await page.evaluate(()=>{fixtureStyle.removeAttribute('media')});
 for(const [name,remove,restore] of [
  ['sheet disabled',()=>{fixtureStyle.sheet.disabled=true},()=>{fixtureStyle.sheet.disabled=false}],
  ['style detached',()=>fixtureStyle.remove(),()=>{document.head.append(fixtureStyle)}],
  ['print-only media',()=>{fixtureStyle.media='print'},()=>{fixtureStyle.removeAttribute('media')}],
  ['empty style',()=>{window.fixtureCSS=fixtureStyle.textContent;fixtureStyle.textContent=''},()=>{fixtureStyle.textContent=fixtureCSS}],
 ])await t.test(name,async()=>{
  try{await page.evaluate(remove);await check(name,false)}
  finally{await page.evaluate(restore);await check('restored '+name,true)}
 });
 assert.equal(await page.evaluate(cleanupExpression('other')),false);
 await check('foreign cleanup refused',true);
 assert.equal(await page.evaluate(cleanupExpression(owner)),true);
 await check('owner cleanup',false);
 const leftover=await page.locator('#xiaomu-native-style-v1,[data-xiaomu-native-part],[data-xiaomu-native-skin]').evaluateAll(nodes=>nodes.map(n=>[n.tagName,n.id,n.getAttribute('data-xiaomu-native-part')]));
 assert.deepEqual(leftover,[]);
 assert.deepEqual(errors,[]);
 t.diagnostic('Chromium '+browser.version());
});
