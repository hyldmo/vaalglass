# CI smoke tests for the Vaalglass Helper on Windows.
#   smoke.ps1 -Exe <VaalglassHelper.exe> -Version <x.y.z>    --version and the single-instance pipe
#   smoke.ps1 -Setup <VaalglassHelperSetup.exe> -Version <x.y.z>    install, update over a running helper, uninstall
# Nothing listens on this address, so the helper never pairs and never writes game files.
# "show" still opens that address in the runner's browser.
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$Exe,
  [string]$Setup
)
$ErrorActionPreference = 'Stop'
$env:VAALGLASS_URL = 'http://127.0.0.1:9'

function Assert-Version([string]$File) {
  $out = Join-Path $env:RUNNER_TEMP 'helper-version.txt'
  $run = Start-Process $File -ArgumentList '--version' -NoNewWindow -Wait -PassThru -RedirectStandardOutput $out
  $printed = "$(Get-Content $out -Raw)".Trim()
  if ($run.ExitCode -ne 0 -or $printed -ne $Version) { throw "$File --version exited with $($run.ExitCode) and printed '$printed'" }
}

function Get-Helper { Get-Process VaalglassHelper -ErrorAction SilentlyContinue }

if ($Exe) {
  $Exe = (Resolve-Path $Exe).Path
  Assert-Version $Exe
  $first = Start-Process $Exe -PassThru
  Start-Sleep -Seconds 3
  if ($first.HasExited) { throw "The helper exited with $($first.ExitCode)" }
  # A second launch hands "show" to the running helper over the named pipe and exits.
  $second = Start-Process $Exe -PassThru
  $null = $second.Handle
  if (!$second.WaitForExit(15000)) { throw 'A second helper kept running' }
  if ($second.ExitCode -ne 0) { throw "The second helper exited with $($second.ExitCode)" }
  if ($first.HasExited) { throw 'The running helper exited' }
  # The tray icon (-STA) and the runeshape reader live in PowerShell children, and they leave with the helper.
  $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($first.Id) AND Name = 'powershell.exe'" |
    Where-Object { $_.CommandLine -like '*-EncodedCommand*' })
  if (!($children | Where-Object { $_.CommandLine -like '* -STA *' })) { throw 'The helper did not start its tray icon' }
  $processes = @($children | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue })
  Stop-Process -Id $first.Id
  foreach ($process in $processes) {
    if (!$process.WaitForExit(15000)) { throw "PowerShell child $($process.Id) outlived the helper" }
  }
}

if ($Setup) {
  $Setup = (Resolve-Path $Setup).Path
  $app = Join-Path $env:LOCALAPPDATA 'Programs\Vaalglass Helper\VaalglassHelper.exe'
  $runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
  # The second round replaces a running helper, as an update does.
  foreach ($round in 1, 2) {
    $install = Start-Process $Setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -PassThru
    $null = $install.Handle
    $install.WaitForExit()
    if ($install.ExitCode -ne 0) { throw "Setup exited with $($install.ExitCode) in round $round" }
    Start-Sleep -Seconds 3
    if (!(Get-Helper)) { throw "Setup did not start the helper in round $round" }
  }
  if ((Get-ItemPropertyValue $runKey 'Vaalglass Helper') -ne "`"$app`"") { throw 'Setup did not register autostart' }
  if (!(Test-Path (Join-Path ([Environment]::GetFolderPath('Programs')) 'Vaalglass Helper.lnk'))) { throw 'Setup did not add the Start menu shortcut' }
  Assert-Version $app

  New-Item -Force -ItemType File (Join-Path $env:APPDATA 'Vaalglass Helper\state.json') | Out-Null
  Start-Process (Join-Path (Split-Path $app) 'unins000.exe') -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'
  # The uninstaller finishes from a copy in %TEMP% and removes the install folder last.
  $deadline = (Get-Date).AddSeconds(60)
  while ((Test-Path (Split-Path $app)) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 1 }
  if (Test-Path (Split-Path $app)) { throw 'Uninstall left the install folder' }
  if (Get-Helper) { throw 'Uninstall left the helper running' }
  if ((Get-ItemProperty $runKey).'Vaalglass Helper') { throw 'Uninstall left the autostart entry' }
  if (Test-Path (Join-Path $env:APPDATA 'Vaalglass Helper')) { throw 'Uninstall left the token folder' }
}
