// Read-only assertions against Store archives. Never evaluate application code.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const resources='C:/Program Files/WindowsApps/OpenAI.Codex_';
const archiveChecks=[
 {
  version:'26.1120.6357.0',
  archive:resources+'26.1120.6357.0_x64__2p2nqsd0c76g0/app/resources/app.asar',
  radix:['366996.9782070574.js','t:function(e){let t,n,y,D,b,L,P,w,M,U,k,F,j,G,X,V,B,H,W,Y,$,K,z,Z='],
  popover:['820714.01ab4a97ce.js','function J(e)','function U(e)','getItems:M'],
 },
 {
  version:'26.1123.13983.0',
  archive:resources+'26.1123.13983.0_x64__2p2nqsd0c76g0/app/resources/webview.asar',
  radix:['992878.a005cf454b.js','t:function(e){let t,n,y,D,b,L,P,w,M,U,k,F,j,G,X,B,V,H,W,Y,$,z,K,Z='],
  popover:['820714.c30377a40a.js','function q(e)','function X(e)','getItems:_'],
 },
 {
  version:'26.1201.5006.0',
  archive:resources+'26.1201.5006.0_x64__2p2nqsd0c76g0/app/resources/webview.asar',
  radix:['766965.5c9c8179e0.js','t:function(e){let t,n,b,L,P,','mUDD:',[
   '(0,i.c)(175)','disableNative:ei','children:en','getItems:et','n=!ei','window.electronBridge?.showContextMenu','J[5]=n','J[59]=H','eQ=(0,f.K)(H)','onOpenChange:eQ','else eU(null),ep?.(!1),ej.current?.abort()',
   'l.useLayoutEffect(b,L)','ej=l.useRef(null)','[eG,eX]=l.useState(null)','eB=l.useRef(void 0)',
  ]],
  popover:['710843.f4148803f3.js','function J(e){let t,n,r,h,f,m,g,_,v,y,I,E,A,T,C,S,b,w,P,O=(0,a.c)(80)','function Z(e){','getItems:L',[
   '(0,a.c)(80)','disableNative:D','trigger:W','openOnPointerDown:q','showContextMenu','O[29]=D','O[21]=_','O[12]=g','O[37]=I',
   '[et,en]=(0,s.useState)(null)','er=(0,s.useRef)(null)','ei=(0,s.useRef)(void 0)','useLayoutEffect','useEffect','"popover"','"system"',
  ]],
 },
 ...[
  ['26.1218.5643.0','182679.594c9523ce.js'],
  ['26.1218.6710.0','182679.127b0c668f.js'],
 ].map(([version,menuFile])=>({
  version,
  archive:resources+version+'_x64__2p2nqsd0c76g0/app/resources/webview.asar',
  states:5,moduleId:'HklR',
  radix:[menuFile,'t:function(e){"use forget";let t,n,D,b,L,P,w,M,U,','Jq1M:',[
   '(0,r.c)(218)','nativeLink:ei','disableNative:el','children:ea','getItems:eo','n=!el','window.showNativeContextMenu','en[5]=n',
   '[eD,eb]=l.useState()','[eG,eX]=l.useState(),[eB,eV]=l.useState','[eH,eW]=l.useState(null)','data-context-menu-open',
   'l.useLayoutEffect(D,b)','l.useLayoutEffect(L,P)','ez=l.useRef(null),eY=l.useRef(null),[eZ,eq]=l.useState(null),eQ=l.useRef(void 0)',
   'eo&&null!=eG?eG:','en[64]=W','e8=h.K(W)','onOpenChange:e8','else eV(null),eC?.(!1),ez.current?.abort()','onCloseAutoFocus:eT','"contextmenu"',
  ]],
  sidebar:['652773.32c8e2d5c0.js','f=n("HklR")','f.t,{menuShortcuts:!0,getItems:m,preserveBrowserContextMenu:!0','dataAttributes:h.r.sidebarThreadRow('],
 })),
 {
  version:'26.1215.9514.0',
  archive:resources+'26.1215.9514.0_x64__2p2nqsd0c76g0/app/resources/webview.asar',
  states:5,
  radix:['245081.21c3b50baa.js','t:function(e){let t,n,x,b,L,P,w,M,U,','mUDD:',[
   '(0,r.c)(218)','nativeLink:ei','disableNative:el','children:ea','getItems:eo','n=!el','window.showNativeContextMenu','en[5]=n',
   '[ex,eb]=l.useState()','[ej,eX]=l.useState(),[eB,eV]=l.useState','[eH,eW]=l.useState(null)','data-context-menu-open',
   'l.useLayoutEffect(x,b)','l.useLayoutEffect(L,P)','eY=l.useRef(null),ez=l.useRef(null),[eZ,eq]=l.useState(null),eQ=l.useRef(void 0)',
   'eo&&null!=ej?ej:','en[64]=W','e8=h.K(W)','onOpenChange:e8','else eV(null),eC?.(!1),eY.current?.abort()','onCloseAutoFocus:eg','"contextmenu"',
  ]],
  sidebar:['948336.1647b88045.js','g=n("rmk3")','g.t,{menuShortcuts:!0,getItems:v,preserveBrowserContextMenu:!0','dataAttributes:h.r.sidebarThreadRow('],
 },
 ...[
  ['26.1209.2770.0','897228.23e5da3446.js'],
  ['26.1209.5187.0','897228.632c8444fa.js'],
 ].map(([version,menuFile])=>({
  version,
  archive:resources+version+'_x64__2p2nqsd0c76g0/app/resources/webview.asar',
  radix:[menuFile,'t:function(e){let t,n,P,L,w,M,U,k,F,','mUDD:',[
   '(0,i.c)(177)','disableNative:eo','children:er','getItems:en','n=!eo','window.showNativeContextMenu','ee[5]=n','ee[59]=W','e0=(0,f.K)(W)','onOpenChange:e0','else eF(null),eE?.(!1),eX.current?.abort()',
   'l.useLayoutEffect(P,L)','eX=l.useRef(null)','[eB,eV]=l.useState(null)','eH=l.useRef(void 0)','onCloseAutoFocus:eJ','"contextmenu"',
  ]],
  // Sidebar rows now reference the Radix component directly.
  sidebar:['30084.4465d3da80.js','f=n("rmk3")','f.t,{menuShortcuts:!0,getItems:p,preserveBrowserContextMenu:!0','dataAttributes:h.rW.sidebarThreadRow('],
 })),
];
function readAsset(archive,file){
 const fd=fs.openSync(archive,'r');
 try{
  const size=fs.fstatSync(fd).size,prefix=Buffer.alloc(16);assert.equal(fs.readSync(fd,prefix,0,16,0),16);assert.equal(prefix.readUInt32LE(0),4);
  const headerSize=prefix.readUInt32LE(4),jsonSize=prefix.readUInt32LE(12),base=8+headerSize;
  assert.ok(headerSize<=16*1024*1024&&jsonSize<=headerSize-8&&base<=size);
  const bytes=Buffer.alloc(jsonSize);assert.equal(fs.readSync(fd,bytes,0,bytes.length,16),bytes.length);
  const entry=file.split('/').reduce((node,key)=>node.files[key],JSON.parse(bytes));
  assert.ok(!entry.unpacked&&!entry.link&&Number.isSafeInteger(entry.size)&&entry.size<24*1024*1024&&/^\d+$/.test(entry.offset));
  const at=base+Number(entry.offset);assert.ok(Number.isSafeInteger(at)&&at+entry.size<=size);
  const content=Buffer.alloc(entry.size);assert.equal(fs.readSync(fd,content,0,content.length,at),content.length);return content.toString('utf8');
 }finally{fs.closeSync(fd);}
}

