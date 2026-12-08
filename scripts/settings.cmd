@echo off
rem Opens the Phone Deck Settings page in your browser, signed in. Run from this PC only.
rem Starts Phone Deck first if it isn't running. If something goes wrong, the window stays open to say why.
set "NODE=node"
if exist "%~dp0..\node\node.exe" set "NODE=%~dp0..\node\node.exe"
"%NODE%" "%~dp0..\agent\src\settings-cli.ts" %*
if errorlevel 1 pause
