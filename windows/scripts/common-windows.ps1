. (Join-Path $PSScriptRoot 'config-utf8.ps1')

function Enter-AIThemeStoreOperationLock {
  $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $mutex = [System.Threading.Mutex]::new($false, "Local\AIThemeStore.$sid.Operation")
  $acquired = $false
  try {
    $acquired = $mutex.WaitOne(0)
  } catch [System.Threading.AbandonedMutexException] {
    $acquired = $true
  }
  if (-not $acquired) {
    $mutex.Dispose()
    throw 'Another AI ThemeStore install, start, restore, or verify operation is already running.'
  }
  return $mutex
}

function Exit-AIThemeStoreOperationLock {
  param([Parameter(Mandatory = $true)][System.Threading.Mutex]$Mutex)
  try { $Mutex.ReleaseMutex() } finally { $Mutex.Dispose() }
}

function Assert-AIThemeStorePort {
  param([Parameter(Mandatory = $true)][int]$Port)
  if ($Port -lt 1024 -or $Port -gt 65535) { throw "Port must be between 1024 and 65535: $Port" }
}

function Test-AIThemeStoreThemeId {
  param([AllowNull()][object]$Value)
  return ($Value -is [string] -and $Value -cmatch '\A[a-z0-9][a-z0-9-]{0,63}\z')
}

function Get-AIThemeStoreRollbackTheme {
  param(
    [AllowNull()][object]$State,
    [AllowNull()][object]$SavedCodex,
    [Parameter(Mandatory = $true)][object]$Codex,
    [Parameter(Mandatory = $true)][int]$Port,
    [Parameter(Mandatory = $true)][string]$BrowserId,
    [Parameter(Mandatory = $true)][string]$Theme
  )
  if ($null -eq $State -or $null -eq $SavedCodex -or -not $SavedCodex.RegisteredPackageVerified -or
    $State.port -ne $Port -or $State.browserId -cne $BrowserId -or
    -not (Test-AIThemeStorePathEqual -Left $SavedCodex.Executable -Right $Codex.Executable) -or
    -not (Test-AIThemeStoreThemeId -Value $State.themeId) -or $State.themeId -ceq $Theme) { return $null }
  # Previous releases lacked a verified flag. Always recheck a fallback theme before committing it.
  if ($State.PSObject.Properties['verified'] -and $State.verified -isnot [bool]) { return $null }
  if ($State.verified -eq $false) { return $null }
  return $State.themeId
}

function Test-AIThemeStorePathEqual {
  param([string]$Left, [string]$Right)
  if (-not $Left -or -not $Right) { return $false }
  try {
    return ([System.IO.Path]::GetFullPath($Left).TrimEnd('\') -ieq [System.IO.Path]::GetFullPath($Right).TrimEnd('\'))
  } catch {
    return $false
  }
}

function Test-AIThemeStorePathWithin {
  param([string]$Path, [string]$Root)
  if (-not $Path -or -not $Root) { return $false }
  try {
    $fullPath = [System.IO.Path]::GetFullPath($Path)
    $prefix = [System.IO.Path]::GetFullPath($Root).TrimEnd('\') + '\'
    return $fullPath.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)
  } catch {
    return $false
  }
}

function Test-AIThemeStoreCommandLineToken {
  param([string]$CommandLine, [string]$Token)
  if (-not $CommandLine -or -not $Token) { return $false }
  $pattern = '(?i)(?:^|[\s"])' + [regex]::Escape($Token) + '(?=$|[\s"])'
  return [regex]::IsMatch($CommandLine, $pattern)
}

function ConvertTo-AIThemeStoreProcessArgument {
  param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Value)
  if ($Value.Contains('"')) { throw 'Process arguments containing a double quote are not supported.' }
  if ($Value -notmatch '\s') { return $Value }
  $escaped = [regex]::Replace($Value, '(\\+)$', '$1$1')
  return '"' + $escaped + '"'
}

function Invoke-AIThemeStoreNode {
  param(
    [Parameter(Mandatory = $true)][string]$NodePath,
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [int]$TimeoutSeconds = 60
  )

  # A GUI parent has no console. Drain both pipes while the child is running.
  $info = [System.Diagnostics.ProcessStartInfo]::new()
  $info.FileName = $NodePath
  $info.Arguments = ($Arguments | ForEach-Object { ConvertTo-AIThemeStoreProcessArgument -Value $_ }) -join ' '
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardOutput = $true
  $info.RedirectStandardError = $true
  $info.StandardOutputEncoding = [System.Text.Encoding]::UTF8
  $info.StandardErrorEncoding = [System.Text.Encoding]::UTF8
  $process = [System.Diagnostics.Process]::Start($info)
  try {
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
      if (-not $process.HasExited) { $process.Kill() }
      throw 'The local theme operation timed out.'
    }
    return [pscustomobject]@{
      ExitCode = $process.ExitCode
      Output = $stdout.GetAwaiter().GetResult()
      ErrorOutput = $stderr.GetAwaiter().GetResult()
    }
  } finally {
    $process.Dispose()
  }
}

