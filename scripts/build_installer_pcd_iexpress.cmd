@echo off
cd /d "%~dp0\.."
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\build_iexpress_installer.ps1" -Profile pcd
