@echo off
setlocal
title Mixcast
cd /d "%~dp0" || goto failed

where.exe node.exe >nul 2>&1
if errorlevel 1 (
    echo Please install Node.js LTS and reopen Mixcast.
    goto failed
)

if not exist "node_modules\" (
    call npm.cmd ci
    if errorlevel 1 goto failed
)
if not exist "dist\index.html" (
    call npm.cmd run build
    if errorlevel 1 goto failed
)

node.exe server\index.js --local --open
if errorlevel 1 goto failed
exit /b 0

:failed
pause
exit /b 1
