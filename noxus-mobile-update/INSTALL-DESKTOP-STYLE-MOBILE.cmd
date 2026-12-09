@echo off
setlocal
set "ROOT=%~dp0"
copy /Y "%ROOT%mobileServer.ts" "C:\Noxus-Arena\apps\desktop\src\main\mobileServer.ts"
if errorlevel 1 exit /b 1
echo Installed. Build Noxus Arena again.
pause
