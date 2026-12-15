@echo off
rem Windows Task Scheduler entry "\Vulnerix\CERT-IN daily". Time is set from Admin > Settings by the scheduler.
cd /d "%~dp0.."
if not exist logs mkdir logs
".venv\Scripts\python.exe" daily_cert_extract.py >> logs\cert_daily.log 2>&1
