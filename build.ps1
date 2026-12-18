# Сборка установщика: npm install -> electron-builder (папка без установщика) -> Inno Setup.
# Запуск:  powershell -ExecutionPolicy Bypass -File .\build.ps1
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'   # не искать сертификат подписи

if (-not (Test-Path node_modules)) {
  npm install
  if ($LASTEXITCODE -ne 0) { throw 'npm install не удался' }
}

if (Test-Path dist) { Remove-Item dist -Recurse -Force }
npm run pack
if ($LASTEXITCODE -ne 0) { throw 'electron-builder не удался (см. подсказку про режим разработчика в README)' }

$pkg  = Get-Content package.json -Raw | ConvertFrom-Json
$name = $pkg.build.productName
$exe  = "$name.exe"
if (-not (Test-Path "dist\win-unpacked\$exe")) { throw "Не найден dist\win-unpacked\$exe" }

$candidates = @(
  "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
  "${env:ProgramFiles}\Inno Setup 6\ISCC.exe",
  "${env:LOCALAPPDATA}\Programs\Inno Setup 6\ISCC.exe"
)
$iscc = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'ISCC.exe не найден. Откройте installer\setup.iss в Inno Setup и нажмите Compile.' }

& $iscc "/DMyAppName=$name" "/DMyAppExe=$exe" "/DMyAppVersion=$($pkg.version)" installer\setup.iss
if ($LASTEXITCODE -ne 0) { throw 'Inno Setup вернул ошибку' }
Write-Host "Готово: $PSScriptRoot\Output" -ForegroundColor Green
