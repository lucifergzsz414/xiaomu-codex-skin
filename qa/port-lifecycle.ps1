[CmdletBinding()]
param(
  [string]$OutputDirectory,
  [switch]$Watch,
  [ValidateRange(1, 600)][int]$TimeoutSeconds = 120,
  [string]$Phase = 'snapshot'
)

# Dot-sourcing defines functions only. No app control, CDP, command lines or payloads are read.
$script:PortLifecycleEvidenceRoot = [IO.Path]::GetFullPath((Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'evidence'))

function ConvertTo-PortLifecycleUtc {
  param($Value)
  if ($null -eq $Value) { return $null }
  try { return ([datetime]$Value).ToUniversalTime().ToString('o') } catch { return $null }
}

function ConvertTo-PortLifecycleProcess {
  param($ProcessInfo)
  $result = [ordered]@{ status = 'found'; identityStatus = 'identity-unavailable'; metadata = $null }
  try { $executable = [string]$ProcessInfo.ExecutablePath } catch { return [pscustomobject]$result }
  if (-not $executable) { return [pscustomobject]$result }
  if ($executable -notmatch '(?i)^[A-Z]:\\Program Files\\WindowsApps\\OpenAI\.Codex_\d+\.\d+\.\d+\.\d+_(?:x64|arm64|x86)__2p2nqsd0c76g0\\app\\ChatGPT\.exe$') {
    $result.identityStatus = 'path-not-matched'
    return [pscustomobject]$result
  }
  $result.identityStatus = 'official-path-match'
  $result.metadata = [pscustomobject]@{
    processId = [int]$ProcessInfo.ProcessId
    parentProcessId = [int]$ProcessInfo.ParentProcessId
    sessionId = [int]$ProcessInfo.SessionId
    startUtc = ConvertTo-PortLifecycleUtc $ProcessInfo.CreationDate
    executablePath = $executable
  }
  return [pscustomobject]$result
}

function Get-PortLifecycleProcess {
  param([int]$ProcessId)
  try {
    $rows = @(Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $ProcessId" -Property ProcessId, ParentProcessId, SessionId, CreationDate, ExecutablePath -ErrorAction Stop)
    if ($rows.Count -eq 0) { return [pscustomobject]@{status = 'not-found'; identityStatus = 'identity-unavailable'; metadata = $null} }
    return ConvertTo-PortLifecycleProcess $rows[0]
  } catch {
    return [pscustomobject]@{status = 'query-failed'; identityStatus = 'identity-unavailable'; metadata = $null}
  }
}

function Get-PortLifecycleSnapshot {
  param([string]$Phase = 'snapshot')
  $listeners = @()
  $portQuery = [pscustomobject]@{status = 'ok'; listenerCount = 0}
  try {
    # Query all Listen rows before filtering: an absent port is not a cmdlet query error.
    $rows = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object {$_.LocalPort -eq 9335})
    $processQueries = @{}
    foreach ($row in $rows) {
      $boundId = [int]$row.OwningProcess
      if (-not $processQueries.ContainsKey($boundId)) { $processQueries[$boundId] = Get-PortLifecycleProcess -ProcessId $boundId }
      $query = $processQueries[$boundId]
      $createdUtc = ConvertTo-PortLifecycleUtc $row.CreationTime
      $reuseSuspected = $null
      if ($createdUtc -and $query.metadata -and $query.metadata.startUtc) {
        $reuseSuspected = ([datetime]$createdUtc -lt [datetime]$query.metadata.startUtc)
      }
      $listeners += [pscustomobject]@{
        localAddress = [string]$row.LocalAddress
        localPort = [int]$row.LocalPort
        state = [string]$row.State
        owningProcessId = $boundId
        creationUtc = $createdUtc
        processQuery = $query
        pidReuseSuspected = $reuseSuspected
      }
    }
    $portQuery.listenerCount = $listeners.Count
  } catch {
    $portQuery = [pscustomobject]@{status = 'query-failed'; listenerCount = $null}
    $listeners = @()
  }
  $officialProcesses = @()
  $discoveryStatus = 'ok'
  try {
    $processRows = @(Get-CimInstance -ClassName Win32_Process -Filter "Name = 'ChatGPT.exe'" -Property ProcessId, ParentProcessId, SessionId, CreationDate, ExecutablePath -ErrorAction Stop)
    foreach ($processRow in $processRows) {
      $query = ConvertTo-PortLifecycleProcess $processRow
      if ($query.metadata) { $officialProcesses += $query.metadata }
    }
  } catch { $discoveryStatus = 'query-failed' }
  return [pscustomobject]@{
    schemaVersion = 1
    utc = ConvertTo-PortLifecycleUtc (Get-Date)
    phase = $Phase
    port = 9335
    portQuery = $portQuery
    listeners = @($listeners)
    processDiscovery = [pscustomobject]@{status = $discoveryStatus}
    officialProcesses = @($officialProcesses)
    observation = $null
  }
}

