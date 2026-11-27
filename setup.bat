@echo off
setlocal EnableExtensions
title WANTASCO ELECTION SYSTEM - First-time Setup
color 0A
set "APP_DIR=%~dp0"
set "SETUP_CALLED_FROM_START=0"
if /i "%~1"=="--from-start" set "SETUP_CALLED_FROM_START=1"

echo.
echo  WANTASCO ELECTION SYSTEM - First-time setup
echo  =================================
echo.
cd /d "%APP_DIR%"
if errorlevel 1 goto :fail_root

echo Checking PowerShell execution policy...
where powershell.exe >nul 2>&1
if errorlevel 1 goto :powershell_not_found
powershell.exe -NoProfile -Command "$policy = Get-ExecutionPolicy; if ($policy -eq 'Restricted') { Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser -Force -ErrorAction Stop; if ((Get-ExecutionPolicy) -eq 'Restricted') { exit 1 } }"
if errorlevel 1 goto :fail_execution_policy

call :find_node
if errorlevel 1 (
    echo [INFO] Node.js 18 or later was not found. Installing Node.js LTS with winget...
    where winget >nul 2>&1
    if errorlevel 1 goto :no_winget

    winget install --id OpenJS.NodeJS.LTS --exact --accept-package-agreements --accept-source-agreements
    call :find_node
    if errorlevel 1 goto :node_install_failed
)

call :find_python
if errorlevel 1 (
    echo [INFO] Python 3.12 was not found. Installing it with winget...
    where winget >nul 2>&1
    if errorlevel 1 goto :no_winget_python

    winget install --id Python.Python.3.12 --exact --accept-package-agreements --accept-source-agreements
    call :find_python
    if errorlevel 1 goto :python_install_failed
)

echo [OK] Node.js:
node --version
echo [OK] npm:
npm --version
echo [OK] Python:
if "%PYTHON_MODE%"=="launcher" (py -3.12 --version) else ("%PYTHON_EXE%" --version)

echo.
echo [1/2] Installing server dependencies from package-lock.json...
pushd "%APP_DIR%server"
if errorlevel 1 goto :fail_server_dir
call npm ci --no-audit --no-fund
if errorlevel 1 (
    popd
    goto :fail_server_install
)
popd

echo.
echo [2/2] Installing client dependencies from package-lock.json...
pushd "%APP_DIR%client"
if errorlevel 1 goto :fail_client_dir
call npm ci --no-audit --no-fund
if errorlevel 1 (
    popd
    goto :fail_client_install
)
popd

echo.
echo Installing Python utilities from requirements.txt...
if "%PYTHON_MODE%"=="launcher" (
    py -3.12 -m pip install --disable-pip-version-check -r "%APP_DIR%requirements.txt"
) else (
    "%PYTHON_EXE%" -m pip install --disable-pip-version-check -r "%APP_DIR%requirements.txt"
)
if errorlevel 1 goto :fail_python_packages

echo.
echo Setup is complete. The required programs and files are ready.
if "%SETUP_CALLED_FROM_START%"=="1" (
    echo Returning to start.bat to finish opening the system...
    exit /b 0
)
echo.
choice /c YN /n /m "Would you like to start WANTASCO ELECTION SYSTEM now? [Y/N] "
if errorlevel 2 goto :setup_finished
call "%APP_DIR%start.bat"
exit /b %ERRORLEVEL%

:setup_finished
echo.
echo You can start the system later by double-clicking start.bat.
echo.
pause
exit /b 0

:find_python
set "PYTHON_MODE="
set "PYTHON_EXE="
where py >nul 2>&1
if not errorlevel 1 (
    py -3.12 --version >nul 2>&1
    if not errorlevel 1 (
        set "PYTHON_MODE=launcher"
        exit /b 0
    )
)
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" (
    set "PYTHON_EXE=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
    exit /b 0
)
if exist "%ProgramFiles%\Python312\python.exe" (
    set "PYTHON_EXE=%ProgramFiles%\Python312\python.exe"
    exit /b 0
)
exit /b 1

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

:no_winget
echo.
echo [ERROR] winget is unavailable, so Node.js could not be installed automatically.
echo Install the Node.js LTS release (version 18 or later) from https://nodejs.org,
echo reopen this window, and run setup.bat again.
goto :fail

:node_install_failed
echo.
echo [ERROR] Node.js installation did not become available in this window.
echo If winget completed the install, close this window and run setup.bat again.
echo Otherwise install Node.js LTS (version 18 or later) from https://nodejs.org.
goto :fail

:no_winget_python
echo.
echo [ERROR] winget is unavailable, so Python could not be installed automatically.
echo Install Python 3.12 from https://www.python.org/downloads/ and run setup.bat again.
goto :fail

:python_install_failed
echo.
echo [ERROR] Python installation did not become available in this window.
echo Close this window and run setup.bat again, or install Python 3.12 manually from
echo https://www.python.org/downloads/.
goto :fail

:fail_root
echo [ERROR] Could not access the project folder: "%APP_DIR%"
goto :fail

:powershell_not_found
echo [ERROR] Windows PowerShell was not found, so the execution policy could not be checked.
goto :fail

:fail_execution_policy
echo [ERROR] Could not set the current user's PowerShell policy to RemoteSigned.
echo A machine or organization policy may be overriding the user-level setting.
goto :fail

:fail_server_dir
echo [ERROR] The server folder is missing.
goto :fail

:fail_server_install
echo [ERROR] Server dependency installation failed. Check the network and retry setup.bat.
goto :fail

:fail_client_dir
echo [ERROR] The client folder is missing.
goto :fail

:fail_client_install
echo [ERROR] Client dependency installation failed. Check the network and retry setup.bat.
goto :fail

:fail_python_packages
echo [ERROR] Python package installation failed. Check the network and retry setup.bat.

:fail
echo.
pause
exit /b 1
