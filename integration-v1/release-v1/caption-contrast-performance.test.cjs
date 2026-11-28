'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { installCaptionContrast } = require('./caption-contrast.cjs');
const { chromium } = require(process.env.XIAOMU_PLAYWRIGHT_MODULE || 'playwright');
let browser;
before(async () => { browser = await chromium.launch({ headless: true, ...(process.env.XIAOMU_CHROMIUM_PATH ? { executablePath: process.env.XIAOMU_CHROMIUM_PATH } : {}) }); });
after(async () => { await browser?.close(); });

async function fixture() {
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  await page.setContent('<!doctype html><html><head><style>body{margin:0}[hidden],.closed{display:none!important}.viewer{position:absolute;inset:0;display:flex;flex-direction:column;box-sizing:border-box}.viewer header{height:24px;flex:none}.dismiss{flex:1}.legacy{position:absolute;inset:0}.actions{position:absolute;right:0;top:0;width:150px;height:24px}</style></head><body><div id="ordinary"></div><div contenteditable="true"><span id="editor"></span></div><input><textarea></textarea></body></html>');
  await page.evaluate(source => {
    const overlay = new EventTarget();
    overlay.visible = true;
    overlay.getTitlebarAreaRect = () => ({ x: 0, y: 0, width: 850, height: 32 });
    Object.defineProperty(navigator, 'windowControlsOverlay', { value: overlay });
    window.nativeOverlay = overlay;
    window.caption = (0, eval)('(' + source + ')')(window);
    window.counts = { query: 0, raf: 0 };
    const query = Element.prototype.querySelector, raf = requestAnimationFrame;
    Element.prototype.querySelector = function (selector) { counts.query++; return query.call(this, selector); };
    window.requestAnimationFrame = callback => { counts.raf++; return raf(callback); };
    window.refs = Object.fromEntries(['ordinary', 'editor'].map(id => [id, document.getElementById(id)]));
    window.refs.input = document.querySelector('input');
    window.refs.textarea = document.querySelector('textarea');
    window.makePreview = (kind = 'flex', scale = 1) => {
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      dialog.innerHTML = kind === 'flex'
        ? '<div class="viewer"><header><button>Close image</button></header><div class="dismiss" data-testid="image-preview-dismiss-area"></div></div>'
        : '<div class="legacy"><div data-testid="image-preview-dismiss-area"></div><div class="actions"><button>Close image</button></div></div>';
      const root = dialog.firstElementChild;
      if (scale !== 1) { root.style.width = (1000 / scale) + 'px'; root.style.height = (800 / scale) + 'px'; root.style.transform = 'scale(' + scale + ')'; root.style.transformOrigin = 'top left'; }
      const target = kind === 'flex' ? root : root.lastElementChild;
      const dismiss = kind === 'flex' ? root.lastElementChild : root.firstElementChild;
      window.preview = { dialog, root, target, dismiss };
      window.nativeCloseCount = 0;
      window.nativeCloseButton = kind === 'flex' ? root.firstElementChild.firstElementChild : target.firstElementChild;
      nativeCloseButton.onclick = () => { nativeCloseCount++; };
      document.body.append(dialog);
    };
  }, installCaptionContrast.toString());
  await settle(page);
  await reset(page);
  return page;
}
async function settle(page) { await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 80))); }
async function reset(page) { await page.evaluate(() => { counts.query = 0; counts.raf = 0; }); }
async function counts(page) { return page.evaluate(() => ({ ...window.counts })); }

test('caption observer: editor typing and ordinary class/style changes do no subtree queries or scheduling', async t => {
  const page = await fixture();
  t.after(() => page.close());
  await page.evaluate(() => {
    for (let i = 0; i < 100; i++) {
      refs.ordinary.className = 'state-' + i;
      refs.ordinary.style.opacity = (i % 2) ? '1' : '.9';
      refs.editor.className = 'selection-' + i;
      refs.editor.append(document.createTextNode('a'));
      refs.input.className = 'input-' + i;
      refs.textarea.style.height = (20 + i) + 'px';
    }
  });
  await settle(page);
  const measured = await counts(page);
  t.diagnostic('400 editable/200 ordinary mutations: ' + JSON.stringify(measured));
  assert.deepEqual(measured, { query: 0, raf: 0 });
});

test('caption observer: idle root class/style is ignored but skin changes still synchronize', async t => {
  const page = await fixture();
  t.after(() => page.close());
  await page.evaluate(() => { document.documentElement.className = 'theme'; document.documentElement.style.color = 'green'; });
  await settle(page);
  const measured = await counts(page);
  t.diagnostic('idle root class/style: ' + JSON.stringify(measured));
  assert.deepEqual(measured, { query: 0, raf: 0 });
  await page.evaluate(() => document.documentElement.setAttribute('data-xiaomu-native-skin', 'v1'));
  await settle(page);
  assert.equal((await counts(page)).raf, 1);
});

