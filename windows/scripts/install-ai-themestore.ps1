[CmdletBinding()]
param(
  [int]$Port = 9335,
  [switch]$NoShortcuts
)

$ErrorActionPreference = 'Stop'
$PortExplicit = $PSBoundParameters.ContainsKey('Port')
$SkillRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'common-windows.ps1')

$operationLock = Enter-AIThemeStoreOperationLock
try {
  Assert-AIThemeStorePort -Port $Port
  $null = Get-AIThemeStoreNodeRuntime
  $registeredInstalls = @(Get-AIThemeStoreRegisteredCodexInstalls)
  if ($registeredInstalls.Count -eq 0) {
    throw 'The official OpenAI.Codex Store package is not installed or its identity cannot be validated.'
  }
  foreach ($registeredCodex in $registeredInstalls) {
    if ((Get-AIThemeStoreCodexProcesses -Codex $registeredCodex).Count -gt 0) {
      throw 'Close Codex before installing AI ThemeStore so config.toml cannot change during the transaction.'
    }
  }

  $StateRoot = Join-Path $env:LOCALAPPDATA 'AIThemeStore'
  $StatePath = Join-Path $StateRoot 'state.json'
  $existingState = Read-AIThemeStoreState -Path $StatePath
  $savedPathCandidate = Get-AIThemeStoreCodexStatePathCandidate -State $existingState
  $savedCodex = Resolve-AIThemeStoreCodexInstallFromState -State $existingState -RegisteredInstalls $registeredInstalls
  if ($null -ne $savedPathCandidate -and $null -eq $savedCodex -and
    (Get-AIThemeStoreCodexProcesses -Codex $savedPathCandidate).Count -gt 0) {
    throw 'The saved Codex path is still running but no longer matches a registered Store package. Close it manually before installing.'
  }
  New-Item -ItemType Directory -Force -Path $StateRoot | Out-Null
  $ConfigPath = Join-Path $HOME '.codex\config.toml'
  $BackupPath = Join-Path $StateRoot 'config.before-ai-themestore.toml'
  Install-AIThemeStoreBaseTheme -ConfigPath $ConfigPath -BackupPath $BackupPath

  if (-not $NoShortcuts) {
    $shell = New-Object -ComObject WScript.Shell
    $desktop = [Environment]::GetFolderPath('Desktop')
    $startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
    $powershell = (Get-Command powershell.exe -ErrorAction Stop).Source
    $startScript = Join-Path $PSScriptRoot 'start-ai-themestore.ps1'
    $restoreScript = Join-Path $PSScriptRoot 'restore-ai-themestore.ps1'
    $portArgument = if ($PortExplicit) { " -Port $Port" } else { '' }

    foreach ($folder in @($desktop, $startMenu)) {
      $shortcut = $shell.CreateShortcut((Join-Path $folder 'AI ThemeStore.lnk'))
      $shortcut.TargetPath = $powershell
      $shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$startScript`"$portArgument -PromptRestart"
      $shortcut.WorkingDirectory = $SkillRoot
      $shortcut.Description = 'Launch the official Codex app with AI ThemeStore'
      $shortcut.Save()
    }

    $restore = $shell.CreateShortcut((Join-Path $desktop 'AI ThemeStore - Restore.lnk'))
    $restore.TargetPath = $powershell
    $restore.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$restoreScript`"$portArgument -RestoreBaseThemeIfAvailable -PromptRestart"
    $restore.WorkingDirectory = $SkillRoot
    $restore.Description = 'Restore the official Codex appearance and close the CDP session'
    $restore.Save()
  }

  if ($NoShortcuts) {
    Write-Host 'AI ThemeStore base theme installed. Run start-ai-themestore.ps1 to launch it.'
  } else {
    Write-Host 'AI ThemeStore installed. The launch shortcut asks before restarting an open Codex window.'
  }
} finally {
  Exit-AIThemeStoreOperationLock -Mutex $operationLock
}
