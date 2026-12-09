$ErrorActionPreference = "SilentlyContinue"

New-Item -ItemType Directory -Force .\reports | Out-Null

Write-Host "Scanning real source files only..."

$files = Get-ChildItem .\apps -Recurse -File -Include *.ts,*.tsx,*.css,*.json |
Where-Object {
  $_.FullName -notmatch "\\node_modules\\" -and
  $_.FullName -notmatch "\\out\\" -and
  $_.FullName -notmatch "\\dist\\" -and
  $_.FullName -notmatch "\\release\\" -and
  $_.Name -notmatch "backup|before|old|copy|tmp|temp|\.bak|\.old"
}

$files |
Select-String -Pattern "TODO|FIXME|HACK|XXX|debugger|console\.log|as any|: any|Record<string, any>" |
Out-File .\reports\code-smells-clean.txt -Encoding utf8

$files |
Select-String -Pattern "setAlwaysOnTop|setFocusable|webContents\.focus|requestFocus|window\.focus|\.focus\(\)" |
Out-File .\reports\focus-code-clean.txt -Encoding utf8

$files |
Select-String -Pattern "shadcn/tailwind.css|shadcn" |
Out-File .\reports\shadcn-clean.txt -Encoding utf8

$files |
Select-String -Pattern "guestDebtCash|playerDebtCash|storeSales|storeCash|walletTopUps|shiftId|cashPaid|PLAYER_DEBT_PAYMENT|TOP_UP|STORE_SALE" |
Out-File .\reports\billing-audit-clean.txt -Encoding utf8

Get-ChildItem .\apps -Recurse -File |
Where-Object {
  $_.FullName -match "\\src\\" -and
  $_.Name -match "backup|before|old|copy|tmp|temp|\.bak|\.old"
} |
Select-Object FullName |
Out-File .\reports\backup-files-clean.txt -Encoding utf8

Write-Host ""
Write-Host "Done. Clean reports:"
Write-Host ".\reports\code-smells-clean.txt"
Write-Host ".\reports\focus-code-clean.txt"
Write-Host ".\reports\shadcn-clean.txt"
Write-Host ".\reports\billing-audit-clean.txt"
Write-Host ".\reports\backup-files-clean.txt"