// Register real-archive checks when the matching build is available. The menu
// behavior fixtures in context-menus.test.cjs run independently of this probe.
const validatedVersion=process.env.XIAOMU_CODEX_VALIDATED_VERSION;
const activeChecks=validatedVersion?archiveChecks.filter(({version})=>version===validatedVersion):archiveChecks;
assert.ok(activeChecks.length,'No native menu archive fixture for Store Codex '+validatedVersion);
for(const {version,archive:installed,radix,popover,sidebar,states=3,moduleId='rmk3'} of activeChecks){
 const build=version.split('.')[2];
 const supplied=process.env['XIAOMU_CODEX_'+build+'_ASAR'];
 const archive=supplied||installed;
 if(!validatedVersion&&!supplied&&!fs.existsSync(archive))continue;
 test('Store '+build+' retains its Radix cache layout and action-state hooks',()=>{
  const [file,start,stop='uuN8:',tokens=[
   '(0,r.c)(171)','disableNative:et','children:J','getItems:Q','showContextMenu','Z[2]=t','Z[56]=X','l.useLayoutEffect(n,y)','l.useRef(null)','[eP,ew]=l.useState(null)','eM=l.useRef(void 0)','onOpenChange:eW',
  ]]=radix;
  const source=readAsset(archive,'webview/assets/async/'+file);
  const at=source.indexOf(start),end=source.indexOf(stop,at);
  assert.ok(at>0&&end>at);
  const menu=source.slice(at,end);
  for(const token of tokens)assert.ok(menu.includes(token),token);
  assert.equal((menu.match(/\buseState\)?\s*\(/g)||[]).length,states);
  assert.ok(source.includes('data-radix-menu-content'));
 });
 if(sidebar)test('Store '+build+' sidebar thread rows use the inspected Radix module',()=>{
  const [file,...tokens]=sidebar;
  const source=readAsset(archive,'webview/assets/async/'+file);
  for(const token of tokens)assert.ok(source.includes(token),token);
  const menu=readAsset(archive,'webview/assets/async/'+radix[0]);
  assert.ok(menu.lastIndexOf(moduleId+':',menu.indexOf(radix[1]))>=0);
 });
 if(popover)test('Store '+build+' native HTML popover uses original opener and stable DOM anchors',()=>{
  const [file,start,stop,getItems,tokens=[
   '(0,o.c)(80)','disableNative:R','trigger:z','openOnPointerDown:$','showContextMenu','S[29]=R','S[21]=h','S[12]=g','S[37]=w','[et,en]=(0,a.useState)(null)','er=(0,a.useRef)(null)','el=(0,a.useRef)(void 0)','useLayoutEffect','useEffect','"popover"','"system"',
  ]]=popover;
  const source=readAsset(archive,'webview/assets/async/'+file);
  const at=source.indexOf(start),end=source.indexOf(stop,at);
  assert.ok(at>=0&&end>at);
  const menu=source.slice(at,end);
  for(const token of [getItems,...tokens])assert.ok(menu.includes(token),token);
  assert.equal((menu.match(/\buseState\)?\s*\(/g)||[]).length,1);
  for(const token of ['"data-native-menu-root"','"data-native-menu-surface"','role:"menu"'])assert.ok(source.includes(token),token);
 });
}
