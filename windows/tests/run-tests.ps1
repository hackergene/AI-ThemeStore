[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
. (Join-Path $Root 'scripts\common-windows.ps1')

$temporaryRoot = Join-Path ([System.IO.Path]::GetTempPath()) "ai-themestore-tests-$PID-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Path $temporaryRoot | Out-Null

try {
  $configPath = Join-Path $temporaryRoot 'config.toml'
  $backupPath = Join-Path $temporaryRoot 'config.before-ai-themestore.toml'
  $projectName = -join @([char]0x4EE3, [char]0x7801, [char]0x9879, [char]0x76EE, [char]0x7532)
  $laterValue = -join @([char]0x4FDD, [char]0x7559)
  $sample = "model = `"gpt-5`"`r`n`r`n[other]`r`nappearanceTheme = `"keep-other`"`r`n`r`n[projects.'C:\$projectName']`r`ntrust_level = `"trusted`"`r`n`r`n[desktop]`r`nappearanceTheme = `"system`"`r`nappearanceLightCodeThemeId = `"theme-`$special`"`r`n"
  $utf8NoBom = [System.Text.UTF8Encoding]::new($false, $true)
  [System.IO.File]::WriteAllText($configPath, $sample, $utf8NoBom)
  $originalBytes = [System.IO.File]::ReadAllBytes($configPath)

  Install-AIThemeStoreBaseTheme -ConfigPath $configPath -BackupPath $backupPath
  $installed = Read-AIThemeStoreUtf8File -Path $configPath
  if (-not $installed.Contains($projectName) -or $installed -notmatch 'appearanceTheme = "light"') {
    throw 'Install changed a non-ASCII project name or missed the base theme.'
  }
  $backupBytes = [System.IO.File]::ReadAllBytes($backupPath)
  if ([Convert]::ToBase64String($backupBytes) -cne [Convert]::ToBase64String($originalBytes)) {
    throw 'Install did not preserve an exact pre-change config backup.'
  }

  $written = [System.IO.File]::ReadAllBytes($configPath)
  if ($written.Length -ge 3 -and $written[0] -eq 0xEF -and $written[1] -eq 0xBB -and $written[2] -eq 0xBF) {
    throw 'Config writer added an unexpected UTF-8 BOM.'
  }

  $installed += "afterInstall = `"$laterValue`"`r`n"
  Write-AIThemeStoreUtf8FileAtomically -Path $configPath -Content $installed
  Restore-AIThemeStoreBaseTheme -ConfigPath $configPath -BackupPath $backupPath
  $restored = Read-AIThemeStoreUtf8File -Path $configPath
  if (-not $restored.Contains($projectName) -or -not $restored.Contains($laterValue)) {
    throw 'Restore changed a project name or unrelated post-install setting.'
  }
  if ($restored -notmatch 'appearanceTheme = "system"' -or -not $restored.Contains('appearanceLightCodeThemeId = "theme-$special"')) {
    throw 'Restore did not put the original base theme keys back.'
  }
  if ($restored -notmatch '(?ms)^\[other\].*?appearanceTheme = "keep-other"') {
    throw 'Restore changed an appearance key outside the desktop section.'
  }

  $lfConfigPath = Join-Path $temporaryRoot 'config-lf.toml'
  $lfBackupPath = Join-Path $temporaryRoot 'config-lf.before.toml'
  $lfOriginal = "model = `"gpt-5`"`n[projects.'C:\$projectName']`ntrust_level = `"trusted`"`n"
  [System.IO.File]::WriteAllText($lfConfigPath, $lfOriginal, $utf8NoBom)
  Install-AIThemeStoreBaseTheme -ConfigPath $lfConfigPath -BackupPath $lfBackupPath
  $lfInstalled = Read-AIThemeStoreUtf8File -Path $lfConfigPath
  if ($lfInstalled.Contains("`r") -or $lfInstalled -notmatch '(?m)^\[desktop\]$') {
    throw 'Install did not preserve LF line endings or create the desktop section.'
  }
  Restore-AIThemeStoreBaseTheme -ConfigPath $lfConfigPath -BackupPath $lfBackupPath
  $lfRestored = Read-AIThemeStoreUtf8File -Path $lfConfigPath
  if ($lfRestored.Contains("`r") -or $lfRestored -match '(?m)^\[desktop\]$' -or -not $lfRestored.Contains($projectName)) {
    throw 'Restore did not preserve LF content or remove the generated empty desktop section.'
  }

  $quotedConfigPath = Join-Path $temporaryRoot 'config-quoted.toml'
  $quotedBackupPath = Join-Path $temporaryRoot 'config-quoted.before.toml'
  $quotedOriginal = "[`"desktop`"] # retained comment`r`n`"appearanceTheme`" = `"system`"`r`n'appearanceLightCodeThemeId' = `"theme-`$special`"`r`n"
  [System.IO.File]::WriteAllText($quotedConfigPath, $quotedOriginal, $utf8NoBom)
  Install-AIThemeStoreBaseTheme -ConfigPath $quotedConfigPath -BackupPath $quotedBackupPath
  $quotedInstalled = Read-AIThemeStoreUtf8File -Path $quotedConfigPath
  if ([regex]::Matches($quotedInstalled, '(?m)^\s*\[(?:"desktop"|desktop)\]').Count -ne 1) {
    throw 'A commented or quoted desktop table was duplicated during install.'
  }
  Restore-AIThemeStoreBaseTheme -ConfigPath $quotedConfigPath -BackupPath $quotedBackupPath
  if ((Read-AIThemeStoreUtf8File -Path $quotedConfigPath) -cne $quotedOriginal) {
    throw 'Quoted desktop keys or a table-header comment were not restored exactly.'
  }

  $emptySettingsPath = Join-Path $temporaryRoot 'config-unrelated-desktop.toml'
  $emptySettingsBackup = Join-Path $temporaryRoot 'config-unrelated-desktop.before.toml'
  $emptySettingsOriginal = "[desktop]`r`n# $projectName`r`nother = `"$laterValue`"`r`n[unrelated]`r`nkeep = true`r`n"
  [System.IO.File]::WriteAllText($emptySettingsPath, $emptySettingsOriginal, $utf8NoBom)
  Install-AIThemeStoreBaseTheme -ConfigPath $emptySettingsPath -BackupPath $emptySettingsBackup
  Restore-AIThemeStoreBaseTheme -ConfigPath $emptySettingsPath -BackupPath $emptySettingsBackup
  if ((Read-AIThemeStoreUtf8File -Path $emptySettingsPath) -cne $emptySettingsOriginal) {
    throw 'Restoring absent appearance keys left extra lines or changed unrelated settings.'
  }

  foreach ($header in @('[desktop]', "[desktop] # $projectName")) {
    $path = Join-Path $temporaryRoot ("header-" + [guid]::NewGuid().ToString('N') + ".toml")
    $original = "[projects.'$projectName']`r`ntrust_level = 'trusted'`r`n$header"
    [System.IO.File]::WriteAllText($path, $original, $utf8NoBom)
    Install-AIThemeStoreBaseTheme -ConfigPath $path -BackupPath "$path.before"
    if (-not (Read-AIThemeStoreUtf8File -Path $path).StartsWith($original + "`r`nappearanceTheme = ")) {
      throw 'A final desktop header was joined to the first setting.'
    }
    Restore-AIThemeStoreBaseTheme -ConfigPath $path -BackupPath "$path.before"
    if ((Read-AIThemeStoreUtf8File -Path $path) -cne $original) { throw 'Header round-trip changed TOML.' }
  }

  $singleLineArrayPath = Join-Path $temporaryRoot 'config-single-line-array.toml'
  $singleLineArrayBackup = Join-Path $temporaryRoot 'config-single-line-array.before.toml'
  $singleLineArray = "labels = [`"name[1]`", `"#tag]`"]`r`n"
  [System.IO.File]::WriteAllText($singleLineArrayPath, $singleLineArray, $utf8NoBom)
  Install-AIThemeStoreBaseTheme -ConfigPath $singleLineArrayPath -BackupPath $singleLineArrayBackup
  if (-not (Read-AIThemeStoreUtf8File -Path $singleLineArrayPath).Contains($singleLineArray.TrimEnd())) {
    throw 'A safe single-line array containing bracket text was changed or rejected.'
  }

  foreach ($unsupported in @(
    'desktop.appearanceTheme = "system"',
    'desktop = { appearanceTheme = "system" }',
    '[[desktop]]',
    '[desktop.appearanceTheme]',
    '["desktop".layout]',
    '["desk\u0074op".layout]',
    '["desk\u0074op"]',
    "note = `"`"`"fake`r`n[desktop]`r`nappearanceTheme = `"dark`"`r`n`"`"`"",
    "[desktop]`r`nappearanceTheme = [`r`n  `"light`"`r`n]",
    "[desktop]`r`nlayout = [`r`n  [1, 2],`r`n  [3, 4],`r`n]`r`nappearanceTheme = `"dark`"",
    "[desktop]`r`nlayout = [`"]`",`r`n  [`"[`", `"]`"],`r`n]`r`nappearanceTheme = `"dark`""
  )) {
    $unsupportedPath = Join-Path $temporaryRoot ("unsupported-$([guid]::NewGuid().ToString('N')).toml")
    $unsupportedBackup = "$unsupportedPath.before"
    [System.IO.File]::WriteAllText($unsupportedPath, $unsupported, $utf8NoBom)
    $unsupportedRejected = $false
    try { Install-AIThemeStoreBaseTheme -ConfigPath $unsupportedPath -BackupPath $unsupportedBackup } catch { $unsupportedRejected = $true }
    if (-not $unsupportedRejected -or (Test-Path -LiteralPath $unsupportedBackup)) {
      throw "Unsupported TOML desktop representation was not rejected safely: $unsupported"
    }
  }

  $recoveryPath = Join-Path $temporaryRoot 'config.before-recovery.toml'
  Write-AIThemeStoreUtf8FileAtomically -Path $configPath -Content 'intentionally changed'
  Restore-AIThemeStoreConfigBackup -ConfigPath $configPath -BackupPath $backupPath -RecoveryBackupPath $recoveryPath
  $recoveredBytes = [System.IO.File]::ReadAllBytes($configPath)
  if ([Convert]::ToBase64String($recoveredBytes) -cne [Convert]::ToBase64String($originalBytes)) {
    throw 'Exact config recovery did not restore the original bytes.'
  }
  if ((Read-AIThemeStoreUtf8File -Path $recoveryPath) -cne 'intentionally changed') {
    throw 'Exact config recovery did not preserve the replaced current config.'
  }
  $archivePath = Join-Path $temporaryRoot 'config.restored.toml'
  Archive-AIThemeStoreConfigBackup -BackupPath $backupPath -ArchivePath $archivePath
  if ((Test-Path -LiteralPath $backupPath) -or -not (Test-Path -LiteralPath $archivePath)) {
    throw 'Completed config backup was not archived for a safe future reinstall.'
  }
  $secondBaseline = "[desktop]`r`nappearanceTheme = `"dark`"`r`n"
  [System.IO.File]::WriteAllText($configPath, $secondBaseline, $utf8NoBom)
  $secondBaselineBytes = [System.IO.File]::ReadAllBytes($configPath)
  Install-AIThemeStoreBaseTheme -ConfigPath $configPath -BackupPath $backupPath
  if (-not (Test-AIThemeStoreBytesEqual -Left $secondBaselineBytes -Right ([System.IO.File]::ReadAllBytes($backupPath)))) {
    throw 'Reinstall did not capture a fresh config baseline after completed restore.'
  }

  $invalidPath = Join-Path $temporaryRoot 'invalid.toml'
  $invalidBackupPath = Join-Path $temporaryRoot 'invalid.before.toml'
  [System.IO.File]::WriteAllBytes($invalidPath, [byte[]](0x66, 0x6f, 0x80))
  $rejected = $false
  try { Install-AIThemeStoreBaseTheme -ConfigPath $invalidPath -BackupPath $invalidBackupPath } catch { $rejected = $true }
  if (-not $rejected -or (Test-Path -LiteralPath $invalidBackupPath)) {
    throw 'Invalid UTF-8 input was not rejected before backup creation.'
  }
  $utf16Path = Join-Path $temporaryRoot 'utf16.toml'
  $utf16BackupPath = Join-Path $temporaryRoot 'utf16.before.toml'
  [System.IO.File]::WriteAllText($utf16Path, 'model = "gpt-5"', [System.Text.Encoding]::Unicode)
  $utf16Rejected = $false
  try { Install-AIThemeStoreBaseTheme -ConfigPath $utf16Path -BackupPath $utf16BackupPath } catch { $utf16Rejected = $true }
  if (-not $utf16Rejected -or (Test-Path -LiteralPath $utf16BackupPath)) {
    throw 'A UTF-16 config was silently transcoded instead of being rejected.'
  }
  $utf16NoBomPath = Join-Path $temporaryRoot 'utf16-no-bom.toml'
  $utf16NoBomBackupPath = Join-Path $temporaryRoot 'utf16-no-bom.before.toml'
  [System.IO.File]::WriteAllBytes($utf16NoBomPath, [System.Text.Encoding]::Unicode.GetBytes('model = "gpt-5"'))
  $utf16NoBomRejected = $false
  try { Install-AIThemeStoreBaseTheme -ConfigPath $utf16NoBomPath -BackupPath $utf16NoBomBackupPath } catch { $utf16NoBomRejected = $true }
  if (-not $utf16NoBomRejected -or (Test-Path -LiteralPath $utf16NoBomBackupPath)) {
    throw 'A BOM-less UTF-16 config was silently treated as UTF-8 instead of being rejected.'
  }
  $racePath = Join-Path $temporaryRoot 'race.toml'
  [System.IO.File]::WriteAllText($racePath, 'before', $utf8NoBom)
  $raceExpected = [System.IO.File]::ReadAllBytes($racePath)
  [System.IO.File]::WriteAllText($racePath, 'after', $utf8NoBom)
  $raceRejected = $false
  try { Assert-AIThemeStoreFileUnchanged -Path $racePath -ExpectedBytes $raceExpected } catch { $raceRejected = $true }
  if (-not $raceRejected) { throw 'Concurrent config modification was not detected.' }
  $conditionalWriteRejected = $false
  try {
    Write-AIThemeStoreUtf8FileAtomically -Path $racePath -Content 'replacement' -ExpectedBytes $raceExpected
  } catch {
    $conditionalWriteRejected = $true
  }
  if (-not $conditionalWriteRejected -or (Read-AIThemeStoreUtf8File -Path $racePath) -cne 'after') {
    throw 'Conditional atomic write replaced newer config content.'
  }

  if (-not (Test-AIThemeStoreWebSocketUrl -Value 'ws://127.0.0.1:9335/devtools/page/test' -Port 9335)) {
    throw 'PowerShell loopback WebSocket validation rejected a safe target.'
  }
  foreach ($unsafe in @(
    'ws://example.com:9335/devtools/page/test',
    'ws://127.0.0.1:9336/devtools/page/test',
    'wss://127.0.0.1:9335/devtools/page/test',
    'ws://user@127.0.0.1:9335/devtools/page/test',
    'ws://127.0.0.1:9335/unexpected/test',
    'ws://127.0.0.1:9335/devtools/page/test?query=1'
  )) {
    if (Test-AIThemeStoreWebSocketUrl -Value $unsafe -Port 9335) { throw "Accepted unsafe CDP target: $unsafe" }
  }
  $safePageTarget = [pscustomobject]@{
    id = 'page-123'
    type = 'page'
    url = 'app://codex/'
    webSocketDebuggerUrl = 'ws://127.0.0.1:9335/devtools/page/page-123'
  }
  if (-not (Test-AIThemeStoreCdpPageTarget -Target $safePageTarget -Port 9335)) {
    throw 'A valid same-ID CDP page target was rejected.'
  }
  foreach ($unsafePageTarget in @(
    [pscustomobject]@{ id = 'page-123'; type = 'page'; url = 'app://codex/'; webSocketDebuggerUrl = 'ws://127.0.0.1:9335/devtools/browser/page-123' },
    [pscustomobject]@{ id = 'other-page'; type = 'page'; url = 'app://codex/'; webSocketDebuggerUrl = 'ws://127.0.0.1:9335/devtools/page/page-123' },
    [pscustomobject]@{ id = 123; type = 'page'; url = 'app://codex/'; webSocketDebuggerUrl = 'ws://127.0.0.1:9335/devtools/page/123' },
    [pscustomobject]@{ id = 'page-123'; type = 'other'; url = 'app://codex/'; webSocketDebuggerUrl = 'ws://127.0.0.1:9335/devtools/page/page-123' }
  )) {
    if (Test-AIThemeStoreCdpPageTarget -Target $unsafePageTarget -Port 9335) {
      throw 'Accepted an inconsistent CDP page target.'
    }
  }
  $watchCommand = '"C:\Program Files\nodejs\node.exe" "C:\AI ThemeStore\injector.mjs" --watch --port 9335 --browser-id browser-123'
  if (-not (Test-AIThemeStoreCommandLineToken -CommandLine $watchCommand -Token 'C:\AI ThemeStore\injector.mjs') -or
    (Test-AIThemeStoreCommandLineToken -CommandLine $watchCommand -Token 'AI ThemeStore\injector.mjs')) {
    throw 'Injector command-line token validation is not boundary-safe.'
  }
  if (-not (Test-AIThemeStoreBrowserId -Value 'browser-123') -or
    (Test-AIThemeStoreBrowserId -Value 'browser 123')) {
    throw 'CDP browser ID validation is not boundary-safe.'
  }
  foreach ($themeId in @('a', 'pink-future-city', 'registered-theme-2026', ('z' * 64))) {
    if (-not (Test-AIThemeStoreThemeId -Value $themeId)) { throw "A valid theme ID was rejected: $themeId" }
  }
  foreach ($themeId in @('', 'Hello', 'a.b', '../test', 'abc\data', '--watch', 'a b', "a`n", ('a' * 65), 1)) {
    if (Test-AIThemeStoreThemeId -Value $themeId) { throw 'An invalid theme ID was accepted.' }
  }
  $quotedProfile = ConvertTo-AIThemeStoreProcessArgument -Value '--user-data-dir=C:\AI ThemeStore\Profile\'
  if ($quotedProfile -cne '"--user-data-dir=C:\AI ThemeStore\Profile\\"') {
    throw 'Process argument quoting did not protect spaces and a trailing backslash.'
  }

  $statePath = Join-Path $temporaryRoot 'state.json'
  $state = [pscustomobject]@{
    schemaVersion = 3
    platform = 'windows'
    port = 9335
    injectorPid = 1234
    injectorStartedAt = '2026-01-01T00:00:00.0000000Z'
    injectorPath = 'C:\AI ThemeStore\injector.mjs'
    nodePath = 'C:\Program Files\nodejs\node.exe'
    codexExe = 'C:\Program Files\WindowsApps\OpenAI.Codex\app\ChatGPT.exe'
    codexPackageRoot = 'C:\Program Files\WindowsApps\OpenAI.Codex'
    codexPackageFullName = 'OpenAI.Codex_1.2.3.4_x64__test'
    codexPackageFamilyName = 'OpenAI.Codex_test'
    browserId = 'browser-123'
    themeId = 'registered-theme-2026'
    verified = $true
  }
  Write-AIThemeStoreState -Path $statePath -State $state
  $loadedState = Read-AIThemeStoreState -Path $statePath
  if ($loadedState.schemaVersion -ne 3 -or $loadedState.port -ne 9335 -or
    $loadedState.browserId -cne 'browser-123') { throw 'State round-trip failed.' }
  $missingIdentityState = [pscustomobject]@{ schemaVersion = 3; platform = 'windows'; port = 9335 }
  Write-AIThemeStoreState -Path $statePath -State $missingIdentityState
  $missingIdentityRejected = $false
  try { $null = Read-AIThemeStoreState -Path $statePath } catch { $missingIdentityRejected = $true }
  if (-not $missingIdentityRejected) { throw 'Schema 3 accepted a state missing process and package identity.' }
  $legacyState = [pscustomobject]@{ schemaVersion = 2; platform = 'windows'; port = 9335; injectorPid = 1234 }
  Write-AIThemeStoreState -Path $statePath -State $legacyState
  if ((Read-AIThemeStoreState -Path $statePath).schemaVersion -ne 2) {
    throw 'A supported schema 2 state was rejected.'
  }

  $fakePackageRoot = Join-Path $temporaryRoot 'OpenAI.Codex_1.2.3.4_x64__test'
  $fakeExecutable = Join-Path $fakePackageRoot 'app\ChatGPT.exe'
  New-Item -ItemType Directory -Path (Split-Path -Parent $fakeExecutable) -Force | Out-Null
  [System.IO.File]::WriteAllBytes($fakeExecutable, [byte[]]@())
  $fakePackage = [pscustomobject]@{
    Name = 'OpenAI.Codex'
    InstallLocation = $fakePackageRoot
    PackageFullName = 'OpenAI.Codex_1.2.3.4_x64__test'
    PackageFamilyName = 'OpenAI.Codex_test'
    SignatureKind = 'Store'
    IsDevelopmentMode = $false
    Version = [version]'1.2.3.4'
  }
  $fakeInstall = ConvertTo-AIThemeStoreCodexInstall -Package $fakePackage
  if ($null -eq $fakeInstall -or $fakeInstall.PackageFullName -cne $fakePackage.PackageFullName -or
    -not (Test-AIThemeStorePathEqual -Left $fakeInstall.Executable -Right $fakeExecutable)) {
    throw 'Registered Appx package identity conversion failed.'
  }
  $otherExecutable = Join-Path $fakePackageRoot 'app\Codex.exe'
  Move-Item -LiteralPath $fakeExecutable -Destination $otherExecutable
  $other = ConvertTo-AIThemeStoreCodexInstall -Package $fakePackage
  if ($null -eq $other -or -not (Test-AIThemeStorePathEqual -Left $other.Executable -Right $otherExecutable)) {
    throw 'Codex executable identity conversion failed.'
  }
  [System.IO.File]::WriteAllBytes($fakeExecutable, [byte[]]@())
  if ($null -ne (ConvertTo-AIThemeStoreCodexInstall -Package $fakePackage)) {
    throw 'An ambiguous package executable was accepted.'
  }
  Remove-Item -LiteralPath $otherExecutable
  $fakePackage.SignatureKind = 'Developer'
  if ($null -ne (ConvertTo-AIThemeStoreCodexInstall -Package $fakePackage)) {
    throw 'A non-Store Appx package was accepted as official Codex.'
  }
  $fakePackage.SignatureKind = 'Store'
  # Exercise packaged activation in a child scope without launching a real executable.
  & {
    function Start-Process { param($FilePath, $ArgumentList, $ErrorAction) throw 'Direct launch denied.' }
    function Get-AIThemeStoreCodexInstall { return $fakeInstall }
    function Get-AppxPackageManifest {
      param($Package, $ErrorAction)
      if ($Package -cne $fakeInstall.PackageFullName) { throw 'Unexpected Store package.' }
      return [xml]'<Package><Applications><Application Id="Main" Executable="app\ChatGPT.exe"/></Applications></Package>'
    }
    $activated = @{}
    function Invoke-CommandInDesktopPackage {
      [CmdletBinding()]
      param($PackageFamilyName, $AppId, $Command, [Alias('Args')][string]$LaunchArguments)
      $activated.family = $PackageFamilyName
      $activated.app = $AppId
      $activated.command = $Command
      $activated.arguments = $LaunchArguments
    }
    $launchArgs = @('--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9335')
    Start-AIThemeStoreCodex -Codex $fakeInstall -Arguments $launchArgs
    if ($activated.family -cne $fakeInstall.PackageFamilyName -or $activated.app -cne 'Main' -or
      $activated.command -cne $fakeInstall.Executable -or $activated.arguments -cne ($launchArgs -join ' ')) {
      throw 'Store activation changed the package identity, executable, or loopback arguments.'
    }
    $activated.Clear()
    $changed = $fakeInstall.PSObject.Copy()
    $changed.PackageFullName = 'unexpected'
    $rejected = $false
    try { Start-AIThemeStoreCodex -Codex $changed } catch { $rejected = $true }
    if (-not $rejected -or $activated.Count) { throw 'A changed Store registration was allowed to launch.' }
  }
  $pathOnlyState = [pscustomobject]@{
    codexExe = $fakeExecutable
    codexPackageRoot = $fakePackageRoot
    codexVersion = '1.2.3.4'
  }
  if ($null -eq (Get-AIThemeStoreCodexStatePathCandidate -State $pathOnlyState)) {
    throw 'A structurally valid legacy Codex path was not recognized for read-only activity checks.'
  }
  if ($null -eq (Resolve-AIThemeStoreCodexInstallFromState -State $pathOnlyState `
    -RegisteredInstalls @($fakeInstall))) {
    throw 'A legacy state path was not revalidated against a registered Store package.'
  }
  $verifiedPackageState = [pscustomobject]@{
    codexExe = $fakeExecutable
    codexPackageRoot = $fakePackageRoot
    codexVersion = '1.2.3.4'
    codexPackageFullName = $fakePackage.PackageFullName
    codexPackageFamilyName = $fakePackage.PackageFamilyName
  }
  $resolvedInstall = Resolve-AIThemeStoreCodexInstallFromState -State $verifiedPackageState `
    -RegisteredInstalls @($fakeInstall)
  if ($null -eq $resolvedInstall -or -not $resolvedInstall.RegisteredPackageVerified) {
    throw 'State package identity did not resolve against the registered Appx package.'
  }
  $rollback = @{
    State = $loadedState
    SavedCodex = $resolvedInstall
    Codex = $fakeInstall
    Port = 9335
    BrowserId = 'browser-123'
    Theme = 'minimal-glass'
  }
  if ((Get-AIThemeStoreRollbackTheme @rollback) -cne 'registered-theme-2026') {
    throw 'A verified theme was not available for rollback on the same browser.'
  }
  foreach ($change in @(
    @{ BrowserId = 'other-browser' }, @{ Port = 9336 }, @{ SavedCodex = $null },
    @{ Theme = 'registered-theme-2026' }, @{ Codex = [pscustomobject]@{ Executable = 'other.exe' } }
  )) {
    $different = $rollback.Clone()
    foreach ($key in $change.Keys) { $different[$key] = $change[$key] }
    if ($null -ne (Get-AIThemeStoreRollbackTheme @different)) { throw 'Rollback accepted an unrelated session or same theme.' }
  }
  $loadedState.verified = $false
  if ($null -ne (Get-AIThemeStoreRollbackTheme @rollback)) { throw 'A pending theme was accepted as a rollback target.' }
  $verifiedPackageState.codexPackageFamilyName = 'OpenAI.Codex_wrong'
  if ($null -ne (Resolve-AIThemeStoreCodexInstallFromState -State $verifiedPackageState `
    -RegisteredInstalls @($fakeInstall))) {
    throw 'A mismatched Appx package family was accepted from state.'
  }
  Write-AIThemeStoreUtf8FileAtomically -Path $statePath -Content '[]'
  $badStateRejected = $false
  try { $null = Read-AIThemeStoreState -Path $statePath } catch { $badStateRejected = $true }
  if (-not $badStateRejected) { throw 'A non-object state file was accepted.' }
  $staleStatePath = Archive-AIThemeStoreStateFile -Path $statePath
  if ((Test-Path -LiteralPath $statePath) -or -not (Test-Path -LiteralPath $staleStatePath)) {
    throw 'Stale state was not preserved under an archive name.'
  }

  $node = Get-AIThemeStoreNodeRuntime
  & $node.Path (Join-Path $Root 'scripts\injector.mjs') --self-test *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Injector CDP self-test failed.' }
  foreach ($theme in @('pink-future-city', 'minimal-glass', 'cyber-neon')) {
    $result = Invoke-AIThemeStoreNode -NodePath $node.Path -Arguments @(
      (Join-Path $Root 'scripts\injector.mjs'), '--check-payload', '--theme', $theme
    )
    if ($result.ExitCode -ne 0 -or -not ($result.Output | ConvertFrom-Json).pass) {
      throw "Injector payload failed for $theme. $($result.ErrorOutput)"
    }
  }
  & $node.Path (Join-Path $PSScriptRoot 'renderer-inject.test.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'Renderer auxiliary-window regression test failed.' }

  Write-Host 'PASS: config transactions, restore scoping, state safety, argument quoting, and loopback CDP validation.'
} finally {
  Remove-Item -LiteralPath $temporaryRoot -Recurse -Force -ErrorAction SilentlyContinue
}
