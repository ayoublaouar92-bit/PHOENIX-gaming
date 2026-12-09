param(
  [Parameter(Mandatory = $true)][string]$ConfigPath,
  [Parameter(Mandatory = $true)][string]$CredentialPath,
  [Parameter(Mandatory = $true)][string]$ResultPath,
  [switch]$ReplaceUnavailableLoopback
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$databasePort = 3307
$databaseName = 'weaponpaints'
$databaseUser = 'nyrium_app'
$serviceName = 'NoxusNyriumDB'
$installRoot = Join-Path $env:ProgramFiles 'Noxus Arena\NyriumDatabase'
$dataRoot = Join-Path $env:ProgramData 'Noxus Arena\NyriumDatabase'
$downloadPath = Join-Path $env:TEMP 'noxus-mariadb-11.8.6-winx64.zip'
$extractRoot = Join-Path $env:TEMP 'noxus-mariadb-11.8.6'
$sha256 = '98cb8429841fc558fbc48e8c979c3b66c88ac506d7505a589e8ac74a039b0b21'
$downloadUrl = 'https://downloads.mariadb.org/rest-api/mariadb/11.8.6/mariadb-11.8.6-winx64.zip'

function Write-Result([bool]$ok, [string]$message) {
  $parent = Split-Path -Parent $ResultPath
  New-Item -ItemType Directory -Force -Path $parent | Out-Null
  $json = @{ ok = $ok; message = $message } | ConvertTo-Json -Compress
  [System.IO.File]::WriteAllText($ResultPath, $json, [System.Text.UTF8Encoding]::new($false))
}

function New-RandomSecret([int]$length = 48) {
  $alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  $bytes = New-Object byte[] $length
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  $result = New-Object System.Text.StringBuilder
  foreach ($byte in $bytes) { [void]$result.Append($alphabet[$byte % $alphabet.Length]) }
  return $result.ToString()
}

function Invoke-MariaDb([string]$ClientPath, [string]$OptionFile, [string]$Sql) {
  & $ClientPath "--defaults-extra-file=$OptionFile" '--protocol=tcp' '--host=127.0.0.1' "--port=$databasePort" '--batch' '--skip-column-names' '--execute' $Sql 2>&1 | Out-String | Write-Output
  if ($LASTEXITCODE -ne 0) { throw "MariaDB command failed (exit $LASTEXITCODE)." }
}

try {
  $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Database setup needs Windows administrator approval. Accept the Noxus database setup prompt and retry.'
  }

  if (-not (Test-Path -LiteralPath $ConfigPath -PathType Leaf)) { throw "NyriumSkins config was not found: $ConfigPath" }
  $pluginConfig = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
  if ($pluginConfig.DatabaseUser -and $pluginConfig.DatabaseName -and $pluginConfig.DatabasePassword -and -not $ReplaceUnavailableLoopback) {
    Write-Result $true 'Existing Nyrium database settings were preserved.'
    exit 0
  }
  if (($pluginConfig.DatabaseUser -and -not $pluginConfig.DatabaseName) -or ($pluginConfig.DatabaseName -and -not $pluginConfig.DatabaseUser)) {
    throw 'The Nyrium database settings are partly filled. They were preserved; complete or clear the database fields before automatic setup.'
  }

  New-Item -ItemType Directory -Force -Path $installRoot, $dataRoot, (Split-Path -Parent $CredentialPath) | Out-Null
  $existingService = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
  if (-not $existingService) {
    if (-not (Test-Path -LiteralPath $downloadPath -PathType Leaf) -or (Get-FileHash -LiteralPath $downloadPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $sha256) {
      Remove-Item -LiteralPath $downloadPath -Force -ErrorAction SilentlyContinue
      $ProgressPreference = 'SilentlyContinue'
      Invoke-WebRequest -Uri $downloadUrl -OutFile $downloadPath -UseBasicParsing
    }
    if ((Get-FileHash -LiteralPath $downloadPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $sha256) {
      throw 'The MariaDB download checksum did not match. The database was not installed.'
    }
    if (Test-Path -LiteralPath $extractRoot) { Remove-Item -LiteralPath $extractRoot -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $extractRoot | Out-Null
    Expand-Archive -LiteralPath $downloadPath -DestinationPath $extractRoot -Force
    $packageRoot = Get-ChildItem -LiteralPath $extractRoot -Directory | Select-Object -First 1
    if (-not $packageRoot) { throw 'The MariaDB archive did not contain its server folder.' }
    Copy-Item -LiteralPath $packageRoot.FullName -Destination $installRoot -Recurse -Force
    $serverRoot = Join-Path $installRoot $packageRoot.Name
    $initializer = Join-Path $serverRoot 'bin\mariadb-install-db.exe'
    if (-not (Test-Path -LiteralPath $initializer)) { throw 'The MariaDB archive is missing mariadb-install-db.exe.' }
    $rootPassword = New-RandomSecret
    & $initializer "--datadir=$dataRoot" "--service=$serviceName" "--password=$rootPassword" "--port=$databasePort" '--silent' 2>&1 | Out-String | Write-Output
    if ($LASTEXITCODE -ne 0) { throw "MariaDB initialization failed (exit $LASTEXITCODE)." }
    $rootPassword | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $CredentialPath -Encoding ASCII
    $existingService = Get-Service -Name $serviceName -ErrorAction Stop
  } else {
    if (-not (Test-Path -LiteralPath $CredentialPath -PathType Leaf)) {
      throw 'The Noxus database service already exists, but its protected setup credential is unavailable. Existing database files were left untouched.'
    }
    $secureRootPassword = Get-Content -LiteralPath $CredentialPath -Raw | ConvertTo-SecureString
    $rootPassword = [System.Net.NetworkCredential]::new('', $secureRootPassword).Password
    $serverRoot = Get-ChildItem -LiteralPath $installRoot -Directory | Select-Object -First 1 | ForEach-Object { $_.FullName }
    if (-not $serverRoot) { throw 'The Noxus MariaDB service exists, but its program folder is missing.' }
  }

  $clientPath = Join-Path $serverRoot 'bin\mariadb.exe'
  if (-not (Test-Path -LiteralPath $clientPath)) { $clientPath = Join-Path $serverRoot 'bin\mysql.exe' }
  if (-not (Test-Path -LiteralPath $clientPath)) { throw 'The MariaDB command-line client was not found.' }

  $iniPath = Join-Path $dataRoot 'my.ini'
  $needsRestart = $false
  if (Test-Path -LiteralPath $iniPath) {
    $ini = Get-Content -LiteralPath $iniPath -Raw
    $updatedIni = [regex]::Replace($ini, '(?im)^\s*bind-address\s*=.*(?:\r?\n|$)', '')
    if ($updatedIni -match '(?im)^\s*\[mysqld\]\s*$') {
      $updatedIni = [regex]::Replace($updatedIni, '(?im)^\s*\[mysqld\]\s*$', "[mysqld]`r`nbind-address=127.0.0.1", 1)
    } else {
      $updatedIni += "`r`n[mysqld]`r`nbind-address=127.0.0.1`r`n"
    }
    $needsRestart = $updatedIni -ne $ini
    $ini = $updatedIni
    Set-Content -LiteralPath $iniPath -Value $ini -Encoding ASCII
  }

  $service = Get-Service -Name $serviceName -ErrorAction Stop
  Set-Service -Name $serviceName -StartupType Automatic
  if ($service.Status -ne 'Running') { Start-Service -Name $serviceName }
  $deadline = (Get-Date).AddSeconds(30)
  do {
    Start-Sleep -Milliseconds 500
    if (Get-Service -Name $serviceName -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Running' }) { break }
  } while ((Get-Date) -lt $deadline)
  if ((Get-Service -Name $serviceName).Status -ne 'Running') { throw 'The Noxus MariaDB service did not start.' }

  $optionFile = Join-Path $env:TEMP ("noxus-mariadb-" + [guid]::NewGuid().ToString('N') + '.cnf')
  $appPassword = New-RandomSecret
  $sqlAppPassword = $appPassword.Replace("'", "''")
  try {
    @("[client]", "user=root", "password=$rootPassword", 'host=127.0.0.1', "port=$databasePort") | Set-Content -LiteralPath $optionFile -Encoding ASCII
    $sql = "CREATE DATABASE IF NOT EXISTS ``$databaseName`` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; CREATE USER IF NOT EXISTS '$databaseUser'@'127.0.0.1' IDENTIFIED BY '$sqlAppPassword'; ALTER USER '$databaseUser'@'127.0.0.1' IDENTIFIED BY '$sqlAppPassword'; CREATE USER IF NOT EXISTS '$databaseUser'@'localhost' IDENTIFIED BY '$sqlAppPassword'; ALTER USER '$databaseUser'@'localhost' IDENTIFIED BY '$sqlAppPassword'; GRANT CREATE, SELECT, INSERT, UPDATE, DELETE ON ``$databaseName``.* TO '$databaseUser'@'127.0.0.1'; GRANT CREATE, SELECT, INSERT, UPDATE, DELETE ON ``$databaseName``.* TO '$databaseUser'@'localhost'; FLUSH PRIVILEGES;"
    Invoke-MariaDb $clientPath $optionFile $sql | Out-Null

    if ($needsRestart) {
      Restart-Service -Name $serviceName -Force
      $deadline = (Get-Date).AddSeconds(30)
      $reconnected = $false
      do {
        Start-Sleep -Milliseconds 500
        try { Invoke-MariaDb $clientPath $optionFile 'SELECT 1;' | Out-Null; $reconnected = $true; break } catch { }
      } while ((Get-Date) -lt $deadline)
      if (-not $reconnected) { throw 'The Noxus MariaDB service did not reconnect after binding it to localhost.' }
    }
  } finally {
    Remove-Item -LiteralPath $optionFile -Force -ErrorAction SilentlyContinue
  }

  $configBackup = "$ConfigPath.before-noxus-db-$(Get-Date -Format 'yyyyMMdd-HHmmss').bak"
  Copy-Item -LiteralPath $ConfigPath -Destination $configBackup -ErrorAction Stop
  $pluginConfig.DatabaseHost = '127.0.0.1'
  $pluginConfig.DatabasePort = $databasePort
  $pluginConfig.DatabaseUser = $databaseUser
  $pluginConfig.DatabasePassword = $appPassword
  $pluginConfig.DatabaseName = $databaseName
  $tempConfig = "$ConfigPath.$([guid]::NewGuid().ToString('N')).tmp"
  $pluginConfig | ConvertTo-Json -Depth 50 | Set-Content -LiteralPath $tempConfig -Encoding UTF8
  Move-Item -LiteralPath $tempConfig -Destination $ConfigPath -Force
  Write-Result $true "Nyrium database created locally on port $databasePort; existing game configuration was backed up."
  exit 0
} catch {
  Write-Result $false $_.Exception.Message
  exit 1
}
