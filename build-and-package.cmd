@echo off
cd /d "%~dp0"
node scripts\build\build-native-package.mjs
if errorlevel 1 (
  echo Build failed. See the message above.
  pause
  exit /b 1
)
echo Output: release\native\OFMP-win32-x64\OFMP.exe
pause
