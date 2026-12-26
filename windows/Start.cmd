@echo off
setlocal DisableDelayedExpansion
title AI ThemeStore for Codex - Windows Beta
echo.
echo   AI ThemeStore    /    Windows Beta 1
echo.
echo   1    Pink Future City
echo   2    Minimal Glass
echo   3    Cyber Neon
echo   Q    Quit
echo.
echo   Experimental build. Save your work before allowing a restart.
echo   Theme mode opens a local Codex debugging port. Use Restore.cmd to close it.
echo.
if not exist "%~dp0runtime\node.exe" (
  echo Please extract the complete Windows Beta ZIP first.
  pause
  exit /b 1
)
"%SystemRoot%\System32\choice.exe" /C 123Q /N /M "  Choose a theme [1/2/3/Q] "
if errorlevel 4 exit /b 0
if errorlevel 3 (set "THEME=cyber-neon") else if errorlevel 2 (set "THEME=minimal-glass") else if errorlevel 1 (set "THEME=pink-future-city") else exit /b 0
echo.
echo   Applying %THEME% ...
set "NODE_OPTIONS="
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-ai-themestore.ps1" -PromptRestart -Theme "%THEME%"
if errorlevel 1 (
  echo.
  echo   Could not apply the theme. See README.txt for recovery steps.
  pause
  exit /b 1
)
exit /b 0
