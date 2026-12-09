@echo off
setlocal
set "VCPKG=%ProgramFiles(x86)%\Microsoft Visual Studio\18\BuildTools\VC\vcpkg\vcpkg.exe"
"%VCPKG%" install --triplet x64-windows "--x-manifest-root=%~dp0." "--x-install-root=%~dp0..\..\build\ps5-deps"
if errorlevel 1 (
  echo Dependency installation failed.
  pause
  exit /b 1
)
echo Dependencies installed.
pause
