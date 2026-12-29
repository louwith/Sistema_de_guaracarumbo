@echo off
setlocal

cd /d "%~dp0"

if not exist backups (
    mkdir backups
)

set "VENV_PYTHON=%~dp0.venv\Scripts\python.exe"

if not exist "%VENV_PYTHON%" (
    echo Creando entorno virtual...
    where py >nul 2>&1
    if errorlevel 1 (
        echo ERROR: Python 3 no fue encontrado.
        goto :error
    )
    py -3 -m venv .venv
)

"%VENV_PYTHON%" -c "import flask, flask_cors, pymysql" >nul 2>&1
if errorlevel 1 (
    echo Instalando dependencias...
    "%VENV_PYTHON%" -m pip install -r requirements.txt
    if errorlevel 1 goto :error
)

if "%MYSQL_HOST%"=="" set "MYSQL_HOST=localhost"
if "%MYSQL_PORT%"=="" set "MYSQL_PORT=3306"
if "%MYSQL_DATABASE%"=="" set "MYSQL_DATABASE=guaracarumbo_Db"

if "%MYSQL_USER%"=="" set /p "MYSQL_USER=Usuario MySQL: "
if "%MYSQL_PASSWORD%"=="" set /p "MYSQL_PASSWORD=Contraseña MySQL: "

"%VENV_PYTHON%" -c "from pathlib import Path; import os; keys=('MYSQL_HOST','MYSQL_PORT','MYSQL_USER','MYSQL_PASSWORD','MYSQL_DATABASE'); Path('.env').write_text('\n'.join(k+'='+os.environ.get(k,'') for k in keys)+'\n', encoding='utf-8')"

if "%1"=="--validate" (
    "%VENV_PYTHON%" server.py --validate-json
    if errorlevel 1 goto :error
    endlocal
    exit /b 0
)

if "%1"=="--migrate" (
    echo Ejecutando copia de seguridad y migracion...
    "%VENV_PYTHON%" server.py --migrate-json
    if errorlevel 1 goto :error
    endlocal
    exit /b 0
)

if "%PORT%"=="" set "PORT=8000"
echo Iniciando API + frontend en puerto %PORT%...
"%VENV_PYTHON%" server.py
if errorlevel 1 goto :error

endlocal
exit /b 0

:error
echo.
echo ERROR: revise la configuracion de MySQL y los registros del servidor.
pause
exit /b 1
