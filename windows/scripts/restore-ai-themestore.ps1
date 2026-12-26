[CmdletBinding()]
param(
  [int]$Port = 9335,
  [switch]$Uninstall,
  [switch]$RestoreBaseTheme,
  [switch]$RestoreBaseThemeIfAvailable,
  [switch]$RecoverConfigBackup,
  [switch]$PromptRestart,
  [switch]$ForceRestart,
  [switch]$NoRelaunch
)

$ErrorActionPreference = 'Stop'
$PortExplicit = $PSBoundParameters.ContainsKey('Port')
. (Join-Path $PSScriptRoot 'common-windows.ps1')

$operationLock = Enter-AIThemeStoreOperationLock
try {
  if (($RestoreBaseTheme -and $RecoverConfigBackup) -or
    ($RestoreBaseThemeIfAvailable -and ($RestoreBaseTheme -or $RecoverConfigBackup))) {
    throw 'Choose only one of -RestoreBaseTheme, -RestoreBaseThemeIfAvailable or -RecoverConfigBackup.'
  }
  Assert-AIThemeStorePort -Port $Port

  $StateRoot = Join-Path $env:LOCALAPPDATA 'AIThemeStore'
  $StatePath = Join-Path $StateRoot 'state.json'
  $state = Read-AIThemeStoreState -Path $StatePath
  if (-not $PortExplicit -and $null -ne $state -and $state.port) {
    $Port = [int]$state.port
    Assert-AIThemeStorePort -Port $Port
  }

  $currentCodex = $null
  try { $currentCodex = Get-AIThemeStoreCodexInstall } catch { Write-Warning $_.Exception.Message }
  $savedPathCandidate = Get-AIThemeStoreCodexStatePathCandidate -State $state
  $savedCodex = Get-AIThemeStoreCodexInstallFromState -State $state
  $candidateMatchesCurrent = [bool]($null -ne $savedPathCandidate -and $null -ne $currentCodex -and
    (Test-AIThemeStorePathEqual -Left $savedPathCandidate.PackageRoot -Right $currentCodex.PackageRoot) -and
    (Test-AIThemeStorePathEqual -Left $savedPathCandidate.Executable -Right $currentCodex.Executable))
  if ($null -ne $savedPathCandidate -and $null -eq $savedCodex -and -not $candidateMatchesCurrent) {
    $unverifiedSavedRunning = (Get-AIThemeStoreCodexProcesses -Codex $savedPathCandidate).Count -gt 0
    $unverifiedSavedOwnsPort = Test-AIThemeStoreCodexPortOwner -Port $Port -Codex $savedPathCandidate
    if ($unverifiedSavedRunning -or $unverifiedSavedOwnsPort) {
      throw 'The saved Codex path is still active but no longer matches a registered OpenAI.Codex package. Close it manually; state and configuration were preserved.'
    }
  }
  $savedIsDifferent = [bool]($null -ne $savedCodex -and $null -ne $currentCodex -and
    -not (Test-AIThemeStorePathEqual -Left $savedCodex.Executable -Right $currentCodex.Executable))
  $currentRunning = $null -ne $currentCodex -and (Get-AIThemeStoreCodexProcesses -Codex $currentCodex).Count -gt 0
  $savedRunning = $null -ne $savedCodex -and (Get-AIThemeStoreCodexProcesses -Codex $savedCodex).Count -gt 0
  $savedOwnsPort = $null -ne $savedCodex -and (Test-AIThemeStoreCodexPortOwner -Port $Port -Codex $savedCodex)
  if ($savedIsDifferent -and $currentRunning -and ($savedRunning -or $savedOwnsPort)) {
    throw 'Multiple Codex package versions are active. Close them manually before restore; state and configuration were preserved.'
  }

  $codex = $currentCodex
  if ($savedRunning -or $savedOwnsPort -or $null -eq $currentCodex) {
    $codex = $savedCodex
    if ($null -ne $codex -and $savedIsDifferent) {
      Write-Warning 'Using the saved Codex package identity to close its older active CDP session.'
    } elseif ($null -ne $codex -and $null -eq $currentCodex) {
      Write-Warning 'Using the saved Codex identity after revalidating it against the registered Store package.'
    }
  }
  $relaunchCodex = if ($null -ne $currentCodex) { $currentCodex } else { $codex }
  $codexRunning = $null -ne $codex -and (Get-AIThemeStoreCodexProcesses -Codex $codex).Count -gt 0
  $portOwnedByCodex = $null -ne $codex -and (Test-AIThemeStoreCodexPortOwner -Port $Port -Codex $codex)
  if ($portOwnedByCodex -and -not $codexRunning) {
    throw 'A Codex-owned listener exists without a manageable Codex process; state was preserved.'
  }
  if ($null -ne $state -and $null -eq $codex -and -not (Test-AIThemeStorePortAvailable -Port $Port)) {
    throw "Port $Port is still active, but Codex ownership cannot be verified. State and configuration were preserved."
  }

  $shouldCloseCodex = $codexRunning
  $forceAuthorized = [bool]$ForceRestart
  if ($shouldCloseCodex -and $PromptRestart) {
    $restartMessage = if ($NoRelaunch) {
      'Restore will close Codex and remove AI ThemeStore plus its CDP session. Continue?'
    } else {
      'Restore will close Codex, remove AI ThemeStore and its CDP session, then reopen the official app. Continue?'
    }
    $forceAuthorized = Confirm-AIThemeStoreRestart -Message $restartMessage
    if (-not $forceAuthorized) {
      Write-Host 'Restore was cancelled; no state or configuration was changed.'
      exit 0
    }
  }

  $backup = Join-Path $StateRoot 'config.before-ai-themestore.toml'
  $config = Join-Path $HOME '.codex\config.toml'
  $restoreAppearance = [bool]$RestoreBaseTheme
  if ($RestoreBaseThemeIfAvailable) {
    $restoreAppearance = Test-Path -LiteralPath $backup
    if (-not $restoreAppearance) {
      Write-Host 'No active pre-install backup. Closing the theme session without changing config.toml.'
    }
  }
  if ($RecoverConfigBackup) {
    if (-not (Test-Path -LiteralPath $backup)) { throw 'No pre-install config backup is available.' }
    $null = Read-AIThemeStoreUtf8File -Path $backup
  } elseif ($restoreAppearance) {
    if (-not (Test-Path -LiteralPath $backup)) { throw 'No pre-install config backup is available.' }
    $null = Read-AIThemeStoreUtf8File -Path $backup
    $null = Read-AIThemeStoreUtf8File -Path $config
  }

  $restoreError = $null
  try {
    if ($shouldCloseCodex) {
      Stop-AIThemeStoreCodex -Codex $codex -AllowForce:$forceAuthorized
      if ($portOwnedByCodex -and -not (Wait-AIThemeStorePortAvailable -Port $Port -TimeoutSeconds 5)) {
        throw "Port $Port is still listening after Codex closed; state was preserved for inspection."
      }
    }

    $recordedInjectorStopped = Stop-AIThemeStoreRecordedInjector -State $state
    if (-not $recordedInjectorStopped) {
      $staleStatePath = Archive-AIThemeStoreStateFile -Path $StatePath
      Write-Warning "Archived stale AI ThemeStore state at $staleStatePath"
    }

    if ($RecoverConfigBackup) {
      $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss-fff') + '-' + [guid]::NewGuid().ToString('N')
      $recoveryBackup = Join-Path $StateRoot "config.before-recovery-$stamp.toml"
      Restore-AIThemeStoreConfigBackup -ConfigPath $config -BackupPath $backup -RecoveryBackupPath $recoveryBackup
      Write-Host "Recovered the exact pre-install config; previous current config saved at $recoveryBackup"
    } elseif ($restoreAppearance) {
      Restore-AIThemeStoreBaseTheme -ConfigPath $config -BackupPath $backup
    }
    if ($RecoverConfigBackup -or $restoreAppearance) {
      $archiveStamp = (Get-Date).ToString('yyyyMMdd-HHmmss-fff') + '-' + [guid]::NewGuid().ToString('N')
      $archivePath = Join-Path $StateRoot "config.restored-$archiveStamp.toml"
      Archive-AIThemeStoreConfigBackup -BackupPath $backup -ArchivePath $archivePath
      Write-Host "Archived the completed pre-install backup at $archivePath"
    }

    Remove-Item -LiteralPath $StatePath -Force -ErrorAction SilentlyContinue
    if ($Uninstall) {
      $desktop = [Environment]::GetFolderPath('Desktop')
      $startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
      @(
        (Join-Path $desktop 'AI ThemeStore.lnk'),
        (Join-Path $desktop 'AI ThemeStore - Restore.lnk'),
        (Join-Path $startMenu 'AI ThemeStore.lnk')
      ) | ForEach-Object { Remove-Item -LiteralPath $_ -Force -ErrorAction SilentlyContinue }
    }

    if ($shouldCloseCodex -and -not $NoRelaunch) {
      if ($null -eq $relaunchCodex -or -not (Test-Path -LiteralPath $relaunchCodex.Executable)) {
        throw 'Codex cannot be reopened because its current executable is unavailable.'
      }
      Start-Process -FilePath $relaunchCodex.Executable | Out-Null
    }
  } catch {
    $restoreError = $_
    if ($shouldCloseCodex -and -not $NoRelaunch -and $null -ne $relaunchCodex -and
      (Get-AIThemeStoreCodexProcesses -Codex $codex).Count -eq 0 -and (Test-Path -LiteralPath $relaunchCodex.Executable)) {
      try { Start-Process -FilePath $relaunchCodex.Executable | Out-Null } catch {
        Write-Warning 'Restore failed and Codex could not be reopened automatically.'
      }
    }
    throw $restoreError
  }

  Write-Host 'AI ThemeStore restore actions completed; any saved CDP session was closed.'
} finally {
  Exit-AIThemeStoreOperationLock -Mutex $operationLock
}
