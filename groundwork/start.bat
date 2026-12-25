@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe py -3 -m venv .venv || goto :fail
.venv\Scripts\python -m pip install -q -r requirements.txt || goto :fail
.venv\Scripts\python run.py
goto :eof
:fail
echo Setup failed. Install Python 3.10 or newer from python.org, then try again.
pause