function Get-AIThemeStoreProcessExecutablePath {
  param([Parameter(Mandatory = $true)][object]$ProcessInfo)
  if ($ProcessInfo.ExecutablePath) { return "$($ProcessInfo.ExecutablePath)" }
  try {
    $process = Get-Process -Id ([int]$ProcessInfo.ProcessId) -ErrorAction Stop
    if ($process.Path) { return "$($process.Path)" }
    return "$($process.MainModule.FileName)"
  } catch {
    return $null
  }
}

function Get-AIThemeStoreNodeRuntime {
  param([int]$MinimumMajor = 22)

  $bundledNode = Join-Path (Split-Path -Parent $PSScriptRoot) 'runtime\node.exe'
  if (Test-Path -LiteralPath $bundledNode -PathType Leaf) {
    # Official v24.24.0 executables from the pinned x64 and ARM64 archives.
    $allowedHashes = @(
      '48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e',
      'd195496fd982b3eb399836039a4e94a110c887aa500d33ac3e4c0a4f347de096'
    )
    if ((Get-FileHash -LiteralPath $bundledNode -Algorithm SHA256).Hash -notin $allowedHashes) {
      throw 'The bundled Node.js runtime failed its integrity check. Extract a fresh official Beta ZIP.'
    }
    if ($MinimumMajor -gt 24) { throw 'This build requires a newer Node.js runtime.' }
    return [pscustomobject]@{ Path = $bundledNode; Version = '24.24.0'; Major = 24 }
  }
  $command = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $command) { $command = Get-Command node -ErrorAction SilentlyContinue }
  if (-not $command) { throw "Node.js $MinimumMajor or newer is required and was not found in PATH." }
  $version = "$(& $command.Source -p 'process.versions.node' 2>$null)".Trim()
  if ($LASTEXITCODE -ne 0 -or -not $version) { throw 'The Node.js runtime could not be validated.' }
  $runtimePath = "$(& $command.Source -p 'process.execPath' 2>$null)".Trim()
  if ($LASTEXITCODE -ne 0 -or -not $runtimePath -or -not (Test-Path -LiteralPath $runtimePath)) {
    throw 'The Node.js executable path could not be validated.'
  }
  $major = 0
  if (-not [int]::TryParse(($version -split '\.')[0], [ref]$major) -or $major -lt $MinimumMajor) {
    throw "Node.js $MinimumMajor or newer is required; found $version at $runtimePath."
  }
  return [pscustomobject]@{ Path = $runtimePath; Version = $version; Major = $major }
}

function ConvertTo-AIThemeStoreCodexInstall {
  param([Parameter(Mandatory = $true)][object]$Package)
  if ("$($Package.Name)" -ine 'OpenAI.Codex' -or -not $Package.InstallLocation -or
    -not $Package.PackageFullName -or -not $Package.PackageFamilyName -or
    "$($Package.SignatureKind)" -ine 'Store' -or [bool]$Package.IsDevelopmentMode) {
    return $null
  }
  $packageRoot = "$($Package.InstallLocation)"
  $executables = @('app\ChatGPT.exe', 'app\Codex.exe' | ForEach-Object {
    $candidate = Join-Path $packageRoot $_
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $candidate }
  })
  if ($executables.Count -ne 1) { return $null }
  $executable = $executables[0]
  return [pscustomobject]@{
    PackageRoot = $packageRoot
    Executable = $executable
    Version = "$($Package.Version)"
    PackageFullName = "$($Package.PackageFullName)"
    PackageFamilyName = "$($Package.PackageFamilyName)"
    SignatureKind = "$($Package.SignatureKind)"
  }
}

