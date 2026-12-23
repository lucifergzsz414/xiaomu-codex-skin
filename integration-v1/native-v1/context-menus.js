/* Current-fiber resolution below is adapted from React (MIT):
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

*/
/* Opt into the structurally matched native component's own DOM fallback. Original
   items, async preparation, actions, submenus and Radix behavior stay native. */
function createContextMenuSkin() {
  // Old and new menu modules can coexist. Keep one set of listeners per layout.
  const layouts=new Map(config.nativeMenus.map(profile=>[profile.layout,profile]));
  const skins=Array.from(layouts.values(),createMenuLayoutSkin);
  const menuNodes=()=>[...document.querySelectorAll('[role="menu"][data-radix-menu-content], [data-native-menu-surface] [role="menu"]')];
  return {
    sync(){
      const snapshot=document.documentElement.getAttribute('data-xiaomu-native-skin')==='v1'
        ? {seed:document.querySelector('[data-app-action-sidebar-thread-row]'),menus:menuNodes()} : null;
      for(const skin of skins)skin.sync(snapshot);
    },
    reset(){for(const skin of skins)skin.reset();},
    clear(){for(const skin of skins)skin.clear();},
    hasOpenMenu(){const menus=menuNodes();return skins.some(skin=>skin.hasOpenMenu(menus));},
    inspect(){const rows=skins.map(skin=>skin.inspect());return Object.fromEntries(['ready','converted','styled','switches','replays','resets','fallbacks'].map(key=>[key,key==='ready'?rows.some(row=>row.ready):rows.reduce((sum,row)=>sum+row[key],0)]));}
  };
}
function createMenuLayoutSkin(layout) {
  const records=new Map(), marks=new Map(), verified=new WeakSet(), sourceMatches=new WeakMap(), forwarded=new WeakSet(), seedFibers=new WeakMap();
  let stopped=false, generation=0, ready=false;
  const activity={switches:0,replays:0,resets:0,fallbacks:0};
  function current(fiber){
    // Follow React's installed findCurrentFiberUsingSlowPath algorithm. Both
    // alternates can have return pointers into the current root after bailout.
    // The native menu adds providers; real mounted chains can exceed 256.
    const limit=1024;
    function mounted(f){let node=f,nearest=f,count=0;if(!f)return null;if(f.alternate){while(node.return&&count++<limit)node=node.return;}else{let next=f;do{node=next;if(node.flags&4098)nearest=node.return;next=node.return;}while(next&&count++<limit);}return !node.return&&node.tag===3?nearest:null;}
    if(!fiber)return null;
    const alternate=fiber.alternate;if(!alternate)return mounted(fiber)===fiber?fiber:null;
    let a=fiber,b=alternate,count=0;
    while(count++<limit){
      const parentA=a.return;if(!parentA)break;
      const parentB=parentA.alternate;
      if(!parentB){b=parentA.return;if(b){a=b;continue;}break;}
      if(parentA.child===parentB.child){for(let child=parentA.child,steps=0;child&&steps++<limit;child=child.sibling){if(child===a)return mounted(parentA)===parentA?fiber:null;if(child===b)return mounted(parentA)===parentA?alternate:null;}return null;}
      if(a.return!==b.return){a=parentA;b=parentB;}
      else{
        let found=false;
        for(let child=parentA.child,steps=0;child&&steps++<limit;child=child.sibling){if(child===a){found=true;a=parentA;b=parentB;break;}if(child===b){found=true;b=parentA;a=parentB;break;}}
        if(!found)for(let child=parentB.child,steps=0;child&&steps++<limit;child=child.sibling){if(child===a){found=true;a=parentB;b=parentA;break;}if(child===b){found=true;b=parentB;a=parentA;break;}}
        if(!found)return null;
      }
      if(a.alternate!==b)return null;
    }
    return count<=limit&&a.tag===3&&!a.return?(a.stateNode.current===a?fiber:alternate):null;
  }
  function component(node){
    let host=node?.nodeType===1?node:node?.parentElement;
    while(host&&!Object.keys(host).some(k=>k.startsWith('__reactFiber')))host=host.parentElement;
    let fiber=host?.[Object.keys(host).find(k=>k.startsWith('__reactFiber'))];
    for(let i=0;fiber&&i<180;i++,fiber=fiber.return){
      if(typeof fiber.type!=='function'||!fiber.memoizedProps)continue;
      const candidate=current(fiber);
      if(verify(candidate))return candidate;
    }
    return null;
  }
  function verify(fiber){
    const type=fiber?.type,props=fiber?.memoizedProps;
    if(typeof type!=='function'||!layout||!props||typeof props!=='object')return false;
    const descriptor=Object.getOwnPropertyDescriptor(props,'disableNative');
    if(descriptor?!descriptor.configurable:!Object.isExtensible(props))return false;
    if(!('items'in props||typeof props.getItems==='function'))return false;
    if(layout.popover?typeof props.trigger!=='function':!props.children?.props)return false;
    if(layout.anchorState&&props.trigger!==undefined&&props.trigger!=='contextmenu')return false;
    if(!sourceMatches.has(type)){
      const source=Function.prototype.toString.call(type);
      const bridge=layout.nativeWindowBridge?'window.showNativeContextMenu':'showContextMenu';
      const stateCount=layout.anchorState?5:layout.popover?1:layout.actionState?3:2;
      const anchorMatches=!layout.anchorState||source.includes('data-context-menu-open')&&source.includes('nativeLink');
      sourceMatches.set(type,anchorMatches&&(source.match(/\buseState\)?\s*\(/g)||[]).length===stateCount&&['disableNative',bridge,'contextmenu','getItems','onCloseAutoFocus'].every(token=>source.includes(token))&&(!layout.popover||['openOnPointerDown','"popover"','"system"'].every(token=>source.includes(token))));
    }
    if(!sourceMatches.get(type)||!state(fiber))return false;
    verified.add(type);ready=true;return true;
  }
  function hostNode(fiber){
    const stack=fiber?.child?[fiber.child]:[];let count=0;
    while(stack.length&&count++<1000){const f=stack.pop();if(f.stateNode?.nodeType===1&&f.stateNode.isConnected)return f.stateNode;if(f.sibling)stack.push(f.sibling);if(f.child)stack.push(f.child);}
    return null;
  }
  function cache(fiber){
    const data=fiber?.updateQueue?.memoCache?.data?.[0];
    return layout&&Array.isArray(data)&&data.length===layout.cacheLength&&typeof data[layout.closeIndex]==='function'&&(layout.popover?typeof data[layout.openIndex]==='function'&&typeof data[layout.nativeOpenIndex]==='function'&&data[layout.disableIndex]===fiber.memoizedProps.disableNative:typeof data[layout.nativeIndex]==='boolean')?data:null;
  }
  function refreshItems(value){
    // In xvn/Wxn the derived items use D != null. Both nullish values preserve
    // that branch, while switching between them avoids React's eager bailout.
    return Array.isArray(value)?value.slice():layout?.optionalItems&&value==null?(value===undefined?null:undefined):value;
  }
  function isRef(hook){
    const ref=hook?.memoizedState;
    return ref!==null&&typeof ref==='object'&&'current' in ref;
  }
  function state(fiber){
    // The anchor layout stores a separate state before the items/mode pair.
    const first=fiber?.memoizedState,h=layout.anchorState?first?.next:first;
    if(layout?.popover){
      const firstRef=h?.next,lastRef=firstRef?.next,effect=lastRef?.next,cleanup=effect?.next;
      const value=h?.memoizedState;
      return cache(fiber)&&typeof h?.queue?.dispatch==='function'&&(value===null||value&&['system','popover'].includes(value.kind))&&isRef(firstRef)&&isRef(lastRef)&&typeof effect?.memoizedState?.create==='function'&&typeof cleanup?.memoizedState?.create==='function'?h:null;
    }
    const afterMode=h?.next?.next;
    let firstRef=afterMode?.next;
    if(layout.anchorState){
      const anchor=afterMode,firstEffect=anchor?.next,secondEffect=firstEffect?.next,controller=secondEffect?.next;
      if(typeof first?.queue?.dispatch!=='function'||typeof anchor?.queue?.dispatch!=='function'||
         !(anchor.memoizedState===null||anchor.memoizedState?.nodeType===1)||
         typeof firstEffect?.memoizedState?.create!=='function'||typeof secondEffect?.memoizedState?.create!=='function'||
         !isRef(controller))return null;
      firstRef=controller.next;
    }
    const following=firstRef?.next;
    // 2228 tracks the active asynchronous menu action between its two refs.
    // Its additional action-state hook is part of the structural layout.
    if(layout?.actionState&&(!(following?.memoizedState===null||typeof following?.memoizedState==='string')||typeof following?.queue?.dispatch!=='function'))return null;
    const lastRef=layout?.actionState?following?.next:following;
    return cache(fiber)&&(Array.isArray(h?.memoizedState)||layout.optionalItems&&h?.memoizedState==null)&&typeof h?.queue?.dispatch==='function'&&(h.next?.memoizedState===null||['native','dropdown'].includes(h.next?.memoizedState))&&typeof h.next.queue?.dispatch==='function'&&(layout.anchorState||typeof afterMode?.memoizedState?.create==='function')&&isRef(firstRef)&&isRef(lastRef)?h:null;
  }
  function restore(record){
    if(layout.popover)return;
    const d=Object.getOwnPropertyDescriptor(record.props,'disableNative');
    if(d?.value!==true||!d.configurable)return;
    record.descriptor?Object.defineProperty(record.props,'disableNative',record.descriptor):delete record.props.disableNative;
  }
  function unmark(node,header){header.remove();if(node.getAttribute('data-xiaomu-native-menu')==='v1')node.removeAttribute('data-xiaomu-native-menu');marks.delete(node);}
  function reset(){
    activity.resets++;
    generation++;
    for(const [node,header]of marks)unmark(node,header);
    const dispatches=new Set();
    for(const record of records.values()){
      const f=current(record.fiber),hook=state(f);
      if(layout.popover?hook?.memoizedState?.kind==='popover':hook?.next?.memoizedState==='dropdown'){
        const close=cache(f)[layout.closeIndex];
        layout.popover?close():close(false);
      }
      restore(record);if(!layout.popover&&f&&hostNode(f))dispatches.add(record.dispatch);
    }
    records.clear();
    for(const dispatch of dispatches)dispatch(refreshItems);
  }
  function pathTo(host,node){const path=[];for(let n=node;n&&n!==host;n=n.parentNode){if(!n.parentNode)return null;path.unshift([...n.parentNode.childNodes].indexOf(n));}return host.contains(node)?path:null;}
  function atPath(host,path){let node=host;for(const i of path||[])node=node?.childNodes[i];return node;}
  function emit(node,keyboard,init){const event=keyboard?new KeyboardEvent('keydown',init):new MouseEvent('contextmenu',init);forwarded.add(event);try{node.dispatchEvent(event);}finally{forwarded.delete(event);}}
  function onOpen(event){
    const keyboard=event.type==='keydown';
    if(stopped||forwarded.has(event)||event.defaultPrevented||document.documentElement.getAttribute('data-xiaomu-native-skin')!=='v1')return;
    if(keyboard&&(event.key!=='ContextMenu'&&!(event.key==='F10'&&event.shiftKey)||event.altKey||event.ctrlKey||event.metaKey))return;
    const target=event.target?.nodeType===1?event.target:event.target?.parentElement;
    if(!target||target.closest('input,textarea,select,[contenteditable="true"],.monaco-editor,.cm-editor,[data-codex-terminal],canvas,video'))return;
    // A fallback adds React providers around the trigger. Do not remount an
    // editor/media surface or invalidate the user's existing text selection.
    const fiber=component(target);verify(fiber);
    if(!fiber||!verified.has(fiber.type))return;
    const props=fiber.memoizedProps,hook=state(fiber),host=hostNode(fiber);
    if(!hook||!props||!host||!host.contains(target)||host.querySelector('input,textarea,select,[contenteditable="true"],canvas,video,audio,.monaco-editor,.cm-editor'))return;
    if(keyboard&&typeof props.children?.props?.onKeyDown==='function')return;
    const selection=window.getSelection();if(selection?.isCollapsed===false&&(host.contains(selection.anchorNode)||host.contains(selection.focusNode)))return;
    const rect=keyboard?target.getBoundingClientRect():null;
    const init={bubbles:true,cancelable:true,view:window,clientX:keyboard?Math.max(6,Math.min(innerWidth-6,rect.left+12)):event.clientX,clientY:keyboard?Math.max(6,Math.min(innerHeight-6,rect.bottom)):event.clientY,screenX:event.screenX,screenY:event.screenY,button:2,buttons:keyboard?0:event.buttons,altKey:event.altKey,ctrlKey:event.ctrlKey,metaKey:event.metaKey,shiftKey:event.shiftKey};
    if(layout.popover){
      // The native HTML-popover opener owns async preparation and actions.
      // Its state opens the DOM menu directly, so no prop mutation is needed.
      event.preventDefault();event.stopImmediatePropagation();
      cache(fiber)[layout.openIndex]();
      records.set(props,{fiber,props,pending:false});activity.switches++;
      return;
    }
    // Native triggers can use display:contents wrappers. Open at the focused
    // control's actual rectangle rather than dispatching to that zero-size box.
    if(props.disableNative===true){
      // ContextMenu can emit another contextmenu before the fallback commits.
      // Keep that event out of the old DOM handler while the first is queued.
      if(records.get(props)?.pending){event.preventDefault();event.stopImmediatePropagation();return;}
      if(keyboard){event.preventDefault();event.stopImmediatePropagation();emit(target,false,init);}return;
    }
    if(!Object.isExtensible(props)&&!Object.hasOwn(props,'disableNative'))return;
    const descriptor=Object.getOwnPropertyDescriptor(props,'disableNative');
    if(descriptor&&!descriptor.configurable)return;
    const path=pathTo(host,target);if(!path)return;
    const initialItems=hook.memoizedState,record={fiber,props,descriptor,dispatch:hook.queue.dispatch,pending:true};
    Object.defineProperty(props,'disableNative',{value:true,writable:true,configurable:true,enumerable:true});records.set(props,record);
    activity.switches++;
    // Stop this one event before React handles the old native branch. Once
    // React commits its own fallback, replay it on the matching original child.
    event.preventDefault();event.stopImmediatePropagation();
    hook.queue.dispatch(refreshItems);
    const epoch=generation;let attempts=0;
    function replay(){
      if(stopped||epoch!==generation)return;
      const fresh=current(fiber),root=hostNode(fresh),node=atPath(root,path);
      // Compiler memo-cache writes can be visible during a concurrent render,
      // before DOM event handlers commit. Wait for the real trigger/state swap.
      const freshHook=state(fresh);
      const committed=freshHook&&(!host.isConnected||(freshHook!==hook&&freshHook.memoizedState!==initialItems));
      if(committed&&cache(fresh)?.[layout.nativeIndex]===false&&node?.isConnected){
        record.pending=false;
        if(keyboard)node.focus?.({preventScroll:true});
        activity.replays++;emit(node,false,init);return;
      }
      if(++attempts<8){requestAnimationFrame(replay);return;}
      restore(record);records.delete(props);record.dispatch(refreshItems);
      activity.fallbacks++;
      let rollbackFrames=0;
      function fallback(){
        if(stopped||epoch!==generation)return;
        const original=current(fiber),target=atPath(hostNode(original),path);
        if(cache(original)?.[layout.nativeIndex]===true&&target?.isConnected){emit(target,false,init);return;}
        if(++rollbackFrames<8)requestAnimationFrame(fallback);
      }
      requestAnimationFrame(fallback);
    }
    requestAnimationFrame(replay);
  }
  function sync(snapshot){
    if(stopped)return;
    if(!snapshot){reset();return;}
    const {seed,menus:nativeMenus}=snapshot;
    const seedFiber=seed?.[Object.keys(seed).find(key=>key.startsWith('__reactFiber'))],probed=!!seedFiber&&seedFibers.get(seed)===seedFiber;
    // An unchanged sidebar host needs no repeated Fiber walk. Opening a menu
    // still resolves and validates its current component in onOpen.
    if(seed&&!probed){verify(component(seed));if(seedFiber)seedFibers.set(seed,seedFiber);else seedFibers.delete(seed);}
    if(probed&&!nativeMenus.length&&!marks.size&&!records.size)return;
    const menus=nativeMenus.filter(node=>{const f=component(node);verify(f);return f&&verified.has(f.type)&&(layout.popover?f.memoizedState?.memoizedState?.kind==='popover':f.memoizedProps?.disableNative===true);});
    for(const [node,header]of marks)if(!menus.includes(node))unmark(node,header);
    for(const node of menus)if(!marks.has(node)&&!node.hasAttribute('data-xiaomu-native-menu')){
      const header=element('div','','xiaomu-menu-signature');header.setAttribute('data-xiaomu-native-decoration','menu-signature');header.setAttribute('aria-hidden','true');
      const image=element('img');image.src=config.portrait;image.alt='';image.draggable=false;header.append(image,element('span','若叶睦'));
      node.setAttribute('data-xiaomu-native-menu','v1');node.prepend(header);marks.set(node,header);
    }
    for(const [props,record]of records){const fiber=current(record.fiber);if(!fiber||!hostNode(fiber)){restore(record);records.delete(props);}}
  }
  function hasOpenMenu(menus){
    if(stopped)return false;
    // Surface retention observes native menus; decorating or converting one
    // still requires the stricter component checks above.
    if(menus.some(node=>{
      if(!node.isConnected||node.getAttribute('data-state')==='closed'||node.closest('[hidden],[inert],[aria-hidden="true"]'))return false;
      const popover=node.closest('[popover]');if(popover&&!popover.matches(':popover-open'))return false;
      const style=getComputedStyle(node);if(style.display==='none'||style.visibility!=='visible')return false;
      const box=node.getBoundingClientRect();return box.width>0&&box.height>0;
    }))return true;
    for(const record of records.values()){
      const fiber=current(record.fiber);if(!fiber||!hostNode(fiber))continue;
      const hook=state(fiber);if(!hook)continue;
      if(layout.popover){
        // Native open/close updates this ref before React commits the portal.
        const active=hook.next.memoizedState.current;
        if(active?.kind==='popover'&&active.controller?.signal?.aborted===false)return true;
      }else if(record.pending||hook.next.memoizedState!==null)return true;
    }
    return false;
  }
  document.addEventListener('contextmenu',onOpen,true);document.addEventListener('keydown',onOpen,true);
  return {sync,reset,hasOpenMenu,inspect:()=>({ready,converted:records.size,styled:marks.size,...activity}),clear(){if(stopped)return;stopped=true;document.removeEventListener('contextmenu',onOpen,true);document.removeEventListener('keydown',onOpen,true);reset();}};
}
