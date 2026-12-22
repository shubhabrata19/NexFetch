# Captures the complete README screenshot set from isolated development profiles.
#
# Usage:
#   npm run screenshots:readme
#   npm run screenshots:readme -- -OutDir "docs/images"
#
# Writes the dark workspace screenshots plus the five-theme Torrents gallery.
# Each capture runs the real app against a temporary seeded profile; the user's
# own NexFetch profile is never touched.

param(
  [string]$OutDir = 'docs/images'
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$capture = Join-Path $PSScriptRoot 'capture-screenshots.ps1'
$outRoot = if ([System.IO.Path]::IsPathRooted($OutDir)) { $OutDir } else { Join-Path $root $OutDir }
$themesDir = Join-Path $outRoot 'themes'
$stage = Join-Path ([System.IO.Path]::GetTempPath()) ("nexfetch-readme-captures-" + [guid]::NewGuid().ToString('N'))

function Invoke-Capture {
  param(
    [string]$Target,
    [string]$Views,
    [string]$Theme,
    [string]$Skin,
    [switch]$PausedDemo
  )

  $captureParams = @{
    OutDir = $Target
    Views = $Views
    Theme = $Theme
    Skin = $Skin
  }
  if ($PausedDemo) { $captureParams.PausedDemo = $true }
  & $capture @captureParams
}

try {
  New-Item -ItemType Directory -Force -Path $stage | Out-Null
  New-Item -ItemType Directory -Force -Path $themesDir | Out-Null

  Write-Host '== Capturing dark workspace, history, and settings views =='
  $coreStage = Join-Path $stage 'core'
  Invoke-Capture -Target $coreStage `
    -Views 'downloads:youtube,downloads:http,downloads:torrent,history,settings' `
    -Theme dark -Skin prism

  Write-Host '== Capturing the Torrents workspace in dark and four light themes =='
  $themeTargets = @(
    @{ Name = 'dark';   Theme = 'dark';  Skin = 'prism'  },
    @{ Name = 'prism';  Theme = 'light'; Skin = 'prism'  },
    @{ Name = 'ember';  Theme = 'light'; Skin = 'ember'  },
    @{ Name = 'citrus'; Theme = 'light'; Skin = 'citrus' },
    @{ Name = 'velvet'; Theme = 'light'; Skin = 'velvet' }
  )
  foreach ($target in $themeTargets) {
    $themeStage = Join-Path $stage ("theme-" + $target.Name)
    # Settings hides the light palette picker in dark mode, so capture the
    # Appearance card with the (default) Prism light theme.
    $views = if ($target.Name -eq 'prism') { 'torrents,settings:appearance' } else { 'torrents' }
    Invoke-Capture -Target $themeStage -Views $views -Theme $target.Theme -Skin $target.Skin -PausedDemo
    Copy-Item -LiteralPath (Join-Path $themeStage 'torrents.png') `
      -Destination (Join-Path $themesDir ($target.Name + '.png')) -Force
    if ($target.Name -eq 'prism') {
      Copy-Item -LiteralPath (Join-Path $themeStage 'settings-appearance.png') `
        -Destination (Join-Path $outRoot 'settings-appearance.png') -Force
    }
  }

  $coreFiles = @(
    'downloads-youtube.png',
    'downloads-http.png',
    'downloads-torrent.png',
    'history.png',
    'settings.png'
  )
  foreach ($file in $coreFiles) {
    Copy-Item -LiteralPath (Join-Path $coreStage $file) -Destination (Join-Path $outRoot $file) -Force
  }
  Copy-Item -LiteralPath (Join-Path $themesDir 'dark.png') -Destination (Join-Path $outRoot 'torrents.png') -Force

  Write-Host "README screenshots written to $outRoot"
} finally {
  Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
}
