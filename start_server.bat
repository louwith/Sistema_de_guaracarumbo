@echo off
setlocal

cd /d "%~dp0"

set "VENV_DIR=.venv"
set "VENV_PYTHON=%~dp0%VENV_DIR%\Scripts\python.exe"

if exist "%VENV_PYTHON%" (
    "%VENV_PYTHON%" -c "import sys" >nul 2>&1
    if errorlevel 1 (
        call :backup_invalid_venv
        if errorlevel 1 (
            echo ERROR: Could not move the invalid virtual environment.
            goto :error
        )
    )
)

if not exist "%VENV_PYTHON%" (
    echo Creating virtual environment...
    where python >nul 2>&1
    if not errorlevel 1 (
        python -m venv .venv
    ) else (
        where py >nul 2>&1
        if errorlevel 1 (
            echo ERROR: Python 3 was not found. Install Python and enable "Add Python to PATH".
            goto :error
        )
        py -3 -m venv .venv
    )
    if errorlevel 1 (
        echo ERROR: Could not create the virtual environment.
        goto :error
    )
)

"%VENV_PYTHON%" -c "import flask, flask_cors" >nul 2>&1
if errorlevel 1 (
    python -c "import flask, flask_cors" >nul 2>&1
    if not errorlevel 1 (
        echo Using the installed Python packages.
        set "VENV_PYTHON=python"
    ) else (
        echo Installing required packages...
        "%VENV_PYTHON%" -m pip install -r requirements.txt
        if errorlevel 1 (
            echo ERROR: Could not install the required packages.
            goto :error
        )
    )
)

echo Starting API + frontend server on port 8000...
"%VENV_PYTHON%" server.py
if errorlevel 1 (
    echo ERROR: The server stopped with an error. Check whether port 8000 is already in use.
    goto :error
)

endlocal
pause
exit /b 0

:error
echo.
pause
exit /b 1

:backup_invalid_venv
set "INVALID_VENV_DIR=.venv.invalid"
if exist "%INVALID_VENV_DIR%" (
    set "INVALID_VENV_DIR="
    for /L %%N in (1,1,9999) do if not defined INVALID_VENV_DIR if not exist ".venv.invalid.%%N" set "INVALID_VENV_DIR=.venv.invalid.%%N"
)
if not defined INVALID_VENV_DIR (
    echo ERROR: Could not find an available backup name for the invalid virtual environment.
    exit /b 1
)
echo Existing virtual environment is invalid and will be preserved as %INVALID_VENV_DIR%.
ren "%VENV_DIR%" "%INVALID_VENV_DIR%"
if errorlevel 1 exit /b 1
exit /b 0
