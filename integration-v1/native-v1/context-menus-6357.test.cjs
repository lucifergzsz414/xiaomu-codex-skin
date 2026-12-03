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
for(const {version,archive:installed,radix,popover} of activeChecks){
 const build=version.split('.')[2];
 const supplied=process.env['XIAOMU_CODEX_'+build+'_ASAR'];
 const archive=supplied||installed;
 if(!validatedVersion&&!supplied&&!fs.existsSync(archive))continue;
 test('Store '+build+' retains the 171-slot Radix component and action-state hooks',()=>{
  const [file,start]=radix;
  const source=readAsset(archive,'webview/assets/async/'+file);
  const at=source.indexOf(start),end=source.indexOf('uuN8:',at);
  assert.ok(at>0&&end>at);
  const menu=source.slice(at,end);
  for(const token of ['(0,r.c)(171)','disableNative:et','children:J','getItems:Q','showContextMenu','Z[2]=t','Z[56]=X','l.useLayoutEffect(n,y)','l.useRef(null)','[eP,ew]=l.useState(null)','eM=l.useRef(void 0)','onOpenChange:eW'])assert.ok(menu.includes(token),token);
  assert.equal((menu.match(/\buseState\)?\s*\(/g)||[]).length,3);
  assert.ok(source.includes('data-radix-menu-content'));
 });
 test('Store '+build+' native HTML popover uses original opener and stable DOM anchors',()=>{
  const [file,start,stop,getItems]=popover;
  const source=readAsset(archive,'webview/assets/async/'+file);
  const at=source.indexOf(start),end=source.indexOf(stop,at);
  assert.ok(at>=0&&end>at);
  const menu=source.slice(at,end);
  for(const token of ['(0,o.c)(80)','disableNative:R','trigger:z','openOnPointerDown:$',getItems,'showContextMenu','S[29]=R','S[21]=h','S[12]=g','S[37]=w','[et,en]=(0,a.useState)(null)','er=(0,a.useRef)(null)','el=(0,a.useRef)(void 0)','useLayoutEffect','useEffect','"popover"','"system"'])assert.ok(menu.includes(token),token);
  assert.equal((menu.match(/\buseState\)?\s*\(/g)||[]).length,1);
  for(const token of ['"data-native-menu-root"','"data-native-menu-surface"','role:"menu"'])assert.ok(source.includes(token),token);
 });
}
