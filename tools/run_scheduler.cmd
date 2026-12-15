@echo off
rem Windows Task Scheduler entry "\Vulnerix\Scheduler" (every 5 minutes).
cd /d "%~dp0.."
if not exist logs mkdir logs
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\global_scheduler.ps1" >> logs\scheduler.log 2>&1
