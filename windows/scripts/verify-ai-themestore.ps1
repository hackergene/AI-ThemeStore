[CmdletBinding()]
param(
  [int]$Port = 9335,
  [string]$ScreenshotPath
)

$ErrorActionPreference = 'Stop'
$PortExplicit = $PSBoundParameters.ContainsKey('Port')
$injector = Join-Path $PSScriptRoot 'injector.mjs'
. (Join-Path $PSScriptRoot 'common-windows.ps1')

$operationLock = Enter-AIThemeStoreOperationLock
$verifyExitCode = 1
try {
  $StatePath = Join-Path $env:LOCALAPPDATA 'AIThemeStore\state.json'
  $state = Read-AIThemeStoreState -Path $StatePath
  if (-not $PortExplicit -and $null -ne $state -and $state.port) { $Port = [int]$state.port }
  Assert-AIThemeStorePort -Port $Port
  $node = Get-AIThemeStoreNodeRuntime
  $currentCodex = Get-AIThemeStoreCodexInstall
  $codex = $currentCodex
  $cdpIdentity = Get-AIThemeStoreVerifiedCdpIdentity -Port $Port -Codex $codex
  if ($null -eq $cdpIdentity -and $null -ne $state) {
    $savedCodex = Get-AIThemeStoreCodexInstallFromState -State $state
    if ($null -ne $savedCodex -and
      -not (Test-AIThemeStorePathEqual -Left $savedCodex.Executable -Right $currentCodex.Executable)) {
      $savedIdentity = Get-AIThemeStoreVerifiedCdpIdentity -Port $Port -Codex $savedCodex
      if ($null -ne $savedIdentity) {
        $codex = $savedCodex
        $cdpIdentity = $savedIdentity
      }
    }
  }
  if ($null -eq $cdpIdentity) {
    throw "No verified Codex CDP endpoint is active on loopback port $Port."
  }
  if ($null -ne $state -and $state.browserId -and "$($state.browserId)" -cne $cdpIdentity.BrowserId) {
    throw 'The active CDP browser does not match the saved AI ThemeStore session; state was preserved.'
  }

  $arguments = @($injector, '--verify', '--port', "$Port", '--browser-id', $cdpIdentity.BrowserId,
    '--timeout-ms', '30000')
  if ($null -ne $state -and $state.themeId) {
    if ($state.themeId -cnotin @('pink-future-city', 'minimal-glass', 'cyber-neon')) { throw 'Unknown saved theme.' }
    $arguments += @('--theme', "$($state.themeId)")
  }
  if ($ScreenshotPath) { $arguments += @('--screenshot', $ScreenshotPath) }
  & $node.Path @arguments
  $verifyExitCode = $LASTEXITCODE
} finally {
  Exit-AIThemeStoreOperationLock -Mutex $operationLock
}
exit $verifyExitCode