for (const kind of ['flex', 'legacy']) for (const scale of [1, 2]) {
  test(`caption preview ${kind}, scale ${scale}: opening, retained reopening and reversible cleanup`, async t => {
    const page = await fixture();
    t.after(() => page.close());
    await page.evaluate(({ kind, scale }) => makePreview(kind, scale), { kind, scale });
    await settle(page);
    const property = kind === 'flex' ? 'padding-top' : 'top';
    const expected = (kind === 'flex' ? 32 : 44) / scale + 'px';
    assert.equal(await page.evaluate(property => preview.target.style.getPropertyValue(property), property), expected);
    assert.equal(await page.evaluate(() => preview.target.style.getPropertyPriority(preview.root.className === 'viewer' ? 'padding-top' : 'top')), 'important');
    await reset(page);
    await page.evaluate(property => preview.target.style.setProperty(property, preview.target.style.getPropertyValue(property), 'important'), property);
    await settle(page);
    assert.equal((await counts(page)).raf, 0, 'own applied style does not form a frame loop');
    await page.evaluate(() => { preview.dialog.hidden = true; });
    await settle(page);
    assert.equal(await page.evaluate(property => preview.target.style.getPropertyValue(property), property), '');
    await page.evaluate(() => { preview.dialog.hidden = false; });
    await settle(page);
    assert.equal(await page.evaluate(property => preview.target.style.getPropertyValue(property), property), expected, 'retained native preview reopens without childList');
    await page.evaluate(() => preview.dialog.remove());
    await settle(page);
    assert.equal(await page.evaluate(property => preview.target.style.getPropertyValue(property), property), '');
    const backdrop = await page.evaluate(() => {
      const node = document.querySelector('[data-xiaomu-caption-backdrop="right"]');
      return { color: node.style.background, pointerEvents: node.style.pointerEvents, width: node.style.width };
    });
    assert.deepEqual(backdrop, { color: 'rgb(112, 139, 100)', pointerEvents: 'none', width: '150px' });
    await page.evaluate(() => caption.cleanup());
    assert.deepEqual(await page.evaluate(() => caption.inspect()), { backdrops: 0, stopped: true, background: '#708b64' });
    assert.equal(await page.evaluate(() => document.querySelectorAll('[data-xiaomu-caption-backdrop]').length), 0);
    assert.equal(await page.evaluate(() => { nativeCloseButton.click(); return nativeCloseCount; }), 1, 'native button callback is preserved');
  });
}

test('caption preview tracked native style changes are synchronized and preserved on cleanup', async t => {
  const page = await fixture();
  t.after(() => page.close());
  await page.evaluate(() => makePreview());
  await settle(page);
  await reset(page);
  await page.evaluate(() => preview.target.style.setProperty('padding-top', '8px', 'important'));
  await settle(page);
  assert.equal(await page.evaluate(() => preview.target.style.paddingTop), '32px');
  assert.equal((await counts(page)).raf, 1);
  await page.evaluate(() => caption.cleanup());
  assert.equal(await page.evaluate(() => preview.target.style.paddingTop), '8px');
  assert.equal(await page.evaluate(() => preview.target.style.getPropertyPriority('padding-top')), 'important');
});

test('caption observer: previews added inside an existing dialog and retained class reopening remain recognized', async t => {
  const page = await fixture();
  t.after(() => page.close());
  await page.evaluate(() => {
    window.existingDialog = document.createElement('div');
    existingDialog.setAttribute('role', 'dialog');
    document.body.append(existingDialog);
  });
  await settle(page);
  await page.evaluate(() => {
    existingDialog.innerHTML = '<div class="viewer"><header><button>Close</button></header><div class="dismiss" data-testid="image-preview-dismiss-area"></div></div>';
    window.retainedViewer = existingDialog.firstElementChild;
  });
  await settle(page);
  assert.equal(await page.evaluate(() => retainedViewer.style.paddingTop), '32px');
  await reset(page);
  await page.evaluate(() => { refs.ordinary.className = 'unrelated'; refs.ordinary.style.opacity = '.8'; });
  await settle(page);
  assert.deepEqual(await counts(page), { query: 0, raf: 0 }, 'unrelated styles remain quiet while a preview is tracked');
  await page.evaluate(() => retainedViewer.classList.add('closed'));
  await settle(page);
  assert.equal(await page.evaluate(() => retainedViewer.style.paddingTop), '');
  await page.evaluate(() => retainedViewer.classList.remove('closed'));
  await settle(page);
  assert.equal(await page.evaluate(() => retainedViewer.style.paddingTop), '32px');
  await page.evaluate(() => { existingDialog.remove(); caption.cleanup(); });
});
