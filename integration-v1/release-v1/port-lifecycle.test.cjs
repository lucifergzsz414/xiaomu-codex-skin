'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const scriptFile = path.resolve(__dirname, '../../qa/port-lifecycle.ps1');
const area = path.resolve(__dirname, '../../../evidence/port-lifecycle-tests');
const shell = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const quote = value => "'" + value.replaceAll("'", "''") + "'";
const base = '2026-12-01T04:40:00.0000000Z';
const officialPath = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_1.2026.328.0_x64__2p2nqsd0c76g0\\app\\ChatGPT.exe';
const processRow = (id = 100, start = base, parent = 50) => ({ProcessId: id, ParentProcessId: parent, SessionId: 7, CreationDate: start, ExecutablePath: officialPath});
const listener = (id = 100, created = '2026-12-01T04:40:00.1000000Z') => ({LocalAddress: '127.0.0.1', LocalPort: 9335, State: 'Listen', OwningProcess: id, CreationTime: created});

function run(scenario = {}, args = '') {
  fs.mkdirSync(area, {recursive: true});
  const root = fs.mkdtempSync(path.join(area, 'fixture-'));
  const encoded = Buffer.from(JSON.stringify({frames: [{atMs: 0, processes: [processRow()], listeners: [listener()]}], ...scenario})).toString('base64');
  const source = `$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
. ${quote(scriptFile)}
$scenario=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))|ConvertFrom-Json
$script:elapsedMs=0;$script:portReads=0;$script:processReads=0;$script:discoveryReads=0
function Get-Date { ([datetime]'${base}').AddMilliseconds($script:elapsedMs) }
function Start-Sleep { param([int]$Milliseconds);$script:elapsedMs+=$Milliseconds }
function Get-Frame { @($scenario.frames|Where-Object {$_.atMs -le $script:elapsedMs})[-1] }
function Get-NetTCPConnection {
 param($State,$ErrorAction)
 if($State -cne 'Listen'){throw 'Must query the listening table'}
 $script:portReads++;$frame=Get-Frame
 if($frame.portFailed){throw 'private-payload-must-not-appear'}
 @($frame.listeners)
}
function Get-CimInstance {
 param($ClassName,$Filter,$Property,$ErrorAction)
 if($ClassName -cne 'Win32_Process' -or (@($Property|Sort-Object)-join ',') -cne 'CreationDate,ExecutablePath,ParentProcessId,ProcessId,SessionId'){throw 'Unexpected or sensitive process properties'}
 $frame=Get-Frame
 if($Filter -eq "Name = 'ChatGPT.exe'"){
  $script:discoveryReads++
  if($frame.discoveryFailed){throw 'private-payload-must-not-appear'}
  $rows=@($frame.processes)
 }elseif($Filter -match '^ProcessId = ([0-9]+)$'){
  $script:processReads++;$requested=[int]$Matches[1]
  if(@($frame.queryFailedPids) -contains $requested){throw 'private-payload-must-not-appear'}
  $rows=@($frame.processes|Where-Object {$_.ProcessId -eq $requested})
 }else{throw 'Unexpected process filter'}
 foreach($row in $rows){
  if($null -eq $row){continue}
  $copy=[pscustomobject]@{ProcessId=$row.ProcessId;ParentProcessId=$row.ParentProcessId;SessionId=$row.SessionId;CreationDate=if($row.CreationDate){[datetime]$row.CreationDate}else{$null};ExecutablePath=$row.ExecutablePath;CommandLine='private-payload-must-not-appear';Environment='private-payload-must-not-appear'}
  if(@($frame.pathDeniedPids) -contains [int]$row.ProcessId){$copy|Add-Member -MemberType ScriptProperty -Name ExecutablePath -Value {throw 'private-payload-must-not-appear'} -Force}
  $copy
 }
}
function Start-Process {throw 'App control forbidden'}
function Stop-Process {throw 'App control forbidden'}
function Invoke-WebRequest {throw 'Network forbidden'}
function Invoke-RestMethod {throw 'Network forbidden'}
$result=Invoke-PortLifecycle -OutputDirectory ${quote(root)} ${args}
$snapshots=@($result.files|ForEach-Object {Get-Content -LiteralPath $_ -Raw|ConvertFrom-Json})
[pscustomobject]@{result=$result;snapshots=$snapshots;elapsedMs=$script:elapsedMs;portReads=$script:portReads;processReads=$script:processReads;discoveryReads=$script:discoveryReads;psVersion=$PSVersionTable.PSVersion.ToString()}|ConvertTo-Json -Depth 15 -Compress
`;
  try {
    return JSON.parse(execFileSync(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(source, 'utf16le').toString('base64')], {encoding: 'utf8', stdio: 'pipe', windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024}).trim());
  } finally {
    if (path.dirname(root) !== area || !path.basename(root).startsWith('fixture-')) throw Error('Unexpected fixture directory');
    fs.rmSync(root, {recursive: true, force: true});
  }
}

