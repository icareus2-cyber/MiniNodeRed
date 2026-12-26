@echo off
title MiniNodeRed server
cd /d "%~dp0"
rem Microflow needs Node 22 or later: use the portable one first when it is there.
if exist "%USERPROFILE%\bin\node22\node.exe" set "PATH=%USERPROFILE%\bin\node22;%PATH%"
if "%PORT%"=="" set PORT=3500
rem stop-mininodered.bat leaves this file, so a stop on purpose is not restarted.
set "STOPFLAG=%TEMP%\mininodered-%PORT%.stop"
if exist "%STOPFLAG%" del "%STOPFLAG%"
netstat -ano | findstr /c:":%PORT% " | findstr LISTENING >nul && (
  echo Port %PORT% is in use already: MiniNodeRed is running, or another program uses the port.
  timeout /t 15
  exit /b
)
rem Publish the server at https://micrologiclink.com through the Cloudflare tunnel.
set CLOUDFLARED=%USERPROFILE%\bin\cloudflared.exe
set TUNNEL_CONFIG=%USERPROFILE%\.cloudflared\microflow.yml
rem (Not twice: the tunnel goes on running when the server window is closed.)
set TUNNEL_ON=0
powershell -NoProfile -Command "if (Get-CimInstance Win32_Process -Filter \"Name='cloudflared.exe'\" | Where-Object CommandLine -match 'microflow\.yml') { exit 1 }" || set TUNNEL_ON=1
if "%TUNNEL_ON%"=="1" echo The tunnel to https://micrologiclink.com is running already.
if "%TUNNEL_ON%"=="0" if exist "%CLOUDFLARED%" if exist "%TUNNEL_CONFIG%" (
  echo Starting tunnel to https://micrologiclink.com ...
  start "MiniNodeRed tunnel" /min "%CLOUDFLARED%" tunnel --config "%TUNNEL_CONFIG%" run microflow2
)
set RESTARTS=0
:run
echo Starting MiniNodeRed on http://127.0.0.1:%PORT% ...
call npm start
echo.
if exist "%STOPFLAG%" (
  del "%STOPFLAG%"
  echo Server stopped.
  timeout /t 10
  exit /b
)
rem Stopped without stop-mininodered.bat: a crash. Start again after 5 seconds,
rem unless another program has taken the port meanwhile.
set /a RESTARTS+=1
echo %date% %time%: the server stopped unexpectedly. Restart %RESTARTS% in 5 seconds (close this window to stop it).
timeout /t 5 /nobreak >nul
netstat -ano | findstr /c:":%PORT% " | findstr LISTENING >nul && (
  echo Port %PORT% is in use by another program now: not restarted.
  pause
  exit /b
)
goto run
