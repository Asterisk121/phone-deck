@echo off
rem Opens the Phone Deck Settings page in your browser, signed in. Run from this PC only.
set "NODE=node"
if exist "%~dp0..\node\node.exe" set "NODE=%~dp0..\node\node.exe"
"%NODE%" "%~dp0..\agent\src\settings-cli.ts" %*
