@echo off
setlocal EnableExtensions DisableDelayedExpansion

rem Electron treats ELECTRON_RUN_AS_NODE=1 as a plain Node process instead of the GUI.
set "ELECTRON_RUN_AS_NODE="

rem OFMP launcher: finds OFMP.exe or the development Electron and starts it.
set "LAUNCHER_DIR=%~dp0"
set "TARGET="
set "APP_DIR="
set "PROJECT_ROOT="
set "DEPTH=0"

if defined OFMP_EXE (
  set "OFMP_EXE=%OFMP_EXE:"=%"
  if not exist "%OFMP_EXE%" (
    echo OFMP_EXE does not point to an existing file: %OFMP_EXE%
    set "CODE=2"
    goto :fail
  )
  for %%I in ("%OFMP_EXE%") do set "TARGET=%%~fI"
  goto :launch
)

for %%I in ("%LAUNCHER_DIR%.") do set "SEARCH_DIR=%%~fI"
:find
call :try_dir "%SEARCH_DIR%"
if defined TARGET goto :launch
for %%P in ("%SEARCH_DIR%\..") do set "PARENT=%%~fP"
if /I "%PARENT%"=="%SEARCH_DIR%" goto :search_done
set "SEARCH_DIR=%PARENT%"
set /a DEPTH+=1
if %DEPTH% GEQ 8 goto :search_done
goto :find

:try_dir
set "ROOT=%~1"
if exist "%ROOT%\OFMP.exe" (
  set "TARGET=%ROOT%\OFMP.exe"
  exit /b
)
if exist "%ROOT%\release\native\OFMP-win32-x64\OFMP.exe" (
  set "TARGET=%ROOT%\release\native\OFMP-win32-x64\OFMP.exe"
  exit /b
)
if exist "%ROOT%\OFMP-win32-x64\OFMP.exe" (
  set "TARGET=%ROOT%\OFMP-win32-x64\OFMP.exe"
  exit /b
)
if exist "%ROOT%\electron\main.cjs" if exist "%ROOT%\node_modules\electron\dist\electron.exe" (
  set "TARGET=%ROOT%\node_modules\electron\dist\electron.exe"
  set "APP_DIR=%ROOT%"
  exit /b
)
if defined PROJECT_ROOT exit /b
if not exist "%ROOT%\package.json" exit /b
if not exist "%ROOT%\electron\main.cjs" exit /b
findstr /C:"electron/main.cjs" "%ROOT%\package.json" >nul 2>&1
if not errorlevel 1 set "PROJECT_ROOT=%ROOT%"
exit /b

:search_done
if defined PROJECT_ROOT goto :bootstrap
echo OFMP was not found.
echo.
echo Tried beside this launcher, release\native\OFMP-win32-x64\OFMP.exe,
echo OFMP-win32-x64\OFMP.exe, and the development Electron under
echo node_modules\electron\dist\electron.exe.
echo.
echo Run build-and-package.cmd in the project root to build OFMP.exe,
echo or run npm install and npm start in the project root,
echo or set OFMP_EXE to the full path of OFMP.exe.
set "CODE=2"
goto :fail

:bootstrap
echo Dependencies are not installed yet: %PROJECT_ROOT%
echo Installing them with npm. This may take a few minutes...
where npm >nul 2>&1
if errorlevel 1 goto :npm_missing
pushd "%PROJECT_ROOT%"
call npm install --no-audit --no-fund
if errorlevel 1 goto :install_failed
popd
if not exist "%PROJECT_ROOT%\node_modules\electron\dist\electron.exe" goto :electron_missing
set "TARGET=%PROJECT_ROOT%\node_modules\electron\dist\electron.exe"
set "APP_DIR=%PROJECT_ROOT%"
goto :launch

:npm_missing
echo npm was not found. Install Node.js, then run npm install in:
echo   %PROJECT_ROOT%
set "CODE=4"
goto :fail

:install_failed
popd
echo npm install failed. Run npm install manually in:
echo   %PROJECT_ROOT%
set "CODE=4"
goto :fail

:electron_missing
echo npm install finished, but Electron was not installed. Run npm install manually in:
echo   %PROJECT_ROOT%
set "CODE=4"
goto :fail

:launch
if not defined OFMP_PLUGIN_ROOT if defined APP_DIR set "OFMP_PLUGIN_ROOT=%APP_DIR%"
if not defined OFMP_PLUGIN_ROOT for %%I in ("%TARGET%") do set "OFMP_PLUGIN_ROOT=%%~dpI"
if defined OFMP_PLUGIN_ROOT if "%OFMP_PLUGIN_ROOT:~-1%"=="\" set "OFMP_PLUGIN_ROOT=%OFMP_PLUGIN_ROOT:~0,-1%"
if defined OFMP_LAUNCHER_STAGE_ALWAYS goto :stage_target
call :is_low "%TARGET%"
if errorlevel 1 goto :launch_now
:stage_target
call :stage_target_impl
if errorlevel 1 goto :stage_failed
:launch_now
if defined APP_DIR goto :launch_dev
start "" "%TARGET%" %*
if errorlevel 1 goto :start_failed
endlocal & exit /b 0

