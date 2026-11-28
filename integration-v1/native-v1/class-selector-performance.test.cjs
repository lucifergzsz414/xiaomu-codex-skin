'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const sourceCss=fs.readFileSync(path.join(__dirname,'native.css'),'utf8');
const bundle=fs.readFileSync(path.join(__dirname,'native-skin.js'),'utf8');
const configLine=bundle.match(/const config = (\{[^\r\n]+\});/);
assert.ok(configLine,'The built renderer contains its JSON configuration');
const builtCss=JSON.parse(configLine[1]).css;
const roundTripped=JSON.parse(JSON.stringify({css:builtCss})).css;
const groups=[
  {name:'description alpha',selectors:[String.raw`.text-codex-description\/80`],ids:['description']},
  {name:'tertiary alpha',selectors:[String.raw`.text-text-tertiary\/90`],ids:['tertiary']},
  {name:'alpha and arbitrary width',selectors:[String.raw`.text-text\/60.max-w-\[80ch\]`],ids:['width']},
  {name:'automatic approval',selectors:[String.raw`.group\/automatic-approval-review`],ids:['approval']},
  {name:'sidebar rail',selectors:[String.raw`nav.group\/sidebar-rail`],ids:['rail']},
  {name:'identity padding',selectors:['[data-orbit-profile-identity].pt-4'],ids:['identity']},
  {name:'sticky profile',selectors:['.sticky.top-0:has(> [data-orbit-profile-identity])'],ids:['sticky']},
  {name:'profile artwork',selectors:[String.raw`.group\/orbit-profile:has(> [data-orbit-profile-trigger]) .size-14`,String.raw`.group\/orbit-profile:has(> [data-orbit-profile-trigger]) .size-14::after`,String.raw`.group\/orbit-profile:has(> [data-orbit-profile-trigger]) .size-14 > :first-child`],ids:[['artwork'],['artwork'],['native-artwork']]},
  {name:'profile floating origin',selectors:[String.raw`.origin-top:has(.group\/orbit-profile > [data-orbit-profile-trigger])`],ids:['origin']},
  {name:'diff header',selectors:[String.raw`[data-xiaomu-native-part="main"] .group\/turn-diff-header`],ids:['diff']},
  {name:'settings rows',selectors:[String.raw`.\@container\/settings-row:has(span.font-mono.w-48)`,String.raw`.\@container\/settings-row:has(> :last-child .w-72 > input)`,String.raw`.\@container\/settings-row:has(span.font-mono.w-48) > :first-child`,String.raw`.\@container\/settings-row:has(> :last-child .w-72 > input) > :first-child`],ids:[['path-row'],['worktree-row'],['path-label'],['worktree-label']]},
];

test('source CSS and built embedded CSS contain zero class-token attribute selectors',()=>{
  for(const [name,css] of [['source',sourceCss],['built',builtCss]]){
    assert.equal(css.split('[class~=').length-1,0,name);
  }
});
test('JSON serialization preserves every escaped selector in all eleven replacement groups',()=>{
  assert.equal(groups.length,11);
  assert.equal(roundTripped,builtCss);
  for(const group of groups)for(const selector of group.selectors){
    assert.ok(sourceCss.includes(selector),'source: '+group.name+' / '+selector);
    assert.ok(roundTripped.includes(selector),'built JSON roundtrip: '+group.name+' / '+selector);
  }
});
test('all eleven escaped selector groups parse and match exact Tailwind class tokens',async t=>{
  const {chromium}=require(process.env.XIAOMU_PLAYWRIGHT_MODULE||'playwright');
  const browser=await chromium.launch({headless:true,...(process.env.XIAOMU_CHROMIUM_PATH?{executablePath:process.env.XIAOMU_CHROMIUM_PATH}:{})});
  const page=await browser.newPage();
  try{
    await page.setContent(`<!doctype html><html data-xiaomu-native-skin="v1"><body>
      <p id="description" class="text-codex-description/80 other"></p><p class="text-codex-description/800"></p>
      <p id="tertiary" class="other text-text-tertiary/90"></p><p class="text-text-tertiary/900"></p>
      <p id="width" class="max-w-[80ch] other text-text/60"></p><p class="text-text/60 max-w-[80ch]suffix"></p>
      <section id="approval" class="group/automatic-approval-review"></section><section class="group/automatic-approval-review-extra"></section>
      <nav id="rail" class="other group/sidebar-rail"></nav><div class="group/sidebar-rail"></div>
      <section id="sticky" class="top-0 sticky"><div id="identity" data-orbit-profile-identity class="other pt-4"></div></section><section class="sticky top-0"></section>
      <section id="origin" class="origin-top"><div class="group/orbit-profile"><button data-orbit-profile-trigger></button><div id="artwork" class="size-14"><i id="native-artwork"></i></div></div></section>
      <section class="origin-top"><div class="group/orbit-profile"><div class="size-14"></div></div></section>
      <main data-xiaomu-native-part="main"><div id="diff" class="group/turn-diff-header other"></div></main><div class="group/turn-diff-header"></div>
      <main data-xiaomu-native-part="settings"><div id="path-row" class="@container/settings-row"><label id="path-label"></label><span class="font-mono w-48"></span></div>
      <div id="worktree-row" class="other @container/settings-row"><label id="worktree-label"></label><div><div class="w-72"><input></div></div></div>
      <div class="@container/settings-row-extra"><span class="font-mono w-48"></span></div><div class="@container/settings-row"></div></main>
    </body></html>`);
    const results=await page.evaluate(({groups,css})=>{
      const sheet=new CSSStyleSheet();sheet.replaceSync(css);
      return groups.map(group=>({name:group.name,results:group.selectors.map(selector=>{
        const parsed=CSS.supports('selector('+selector+')');
        const probe=new CSSStyleSheet();probe.insertRule(selector+' {}');
        return {parsed,ruleCount:probe.cssRules.length,ids:[...document.querySelectorAll(selector.replace('::after',''))].map(node=>node.id)};
      })}));
    },{groups,css:roundTripped});
    for(let i=0;i<groups.length;i++){
      const group=groups[i];
      for(let j=0;j<group.selectors.length;j++){
        const result=results[i].results[j];
        assert.equal(result.parsed,true,group.name);assert.equal(result.ruleCount,1,group.name);
        assert.deepEqual(result.ids,Array.isArray(group.ids[0])?group.ids[j]:group.ids,group.name+' / '+group.selectors[j]);
      }
    }
    t.diagnostic('11 selector groups parse and match; slash, brackets and at-sign survive built JSON roundtrip');
  }finally{await page.close();await browser.close();}
});
