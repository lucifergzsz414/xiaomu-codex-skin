'use strict';
// Read installed code as data only. No imports/evaluation or archive extraction.
const fs=require('node:fs'),path=require('node:path');
function archiveFileTime(stat){return (stat.mtimeNs/100n+116444736000000000n).toString();}
function assessSources(sources,contract){
 if(contract.schema!==1||!Array.isArray(sources))throw Error('Invalid compatibility contract');
 const capabilities={};
 for(const [feature,groups] of Object.entries(contract.features))capabilities[feature]=groups.every(group=>group.some(token=>sources.some(s=>s.includes(token))));
 // The bridge and its opt-out must occur in the same runtime asset. Exact
 // component/hook ownership is checked by the reversible renderer adapter.
 if(contract.features.contextMenus)capabilities.contextMenus=sources.some(source=>contract.features.contextMenus.every(group=>group.some(token=>source.includes(token))));
 const disabled=Object.keys(capabilities).filter(k=>!capabilities[k]);
 return {schema:1,core:capabilities.core,capabilities,disabled,mode:!capabilities.core?'unsupported':disabled.length?'degraded':'compatible'};
}
// 5643 hoists one variable per lazy chunk map. Only unwrap a literal
// with one declaration and one use, never a shared or prefilled cache.
function unwrapChunkMaps(source){
 if(!source.includes('__codex_chunks_'))return source;
 const uses=new Map();
 for(const [key] of source.matchAll(/\b__codex_chunks_\d+\b/g))uses.set(key,(uses.get(key)||0)+1);
 const declared=new Set();
 for(const [,key] of source.matchAll(/(?:^|(?<=;))var (__codex_chunks_\d+);/gm))declared.add(key);
 return source.replace(/(?<=\$\{)\(\((__codex_chunks_\d+) \?\?= (\{[^{}]+\})\)\)(?=\[[\w$]+\]\}\.(?:js|css)`)/g,
  (full,key,map)=>uses.get(key)===2&&declared.has(key)?'('+map+')':full);
}
function inspectArchive(archive,contract){
 const fd=fs.openSync(archive,'r');
 try{
  const stat=fs.fstatSync(fd),exactStat=fs.fstatSync(fd,{bigint:true}),prefix=Buffer.alloc(16);
  if(BigInt(stat.size)!==exactStat.size)throw Error('Archive changed during inspection');
  if(fs.readSync(fd,prefix,0,16,0)!==16||prefix.readUInt32LE(0)!==4)throw Error('Invalid ASAR prefix');
  const headerSize=prefix.readUInt32LE(4),jsonSize=prefix.readUInt32LE(12),base=8+headerSize;
  if(headerSize<8||headerSize>16*1024*1024||prefix.readUInt32LE(8)!==headerSize-4||jsonSize>headerSize-8||base>stat.size)throw Error('Invalid ASAR bounds');
  const bytes=Buffer.alloc(jsonSize);if(fs.readSync(fd,bytes,0,jsonSize,16)!==jsonSize)throw Error('Truncated ASAR header');
  const header=JSON.parse(bytes.toString('utf8')),assets=[],entries=new Map(),seen=new Set();let nodes=0,total=0,reads=0;
  function read(file,entry,include=true){
   if(seen.has(file))return null;
   if(!entry||entry.files||entry.link||entry.unpacked||!Number.isSafeInteger(entry.size)||entry.size<0||entry.size>24*1024*1024||!/^\d+$/.test(entry.offset||''))throw Error('Uninspectable runtime asset');
   const offset=Number(entry.offset);
   if(!Number.isSafeInteger(offset)||base+offset+entry.size>stat.size||total+entry.size>96*1024*1024||reads>=256)throw Error('ASAR asset limit');
   const content=Buffer.alloc(entry.size);if(fs.readSync(fd,content,0,content.length,base+offset)!==content.length)throw Error('Truncated asset');
   const source=content.toString('utf8');seen.add(file);reads++;total+=entry.size;if(include)assets.push(source);return source;
  }
  function walk(node,parts){
   if(parts.length>12||++nodes>100000)throw Error('ASAR complexity limit');
   for(const [name,entry] of Object.entries(node.files||{})){
    if(!entry||typeof entry!=='object'||!name||/[\\/]/.test(name)||name==='.'||name==='..')throw Error('Invalid ASAR entry');
    const next=[...parts,name];
    if(entry.files){walk(entry,next);continue}
    entries.set(next.join('/'),entry);
   }
  }
  const assetRoot=header.files?.webview?.files?.assets;
  if(!assetRoot?.files)throw Error('No supported runtime assets');
  walk(assetRoot,['webview','assets']);
  const legacy=[...entries].filter(([file])=>/^webview\/assets\/(?:(?:app-(?:initial|shared|primary)|recents|settings-page|command-menu-dialog)-[^/]+\.js|(?:codex-micro-bridge|app-initial|app-shared|index)-[^/]+\.css)$/.test(file));
  if(legacy.length){
   const queue=legacy.map(([file])=>file);
   for(let index=0;index<queue.length;index++){
    const file=queue[index],source=read(file,entries.get(file));if(source===null)continue;
    // Follow literal local Vite imports only, and only while a capability is
    // missing. Resolve against the archive, never against the filesystem.
    if(assessSources(assets,contract).disabled.length===0)break;
    for(const match of source.matchAll(/\b(?:from\s*|import\s*\(?\s*)(["'])(\.[^"']+\.js)\1/g)){
     const target=path.posix.normalize(path.posix.join(path.posix.dirname(file),match[2]));
     if(!target.startsWith('webview/assets/')||match[2].includes('\\'))throw Error('Invalid runtime import path');
     if(!seen.has(target))queue.push(target);
    }
   }
  }
  else{
   // Follow literal Rspack imports, stopping when the capabilities are found.
   // All reads share the ASAR byte/file quotas, including lazy chunks.
   const html=read('webview/index.html',header.files?.webview?.files?.['index.html'],false);
   const roots=[];
   for(const tag of html.matchAll(/<script\b[^>]*>/gi)){
    const src=tag[0].match(/\bsrc\s*=\s*(["'])([^"']+)\1/i);if(!src)continue;
    if(!/^\/?assets\/(?:0|[1-9]\d*)\.[a-f0-9]{8,64}\.js$/.test(src[2]))throw Error('Unsupported runtime entry');
    const file='webview/'+src[2].replace(/^\//,'');if(!roots.includes(file))roots.push(file);
   }
   if(!roots.length)throw Error('No supported runtime assets');
   let wave=roots.map(file=>read(file,entries.get(file)));
   const loaders=[];
   // Rspack emits literal URL maps using concatenation or template literals.
   const loaderPatterns=[
    {js:/(?<![\w$.#])([A-Za-z_$][\w$]*)\.u=([A-Za-z_$][\w$]*)=>"assets\/async\/"\+\2\+"\."\+\(\{([^}]+)\}\)\[\2\]\+"\.js"(?=[,;]|$)/g,
     css:'\\.miniCssF=([A-Za-z_$][\\w$]*)=>"assets/async/"\\+\\(\\{([^}]+)\\}\\)\\[\\1\\]\\+"\\.css"'},
    // Some shared chunks are explicitly routed to assets/ before the async fallback.
    {js:/(?<![\w$.#])([A-Za-z_$][\w$]*)\.u=([A-Za-z_$][\w$]*)=>(?<direct>(?:(?:0|[1-9]\d*)===\2\?`assets\/\$\{\2\}\.[a-f0-9]{8,64}\.js`:)*)`assets\/async\/\$\{\2\}\.\$\{\(\{([^}]+)\}\)\[\2\]\}\.js`(?=[,;]|$)/g,
     css:'\\.miniCssF=([A-Za-z_$][\\w$]*)=>`assets/async/\\$\\{\\(\\{([^}]+)\\}\\)\\[\\1\\]\\}\\.css`'},
   ];
   for(const raw of wave){
    const source=unwrapChunkMaps(raw);
    for(const {js,css} of loaderPatterns){
     for(const match of source.matchAll(js))loaders.push({source,owner:match[1],body:match.at(-1),direct:match.groups?.direct||'',css});
    }
   }
   if(loaders.length!==1)throw Error('Unsupported runtime loader');
   const loader=loaders[0],escape=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
   function numericMap(body){
    const text=body.replace(/\s/g,'');
    if(!/^(?:0|[1-9]\d*)(?:e\+?\d+)?:"[a-f0-9]{8,64}"(?:,(?:0|[1-9]\d*)(?:e\+?\d+)?:"[a-f0-9]{8,64}")*$/.test(text))throw Error('Unsupported runtime chunk map');
    const result=new Map();for(const pair of text.matchAll(/((?:0|[1-9]\d*)(?:e\+?\d+)?):"([a-f0-9]+)"/g)){
     const id=String(Number(pair[1]));if(!Number.isSafeInteger(Number(pair[1]))||result.has(id)||result.size>=100000)throw Error('Ambiguous runtime chunk map');
     result.set(id,pair[2]);
    }return result;
   }
   const jsMap=numericMap(loader.body),direct=new Map();
   for(const [,id,hash] of loader.direct.matchAll(/(\d+)===[^.]+\.([a-f0-9]+)\.js`:/g)){
    if(!Number.isSafeInteger(Number(id))||direct.has(id)||jsMap.has(id)||direct.size+jsMap.size>=100000)throw Error('Ambiguous runtime chunk map');
    direct.set(id,hash);
   }
   const cssPattern=new RegExp('(?<![\\w$.#])'+escape(loader.owner)+loader.css+'(?=[,;]|$)','g');
   const cssMatches=[...loader.source.matchAll(cssPattern)];if(cssMatches.length!==1)throw Error('Unsupported runtime CSS map');
   const cssMap=numericMap(cssMatches[0][2]);
   // This finite numeric-only regex is loader metadata, not JavaScript code.
   // No quantifiers, escapes, flags or executable expressions are accepted.
   const skipMatches=[...loader.source.matchAll(/else if\(\/\^([0-9()|]+)\$\/\.test\(([A-Za-z_$][\w$]*)\)\)([A-Za-z_$][\w$]*)\[\2\]=0;else/g)];
   if(skipMatches.length!==1||skipMatches[0][1].length>4096)throw Error('Unsupported runtime JS-skip declaration');
   const cssOnly=new RegExp('^'+skipMatches[0][1]+'$');
   const numericFiles=new Map();
   for(const [file,entry]of entries){
    const match=file.match(/^webview\/assets\/(?:async\/)?((?:0|[1-9]\d*))\.([a-f0-9]{8,64})\.js$/);if(!match)continue;
    const rows=numericFiles.get(match[1])||[];rows.push({file,entry,hash:match[2]});numericFiles.set(match[1],rows);
   }
   for(let depth=1;wave.length;depth++){
    const ids=new Set(wave.flatMap(source=>[...source.matchAll(/\b[A-Za-z_$][\w$]*\.e\(((?:0|[1-9]\d*)(?:e\+?\d+)?)\)/g)].map(match=>String(Number(match[1])))));wave=[];
    if(depth===1&&!ids.size)throw Error('Unsupported runtime startup imports');
    for(const id of ids){
     if(!Number.isSafeInteger(Number(id)))throw Error('Invalid runtime chunk ID');
     const rows=numericFiles.get(id)||[];if(rows.length>1)throw Error('Ambiguous runtime chunk');
     if(rows.length===1){
      const row=rows[0];if(seen.has(row.file)&&!direct.has(id))continue;
      const folder=direct.has(id)?'webview/assets/':'webview/assets/async/';
      if((direct.get(id)??jsMap.get(id))!==row.hash||row.file!==folder+id+'.'+row.hash+'.js')throw Error('Mismatched runtime chunk');
      const source=read(row.file,row.entry);if(source!==null)wave.push(source);
     }else{
      if(direct.has(id)||jsMap.has(id)||!cssOnly.test(id)||!cssMap.has(id))throw Error('Missing runtime chunk');
      const file='webview/assets/async/'+cssMap.get(id)+'.css';if(!entries.has(file))throw Error('Missing runtime CSS chunk');read(file,entries.get(file));
     }
    }
    if(depth>=2&&assessSources(assets,contract).disabled.length===0)break;
   }
  }
  if(!assets.length)throw Error('No supported runtime assets');
  const result=assessSources(assets,contract),after=fs.fstatSync(fd,{bigint:true});
  if(exactStat.size!==after.size||exactStat.mtimeNs!==after.mtimeNs)throw Error('Archive changed during inspection');
  return {...result,archiveSize:stat.size,archiveMtimeUtc:stat.mtime.toISOString(),archiveMtimeFileTimeUtc:archiveFileTime(exactStat),assetsChecked:assets.length};
 }finally{fs.closeSync(fd)}
}
module.exports={assessSources,inspectArchive,archiveFileTime};
if(require.main===module){try{const contract=require('./compatibility-contract.json');console.log(JSON.stringify(inspectArchive(process.argv[2],contract)))}catch(error){console.error('Compatibility inspection failed: '+error.message);process.exitCode=1}}