test('PS5.1 default snapshot records only selected metadata and never interpolates phase in filenames', () => {
  const r = run({}, "-Phase '../private-payload-must-not-appear'");
  assert.match(r.psVersion, /^5\.1\./);
  assert.equal(r.result.status, 'snapshot-written');
  assert.equal(r.portReads, 1);
  assert.equal(r.snapshots.length, 1);
  const s = r.snapshots[0];
  assert.equal(s.phase, '../private-payload-must-not-appear');
  assert.equal(s.portQuery.status, 'ok');
  assert.equal(s.listeners[0].owningProcessId, 100);
  assert.equal(s.listeners[0].processQuery.status, 'found');
  assert.equal(s.listeners[0].processQuery.identityStatus, 'official-path-match');
  assert.equal(s.listeners[0].processQuery.metadata.parentProcessId, 50);
  assert.equal(s.listeners[0].processQuery.metadata.sessionId, 7);
  assert.equal(s.listeners[0].processQuery.metadata.executablePath, officialPath);
  assert.ok(s.listeners[0].creationUtc.endsWith('Z'));
  assert.match(path.basename(r.result.files[0]), /^port-lifecycle-[0-9TZ-]+-[a-f0-9]{32}\.json$/);
  const withoutPhase = JSON.stringify({...s, phase: ''});
  assert.equal(withoutPhase.includes('private-payload-must-not-appear'), false);
  assert.equal(/CommandLine|Environment/.test(withoutPhase), false);
});

test('PS5.1 successful empty listener query is distinct from query failure', () => {
  const empty = run({frames: [{atMs: 0, processes: [], listeners: []}]}).snapshots[0];
  const failed = run({frames: [{atMs: 0, processes: [], listeners: [], portFailed: true}]}).snapshots[0];
  assert.equal(empty.portQuery.status, 'ok');
  assert.deepEqual(empty.listeners, []);
  assert.equal(failed.portQuery.status, 'query-failed');
  assert.equal(failed.portQuery.listenerCount, null);
  assert.equal(JSON.stringify(failed).includes('private-payload-must-not-appear'), false);
});

test('PS5.1 ignores other ports after requesting the full Listen table', () => {
  const r = run({frames: [{atMs: 0, processes: [processRow()], listeners: [listener(), {...listener(999), LocalPort: 9336}]}]});
  assert.equal(r.snapshots[0].listeners.length, 1);
  assert.equal(r.processReads, 1);
});

test('PS5.1 bound PID absence and process access refusal remain distinct', () => {
  const absent = run({frames: [{atMs: 0, processes: [], listeners: [listener()]}]}).snapshots[0];
  const refused = run({frames: [{atMs: 0, processes: [processRow()], listeners: [listener()], queryFailedPids: [100]}]}).snapshots[0];
  assert.equal(absent.listeners[0].processQuery.status, 'not-found');
  assert.equal(refused.listeners[0].processQuery.status, 'query-failed');
  assert.equal(refused.listeners[0].processQuery.metadata, null);
});

