@echo off
title Stop MiniNodeRed
rem Stops the MiniNodeRed server: the node.exe listening on its port (3500, or PORT
rem if set). Other programs on that port are left alone.
setlocal enabledelayedexpansion
if "%PORT%"=="" set PORT=3500
rem Tells start-mininodered.bat that this stop is on purpose: it does not restart.
echo stop> "%TEMP%\mininodered-%PORT%.stop"
set FOUND=0
for /f "tokens=5" %%p in ('netstat -ano ^| findstr /c:":%PORT% " ^| findstr LISTENING') do (
  set PID=%%p
  set NAME=
  for /f "tokens=1 delims=," %%n in ('tasklist /fi "PID eq %%p" /fo csv /nh') do set NAME=%%~n
  if /i "!NAME!"=="node.exe" (
    taskkill /pid %%p /f >nul 2>nul && (
      echo Stopped MiniNodeRed ^(process %%p^) on port %PORT%.
      set FOUND=1
    )
  ) else if not "!NAME!"=="" (
    echo Port %PORT% is used by !NAME! ^(process %%p^), not MiniNodeRed: left running.
    set FOUND=1
  )
)
if "%FOUND%"=="0" (
  echo MiniNodeRed is not running on port %PORT%.
  del "%TEMP%\mininodered-%PORT%.stop" 2>nul
)
echo.
pause
