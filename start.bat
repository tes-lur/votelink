@echo off
setlocal EnableExtensions
title WANTASCO ELECTION SYSTEM
color 0A
set "APP_DIR=%~dp0"
set "IP=Unavailable"

echo.
echo  WANTASCO ELECTION SYSTEM - Build and launch
echo  ===============================
echo.
cd /d "%APP_DIR%"
if errorlevel 1 goto :fail_root

call :find_node
if errorlevel 1 (
    echo [INFO] Node.js 18 or later is required. Running first-time setup...
    call "%APP_DIR%setup.bat" --from-start
    if errorlevel 1 goto :fail_setup
    call :find_node
    if errorlevel 1 goto :node_not_found
)

if not exist "%APP_DIR%server\node_modules" goto :setup_dependencies
if not exist "%APP_DIR%client\node_modules" goto :setup_dependencies
goto :build_client

:setup_dependencies
echo [INFO] Dependencies are missing. Running first-time setup...
call "%APP_DIR%setup.bat" --from-start
if errorlevel 1 goto :fail_setup
call :find_node
if errorlevel 1 goto :node_not_found

:build_client
echo.
echo Building the client for production...
pushd "%APP_DIR%client"
if errorlevel 1 goto :fail_client_dir
call npm run build
if errorlevel 1 (
    popd
    goto :fail_build
)
popd

if not exist "%APP_DIR%client\dist\index.html" goto :missing_build

for /f "tokens=2 delims=:" %%A in ('ipconfig ^| findstr /c:"IPv4"') do (
    set "IP=%%A"
    goto :ip_found
)
:ip_found
set "IP=%IP: =%"

echo.
echo WANTASCO ELECTION SYSTEM is starting. Keep this window open while it is in use.
echo   This PC: http://localhost:3000
echo   Network: http://%IP%:3000
echo.
echo Share the network address only with devices on your trusted local network.
echo Press Ctrl+C in this window to stop the server.
echo.
start "" /min powershell.exe -NoProfile -WindowStyle Hidden -Command "$url='http://localhost:3000'; $deadline=(Get-Date).AddSeconds(30); do { try { $response=Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 1; if ($response.StatusCode -eq 200) { Start-Process $url; exit 0 } } catch {}; Start-Sleep -Milliseconds 500 } while ((Get-Date) -lt $deadline)"
pushd "%APP_DIR%server"
if errorlevel 1 goto :fail_server_dir
call node index.js
set "SERVER_EXIT=%ERRORLEVEL%"
popd
if not "%SERVER_EXIT%"=="0" goto :server_stopped_error
exit /b 0

:find_node
where node >nul 2>&1
if not errorlevel 1 (
    node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 18 ? 0 : 1)" >nul 2>&1
    if not errorlevel 1 exit /b 0
)
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "PATH=%ProgramFiles(x86)%\nodejs;%PATH%"
if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"
where node >nul 2>&1
if errorlevel 1 exit /b 1
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 18 ? 0 : 1)" >nul 2>&1
if errorlevel 1 exit /b 1
exit /b 0

:fail_root
echo [ERROR] Could not access the project folder: "%APP_DIR%"
goto :fail

:fail_setup
echo [ERROR] Setup failed. Resolve the message above, then run start.bat again.
goto :fail

:node_not_found
echo [ERROR] Node.js is not available. Close and reopen the terminal, then run start.bat again.
goto :fail

:fail_client_dir
echo [ERROR] The client folder is missing.
goto :fail

:fail_build
echo [ERROR] The client build failed. The server was not started.
goto :fail

:missing_build
echo [ERROR] The client build did not create client\dist\index.html.
goto :fail

:fail_server_dir
echo [ERROR] The server folder is missing.
goto :fail

:server_stopped_error
echo [ERROR] WANTASCO ELECTION SYSTEM server exited with code %SERVER_EXIT%.
goto :fail

:fail
echo.
pause
exit /b 1
