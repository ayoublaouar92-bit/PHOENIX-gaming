$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$cmakePath = "C:\Program Files\CMake\bin\cmake.exe"
$depsPrefix = Join-Path $repoRoot "build\ps5-deps\x64-windows"
$sourcePath = Join-Path $repoRoot "apps\desktop\native\ps5"
$buildPath = Join-Path $repoRoot "build\noxus-ps5"

if (-not (Test-Path -LiteralPath $cmakePath)) {
  throw "CMake was not found at $cmakePath. Install CMake or update this script's path."
}
if (-not (Test-Path -LiteralPath (Join-Path $depsPrefix "share\curl\CURLConfig.cmake"))) {
  throw "PS5 native dependencies were not found under $depsPrefix. Run the existing PS5 dependency setup first."
}

& $cmakePath -S $sourcePath -B $buildPath -G "Visual Studio 18 2026" -A x64 `
  "-DCMAKE_PREFIX_PATH=$depsPrefix" `
  -DLIBCHIAKING_CRYPTO_OPENSSL=ON `
  -DLIBCHIAKING_CURL=ON
if ($LASTEXITCODE -ne 0) { throw "CMake configuration failed with exit code $LASTEXITCODE." }

& $cmakePath --build $buildPath --config Release --target noxus_ps5_native -- /m:4
if ($LASTEXITCODE -ne 0) { throw "Native PS5 client build failed with exit code $LASTEXITCODE." }

Write-Host "Noxus PS5 native client is ready in $buildPath\bin\Release"
