@echo off
rem Stops the Phone Deck agent running in the background. Phones lose the panel until it starts again:
rem scripts\restart.cmd (or autostart.cmd start) brings it back. The tray icon, if any, stays and can start it too.
rem The bypass applies to this one run only; it does not change your system policy.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0autostart.ps1" stop
