@echo off
rem Restarts the phonebox-safe agent and opens the panel on the phone plugged in by USB.
rem The bypass applies to this one run only; it does not change your system policy.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0restart.ps1" %*
