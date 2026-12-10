@echo off
setlocal enabledelayedexpansion
REM ============================================================================
REM  LifeLens AI — Local Full-Stack Launcher (Windows)
REM  Starts the FastAPI backend (SQLite local DB, bound to 0.0.0.0:8000) in a
REM  dedicated window and the Expo / React Native Metro bundler in this window.
REM
REM  Usage:
REM    start.bat            -> Start backend + interactive Expo Metro bundler
REM    start.bat --web      -> Start backend + Expo Web
REM    start.bat --android  -> Start backend + Expo Android
REM ============================================================================

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
set "BACKEND_DIR=%ROOT_DIR%\backend"
set "FRONTEND_DIR=%ROOT_DIR%\frontend"
set "VENV_DIR=%BACKEND_DIR%\.venv"

echo.
echo Starting LifeLens AI (Local Mode)...
echo.

REM ── 1. Check prerequisites ───────────────────────────────────────────────────
where python >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python is not installed or not in PATH. Please install Python 3.10+.
    pause
    exit /b 1
)

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not in PATH. Please install Node.js 18+.
    pause
    exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] npm is not installed or not in PATH.
    pause
    exit /b 1
)

REM ── 2. Backend setup (.venv + .env) ──────────────────────────────────────────
if not exist "%VENV_DIR%\Scripts\python.exe" (
    echo Creating Python virtual environment in backend\.venv...
    python -m venv "%VENV_DIR%"
    if errorlevel 1 (
        echo [ERROR] Failed to create Python virtual environment.
        pause
        exit /b 1
    )
    echo Installing backend Python dependencies...
    "%VENV_DIR%\Scripts\python.exe" -m pip install --upgrade pip
    "%VENV_DIR%\Scripts\pip.exe" install -r "%BACKEND_DIR%\requirements.txt"
    if errorlevel 1 (
        echo [ERROR] Failed to install backend dependencies.
        pause
        exit /b 1
    )
)

if not exist "%BACKEND_DIR%\.env" (
    echo Creating default local backend\.env (SQLite)...
    (
        echo DATABASE_URL=sqlite+aiosqlite:///./lifelens_local.db
        echo REDIS_URL=redis://localhost:6379/0
        echo SECRET_KEY=lifelens-dev-secret-key-32-bytes-minimum-length-for-hs256!
        echo ACCESS_TOKEN_EXPIRE_MINUTES=30
        echo ENVIRONMENT=development
        echo FRONTEND_URL=http://localhost:8081
    ) > "%BACKEND_DIR%\.env"
)

REM ── 3. Start Backend in a separate window (0.0.0.0:8000) ─────────────────────
netstat -ano | findstr ":8000 " | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 (
    echo Port 8000 is already in use -- assuming LifeLens backend is already running.
) else (
    echo Starting FastAPI backend on http://0.0.0.0:8000 in a new window...
    start "LifeLens Backend (Port 8000)" /D "%BACKEND_DIR%" "%VENV_DIR%\Scripts\uvicorn.exe" app.main:app --host 0.0.0.0 --port 8000 --reload
    echo Waiting for backend to initialize...
    timeout /t 3 /nobreak >nul
)

echo.
echo Backend endpoints:
echo   Local:    http://localhost:8000
echo   API Docs: http://localhost:8000/docs
echo   Note:     Any installed mobile app on the same Wi-Fi can connect using
echo             your PC's LAN IPv4 address on port 8000.
echo.

REM ── 4. Frontend setup & Expo Metro Bundler ───────────────────────────────────
if not exist "%FRONTEND_DIR%\node_modules" (
    echo Installing frontend dependencies ^(npm install^)...
    pushd "%FRONTEND_DIR%"
    call npm install
    if errorlevel 1 (
        popd
        echo [ERROR] npm install failed in frontend\.
        pause
        exit /b 1
    )
    popd
)

echo Starting Expo Metro bundler in frontend\...
echo Close the "LifeLens Backend (Port 8000)" window when you are done.
echo.

cd /d "%FRONTEND_DIR%"
call npx expo start %*

endlocal
