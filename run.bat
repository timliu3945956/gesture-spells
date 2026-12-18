@echo off
rem Double-click to start Gesture Spells and open it in your browser.
cd /d "%~dp0"
where python >nul 2>nul
if %errorlevel%==0 (
    python run.py %*
) else (
    py run.py %*
)
if errorlevel 1 pause
