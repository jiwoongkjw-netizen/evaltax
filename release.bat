@echo off
chcp 65001 > nul
cd /d "%~dp0"
title evaltax - Release New Version

REM 새 버전 빌드 + GitHub Releases 업로드
REM 사전: gh CLI 설치 + gh auth login

if "%~1"=="" (
  echo Usage: release.bat ^<version^>
  echo Example: release.bat 0.3.0
  exit /b 1
)
set VERSION=%~1

echo [1/4] lib\version.py 갱신...
powershell -NoProfile -Command "(Get-Content lib\version.py) -replace 'APP_VERSION = \".*\"', 'APP_VERSION = \"%VERSION%\"' | Set-Content -Encoding UTF8 lib\version.py"

echo [2/4] PyInstaller 빌드...
call build.bat
if errorlevel 1 (
  echo [ERROR] build 실패
  exit /b 1
)

echo [3/4] EXE 이름 변경 (evaltax-%VERSION%.exe)...
copy /y "dist\evaltax.exe" "dist\evaltax-%VERSION%.exe"

echo [4/4] GitHub Release 생성 + EXE 업로드...
where gh > nul 2>&1
if errorlevel 1 (
  echo [WARN] gh CLI 없음. 수동 업로드 필요:
  echo   https://github.com/jiwoongkjw-netizen/evaltax/releases/new
  echo   tag: v%VERSION%
  echo   asset: dist\evaltax-%VERSION%.exe
  pause
  exit /b 0
)

gh release create v%VERSION% "dist\evaltax-%VERSION%.exe" --title "v%VERSION%" --notes "버전 %VERSION% 자동 빌드"
if errorlevel 1 (
  echo [ERROR] gh release 실패
  exit /b 1
)

echo.
echo 완료! 모든 evaltax PC가 다음 시작 시 자동으로 v%VERSION% 다운로드 + 적용.
pause