for (const denied of [false, true]) test(`PS5.1 found process with ${denied ? 'denied' : 'null'} executable path keeps its existence`, () => {
  const r = run({frames: [{atMs: 0, processes: [{...processRow(), ExecutablePath: denied ? officialPath : null}], listeners: [listener()], pathDeniedPids: denied ? [100] : []}]});
  const q = r.snapshots[0].listeners[0].processQuery;
  assert.equal(q.status, 'found');
  assert.equal(q.identityStatus, 'identity-unavailable');
  assert.equal(q.metadata, null);
  assert.deepEqual(r.snapshots[0].officialProcesses, []);
});

test('PS5.1 does not serialize metadata for another executable or a forged package publisher', () => {
  for (const executable of ['D:\\private\\unrelated.exe', officialPath.replace('2p2nqsd0c76g0', 'otherpublisher')]) {
    const r = run({frames: [{atMs: 0, processes: [{...processRow(), ExecutablePath: executable}], listeners: [listener()]}]});
    const q = r.snapshots[0].listeners[0].processQuery;
    assert.equal(q.status, 'found');
    assert.equal(q.identityStatus, 'path-not-matched');
    assert.equal(q.metadata, null);
    assert.equal(JSON.stringify(r.snapshots).includes(executable), false);
  }
});

test('PS5.1 flags listener creation before the current process start as possible PID reuse', () => {
  const r = run({frames: [{atMs: 0, processes: [processRow(100, '2026-12-01T04:40:01Z')], listeners: [listener()]}]});
  assert.equal(r.snapshots[0].listeners[0].pidReuseSuspected, true);
  assert.equal(r.snapshots[0].listeners[0].processQuery.metadata.startUtc, '2026-12-01T04:40:01.0000000Z');
});

test('PS5.1 bounded watch captures exit, delayed snapshot and a new official UI without a port', () => {
  const oldChild = processRow(101, '2026-12-01T04:40:00.0500000Z', 100);
  const r = run({frames: [
    {atMs: 0, processes: [processRow(), oldChild], listeners: [listener()]},
    {atMs: 500, processes: [oldChild], listeners: []},
    {atMs: 1000, processes: [oldChild, processRow(200, '2026-12-01T04:40:00.8000000Z')], listeners: []},
  ]}, '-Watch -TimeoutSeconds 5');
  assert.equal(r.result.status, 'observed');
  assert.equal(r.result.completed, true);
  assert.deepEqual(r.snapshots.map(s => s.phase), ['before-exit', 'after-exit', 'after-launch', 'after-exit-3s']);
  assert.equal(r.snapshots.find(s => s.phase === 'after-launch').observation.launchTrigger, 'new-official-process');
  assert.equal(r.elapsedMs, 3500);
});

test('PS5.1 old renderers are not a new launch and timeout is explicit', () => {
  const oldChild = processRow(101, base, 100);
  const r = run({frames: [
    {atMs: 0, processes: [processRow(), oldChild], listeners: [listener()]},
    {atMs: 500, processes: [oldChild], listeners: []},
  ]}, '-Watch -TimeoutSeconds 4');
  assert.equal(r.result.status, 'timeout');
  assert.equal(r.result.completed, false);
  assert.equal(r.result.launchObserved, false);
  assert.deepEqual(r.snapshots.map(s => s.phase), ['before-exit', 'after-exit', 'after-exit-3s', 'timeout']);
  assert.equal(r.elapsedMs, 4000);
});

test('PS5.1 query failures and unreadable identities do not imply process exit', () => {
  for (const frame of [
    {discoveryFailed: true, queryFailedPids: [100]},
    {pathDeniedPids: [100]},
  ]) {
    const r = run({frames: [
      {atMs: 0, processes: [processRow()], listeners: [listener()]},
      {atMs: 250, processes: [processRow()], listeners: [listener()], ...frame},
    ]}, '-Watch -TimeoutSeconds 1');
    assert.equal(r.result.status, 'timeout');
    assert.equal(r.result.exitObserved, false);
    assert.deepEqual(r.snapshots.map(s => s.phase), ['before-exit', 'timeout']);
    assert.equal(r.elapsedMs, 1000);
  }
});