:launch_dev
start "" "%TARGET%" "%APP_DIR%" %*
if errorlevel 1 goto :start_failed
endlocal & exit /b 0

:is_low
icacls "%~1" 2>nul | findstr /I /C:"Low Mandatory Level" >nul 2>&1
if not errorlevel 1 exit /b 0
for %%I in ("%~1") do set "CHECK_DIR=%%~dpI"
icacls "%CHECK_DIR%." 2>nul | findstr /I /C:"Low Mandatory Level" >nul 2>&1
if not errorlevel 1 exit /b 0
exit /b 1

:stage_target_impl
if defined OFMP_LAUNCHER_STAGE_ROOT goto :stage_root_override
if not defined LOCALAPPDATA exit /b 1
set "STAGE_ROOT=%LOCALAPPDATA%\OFMP\Launcher"
goto :stage_root_ready
:stage_root_override
set "STAGE_ROOT=%OFMP_LAUNCHER_STAGE_ROOT%"
:stage_root_ready
if exist "%STAGE_ROOT%" goto :stage_root_exists
mkdir "%STAGE_ROOT%" >nul 2>&1
if not exist "%STAGE_ROOT%" exit /b 1
:stage_root_exists
set "SRC_TARGET=%TARGET%"
for %%I in ("%SRC_TARGET%") do set "SRC_DIR=%%~dpI"
for %%I in ("%SRC_TARGET%") do set "SRC_NAME=%%~nxI"
for %%I in ("%SRC_TARGET%") do set "SRC_SIZE=%%~zI"
for %%I in ("%SRC_TARGET%") do set "SRC_TIME=%%~tI"
set "ELECTRON_VERSION="
if not defined APP_DIR goto :stage_packaged_layout
if exist "%SRC_DIR%version" for /f "usebackq tokens=1" %%V in ("%SRC_DIR%version") do set "ELECTRON_VERSION=%%V"
if defined ELECTRON_VERSION goto :stage_dev_version_layout
set "STAGE_DIR=%STAGE_ROOT%\electron"
goto :stage_layout_done
:stage_dev_version_layout
set "STAGE_DIR=%STAGE_ROOT%\electron-%ELECTRON_VERSION%"
goto :stage_layout_done
:stage_packaged_layout
set "STAGE_DIR=%STAGE_ROOT%\app"
:stage_layout_done
set "SIG=size=%SRC_SIZE%;time=%SRC_TIME%"
if defined ELECTRON_VERSION set "SIG=%SIG%;ver=%ELECTRON_VERSION%"
set "ASAR_SIZE="
set "ASAR_TIME="
if exist "%SRC_DIR%resources\app.asar" for %%R in ("%SRC_DIR%resources\app.asar") do set "ASAR_SIZE=%%~zR"
if exist "%SRC_DIR%resources\app.asar" for %%R in ("%SRC_DIR%resources\app.asar") do set "ASAR_TIME=%%~tR"
if defined ASAR_SIZE set "SIG=%SIG%;asar=%ASAR_SIZE%/%ASAR_TIME%"
set "STAGE_EXE=%STAGE_DIR%\%SRC_NAME%"
set "STAGE_MARKER=%STAGE_DIR%.marker"
set "STAGED_SIG="
if exist "%STAGE_EXE%" if exist "%STAGE_MARKER%" set /p "STAGED_SIG="<"%STAGE_MARKER%"
if not defined STAGED_SIG goto :stage_copy
if not "%STAGED_SIG%"=="%SIG%" goto :stage_copy
goto :stage_use
:stage_copy
echo Preparing a launchable copy of OFMP in "%STAGE_ROOT%"...
echo This is needed only once per version and can take a moment.
if exist "%STAGE_MARKER%" del /F /Q "%STAGE_MARKER%" >nul 2>&1
if exist "%STAGE_DIR%" rmdir /S /Q "%STAGE_DIR%" >nul 2>&1
if exist "%STAGE_DIR%" exit /b 1
mkdir "%STAGE_DIR%" >nul 2>&1
if not exist "%STAGE_DIR%" exit /b 1
xcopy "%SRC_DIR%*" "%STAGE_DIR%\" /E /H /I /Y /Q >nul 2>&1
if errorlevel 1 exit /b 1
if not exist "%STAGE_EXE%" exit /b 1
> "%STAGE_MARKER%" echo(%SIG%
if not exist "%STAGE_MARKER%" exit /b 1
:stage_use
set "TARGET=%STAGE_EXE%"
exit /b 0

:start_failed
echo Could not start: %TARGET%
set "CODE=3"
goto :fail

:stage_failed
echo Could not prepare a launchable copy of OFMP in:
echo   %STAGE_ROOT%
echo Run the launcher from a normal desktop session, or set
echo OFMP_LAUNCHER_STAGE_ROOT to a writable local folder.
set "CODE=5"
goto :fail

:fail
echo.
echo OFMP launcher failed with exit code %CODE%.
if defined OFMP_LAUNCHER_NO_PAUSE goto :no_pause
echo %cmdcmdline% | find /I "%~0" >nul 2>&1
if not errorlevel 1 pause
:no_pause
endlocal & exit /b %CODE%
