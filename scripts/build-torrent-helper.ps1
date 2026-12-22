param(
  [string]$Python = "py"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$helperRoot = Join-Path $root "tools\torrent-helper"
$requirementsPath = Join-Path $helperRoot "requirements.txt"
$venv = Join-Path $root ".venv-torrent-helper"
$pythonExe = Join-Path $venv "Scripts\python.exe"
$dist = Join-Path $root "resources\bin\win32-x64"
$buildDir = Join-Path $root "build"
$stampPath = Join-Path $buildDir "torrent-helper-build.json"
$helperPath = Join-Path $dist "nexfetch-torrent-helper.exe"

function Get-Sha256 {
  param([string]$Path)
  $stream = [System.IO.File]::OpenRead($Path)
  try {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
      $bytes = $sha.ComputeHash($stream)
      return ([System.BitConverter]::ToString($bytes) -replace '-', '').ToLowerInvariant()
    } finally {
      $sha.Dispose()
    }
  } finally {
    $stream.Dispose()
  }
}

if (-not (Test-Path $pythonExe)) {
  if ($Python -eq "py") {
    & py -3.12 -m venv $venv
  } else {
    & $Python -m venv $venv
  }
}

& $pythonExe -m pip install --disable-pip-version-check --require-hashes -r $requirementsPath

New-Item -ItemType Directory -Force -Path $dist | Out-Null
& (Join-Path $venv "Scripts\pyinstaller.exe") `
  --noconfirm `
  --clean `
  --onefile `
  --name nexfetch-torrent-helper `
  --distpath $dist `
  --workpath (Join-Path $venv "build") `
  --specpath $venv `
  (Join-Path $helperRoot "nexfetch_torrent_helper.py")

if (-not (Test-Path -LiteralPath $helperPath)) {
  throw "PyInstaller did not produce $helperPath"
}

$helperSha = Get-Sha256 -Path $helperPath
$requirementsSha = Get-Sha256 -Path $requirementsPath
New-Item -ItemType Directory -Force -Path $buildDir | Out-Null
$stamp = [ordered]@{
  schemaVersion = 1
  file = "nexfetch-torrent-helper.exe"
  sha256 = $helperSha
  requirementsSha256 = $requirementsSha
  builtAt = (Get-Date).ToUniversalTime().ToString("o")
}
$stamp | ConvertTo-Json | Set-Content -LiteralPath $stampPath -Encoding ascii

Write-Host "Built $helperPath"
Write-Host "Wrote $stampPath"
