@echo off
rem Wrapper so the script runs even where PowerShell blocks .ps1 files.
rem The bypass applies to this one run only; it does not change your system policy.
rem Usage: scripts\autostart.cmd install | remove | status | start | stop
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0autostart.ps1" %*