test('PS5.1 same PID with a new creation time is a different process identity', () => {
  const r = run({frames: [
    {atMs: 0, processes: [processRow()], listeners: [listener()]},
    {atMs: 500, processes: [processRow(100, '2026-12-01T04:40:00.4000000Z')], listeners: [listener()]},
  ]}, '-Watch -TimeoutSeconds 4');
  assert.equal(r.result.status, 'observed');
  assert.equal(r.result.exitObserved, true);
  assert.equal(r.result.launchObserved, true);
});

test('PS5.1 a new listener without an official process records one change and leaves watch incomplete', () => {
  const r = run({frames: [
    {atMs: 0, processes: [processRow()], listeners: [listener()]},
    {atMs: 500, processes: [], listeners: []},
    {atMs: 1000, processes: [], listeners: [listener(999, '2026-12-01T04:40:00.9000000Z')]},
  ]}, '-Watch -TimeoutSeconds 4');
  assert.equal(r.result.status, 'timeout');
  assert.equal(r.result.completed, false);
  assert.equal(r.result.launchObserved, false);
  assert.equal(r.snapshots.some(s => s.phase === 'after-launch'), false);
  const changes = r.snapshots.filter(s => s.phase === 'listener-change');
  assert.equal(changes.length, 1);
  assert.equal(changes[0].observation.trigger, 'new-listener-row');
  assert.equal(changes[0].listeners[0].processQuery.status, 'not-found');
});

test('PS5.1 watch without a unique original identity stays incomplete', () => {
  const r = run({frames: [{atMs: 0, processes: [], listeners: []}]}, '-Watch -TimeoutSeconds 1');
  assert.equal(r.result.status, 'timeout');
  assert.equal(r.result.initialIdentityStatus, 'unavailable-or-ambiguous');
  assert.equal(r.result.exitObserved, false);
});

test('PS5.1 a failed initial port query does not make the first readable listener a new launch', () => {
  const r = run({frames: [
    {atMs: 0, processes: [processRow()], listeners: [], portFailed: true},
    {atMs: 500, processes: [], listeners: [listener()]},
  ]}, '-Watch -TimeoutSeconds 4');
  assert.equal(r.result.status, 'timeout');
  assert.equal(r.result.exitObserved, true);
  assert.equal(r.result.launchObserved, false);
});

test('PS5.1 a listener already observed before original exit is not a subsequent launch', () => {
  const otherListener = listener(999, '2026-12-01T04:40:00.2000000Z');
  const r = run({frames: [
    {atMs: 0, processes: [processRow()], listeners: [listener()]},
    {atMs: 250, processes: [processRow()], listeners: [otherListener]},
    {atMs: 500, processes: [], listeners: [otherListener]},
  ]}, '-Watch -TimeoutSeconds 4');
  assert.equal(r.result.status, 'timeout');
  assert.equal(r.result.launchObserved, false);
});

test('PS5.1 output directory is explicit and restricted to the E project evidence tree', () => {
  const code = `. ${quote(scriptFile)}; foreach($target in @('C:\\Users\\Administrator\\AppData\\Local\\invalid','E:\\outside-evidence')) { try { Resolve-PortLifecycleOutputDirectory -OutputDirectory $target; throw 'accepted' } catch { if($_.Exception.Message -eq 'accepted'){throw} } }; try { Resolve-PortLifecycleOutputDirectory -OutputDirectory ''; throw 'accepted' } catch { if($_.Exception.Message -eq 'accepted'){throw} }; 'rejected'`;
  assert.equal(execFileSync(shell, ['-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(code, 'utf16le').toString('base64')], {encoding: 'utf8', stdio: 'pipe', windowsHide: true}).trim(), 'rejected');
});
