'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const shell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
const common = path.resolve(__dirname, '../../research/internet-angel/windows/scripts/common-windows.ps1');
const family = 'OpenAI.Codex_2p2nqsd0c76g0';
const app = '<Application Id="App" Executable="app/ChatGPT.exe"/>';
const skydive = '<Application Id="Skydive" Executable="app/ChatGPT.exe"/>';
const cases = [
  ['single desktop entry', app, true],
  ['legacy path separators', app.replace('/', '\\'), true],
  ['5372 with App first', app + skydive, true],
  ['5372 with Skydive first', skydive + app, true],
  ['Skydive alone', skydive, false],
  ['two desktop entries', app + app, false],
  ['only helper matches path', app.replace('ChatGPT.exe', 'helper.exe') + skydive, false],
  ['unknown alias', app.replace('"App"', '"Other"'), false],
  ['wrong package', app, false, { Name: 'Other' }],
  ['non-Store signature', app, false, { SignatureKind: 'Developer' }],
  ['development package', app, false, { IsDevelopmentMode: true }],
  ['missing executable', app, false, { InstallLocation: 'missing' }],
];

function resolveEntries() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xm-store-entry-'));
  try {
    fs.mkdirSync(path.join(dir, 'app'));
    fs.writeFileSync(path.join(dir, 'app/ChatGPT.exe'), '');
    const inputs = cases.map(([, xml, , overrides]) => ({
      xml: '<Package><Applications>' + xml + '</Applications></Package>',
      pkg: { Name: 'OpenAI.Codex', PackageFamilyName: family, SignatureKind: 'Store',
        PackageFullName: 'OpenAI.Codex_26.1215.5372.0_x64__2p2nqsd0c76g0',
        Version: '26.1215.5372.0', InstallLocation: dir, IsDevelopmentMode: false, ...overrides },
    }));
    const script = [
      "$ErrorActionPreference='Stop'",
      '. $env:XM_TEST_COMMON',
      '$cases = $env:XM_TEST_CASES | ConvertFrom-Json',
      '$results = foreach ($item in $cases) {',
      '  $result = ConvertTo-DreamSkinCodexInstall -Package $item.pkg -Manifest ([xml]$item.xml)',
      '  if ($null -eq $result) { "rejected" } else { $result.AppUserModelId }',
      '}',
      'ConvertTo-Json -InputObject $results -Compress',
    ].join('\n');
    return JSON.parse(execFileSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy',
      'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      cwd: dir, env: { ...process.env, XM_TEST_COMMON: common, XM_TEST_CASES: JSON.stringify(inputs) },
      windowsHide: true, stdio: 'pipe', encoding: 'utf8', timeout: 30000,
    }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const results = resolveEntries();
cases.forEach(([label, , accept], i) => {
  test('Store entry: ' + label, () => assert.equal(results[i], accept ? family + '!App' : 'rejected'));
});
