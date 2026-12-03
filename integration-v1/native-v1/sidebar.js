/* Native sidebar decorations. Original buttons, labels and SVGs are retained. */
function createSidebarSkin() {
  const replacements = new Map();
  let intro = null, signature = null;
  function attached(control, {svg, image, key}) {
    return svg.isConnected && image.isConnected && svg.getAttribute('data-xiaomu-native-original-icon') === key &&
      control.contains(svg) && control.contains(image);
  }
  function removeIcon(control, {svg, image, key}) {
    image.remove();
    if (svg.getAttribute('data-xiaomu-native-original-icon') === key) svg.removeAttribute('data-xiaomu-native-original-icon');
    replacements.delete(control);
  }
  function decorate(control, key) {
    if (!control || !config.icons?.[key]) return;
    const existing = replacements.get(control);
    if (existing) {
      if (attached(control, existing)) return;
      removeIcon(control, existing);
    }
    const svg = [...control.querySelectorAll('svg')].find(n=>!n.closest('[data-xiaomu-native-decoration]'));
    if (!svg || svg.hasAttribute('data-xiaomu-native-original-icon')) return;
    if (!visible(control)) return;
    const box = svg.getBoundingClientRect();
    if (box.width < 8 || box.height < 8 || box.width / box.height > 1.6) return;
    const image = element('img','','xiaomu-sidebar-icon');
    image.src=config.icons[key];image.alt='';image.setAttribute('aria-hidden','true');image.draggable=false;
    image.setAttribute('data-xiaomu-native-decoration','sidebar-icon');
    image.width=Math.round(box.width);image.height=Math.round(box.height);
    svg.setAttribute('data-xiaomu-native-original-icon',key);
    svg.after(image);replacements.set(control,{svg,image,key});
  }
  const railDestinations = [['home','i-leaf'],['space','i-folder'],['pull-requests','i-code'],['automations','i-schedule'],['customize','i-plugins'],['sites','i-sites']];
  function railIcons(sidebar) {
    const rail = sidebar.querySelector('nav[data-app-navigation-rail]');
    return rail ? railDestinations.map(([id,key])=>[rail.querySelector('[data-sidebar-destination="builtin:'+id+'"]'),key]) : [];
  }
  function clear(keepSidebar = null) {
    // A conversation can replace its entire main while the rail stays mounted.
    // Keep only the current native destination and its original owned artwork.
    const retained = keepSidebar && new Map(railIcons(keepSidebar));
    for (const [control,value] of replacements) {
      if (retained?.get(control) === value.key && attached(control,value) && visible(control)) continue;
      removeIcon(control,value);
    }
    if (!keepSidebar || !keepSidebar.contains(intro)) { intro?.remove(); intro=null; }
    if (!keepSidebar || !keepSidebar.contains(signature)) { signature?.remove(); signature=null; }
  }
  function sync(sidebar) {
    if (!sidebar || !visible(sidebar)) { clear(); return; }
    for (const [control,value] of replacements) if (!attached(control,value)) removeIcon(control,value);
    const mode=sidebar.querySelector('button[aria-label^="切换模式"],button[aria-label^="Switch mode"]');
    const navigation=mode?.closest('nav');
    const header=mode?.parentElement?.parentElement;
    if (navigation && header?.parentElement===navigation && !sidebar.querySelector('[data-settings-panel-slug]')) {
      if (!intro?.isConnected || intro.parentElement!==header) {
        intro?.remove();intro=element('div','','xiaomu-sidebar-intro');
        intro.setAttribute('data-xiaomu-native-decoration','sidebar-welcome');
        const copy=element('div');copy.append(element('small','with Mutsumi'),element('p','……慢慢来。'));
        const image=element('img');image.src=config.portrait;image.alt='';image.draggable=false;
        intro.append(copy,image);header.children[0].after(intro);
      }
      if (!signature?.isConnected || signature.parentElement!==navigation) {
        signature?.remove();signature=element('div','','xiaomu-sidebar-signature');
        signature.setAttribute('data-xiaomu-native-decoration','sidebar-signature');signature.setAttribute('aria-hidden','true');
        signature.append(element('strong','若叶睦'),element('small','Wakaba Mutsumi'));
        navigation.append(signature);
      }
    } else {intro?.remove();signature?.remove();intro=null;signature=null;}
    for (const [control,key] of railIcons(sidebar)) decorate(control,key);
    for (const button of sidebar.querySelectorAll('button')) {
      if (replacements.has(button)) continue;
      if (/^(新聊天|新建聊天|New chat)$/i.test((button.getAttribute('aria-label')||button.textContent).trim())) decorate(button,'i-new-chat');
      const slug=button.getAttribute('data-settings-panel-slug')||'';
      const key=/appearance/.test(slug)?'i-appearance':/terminal/.test(slug)?'i-terminal':/editor/.test(slug)?'i-editor':/permission|sandbox/.test(slug)?'i-shield':/general/.test(slug)?'i-settings':null;
      if (key) decorate(button,key);
    }
    if(pageSkin.identifySettings?.())for(const control of sidebar.querySelectorAll('button,a')){
      if (replacements.has(control)) continue;
      const label=(control.getAttribute('aria-label')||control.textContent||'').trim();
      const slug=control.getAttribute('href')?.match(/^\/settings\/([a-z0-9-]+)/)?.[1]||'';
      const key=/appearance/.test(slug)||/^(外观|Appearance)$/.test(label)?'i-appearance':/terminal/.test(slug)||/^(终端|Terminal)$/.test(label)?'i-terminal':/editor/.test(slug)||/^(编辑器|Editor)$/.test(label)?'i-editor':/permission|sandbox|computer-use|agent/.test(slug)||/^(权限|代理|电脑使用|Permissions|Agent|Computer use)$/.test(label)?'i-shield':/^(通用|常规|General)$/.test(label)||/general-settings/.test(slug)?'i-settings':null;
      if(key)decorate(control,key);
    }
    // This menu is mounted outside the sidebar portal, but its own exact
    // setting label identifies the same native action without creating a copy.
    for (const item of document.querySelectorAll('[role="menuitem"]')) if (!replacements.has(item) && /^(设置|Settings)$/.test(item.textContent.trim())) decorate(item,'i-settings');
    for (const button of document.querySelectorAll('button[aria-label="隐藏侧边栏"],button[aria-label="显示侧边栏"],button[aria-label="Hide sidebar"],button[aria-label="Show sidebar"]')) decorate(button,'i-sidebar');
  }
  return {sync,clear,decorate};
}