function Get-AIThemeStoreRegisteredCodexInstalls {
  $packages = @(Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction Stop | Sort-Object Version -Descending)
  $installs = @()
  foreach ($package in $packages) {
    $install = ConvertTo-AIThemeStoreCodexInstall -Package $package
    if ($null -ne $install) { $installs += $install }
  }
  return $installs
}

function Get-AIThemeStoreCodexInstall {
  $installs = @(Get-AIThemeStoreRegisteredCodexInstalls)
  if ($installs.Count -eq 0) { throw 'The official OpenAI.Codex Store package is not installed or its identity cannot be validated.' }
  return $installs[0]
}

function Start-AIThemeStoreCodex {
  param(
    [Parameter(Mandatory = $true)][object]$Codex,
    [string[]]$Arguments = @()
  )
  $options = @{ FilePath = $Codex.Executable; ErrorAction = 'Stop' }
  if ($Arguments.Count) { $options.ArgumentList = $Arguments }
  try {
    Start-Process @options | Out-Null
    return
  } catch {
    # Some Store installations require activation in the registered package context.
    if (-not (Get-Command Invoke-CommandInDesktopPackage -ErrorAction SilentlyContinue)) { throw }
    $registered = Get-AIThemeStoreCodexInstall
    if ($registered.PackageFullName -ine $Codex.PackageFullName -or
      $registered.PackageFamilyName -ine $Codex.PackageFamilyName -or
      -not (Test-AIThemeStorePathEqual -Left $registered.Executable -Right $Codex.Executable)) {
      throw 'The Codex Store registration changed during launch. Please try again.'
    }
    $manifest = Get-AppxPackageManifest -Package $registered.PackageFullName -ErrorAction Stop
    $relativeExe = 'app\' + [System.IO.Path]::GetFileName($registered.Executable)
    $apps = @($manifest.Package.Applications.Application | Where-Object {
      $_.Id -and ("$($_.Executable)".Replace('/', '\') -ieq $relativeExe)
    })
    if ($apps.Count -ne 1) { throw 'Unable to identify a single official Codex application in the Store manifest.' }
    $activation = @{
      PackageFamilyName = $registered.PackageFamilyName
      AppId = $apps[0].Id
      Command = $registered.Executable
      ErrorAction = 'Stop'
    }
    if ($Arguments.Count) { $activation.Args = $Arguments -join ' ' }
    Invoke-CommandInDesktopPackage @activation | Out-Null
  }
}

function Get-AIThemeStoreCodexStatePathCandidate {
  param([AllowNull()][object]$State)
  if ($null -eq $State -or -not $State.codexExe -or -not $State.codexPackageRoot) { return $null }
  $executable = "$($State.codexExe)"
  $packageRoot = "$($State.codexPackageRoot)"
  $expectedExecutable = Join-Path $packageRoot 'app\ChatGPT.exe'
  $codexExecutable = Join-Path $packageRoot 'app\Codex.exe'
  if (-not (Test-AIThemeStorePathEqual -Left $executable -Right $expectedExecutable) -and
    -not (Test-AIThemeStorePathEqual -Left $executable -Right $codexExecutable)) { return $null }
  return [pscustomobject]@{
    PackageRoot = $packageRoot
    Executable = $executable
    Version = "$($State.codexVersion)"
    FromState = $true
    RegisteredPackageVerified = $false
  }
}

function Resolve-AIThemeStoreCodexInstallFromState {
  param(
    [AllowNull()][object]$State,
    [Parameter(Mandatory = $true)][AllowEmptyCollection()][object[]]$RegisteredInstalls
  )
  $candidate = Get-AIThemeStoreCodexStatePathCandidate -State $State
  if ($null -eq $candidate) { return $null }

  $hasFullName = [bool]$State.codexPackageFullName
  $hasFamilyName = [bool]$State.codexPackageFamilyName
  if ($hasFullName -xor $hasFamilyName) { return $null }
  foreach ($install in $RegisteredInstalls) {
    $pathMatches = (Test-AIThemeStorePathEqual -Left $candidate.PackageRoot -Right $install.PackageRoot) -and
      (Test-AIThemeStorePathEqual -Left $candidate.Executable -Right $install.Executable)
    if (-not $pathMatches) { continue }
    if ($hasFullName -and ("$($State.codexPackageFullName)" -ine $install.PackageFullName -or
      "$($State.codexPackageFamilyName)" -ine $install.PackageFamilyName)) {
      continue
    }
    return [pscustomobject]@{
      PackageRoot = $install.PackageRoot
      Executable = $install.Executable
      Version = $install.Version
      PackageFullName = $install.PackageFullName
      PackageFamilyName = $install.PackageFamilyName
      SignatureKind = $install.SignatureKind
      FromState = $true
      RegisteredPackageVerified = $true
    }
  }
  return $null
}

function Get-AIThemeStoreCodexInstallFromState {
  param([AllowNull()][object]$State)
  try { $installs = @(Get-AIThemeStoreRegisteredCodexInstalls) } catch { return $null }
  return Resolve-AIThemeStoreCodexInstallFromState -State $State -RegisteredInstalls $installs
}

function Test-AIThemeStoreWebSocketUrl {
  param([string]$Value, [int]$Port)
  try {
    $uri = [Uri]$Value
    $hostName = $uri.Host.ToLowerInvariant()
    return ($uri.IsAbsoluteUri -and $uri.Scheme -eq 'ws' -and $uri.Port -eq $Port -and
      $hostName -in @('127.0.0.1', 'localhost', '::1', '[::1]') -and -not $uri.UserInfo -and
      -not $uri.Query -and -not $uri.Fragment -and
      $uri.AbsolutePath -cmatch '^/devtools/(?:page|browser)/[A-Za-z0-9._-]{1,200}$')
  } catch {
    return $false
  }
}

function Test-AIThemeStoreCdpPageTarget {
  param([AllowNull()][object]$Target, [int]$Port)
  if ($null -eq $Target -or "$($Target.type)" -cne 'page' -or
    "$($Target.url)" -notlike 'app://*') {
    return $false
  }
  if ($Target.id -isnot [string]) { return $false }
  $targetId = "$($Target.id)"
  $webSocketUrl = "$($Target.webSocketDebuggerUrl)"
  if (-not (Test-AIThemeStoreBrowserId -Value $targetId) -or
    -not (Test-AIThemeStoreWebSocketUrl -Value $webSocketUrl -Port $Port)) {
    return $false
  }
  try {
    return ([Uri]$webSocketUrl).AbsolutePath -ceq "/devtools/page/$targetId"
  } catch {
    return $false
  }
}

function Get-AIThemeStoreCdpTargets {
  param([int]$Port)
  try {
    $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 2 `
      -MaximumRedirection 0 -ErrorAction Stop
    return @($targets | Where-Object { Test-AIThemeStoreCdpPageTarget -Target $_ -Port $Port })
  } catch {
    return @()
  }
}

function Test-AIThemeStoreBrowserId {
  param([string]$Value)
  return [bool]($Value -and $Value.Length -le 200 -and $Value -cmatch '^[A-Za-z0-9._-]+$')
}

function Get-AIThemeStoreCdpBrowserIdentity {
  param([int]$Port)
  try {
    $version = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2 `
      -MaximumRedirection 0 -ErrorAction Stop
    $webSocketUrl = "$($version.webSocketDebuggerUrl)"
    if (-not (Test-AIThemeStoreWebSocketUrl -Value $webSocketUrl -Port $Port)) { return $null }
    $uri = [Uri]$webSocketUrl
    $match = [regex]::Match($uri.AbsolutePath, '^/devtools/browser/(?<id>[A-Za-z0-9._-]{1,200})$')
    if (-not $match.Success -or $uri.Query -or $uri.Fragment) { return $null }
    $browserId = $match.Groups['id'].Value
    if (-not (Test-AIThemeStoreBrowserId -Value $browserId)) { return $null }
    return [pscustomobject]@{
      BrowserId = $browserId
      WebSocketDebuggerUrl = $webSocketUrl
      Browser = "$($version.Browser)"
    }
  } catch {
    return $null
  }
}

function Get-AIThemeStorePortListeners {
  param([int]$Port)
  if (-not (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue)) {
    throw 'Get-NetTCPConnection is required to verify CDP listener ownership.'
  }
  return @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
}

function Test-AIThemeStorePortAvailable {
  param([int]$Port)
  return (Get-AIThemeStorePortListeners -Port $Port).Count -eq 0
}

function Test-AIThemeStoreCodexPortOwner {
  param([int]$Port, [Parameter(Mandatory = $true)][object]$Codex)
  $listeners = Get-AIThemeStorePortListeners -Port $Port
  if ($listeners.Count -eq 0) { return $false }
  foreach ($listener in $listeners) {
    if ($listener.LocalAddress -notin @('127.0.0.1', '::1')) { return $false }
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $([int]$listener.OwningProcess)" -ErrorAction SilentlyContinue
    $processPath = if ($process) { Get-AIThemeStoreProcessExecutablePath -ProcessInfo $process } else { $null }
    if (-not $processPath -or -not (Test-AIThemeStorePathEqual -Left $processPath -Right $Codex.Executable)) {
      return $false
    }
  }
  return $true
}

function Get-AIThemeStoreVerifiedCdpIdentity {
  param([int]$Port, [Parameter(Mandatory = $true)][object]$Codex)
  if (-not (Test-AIThemeStoreCodexPortOwner -Port $Port -Codex $Codex)) { return $null }
  $browser = Get-AIThemeStoreCdpBrowserIdentity -Port $Port
  if ($null -eq $browser) { return $null }
  $targets = Get-AIThemeStoreCdpTargets -Port $Port
  if ($targets.Count -eq 0) { return $null }
  if (-not (Test-AIThemeStoreCodexPortOwner -Port $Port -Codex $Codex)) { return $null }
  return [pscustomobject]@{
    BrowserId = $browser.BrowserId
    BrowserWebSocketDebuggerUrl = $browser.WebSocketDebuggerUrl
    Browser = $browser.Browser
    TargetCount = $targets.Count
  }
}

function Test-AIThemeStoreCodexCdpEndpoint {
  param([int]$Port, [Parameter(Mandatory = $true)][object]$Codex)
  return $null -ne (Get-AIThemeStoreVerifiedCdpIdentity -Port $Port -Codex $Codex)
}

function Select-AIThemeStorePort {
  param([int]$PreferredPort)
  for ($candidate = $PreferredPort; $candidate -le [Math]::Min(65535, $PreferredPort + 100); $candidate++) {
    if (Test-AIThemeStorePortAvailable -Port $candidate) { return $candidate }
  }
  throw "No free loopback port was found between $PreferredPort and $([Math]::Min(65535, $PreferredPort + 100))."
}

function Wait-AIThemeStorePortAvailable {
  param([int]$Port, [int]$TimeoutSeconds = 5)
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  do {
    if (Test-AIThemeStorePortAvailable -Port $Port) { return $true }
    Start-Sleep -Milliseconds 200
  } while ((Get-Date) -lt $deadline)
  return $false
}

function Read-AIThemeStoreState {
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  try {
    $state = (Read-AIThemeStoreUtf8File -Path $Path) | ConvertFrom-Json -ErrorAction Stop
    if ($null -eq $state -or $state -is [string] -or $state -is [array]) { throw 'State root must be an object.' }
    $properties = @($state.PSObject.Properties.Name)
    if ($properties -contains 'platform' -and "$($state.platform)" -ine 'windows') {
      throw 'State platform is not Windows.'
    }
    $schemaVersion = 1
    if ($properties -contains 'schemaVersion') {
      $schemaVersion = 0
      if (-not [int]::TryParse("$($state.schemaVersion)", [ref]$schemaVersion) -or
        $schemaVersion -lt 1 -or $schemaVersion -gt 3) {
        throw 'State schema is not supported.'
      }
    }
    if ($schemaVersion -ge 3) {
      foreach ($required in @(
        'platform', 'port', 'injectorPid', 'injectorStartedAt', 'injectorPath', 'nodePath',
        'codexExe', 'codexPackageRoot', 'codexPackageFullName', 'codexPackageFamilyName', 'browserId'
      )) {
        if ($properties -notcontains $required -or -not $state.$required) {
          throw "State schema 3 is missing required field: $required"
        }
      }
    }
    if ($properties -contains 'port') {
      $statePort = 0
      if (-not [int]::TryParse("$($state.port)", [ref]$statePort)) { throw 'State port is invalid.' }
      Assert-AIThemeStorePort -Port $statePort
    }
    if ($properties -contains 'injectorPid' -and $null -ne $state.injectorPid) {
      $statePid = 0
      if (-not [int]::TryParse("$($state.injectorPid)", [ref]$statePid) -or $statePid -le 0) {
        throw 'State injector PID is invalid.'
      }
    }
    if ($properties -contains 'browserId' -and $state.browserId -and
      -not (Test-AIThemeStoreBrowserId -Value "$($state.browserId)")) {
      throw 'State browser ID is invalid.'
    }
    return $state
  } catch {
    throw "AI ThemeStore state is unreadable; it was preserved for inspection: $Path"
  }
}

function Write-AIThemeStoreState {
  param([Parameter(Mandatory = $true)][string]$Path, [Parameter(Mandatory = $true)][object]$State)
  $json = $State | ConvertTo-Json -Depth 6
  Write-AIThemeStoreUtf8FileAtomically -Path $Path -Content ($json + "`r`n")
}

function Archive-AIThemeStoreStateFile {
  param([Parameter(Mandatory = $true)][string]$Path)
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  $directory = [System.IO.Path]::GetDirectoryName([System.IO.Path]::GetFullPath($Path))
  $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss-fff')
  $archivePath = Join-Path $directory "state.stale-$stamp-$([guid]::NewGuid().ToString('N')).json"
  Move-Item -LiteralPath $Path -Destination $archivePath -ErrorAction Stop
  return $archivePath
}

function Get-AIThemeStoreProcessStartedAt {
  param([int]$ProcessId)
  try {
    return (Get-Process -Id $ProcessId -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')
  } catch {
    return $null
  }
}

function Stop-AIThemeStoreRecordedInjector {
  param([AllowNull()][object]$State)
  if ($null -eq $State -or -not $State.injectorPid) { return $true }
  $processId = [int]$State.injectorPid
  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $processId" -ErrorAction SilentlyContinue
  if (-not $process) { return $true }

  $expectedInjector = if ($State.injectorPath) {
    "$($State.injectorPath)"
  } elseif ($State.skillRoot) {
    Join-Path "$($State.skillRoot)" 'scripts\injector.mjs'
  } else {
    $null
  }
  $processPath = Get-AIThemeStoreProcessExecutablePath -ProcessInfo $process
  $commandLine = "$($process.CommandLine)"
  if (-not $processPath -or -not $commandLine) {
    throw "The recorded injector PID $processId is running, but its identity cannot be inspected. State was preserved."
  }
  $isNodeExecutable = [System.IO.Path]::GetFileName("$processPath") -ieq 'node.exe'
  $nodeMatches = -not $State.nodePath -or
    (Test-AIThemeStorePathEqual -Left $processPath -Right "$($State.nodePath)")
  $injectorMatches = [bool]($expectedInjector -and
    (Test-AIThemeStoreCommandLineToken -CommandLine $commandLine -Token $expectedInjector) -and
    (Test-AIThemeStoreCommandLineToken -CommandLine $commandLine -Token '--watch'))
  if ($State.port) {
    $portPattern = '(?i)(?:^|\s)--port(?:=|\s+)' + [regex]::Escape("$($State.port)") + '(?=$|\s)'
    $injectorMatches = $injectorMatches -and [regex]::IsMatch($commandLine, $portPattern)
  } else {
    $injectorMatches = $false
  }
  if ($State.browserId) {
    $browserPattern = '(?:^|\s)(?i:--browser-id)(?:=|\s+)' + [regex]::Escape("$($State.browserId)") + '(?=$|\s)'
    $injectorMatches = $injectorMatches -and [regex]::IsMatch($commandLine, $browserPattern)
  }
  $startedAt = Get-AIThemeStoreProcessStartedAt -ProcessId $processId
  $startMatches = -not $State.injectorStartedAt -or $startedAt -eq "$($State.injectorStartedAt)"
  $identityMatches = [bool]($isNodeExecutable -and $nodeMatches -and $injectorMatches -and $startMatches)

  if (-not $identityMatches) {
    Write-Warning "Skipped stale injector PID $processId because its visible identity does not match the saved AI ThemeStore process."
    return $false
  }

  Stop-Process -Id $processId -Force -ErrorAction Stop
  try { Wait-Process -Id $processId -Timeout 5 -ErrorAction Stop } catch {}
  if (Get-Process -Id $processId -ErrorAction SilentlyContinue) {
    throw "The recorded AI ThemeStore injector did not stop: PID $processId"
  }
  return $true
}

function Get-AIThemeStoreCodexProcesses {
  param([Parameter(Mandatory = $true)][object]$Codex)
  return @(Get-CimInstance Win32_Process -Filter "Name = 'ChatGPT.exe' OR Name = 'Codex.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
      $processPath = Get-AIThemeStoreProcessExecutablePath -ProcessInfo $_
      Test-AIThemeStorePathEqual -Left $processPath -Right $Codex.Executable
    })
}

function Stop-AIThemeStoreCodex {
  param([Parameter(Mandatory = $true)][object]$Codex, [switch]$AllowForce, [switch]$PromptOnForce)
  $processes = Get-AIThemeStoreCodexProcesses -Codex $Codex
  if ($processes.Count -eq 0) { return }
  foreach ($item in $processes) {
    try { [void](Get-Process -Id $item.ProcessId -ErrorAction Stop).CloseMainWindow() } catch {}
  }

  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-AIThemeStoreCodexProcesses -Codex $Codex).Count -gt 0 -and (Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 250
  }
  $remaining = Get-AIThemeStoreCodexProcesses -Codex $Codex
  if ($remaining.Count -eq 0) { return }
  if (-not $AllowForce -and $PromptOnForce) {
    $AllowForce = Confirm-AIThemeStoreRestart -Message 'Codex is still running after 15 seconds. Force quit Codex? Unsaved input may be lost.'
    if (-not $AllowForce) { throw [System.OperationCanceledException]::new('Force quit cancelled. No process was forcibly stopped.') }
  }
  if (-not $AllowForce) {
    throw 'Codex did not close within 15 seconds. Close it manually or explicitly authorize a forced restart.'
  }
  foreach ($item in $remaining) {
    $current = Get-CimInstance Win32_Process -Filter "ProcessId = $([int]$item.ProcessId)" -ErrorAction SilentlyContinue
    $currentPath = if ($current) { Get-AIThemeStoreProcessExecutablePath -ProcessInfo $current } else { $null }
    if ($currentPath -and (Test-AIThemeStorePathEqual -Left $currentPath -Right $Codex.Executable)) {
      Stop-Process -Id $item.ProcessId -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep -Milliseconds 500
  if ((Get-AIThemeStoreCodexProcesses -Codex $Codex).Count -gt 0) { throw 'Codex could not be stopped safely.' }
}

function Confirm-AIThemeStoreRestart {
  param([string]$Message)
  $shell = New-Object -ComObject WScript.Shell
  # Keep the confirmation visible above the GUI and default to No.
  return $shell.Popup($Message, 0, 'AI ThemeStore', 0x40134) -eq 6
}
