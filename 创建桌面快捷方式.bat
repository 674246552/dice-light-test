@echo off
rem Create the "dice manager" shortcut on the desktop and in this folder
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\make_shortcut.ps1"
pause
