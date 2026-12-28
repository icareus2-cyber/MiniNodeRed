@echo off
title Push to GitHub
rem Sends the commits on this PC to GitHub. Double-click it.
cd /d "%~dp0"
git push
if errorlevel 1 (echo. & echo Push FAILED: read the message above.) else (echo. & echo Done.)
pause
