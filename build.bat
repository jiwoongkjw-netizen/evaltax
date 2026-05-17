@echo off
chcp 65001 > nul
cd /d "%~dp0"
title evaltax - Build EXE

echo [1/3] Installing dependencies...
python -m pip install -r requirements.txt
python -m pip install pyinstaller
if errorlevel 1 (
  echo [ERROR] pip install failed
  pause
  exit /b 1
)

echo.
echo [2/3] Cleaning previous build...
if exist build rmdir /s /q build
if exist dist rmdir /s /q dist
if exist evaltax.spec del evaltax.spec

echo.
echo [3/3] Building EXE with PyInstaller (this takes 1~3 minutes)...
python -m PyInstaller --noconfirm --onefile --windowed ^
  --name evaltax ^
  --add-data "ui;ui" ^
  --collect-all uvicorn ^
  --collect-all fastapi ^
  --collect-all pystray ^
  --hidden-import win32crypt ^
  --hidden-import win32timezone ^
  --hidden-import httpx ^
  --hidden-import lib.updater ^
  --hidden-import lib.version ^
  main.py

if errorlevel 1 (
  echo [ERROR] PyInstaller failed
  pause
  exit /b 1
)

echo.
echo Done! Output: dist\evaltax.exe
echo Size:
for %%A in ("dist\evaltax.exe") do echo   %%~zA bytes
echo.
pause
