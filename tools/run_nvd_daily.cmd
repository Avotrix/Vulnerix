@echo off
rem Windows Task Scheduler entry "\Vulnerix\NVD daily". Time is set from Admin > Settings by the scheduler.
cd /d "%~dp0.."
if not exist logs mkdir logs
".venv\Scripts\python.exe" daily_nvd_extract.py >> logs\nvd_daily.log 2>&1
