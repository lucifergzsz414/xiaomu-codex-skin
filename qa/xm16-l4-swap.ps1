$ErrorActionPreference='Stop'
$base=Split-Path -Parent $PSScriptRoot
$rv=Join-Path $base 'integration-v1\release-v1'
. (Join-Path $rv 'control-actions.ps1') -Action Functions
$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $rv 'manager.ps1'),[ref]$null,[ref]$errors)
if($errors.Count){throw 'Parse error'}
$check=$ast.Find({param($node)$node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Assert-PackageFiles'},$false)
. ([scriptblock]::Create($check.Extent.Text))
$names='maintenance.ps1','manager.ps1','engine.cjs','guardian-compat.cjs','caption-contrast.cjs','owner-check.exe','launch.vbs','restore.vbs','restore.ps1','entrypoints.ps1','compatibility.cjs','compatibility-contract.json','control-center.ps1','control-actions.ps1','manage.vbs','install.ps1','XiaomuSkinManager.exe','manager-portrait.png','USAGE.md','xiaomu.ico','skin.js','common-windows.ps1','config-utf8.ps1','LICENSE-upstream.txt'
$replace='manager.ps1','engine.cjs','control-actions.ps1','XiaomuSkinManager.exe'
$changed=$replace+@('manifest.json')
$utf8=[Text.UTF8Encoding]::new($false)
$qa=Join-Path $base 'qa'
$root=Join-Path $qa ('.swap-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $root
function Digest([string]$path){(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()}
function Check-Manifest {
  $m=Test-ControlPackage $root
  Assert-PackageFiles
  if(@($m.files.PSObject.Properties).Count -ne 24){throw 'Invalid managed count'}
}
function Replace-File([string]$name,[string]$source){
  $path=Join-Path $root $name
  [IO.File]::Copy($source,$path+'.tmp',$true)
  try{[IO.File]::Replace(($path+'.tmp'),$path,($path+'.saved'),$true)}
  finally{[IO.File]::Delete(($path+'.tmp'))}
}
function Revert-Fixture {
  foreach($name in $changed){
    $file=Join-Path $root $name
    if([IO.File]::Exists($file+'.saved')){[IO.File]::Replace(($file+'.saved'),$file,($file+'.discard'),$true);[IO.File]::Delete(($file+'.discard'))}
    if((Digest $file) -ne $original[$name]){throw "Restore error $name"}
  }
  Check-Manifest
}
try{
  $files=[ordered]@{}
  foreach($name in $names){
    $file=Join-Path $root $name
    if($name -in 'control-center.ps1','compatibility-contract.json'){[IO.File]::Copy((Join-Path $rv $name),$file)}
    else{[IO.File]::WriteAllText($file,('synthetic fixture ' + $name),$utf8)}
    $files[$name]=Digest $file
  }
  $manifest=[ordered]@{id='xiaomu-codex-skin';version='1.0.9';installationLayoutVersion='1.0.0';files=$files;releaseLabel='test-only'}
  $mp=Join-Path $root 'manifest.json'
  [IO.File]::WriteAllText($mp,($manifest|ConvertTo-Json -Depth 5),$utf8)
  Check-Manifest
  $original=@{}
  foreach($name in ($names+@('manifest.json'))){
    $original[$name]=Digest (Join-Path $root $name)
  }
  foreach($name in $changed){
    $path=Join-Path $root $name
    [IO.File]::Copy($path,$path+'.before')
    if((Digest ($path+'.before')) -ne $original[$name]){throw 'backup failed'}
  }
  Write-Output 'synthetic baseline=24/24 backup=5/5'
  $blocked=$false
  $handle=[IO.File]::Open((Join-Path $root 'XiaomuSkinManager.exe'),'Open','Read','None')
  try{
    foreach($name in $replace){Replace-File $name (Join-Path $rv $name)}
  }catch [IO.IOException]{if($name -ne 'XiaomuSkinManager.exe'){throw};$blocked=$true}finally{$handle.Dispose()}
  if(!$blocked){throw 'expected a sharing violation'}
  Revert-Fixture
  Write-Output 'locked manager rejected, three previously replaced files rolled back, baseline=24/24'
  foreach($name in $replace){Replace-File $name (Join-Path $rv $name);$files[$name]=Digest (Join-Path $rv $name)}
  $rejected=$false
  try{Check-Manifest}catch{$rejected=$true}
  if(!$rejected){throw 'Old manifest accepted changed files'}
  $manifest.releaseLabel='test-only-xm16'
  [IO.File]::WriteAllText(($mp+'.next'),($manifest|ConvertTo-Json -Depth 5),$utf8)
  Replace-File 'manifest.json' ($mp+'.next')
  Check-Manifest
  $same=@($names|Where-Object {(Digest (Join-Path $root $_)) -eq $original[$_]})
  if($same.Count -ne 20){throw 'unexpected drift'}
  $exe=[IO.File]::ReadAllBytes((Join-Path $root 'XiaomuSkinManager.exe'))
  foreach($name in 'control-actions.ps1','control-center.ps1'){
    $pin=$files[$name]
    if(!([Text.Encoding]::Unicode.GetString($exe).Contains($pin) -or [Text.Encoding]::Unicode.GetString($exe,1,$exe.Length-1).Contains($pin))){throw 'invalid compiled pin'}
  }
  Write-Output 'stale manifest rejected, candidate=24/24 compiled pins=2/2 unchanged=20/20'
  Revert-Fixture
  Write-Output 'full rollback=24/24 original manifest=matched'
}finally{
 if([IO.Path]::GetDirectoryName($root) -ne $qa -or [IO.Path]::GetFileName($root) -notmatch '^\.swap-[a-f0-9]{32}$'){throw 'scope mismatch'}
 foreach($p in [IO.Directory]::GetFiles($root)){[IO.File]::Delete($p)}
 [IO.Directory]::Delete($root)
}
