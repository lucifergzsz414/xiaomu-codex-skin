param([ValidatePattern('^\.flow-[a-zA-Z0-9]{6}$')][string]$Observe)
$ErrorActionPreference='Stop'
$release=Join-Path $PSScriptRoot '..\integration-v1\release-v1'
. (Join-Path $release 'control-actions.ps1') -Action Functions

# Import only the offline reader. The full checker would inspect the host.
$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $release 'clean-environment-check.ps1'),[ref]$null,[ref]$errors)
if($errors){throw $errors[0]}
$reader=$ast.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Read-Runtime'},$false)
. ([scriptblock]::Create($reader.Extent.Text))
if($Observe){
  $root=Join-Path $PSScriptRoot $Observe
  $lock=[IO.File]::Open((Join-Path $root 'session.lock'),'CreateNew','ReadWrite','None')
  try {
    [Console]::WriteLine('locked')
    while([Console]::ReadLine() -eq 'read'){
      [Console]::WriteLine(('{0},{1}' -f (Get-ControlRuntime $root),(Read-Runtime $root)))
    }
  } finally {$lock.Dispose()}
  return
}
$root=Join-Path $PSScriptRoot ('.runtime-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $root
$lockPath=Join-Path $root 'session.lock'
$statusPath=Join-Path $root 'status.json'
$flag=Join-Path $root 'stop.flag'
$checks=0
$failures=0
function Check-State($Name,$Fields,$Expected='checking',$Age=0,$Audit=$Expected) {
  $Fields.atUtc=[datetime]::UtcNow.AddSeconds(-$Age).ToString('o')
  [IO.File]::WriteAllText($statusPath,($Fields|ConvertTo-Json -Compress))
  $manager=Get-ControlRuntime $root
  $checker=Read-Runtime $root
  $script:checks+=2
  if($manager -cne $Expected){$script:failures++;Write-Output "FAIL manager $Name got=$manager expected=$Expected"}
  if($checker -cne $Audit){$script:failures++;Write-Output "FAIL checker $Name got=$checker expected=$Audit"}
}
function Check-ReacquiredLock {
  # Execute only the manager's session-lock prelude, never its client or install paths.
  $ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $release 'manager.ps1'),[ref]$null,[ref]$errors)
  if($errors){throw $errors[0]}
  $save=$ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Save-State'},$false)
  . ([scriptblock]::Create($save.Extent.Text))
  $startup=$ast.EndBlock.Statements | Where-Object {$_ -is [System.Management.Automation.Language.TryStatementAst] -and $_.Body.Extent.Text.Contains('Complete-PendingCompatibilityUpdate')}
  $statusFile=$statusPath
  $lock=$null
  function Get-UiRows {throw 'Offline test must acquire an isolated lock'}
  try {
    foreach($stmt in $startup.Body.Statements){
      if($stmt.Extent.Text -eq 'Complete-PendingCompatibilityUpdate'){break}
      . ([scriptblock]::Create($stmt.Extent.Text))
    }
    if(!$lock){throw 'Missing startup lock'}
    foreach($runtime in @((Get-ControlRuntime $root),(Read-Runtime $root))){
      $script:checks++
      if($runtime -cne 'checking'){$script:failures++;Write-Output "FAIL new lock with old heartbeat got=$runtime expected=checking"}
    }
  } finally {if($lock){$lock.Dispose()}}
}
$lock=$null
try {
  $ok=@{status='active';activePages=1}
  Check-State 'no lock' $ok 'stopped'
  Check-ReacquiredLock
  $lock=[IO.File]::Open($lockPath,'OpenOrCreate','ReadWrite','None')
  Check-State 'one page' $ok 'active'
  Check-State 'many pages' @{status='active';activePages=3} 'active'
  Check-State 'missing count' @{status='active'}
  Check-State 'zero' @{status='active';activePages=0}
  Check-State 'negative' @{status='active';activePages=-1}
  Check-State 'string' @{status='active';activePages='1'}
  Check-State 'fraction' @{status='active';activePages=0.5}
  Check-State 'boolean' @{status='active';activePages=$true}
  Check-State 'stale' $ok 'checking' 60
  Check-State 'future' $ok 'checking' -60
  Check-State 'compatible only' @{status='waiting-for-native-workspace';compatibility='compatible';activePages=0} 'waiting-for-native-workspace' 0 'checking'
  [IO.File]::WriteAllText($flag,'stop')
  Check-State 'stopping' $ok 'stopping'
  $lock.Dispose()
  Check-State 'paused' $ok 'paused'
} finally {
  if($lock){$lock.Dispose()}
  foreach($file in @($statusPath,$flag,$lockPath)){[IO.File]::Delete($file)}
  [IO.Directory]::Delete($root)
}
Write-Output "PowerShell $($PSVersionTable.PSVersion) checks=$checks failed=$failures"
if($failures){exit 1}
