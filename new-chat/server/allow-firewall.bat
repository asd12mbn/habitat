@echo off
REM ============================================================
REM  Allow Node.js through Windows Firewall  (firewall rule helper)
REM
REM  WHY THIS SCRIPT EXISTS
REM    Windows Firewall grants access per (program path + network
REM    profile). Existing rules only cover
REM      C:\Program Files\nodejs\node.exe
REM    but this project's server runs under the MANAGED node at
REM      %USERPROFILE%\.workbuddy-ai\binaries\node\...\node.exe
REM    Those are different programs, so a rule for one does not
REM    cover the other. Old rules also only tick "Public"; if your
REM    network is classified as "Private" they will not apply.
REM
REM  NOTE: as of the last check on this machine, rules for BOTH
REM    node binaries already exist and already cover the active
REM    profile -- so you probably do NOT need to run this at all.
REM    Run "node check-firewall.js" first to see the current state.
REM
REM  USAGE: right-click this file -> "Run as administrator"
REM
REM  (Deliberately ASCII-only: cmd.exe reads .bat as ANSI/GBK on
REM   Chinese Windows, so non-ASCII text here would be garbled.)
REM ============================================================

setlocal
title Allow Node.js through Firewall

net session >nul 2>&1
if errorlevel 1 (
  echo.
  echo   [ERROR] Administrator privileges required.
  echo   Right-click this file and choose "Run as administrator".
  echo.
  pause
  exit /b 1
)

echo.
echo ============================================================
echo   Adding inbound firewall rules for Node.js
echo ============================================================
echo.

set "MANAGED=%USERPROFILE%\.workbuddy-ai\binaries\node\versions\22.22.2-2\node.exe"
set "SYSTEM=C:\Program Files\nodejs\node.exe"

call :allow "%MANAGED%" "Habitat Relay Managed Node"
if exist "%SYSTEM%" call :allow "%SYSTEM%" "Habitat Relay System Node"

echo.
echo ------------------------------------------------------------
echo   Active inbound rules mentioning node / Habitat:
echo ------------------------------------------------------------
netsh advfirewall firewall show rule name=all dir=in verbose | findstr /I /C:"Rule Name" /C:"Program" /C:"Profiles" /C:"Action" /C:"Rules" | findstr /I /C:"node" /C:"Habitat" /C:"Profiles" /C:"Action"

echo.
echo ------------------------------------------------------------
echo   Done. If the LAN still cannot reach the server:
echo     1. Start the server with HOST=0.0.0.0
echo     2. Use the SAME address on both devices (use the IP,
echo        never localhost on one of them)
echo     3. Check both devices are on the same subnet (ping)
echo     4. Campus / corporate WiFi often enables client
echo        isolation, which blocks device-to-device traffic
echo ------------------------------------------------------------
echo.
pause
exit /b 0

:allow
set "PROG=%~1"
set "NAME=%~2"

if not exist "%PROG%" (
  echo   [SKIP] not found: %PROG%
  exit /b 0
)

REM Delete same-named rules first so re-running stays idempotent
netsh advfirewall firewall delete rule name="%NAME% TCP" >nul 2>&1
netsh advfirewall firewall delete rule name="%NAME% UDP" >nul 2>&1

netsh advfirewall firewall add rule name="%NAME% TCP" dir=in action=allow program="%PROG%" protocol=TCP profile=any enable=yes >nul
if errorlevel 1 (echo   [FAIL] %NAME% TCP) else (echo   [ OK ] %NAME% TCP)

netsh advfirewall firewall add rule name="%NAME% UDP" dir=in action=allow program="%PROG%" protocol=UDP profile=any enable=yes >nul
if errorlevel 1 (echo   [FAIL] %NAME% UDP) else (echo   [ OK ] %NAME% UDP)
exit /b 0
