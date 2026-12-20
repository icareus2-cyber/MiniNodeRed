@echo off
title Deploy micrologiclink.com
rem Publishes the Cloudflare Worker in site\ (home page, how-to video, phone panel /pwa/).
rem Double-click it. The first time, wrangler opens the browser to log in to Cloudflare.
cd /d "%~dp0"
rem wrangler needs Node 22 or later: use the portable one first when it is there.
if exist "%USERPROFILE%\bin\node22\node.exe" set "PATH=%USERPROFILE%\bin\node22;%PATH%"
where node >nul 2>nul || (
  echo Node.js was not found. Install Node 22 or later, then run this again.
  pause
  exit /b 1
)

echo [1/2] Copying the phone panel into site\assets\pwa ...
node site\copy-panel.js || goto failed

echo.
echo [2/2] Deploying to Cloudflare ...
cd site
call npx --yes wrangler@4.40.0 deploy || goto failed

echo.
echo Done: https://micrologiclink.com
pause
exit /b 0

:failed
echo.
echo Deploy FAILED: read the messages above.
pause
exit /b 1
