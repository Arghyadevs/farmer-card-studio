@echo off
setlocal
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
    py -3 -m venv .venv || goto failure
)
.venv\Scripts\python.exe -c "import fitz, PIL, reportlab" >nul 2>&1
if errorlevel 1 (
    .venv\Scripts\python.exe -m pip install -r requirements.txt || goto failure
)
.venv\Scripts\python.exe app.py %*
if errorlevel 1 goto failure
exit /b 0
:failure
echo Check that Python 3.10 or later is installed and follow the README.
pause
exit /b 1
