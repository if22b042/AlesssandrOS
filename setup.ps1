# Sets up AlessandrOS on a new PC: builds the app from this checkout and installs it.
# First copy your AlessandrOS-data folder into Documents. Steps: docs/INSTALL.md.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

foreach ($tool in 'git', 'node', 'npm') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool is missing. Install Git and Node.js 22, then run this again." }
}

# Same rule as the app (src/main/index.ts).
$data = $env:AOS_DATA_DIR
if (-not $data) { $data = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'AlessandrOS-data' }
# Stop here rather than let the app start with a new, empty folder.
if (-not (Test-Path (Join-Path $data 'settings'))) { throw "No data folder found. Copy your AlessandrOS-data folder to: $data" }
if ($data -like '*OneDrive*') { Write-Warning "$data is inside OneDrive, so your private data would be uploaded. See docs/INSTALL.md." }

npm ci
if ($LASTEXITCODE) { throw 'npm ci failed' }
npm run dist
if ($LASTEXITCODE) { throw 'The build failed' }

$installer = Get-ChildItem dist -Filter 'AlessandrOS-Setup-*.exe' | Sort-Object LastWriteTime | Select-Object -Last 1
# Not -Wait: that also waits for the app the installer launches, until you quit it.
(Start-Process $installer.FullName -PassThru).WaitForExit()
Write-Host "Installed. Data folder: $data"
