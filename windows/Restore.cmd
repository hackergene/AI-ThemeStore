@echo off
setlocal DisableDelayedExpansion
title AI ThemeStore for Codex - Restore
echo   Save your work before allowing Codex to restart.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\restore-ai-themestore.ps1" -PromptRestart
if errorlevel 1 (
  echo   If restore failed, fully quit Codex and reopen it from the Start menu.
  pause
  exit /b 1
)
exit /b 0
