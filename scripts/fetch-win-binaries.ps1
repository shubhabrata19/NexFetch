# Pinned, checksum-verified development binary fetch for Windows.
#
# Every download is verified against resources/binaries.manifest.json before it
# is used. Release builds must use the same manifest through the release
# workflow; do not bypass verification for distributed artifacts.
#
# The torrent helper is built locally with `npm run build:torrent-helper`
# because PyInstaller builds are not reproducible enough to publish a stable
# hash. It is marked as unpinned in the manifest and is not downloaded here.

param(
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$root = Split-Path -Parent $PSScriptRoot
$platform = 'win32-x64'
$manifestPath = Join-Path $root 'resources\binaries.manifest.json'
$destination = Join-Path $root 'resources\bin\win32-x64'
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('nexfetch-binaries-' + [guid]::NewGuid().ToString('N'))

if (-not (Test-Path -LiteralPath $manifestPath)) {
  throw "Missing binary manifest: $manifestPath"
}

$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$artifacts = $manifest.platforms.$platform
if ($null -eq $artifacts) {
  throw "The manifest has no pinned artifacts for $platform."
}

Add-Type -AssemblyName System.Net.Http
[System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12

function Get-Sha256 {
  param([string]$Path)
  # Use .NET directly: Get-FileHash is not available in every CI PowerShell.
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

function Test-Sha256 {
  param([string]$Path, [string]$Expected)
  if (-not (Test-Path -LiteralPath $Path)) { return $false }
  return (Get-Sha256 -Path $Path) -eq $Expected.ToLowerInvariant()
}

function Assert-Sha256 {
  param([string]$Path, [string]$Expected, [string]$Label)
  if (-not (Test-Path -LiteralPath $Path)) {
    throw "$Label is missing: $Path"
  }
  $actual = Get-Sha256 -Path $Path
  if ($actual -ne $Expected.ToLowerInvariant()) {
    throw "$Label failed SHA-256 verification.`n  expected: $($Expected.ToLowerInvariant())`n  actual:   $actual`nDelete the file and retry, or update the pinned manifest if the upstream release changed intentionally."
  }
  Write-Host "  verified $Label ($actual)"
}

function Assert-PlainFileName {
  param([string]$FileName, [string]$Label)
  if ([string]::IsNullOrWhiteSpace($FileName) -or
      $FileName -in @('.', '..') -or
      $FileName.IndexOfAny([char[]]@('\', '/')) -ge 0) {
    throw "$Label has an unsafe file name: $FileName"
  }
}

function Save-Download {
  param([string]$Url, [string]$Path)
  $initial = [Uri]$Url
  if (-not $initial.IsAbsoluteUri -or $initial.Scheme -ne 'https') {
    throw "Refusing a non-HTTPS download URL: $Url"
  }

  $handler = New-Object System.Net.Http.HttpClientHandler
  $handler.AllowAutoRedirect = $false
  $client = New-Object System.Net.Http.HttpClient($handler)
  try {
    $current = $initial
    for ($hop = 0; $hop -le 10; $hop += 1) {
      if (-not $current.IsAbsoluteUri -or $current.Scheme -ne 'https') {
        throw "Refusing a non-HTTPS redirect URL while downloading $Url : $current"
      }

      $request = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, $current)
      $response = $client.SendAsync($request, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
      try {
        $statusCode = [int]$response.StatusCode
        if ($statusCode -in @(301, 302, 303, 307, 308)) {
          if ($null -eq $response.Headers.Location) {
            throw "Redirect response from $current did not include a Location header."
          }
          if ($hop -eq 10) {
            throw "Too many redirects while downloading $Url"
          }
          $current = [Uri]::new($current, $response.Headers.Location.OriginalString)
          continue
        }
        if (-not $response.IsSuccessStatusCode) {
          throw "Download failed with HTTP $statusCode from $current"
        }
        if ($current.Scheme -ne 'https') {
          throw "Refusing a non-HTTPS final download URL: $current"
        }

        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $Path) | Out-Null
        $sourceStream = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
        try {
          $targetStream = [System.IO.File]::Create($Path)
          try {
            $sourceStream.CopyTo($targetStream)
          } finally {
            $targetStream.Dispose()
          }
        } finally {
          $sourceStream.Dispose()
        }
        return
      } finally {
        $response.Dispose()
      }
    }
    throw "Too many redirects while downloading $Url"
  } finally {
    $client.Dispose()
    $handler.Dispose()
  }
}

New-Item -ItemType Directory -Force -Path $destination | Out-Null
New-Item -ItemType Directory -Force -Path $tempRoot | Out-Null

try {
  Write-Host "NexFetch pinned binaries ($platform)"
  Write-Host "Manifest: $manifestPath"

  # Build groups of artifacts that come from the same archive.
  $archiveGroups = @{}
  foreach ($property in $artifacts.PSObject.Properties) {
    $artifact = $property.Value
    if ($null -eq $artifact.archive) { continue }
    $archiveName = [string]$artifact.archive.name
    if (-not $archiveGroups.ContainsKey($archiveName)) {
      $archiveGroups[$archiveName] = @{
        Archive = $artifact.archive
        Members = @()
      }
    }
    $archiveGroups[$archiveName].Members += @{
      Id = $property.Name
      Artifact = $artifact
    }
  }

  # Direct downloads (yt-dlp).
  foreach ($property in $artifacts.PSObject.Properties) {
    $artifact = $property.Value
    if ($null -ne $artifact.archive) { continue }

    $targetFileName = [string]$artifact.file
    Assert-PlainFileName -FileName $targetFileName -Label $property.Name
    $target = Join-Path $destination $targetFileName
    if ($null -eq $artifact.sha256) {
      if (Test-Path -LiteralPath $target) {
        Write-Host "  $($property.Name) is locally built (not hash-pinned)."
      } else {
        Write-Warning "$($property.Name) is missing and is not downloaded by this script."
      }
      continue
    }

    if (-not $Force -and (Test-Sha256 -Path $target -Expected $artifact.sha256)) {
      Write-Host "  $($property.Name) is up to date."
      continue
    }

    Write-Host "Downloading $($property.Name) $($artifact.version)..."
    $temporaryFile = Join-Path $tempRoot ([guid]::NewGuid().ToString('N') + '-' + $targetFileName)
    Save-Download -Url $artifact.url -Path $temporaryFile
    Assert-Sha256 -Path $temporaryFile -Expected $artifact.sha256 -Label $property.Name
    Move-Item -LiteralPath $temporaryFile -Destination $target -Force
    Assert-Sha256 -Path $target -Expected $artifact.sha256 -Label $property.Name
  }

  # Archive-based downloads (FFmpeg and ffprobe).
  foreach ($archiveName in $archiveGroups.Keys) {
    $group = $archiveGroups[$archiveName]
    $archive = $group.Archive
    $needsDownload = $false

    foreach ($member in $group.Members) {
      $target = Join-Path $destination ([string]$member.Artifact.file)
      if ($Force -or -not (Test-Sha256 -Path $target -Expected $member.Artifact.sha256)) {
        $needsDownload = $true
      }
    }

    if (-not $needsDownload) {
      Write-Host "  $archiveName members are up to date."
      continue
    }

    Write-Host "Downloading $archiveName..."
    $archivePath = Join-Path $tempRoot ([guid]::NewGuid().ToString('N') + '-' + $archiveName)
    $extractPath = Join-Path $tempRoot ('extract-' + [guid]::NewGuid().ToString('N'))

    Save-Download -Url $archive.url -Path $archivePath
    Assert-Sha256 -Path $archivePath -Expected $archive.sha256 -Label $archiveName

    Write-Host "Extracting $archiveName..."
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory($archivePath, $extractPath)
    $extractFull = [System.IO.Path]::GetFullPath($extractPath).TrimEnd('\') + '\'

    foreach ($member in $group.Members) {
      $memberRelative = ([string]$member.Artifact.archive.member) -replace '/', '\'
      $memberPath = [System.IO.Path]::GetFullPath((Join-Path $extractPath $memberRelative))
      if (-not $memberPath.StartsWith($extractFull, [System.StringComparison]::OrdinalIgnoreCase)) {
        throw "Archive $archiveName member path escapes the extraction directory: $($member.Artifact.archive.member)"
      }
      if (-not (Test-Path -LiteralPath $memberPath -PathType Leaf)) {
        throw "Archive $archiveName does not contain the pinned member path: $($member.Artifact.archive.member)"
      }
      $targetFileName = [string]$member.Artifact.file
      Assert-PlainFileName -FileName $targetFileName -Label $member.Id
      $target = Join-Path $destination $targetFileName
      Copy-Item -LiteralPath $memberPath -Destination $target -Force
      Assert-Sha256 -Path $target -Expected $member.Artifact.sha256 -Label $member.Id
    }
  }

  $torrentHelper = Join-Path $destination 'nexfetch-torrent-helper.exe'
  if (-not (Test-Path -LiteralPath $torrentHelper)) {
    Write-Warning 'Torrent helper is missing. Build it with: npm run build:torrent-helper'
  }

  function Test-InstalledBinary {
    param([string]$FileName)
    $entry = $artifacts.PSObject.Properties |
      Where-Object { $_.Value.file -eq $FileName } |
      Select-Object -First 1
    if ($null -eq $entry -or [string]::IsNullOrEmpty([string]$entry.Value.sha256)) {
      return $false
    }
    $target = Join-Path $destination $FileName
    if (-not (Test-Path -LiteralPath $target)) {
      return $false
    }
    Assert-Sha256 -Path $target -Expected $entry.Value.sha256 -Label $FileName
    return $true
  }

  Write-Host 'Installed:'
  if (Test-InstalledBinary -FileName 'yt-dlp.exe') {
    & (Join-Path $destination 'yt-dlp.exe') --version
  }
  if (Test-InstalledBinary -FileName 'ffmpeg.exe') {
    & (Join-Path $destination 'ffmpeg.exe') -version | Select-Object -First 1
  }
  if (Test-InstalledBinary -FileName 'ffprobe.exe') {
    & (Join-Path $destination 'ffprobe.exe') -version | Select-Object -First 1
  }
} finally {
  if (Test-Path -LiteralPath $tempRoot) {
    Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