function Resolve-PortLifecycleOutputDirectory {
  param([string]$OutputDirectory)
  if ([string]::IsNullOrWhiteSpace($OutputDirectory) -or -not [IO.Path]::IsPathRooted($OutputDirectory)) {
    throw 'Pass an absolute E: project evidence output directory explicitly.'
  }
  $resolved = [IO.Path]::GetFullPath($OutputDirectory).TrimEnd('\')
  $evidenceRoot = $script:PortLifecycleEvidenceRoot.TrimEnd('\')
  if ($evidenceRoot -notmatch '^(?i)E:\\' -or ($resolved -ine $evidenceRoot -and -not $resolved.StartsWith($evidenceRoot + '\', [StringComparison]::OrdinalIgnoreCase))) {
    throw 'Output directory must be inside this E: project evidence tree.'
  }
  # A junction must not redirect evidence to AppData or another tree.
  $ancestor = $resolved
  while ($ancestor) {
    if (Test-Path -LiteralPath $ancestor) {
      $item = Get-Item -LiteralPath $ancestor -Force -ErrorAction Stop
      if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Evidence directory ancestors must be ordinary directories.' }
    }
    $ancestor = Split-Path $ancestor -Parent
  }
  [IO.Directory]::CreateDirectory($resolved) | Out-Null
  return $resolved
}

function Write-PortLifecycleSnapshot {
  param($Snapshot, [string]$OutputDirectory)
  $filename = 'port-lifecycle-' + (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssfffZ') + '-' + [guid]::NewGuid().ToString('N') + '.json'
  $target = Join-Path $OutputDirectory $filename
  [IO.File]::WriteAllText($target, ($Snapshot | ConvertTo-Json -Depth 12), [Text.UTF8Encoding]::new($false))
  return $target
}

function Get-PortLifecycleIdentity {
  param($ProcessInfo)
  if ($ProcessInfo -and $ProcessInfo.startUtc) { return "$($ProcessInfo.processId)|$($ProcessInfo.startUtc)" }
  return $null
}

function Get-PortLifecycleListenerIdentity {
  param($Listener)
  return "$($Listener.localAddress)|$($Listener.localPort)|$($Listener.owningProcessId)|$($Listener.creationUtc)"
}

function Invoke-PortLifecycle {
  [CmdletBinding()]
  param(
    [Parameter(Mandatory = $true)][string]$OutputDirectory,
    [switch]$Watch,
    [ValidateRange(1, 600)][int]$TimeoutSeconds = 120,
    [string]$Phase = 'snapshot'
  )
  $directory = Resolve-PortLifecycleOutputDirectory $OutputDirectory
  if (-not $Watch) {
    $snapshot = Get-PortLifecycleSnapshot -Phase $Phase
    return [pscustomobject]@{mode = 'snapshot'; status = 'snapshot-written'; files = @(Write-PortLifecycleSnapshot $snapshot $directory)}
  }

  $started = (Get-Date).ToUniversalTime()
  $deadline = $started.AddSeconds($TimeoutSeconds)
  $snapshot = Get-PortLifecycleSnapshot -Phase 'before-exit'
  $initialIds = @($snapshot.officialProcesses | ForEach-Object {$_.processId})
  $initialIdentities = @($snapshot.officialProcesses | ForEach-Object {Get-PortLifecycleIdentity $_})
  $knownListeners = @($snapshot.listeners | ForEach-Object {Get-PortLifecycleListenerIdentity $_})
  $listenerBaselineKnown = $snapshot.portQuery.status -eq 'ok'
  $roots = @($snapshot.officialProcesses | Where-Object {$_.startUtc -and $initialIds -notcontains $_.parentProcessId})
  $original = if ($snapshot.processDiscovery.status -eq 'ok' -and $roots.Count -eq 1) {$roots[0]} else {$null}
  $initialStatus = if ($original) {'selected'} else {'unavailable-or-ambiguous'}
  $originalIdentity = Get-PortLifecycleIdentity $original
  $lastSeenUtc = $started
  $exitUtc = $null
  $launchObserved = $false
  $delayedSnapshotWritten = $false
  $files = @(Write-PortLifecycleSnapshot $snapshot $directory)
  while ((Get-Date).ToUniversalTime() -lt $deadline) {
    $remainingMs = [int][math]::Ceiling(($deadline - (Get-Date).ToUniversalTime()).TotalMilliseconds)
    if ($remainingMs -le 0) { break }
    Start-Sleep -Milliseconds ([math]::Min(250, $remainingMs))
    $snapshot = Get-PortLifecycleSnapshot
    $now = [datetime]$snapshot.utc
    if (-not $listenerBaselineKnown -and $snapshot.portQuery.status -eq 'ok') {
      $knownListeners = @($snapshot.listeners | ForEach-Object {Get-PortLifecycleListenerIdentity $_})
      $listenerBaselineKnown = $true
    }
    if ($original -and -not $exitUtc) {
      $originalQuery = Get-PortLifecycleProcess -ProcessId $original.processId
      $currentIdentity = Get-PortLifecycleIdentity $originalQuery.metadata
      $lost = $originalQuery.status -eq 'not-found' -or
        ($originalQuery.status -eq 'found' -and $originalQuery.identityStatus -eq 'path-not-matched') -or
        ($currentIdentity -and $currentIdentity -ne $originalIdentity)
      if ($lost) {
        $exitUtc = $now
        $snapshot.phase = 'after-exit'
        $snapshot.observation = [pscustomobject]@{originalIdentity = $original; originalProcessQuery = $originalQuery}
        $files += Write-PortLifecycleSnapshot $snapshot $directory
      } elseif ($currentIdentity -eq $originalIdentity) {
        $lastSeenUtc = $now
        $knownListeners = @($knownListeners + @($snapshot.listeners | ForEach-Object {Get-PortLifecycleListenerIdentity $_}) | Select-Object -Unique)
      }
    }
    if ($exitUtc) {
      # Existing renderers becoming roots after their parent exits are not new instances.
      $newRoots = @($snapshot.officialProcesses | Where-Object {
        $_.startUtc -and (Get-PortLifecycleIdentity $_) -notin $initialIdentities -and
        $initialIds -notcontains $_.parentProcessId -and
        [datetime]$_.startUtc -ge $lastSeenUtc
      })
      $newListeners = @($snapshot.listeners | Where-Object {$listenerBaselineKnown -and (Get-PortLifecycleListenerIdentity $_) -notin $knownListeners})
      if ($newListeners.Count -gt 0) {
        $snapshot.phase = 'listener-change'
        $snapshot.observation = [pscustomobject]@{trigger = 'new-listener-row'}
        $files += Write-PortLifecycleSnapshot $snapshot $directory
        $knownListeners = @($knownListeners + @($newListeners | ForEach-Object {Get-PortLifecycleListenerIdentity $_}) | Select-Object -Unique)
      }
      if (-not $launchObserved -and $newRoots.Count -gt 0) {
        $launchObserved = $true
        $snapshot.phase = 'after-launch'
        $snapshot.observation = [pscustomobject]@{launchTrigger = 'new-official-process'}
        $files += Write-PortLifecycleSnapshot $snapshot $directory
      }
    }
    if ($exitUtc -and -not $delayedSnapshotWritten -and ($now - $exitUtc).TotalSeconds -ge 3) {
      $snapshot.phase = 'after-exit-3s'
      $snapshot.observation = $null
      $files += Write-PortLifecycleSnapshot $snapshot $directory
      $delayedSnapshotWritten = $true
    }
    if ($delayedSnapshotWritten -and $launchObserved) { break }
  }
  $completed = [bool]($exitUtc -and $delayedSnapshotWritten -and $launchObserved)
  $status = if ($completed) {'observed'} else {'timeout'}
  if (-not $completed) {
    $snapshot = Get-PortLifecycleSnapshot -Phase 'timeout'
    $snapshot.observation = [pscustomobject]@{status = 'timeout'; completed = $false; exitObserved = [bool]$exitUtc; launchObserved = $launchObserved}
    $files += Write-PortLifecycleSnapshot $snapshot $directory
  }
  return [pscustomobject]@{
    mode = 'watch'; status = $status; completed = $completed
    initialIdentityStatus = $initialStatus; originalIdentity = $original
    exitObserved = [bool]$exitUtc; launchObserved = $launchObserved
    delayedSnapshotWritten = $delayedSnapshotWritten
    elapsedSeconds = ((Get-Date).ToUniversalTime() - $started).TotalSeconds
    files = @($files)
  }
}

if ($MyInvocation.InvocationName -ne '.') {
  $ErrorActionPreference = 'Stop'
  if (-not $PSBoundParameters.ContainsKey('OutputDirectory')) { throw 'Pass -OutputDirectory explicitly.' }
  $result = Invoke-PortLifecycle @PSBoundParameters
  $result | ConvertTo-Json -Depth 8
  if ($Watch -and -not $result.completed) { exit 2 }
}
