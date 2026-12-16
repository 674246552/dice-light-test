@echo off
rem Double-click: start the Dice Light Spec Library (server.py) and open it as an app window.
rem Keep this file pure ASCII: cmd misreads multi-byte text in .bat files. Messages are printed by server.py.
title Dice Light Spec Library
chcp 65001 >nul
set PYTHONIOENCODING=utf-8
cd /d "%~dp0"
where py >nul 2>nul
if not errorlevel 1 (
  py -3 server.py --open
  goto done
)
if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" (
  "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" server.py --open
  goto done
)
python server.py --open
:done
if errorlevel 1 (
  echo.
  echo Could not start. Python 3 is required: https://www.python.org
  pause
)
