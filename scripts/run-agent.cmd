@echo off
rem Runs the phonebox-safe agent and restarts it if it exits.
rem   - exit code 75 = the Settings page asked for a restart to apply new settings: back up in about 1 s
rem   - anything else (a crash): back up after 10 s
rem Started hidden by run-agent.vbs. Logs to %USERPROFILE%\.phonebox-safe\agent.log
setlocal
set "ROOT=%~dp0.."
set "LOG=%USERPROFILE%\.phonebox-safe\agent.log"
if defined PHONEBOX_LOG set "LOG=%PHONEBOX_LOG%"
for %%D in ("%LOG%") do if not exist "%%~dpD" mkdir "%%~dpD"

rem tells the agent that something will restart it, so the Settings page can offer "Save and restart"
set "PHONEBOX_SUPERVISED=1"

rem keep the log small: roll it over at 1 MB
if exist "%LOG%" for %%F in ("%LOG%") do if %%~zF GTR 1048576 move /y "%LOG%" "%LOG%.old" >nul

set "NODE=node"
if exist "%ROOT%\node\node.exe" set "NODE=%ROOT%\node\node.exe"

cd /d "%ROOT%\agent" || exit /b 1

:loop
echo [%date% %time%] starting agent>> "%LOG%"
"%NODE%" src/main.ts >> "%LOG%" 2>&1
set "CODE=%errorlevel%"
if "%CODE%"=="75" (
  echo [%date% %time%] restarting to apply new settings>> "%LOG%"
  ping -n 2 127.0.0.1 >nul
  goto loop
)
echo [%date% %time%] agent exited with code %CODE%; restarting in 10 s>> "%LOG%"
rem "timeout" fails without a console, so use ping as the delay
ping -n 11 127.0.0.1 >nul
goto loop
