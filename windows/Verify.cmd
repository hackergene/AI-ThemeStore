@echo off
setlocal DisableDelayedExpansion
title AI ThemeStore for Codex - Check current session
set "NODE_OPTIONS="
if not exist "%~dp0runtime\node.exe" (
  echo Please extract the complete Windows Beta ZIP first.
  pause
  exit /b 1
)
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\verify-ai-themestore.ps1"
set "RESULT=%ERRORLEVEL%"
echo.
if "%RESULT%"=="0" (echo   Theme detected.) else (echo   Could not verify the active theme.)
pause
exit /b %RESULT%
