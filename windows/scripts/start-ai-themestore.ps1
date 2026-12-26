[CmdletBinding()]
param(
  [int]$Port = 9335,
  [string]$Theme = 'pink-future-city',
  [switch]$RestartExisting,
  [switch]$PromptRestart,
  [string]$ProfilePath,
  [switch]$ForegroundInjector
)

$ErrorActionPreference = 'Stop'
$PortExplicit = $PSBoundParameters.ContainsKey('Port')
$Injector = Join-Path $PSScriptRoot 'injector.mjs'
. (Join-Path $PSScriptRoot 'common-windows.ps1')

$operationLock = Enter-AIThemeStoreOperationLock
try {
  Assert-AIThemeStorePort -Port $Port
  if (-not (Test-AIThemeStoreThemeId -Value $Theme)) { throw 'Invalid theme ID.' }
  if ($ProfilePath) { $ProfilePath = [System.IO.Path]::GetFullPath($ProfilePath) }
  $node = Get-AIThemeStoreNodeRuntime
  # Reject a missing or invalid cached theme before restarting Codex or stopping a live watcher.
  $preflight = Invoke-AIThemeStoreNode -NodePath $node.Path -TimeoutSeconds 20 `
    -Arguments @($Injector, '--check-payload', '--theme', $Theme)
  if ($preflight.ExitCode -ne 0) {
    throw "Could not load the local theme '$Theme'. Download it again or choose a bundled theme."
  }
  $currentCodex = Get-AIThemeStoreCodexInstall
  $codex = $currentCodex
  $StateRoot = Join-Path $env:LOCALAPPDATA 'AIThemeStore'
  $StatePath = Join-Path $StateRoot 'state.json'
  $StdoutPath = Join-Path $StateRoot 'injector.log'
  $StderrPath = Join-Path $StateRoot 'injector-error.log'
  $VerifyPath = Join-Path $StateRoot 'verify.log'
  New-Item -ItemType Directory -Force -Path $StateRoot | Out-Null

  $previousState = Read-AIThemeStoreState -Path $StatePath
  if (-not $PortExplicit -and $null -ne $previousState -and $previousState.port) {
    $savedPort = [int]$previousState.port
    Assert-AIThemeStorePort -Port $savedPort
    $Port = $savedPort
  }
  $savedPathCandidate = Get-AIThemeStoreCodexStatePathCandidate -State $previousState
  $savedCodex = Get-AIThemeStoreCodexInstallFromState -State $previousState
  $candidateMatchesCurrent = [bool]($null -ne $savedPathCandidate -and
    (Test-AIThemeStorePathEqual -Left $savedPathCandidate.PackageRoot -Right $currentCodex.PackageRoot) -and
    (Test-AIThemeStorePathEqual -Left $savedPathCandidate.Executable -Right $currentCodex.Executable))
  if ($null -ne $savedPathCandidate -and $null -eq $savedCodex -and -not $candidateMatchesCurrent) {
    $unverifiedSavedRunning = (Get-AIThemeStoreCodexProcesses -Codex $savedPathCandidate).Count -gt 0
    $unverifiedSavedOwnsPort = Test-AIThemeStoreCodexPortOwner -Port $Port -Codex $savedPathCandidate
    if ($unverifiedSavedRunning -or $unverifiedSavedOwnsPort) {
      throw 'The saved Codex path is still active but no longer matches a registered OpenAI.Codex package. Close it manually; state was preserved.'
    }
  }

  $currentProcesses = Get-AIThemeStoreCodexProcesses -Codex $currentCodex
  $codexToStop = $currentCodex
  $cdpIdentity = Get-AIThemeStoreVerifiedCdpIdentity -Port $Port -Codex $currentCodex
  $savedIsDifferent = [bool]($null -ne $savedCodex -and
    -not (Test-AIThemeStorePathEqual -Left $savedCodex.Executable -Right $currentCodex.Executable))
  if ($savedIsDifferent) {
    $savedProcesses = Get-AIThemeStoreCodexProcesses -Codex $savedCodex
    $savedOwnsPort = Test-AIThemeStoreCodexPortOwner -Port $Port -Codex $savedCodex
    if ($currentProcesses.Count -gt 0 -and ($savedProcesses.Count -gt 0 -or $savedOwnsPort)) {
      throw 'Multiple registered Codex package versions are active. Close them manually before starting AI ThemeStore.'
    }
    if ($savedProcesses.Count -gt 0 -or $savedOwnsPort) {
      if ($savedOwnsPort -and $savedProcesses.Count -eq 0) {
        throw 'The saved Codex listener is active but its process cannot be managed safely; state was preserved.'
      }
      $savedIdentity = Get-AIThemeStoreVerifiedCdpIdentity -Port $Port -Codex $savedCodex
      if ($null -ne $savedIdentity) {
        $codex = $savedCodex
        $codexToStop = $savedCodex
        $cdpIdentity = $savedIdentity
        Write-Warning 'Reapplying AI ThemeStore to the still-running registered Codex version; the current Store version will be used after that app exits.'
      } else {
        $codexToStop = $savedCodex
        $currentProcesses = $savedProcesses
      }
    }
  }
  $debugReady = $null -ne $cdpIdentity
  $codexProcesses = if (Test-AIThemeStorePathEqual -Left $codexToStop.Executable -Right $currentCodex.Executable) {
    $currentProcesses
  } else {
    Get-AIThemeStoreCodexProcesses -Codex $codexToStop
  }
  $closedExistingCodex = $false
  if (-not $debugReady -and $codexProcesses.Count -gt 0) {
    $restartAuthorized = [bool]$RestartExisting
    if (-not $restartAuthorized -and $PromptRestart) {
      $restartAuthorized = Confirm-AIThemeStoreRestart -Message 'Codex must restart once to enable AI ThemeStore. Unsaved input may be lost. Restart now?'
      if (-not $restartAuthorized) {
        Write-Host 'AI ThemeStore launch was cancelled; Codex was not changed.'
        exit 10
      }
    }
    if (-not $restartAuthorized) {
      throw 'Codex is open without a verified AI ThemeStore CDP endpoint. Close it first or explicitly use -RestartExisting.'
    }
    Stop-AIThemeStoreCodex -Codex $codexToStop -PromptOnForce:$PromptRestart
    $closedExistingCodex = $true
    $codex = $currentCodex
  }

  $launchedWithCdp = $false
  try {
    if ($null -eq (Get-AIThemeStoreVerifiedCdpIdentity -Port $Port -Codex $codex)) {
      if (-not (Test-AIThemeStorePortAvailable -Port $Port)) {
        if ($PortExplicit) { throw "Port $Port is already occupied by an unverified listener. Choose another port." }
        $Port = Select-AIThemeStorePort -PreferredPort $Port
      }
      $arguments = @('--remote-debugging-address=127.0.0.1', "--remote-debugging-port=$Port")
      if ($ProfilePath) {
        New-Item -ItemType Directory -Force -Path $ProfilePath | Out-Null
        $arguments += ConvertTo-AIThemeStoreProcessArgument -Value "--user-data-dir=$ProfilePath"
      }
      Start-AIThemeStoreCodex -Codex $codex -Arguments $arguments
      $launchedWithCdp = $true
    }

    $deadline = (Get-Date).AddSeconds(45)
    $cdpIdentity = Get-AIThemeStoreVerifiedCdpIdentity -Port $Port -Codex $codex
    while ($null -eq $cdpIdentity) {
      if ((Get-Date) -ge $deadline) {
        throw "Codex did not expose a verified loopback CDP endpoint on port $Port within 45 seconds."
      }
      Start-Sleep -Milliseconds 400
      $cdpIdentity = Get-AIThemeStoreVerifiedCdpIdentity -Port $Port -Codex $codex
    }
  } catch {
    $launchError = $_
    if ($launchedWithCdp) {
      try { Stop-AIThemeStoreCodex -Codex $codex } catch {
        Write-Warning 'Launch rollback could not fully close the failed CDP session.'
      }
    }
    if (($closedExistingCodex -or $launchedWithCdp) -and
      (Get-AIThemeStoreCodexProcesses -Codex $codex).Count -eq 0) {
      if ($launchedWithCdp) {
        Write-Warning 'AI ThemeStore launch failed; reopening Codex without a debugging port.'
      }
      try { Start-AIThemeStoreCodex -Codex $codex } catch {
        Write-Warning 'Launch rollback could not reopen Codex automatically.'
      }
    }
    throw $launchError
  }

  try {
    $recordedInjectorStopped = Stop-AIThemeStoreRecordedInjector -State $previousState
    if (-not $recordedInjectorStopped) {
      $staleStatePath = Archive-AIThemeStoreStateFile -Path $StatePath
      Write-Warning "Archived stale AI ThemeStore state at $staleStatePath"
    }
  } catch {
    if ($launchedWithCdp) {
      try {
        Stop-AIThemeStoreCodex -Codex $codex
        Start-AIThemeStoreCodex -Codex $codex
      } catch {
        Write-Warning 'State validation rollback could not fully restart Codex; close Codex to ensure its CDP port is closed.'
      }
    }
    throw
  }

  if ($ForegroundInjector) {
    Remove-Item -LiteralPath $StatePath -Force -ErrorAction SilentlyContinue
    Exit-AIThemeStoreOperationLock -Mutex $operationLock
    $operationLock = $null
    & $node.Path $Injector --watch --port $Port --browser-id $cdpIdentity.BrowserId --theme $Theme
    exit $LASTEXITCODE
  }

  $attempts = @($Theme)
  if (-not $launchedWithCdp -and $recordedInjectorStopped) {
    $previousTheme = Get-AIThemeStoreRollbackTheme -State $previousState -SavedCodex $savedCodex `
      -Codex $codex -Port $Port -BrowserId $cdpIdentity.BrowserId -Theme $Theme
    if ($previousTheme) { $attempts += $previousTheme }
  }

  foreach ($candidate in $attempts) {
    $isRollback = $candidate -cne $Theme
    if ($isRollback) {
      $liveIdentity = Get-AIThemeStoreVerifiedCdpIdentity -Port $Port -Codex $codex
      if ($null -eq $liveIdentity -or $liveIdentity.BrowserId -cne $cdpIdentity.BrowserId) {
        throw 'The original Codex session ended before the previous theme could be restored.'
      }
      Write-Warning "Theme '$Theme' failed. Restoring '$candidate' on the same Codex session."
    }

    $state = $null
    $daemon = $null
    try {
      $injectorArgs = @((ConvertTo-AIThemeStoreProcessArgument -Value $Injector), '--watch', '--port', "$Port",
        '--browser-id', $cdpIdentity.BrowserId, '--theme', $candidate)
      $daemon = Start-Process -FilePath $node.Path -ArgumentList $injectorArgs -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $StdoutPath -RedirectStandardError $StderrPath
      Start-Sleep -Milliseconds 500
      if ($daemon.HasExited) { throw "The injector exited during startup. See $StderrPath" }

      $injectorStartedAt = Get-AIThemeStoreProcessStartedAt -ProcessId $daemon.Id
      if (-not $injectorStartedAt) { throw 'The injector process identity could not be recorded safely.' }
      $state = [pscustomobject]@{
        schemaVersion = 3
        platform = 'windows'
        themeId = $candidate
        verified = $false
        port = $Port
        injectorPid = $daemon.Id
        injectorStartedAt = $injectorStartedAt
        injectorPath = $Injector
        nodePath = $node.Path
        nodeVersion = $node.Version
        codexExe = $codex.Executable
        codexPackageRoot = $codex.PackageRoot
        codexPackageFullName = $codex.PackageFullName
        codexPackageFamilyName = $codex.PackageFamilyName
        codexVersion = $codex.Version
        browserId = $cdpIdentity.BrowserId
        profilePath = $ProfilePath
        createdAt = (Get-Date).ToUniversalTime().ToString('o')
      }
      Write-AIThemeStoreState -Path $StatePath -State $state

      $result = Invoke-AIThemeStoreNode -NodePath $node.Path -Arguments @(
        $Injector, '--verify', '--port', "$Port", '--browser-id', $cdpIdentity.BrowserId,
        '--theme', $candidate, '--timeout-ms', '30000'
      )
      $log = if ($isRollback) { Join-Path $StateRoot 'verify-rollback.log' } else { $VerifyPath }
      Write-AIThemeStoreUtf8FileAtomically -Path $log -Content ($result.Output + $result.ErrorOutput)
      if ($result.ExitCode -ne 0 -or $daemon.HasExited) { throw "AI ThemeStore verification failed. See $log" }
      $state.verified = $true
      Write-AIThemeStoreState -Path $StatePath -State $state
    } catch {
      $startupError = $_
      $injectorStopped = $true
      if ($null -ne $state) {
        try {
          $injectorStopped = Stop-AIThemeStoreRecordedInjector -State $state
        } catch {
          $injectorStopped = $false
          Write-Warning $_.Exception.Message
        }
      } elseif ($null -ne $daemon -and -not $daemon.HasExited) {
        try {
          Stop-Process -InputObject $daemon -Force -ErrorAction Stop
          [void]$daemon.WaitForExit(5000)
          $injectorStopped = $daemon.HasExited
        } catch {
          $injectorStopped = $false
          Write-Warning 'The newly created injector could not be stopped during startup rollback.'
        }
      }
      if ($injectorStopped -and -not $launchedWithCdp) {
        if (-not $isRollback -and $attempts.Count -gt 1) { continue }
        try {
          $rollbackIdentity = Get-AIThemeStoreVerifiedCdpIdentity -Port $Port -Codex $codex
          if ($null -ne $rollbackIdentity -and $rollbackIdentity.BrowserId -ceq $cdpIdentity.BrowserId) {
            $removed = Invoke-AIThemeStoreNode -NodePath $node.Path -TimeoutSeconds 20 -Arguments @(
              $Injector, '--remove', '--port', "$Port", '--browser-id', $cdpIdentity.BrowserId,
              '--timeout-ms', '5000'
            )
            if ($removed.ExitCode -ne 0) { throw 'Injector removal returned a failure status.' }
          }
        } catch {
          Write-Warning 'Startup rollback could not remove the partially applied live skin; reload or close Codex to clear it.'
        }
      }
      if ($launchedWithCdp) {
        try {
          Stop-AIThemeStoreCodex -Codex $codex
          if ($injectorStopped) { Remove-Item -LiteralPath $StatePath -Force -ErrorAction SilentlyContinue }
          Start-AIThemeStoreCodex -Codex $codex
        } catch {
          Write-Warning 'Startup rollback could not fully restart Codex; close Codex to ensure its CDP port is closed.'
        }
      }
      throw $startupError
    }

    if ($isRollback) { throw "Could not apply '$Theme'. Restored and verified the previous theme '$candidate'." }
    break
  }

  Write-Host "AI ThemeStore Windows Beta - $Theme is active on verified loopback port $Port."
} catch [System.OperationCanceledException] {
  Write-Host $_.Exception.Message
  exit 10
} finally {
  if ($null -ne $operationLock) { Exit-AIThemeStoreOperationLock -Mutex $operationLock }
}
