<#
功能说明：构建 MoonToolBox 便携发行目录和 zip，可按发行配置临时裁剪功能范围。
#>

[CmdletBinding()]
param(
  [ValidateSet("full", "pcd")]
  [string] $Profile = "pcd"
)

$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
$ReleaseRoot = Join-Path $Root "release"
$DistName = if ($Profile -eq "pcd") { "MoonToolBox-PCD" } else { "MoonToolBox" }
$DistDir = Join-Path $ReleaseRoot $DistName
$StageRoot = Join-Path $ReleaseRoot "_staging"
$StageDir = Join-Path $StageRoot $DistName
$ZipPath = Join-Path $ReleaseRoot "$DistName.zip"
$PythonVersion = if ($env:ROS_TOOL_EMBED_PYTHON_VERSION) { $env:ROS_TOOL_EMBED_PYTHON_VERSION } else { "3.12.10" }
$PythonZipName = "python-$PythonVersion-embed-amd64.zip"
$PythonZipUrl = "https://www.python.org/ftp/python/$PythonVersion/$PythonZipName"
$GetPipUrl = "https://bootstrap.pypa.io/get-pip.py"
$DownloadDir = Join-Path $Root "build\downloads"

Set-Location $Root

function Require-Path($Path, $Hint) {
  if (-not (Test-Path $Path)) {
    throw "$Path not found. $Hint"
  }
}

function Require-Command($Name, $InstallHint) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "$Name not found. $InstallHint"
  }
}

function Copy-Directory($Source, $Destination) {
  Require-Path $Source "Run .\scripts\install_local.cmd first."
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  Copy-Item (Join-Path $Source "*") $Destination -Recurse -Force
}

function Remove-PathWithRetry {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Path,
    [int] $MaxAttempts = 5,
    [int] $DelayMs = 800
  )

  for ($Attempt = 1; $Attempt -le $MaxAttempts; $Attempt++) {
    try {
      if (-not (Test-Path $Path)) {
        return $true
      }
      Remove-Item $Path -Recurse -Force -ErrorAction Stop
      return $true
    } catch {
      if ($Attempt -ge $MaxAttempts) {
        Write-Warning "Failed to remove path after ${MaxAttempts} attempts: $Path`n$($_.Exception.Message)"
        return $false
      }
      Start-Sleep -Milliseconds $DelayMs
    }
  }

  return $false
}

function Invoke-Checked {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Executable,
    [string[]] $CommandArgs = @()
  )

  & $Executable @CommandArgs
  if ($LASTEXITCODE -ne 0) {
    throw "Command failed with exit code ${LASTEXITCODE}: $Executable $($CommandArgs -join ' ')"
  }
}

function Import-VsCppBuildEnv {
  $ScriptPath = Join-Path $PSScriptRoot "import_vsdev_env.ps1"
  if (-not (Test-Path $ScriptPath)) {
    throw "Missing helper script: $ScriptPath"
  }
  . $ScriptPath
}

function Get-RequiredCppExeNames {
  if ($Profile -eq "pcd") {
    return @("pcd_map_cli.exe", "pcd_tile_cli.exe")
  }

  return @("pcd_map_cli.exe", "pcd_tile_cli.exe", "global_relocalization_cli.exe", "nav_pcd_preview_cli.exe", "network_scan_cli.exe", "costmap_cli.exe")
}

function Get-RequiredCppTargets {
  if ($Profile -eq "pcd") {
    return @("pcd_map_cli", "pcd_tile_cli", "moon_toolbox_launcher")
  }

  return @()
}

function Build-CppTargets {
  param(
    [string[]] $TargetNames
  )

  if ($TargetNames.Count -eq 0) {
    return
  }

  Require-Command "cmake" "Install CMake and add it to PATH, then run this script again."
  Import-VsCppBuildEnv

  Invoke-Checked "cmake" @("-S", "cpp", "-B", "cpp\build", "-DCMAKE_BUILD_TYPE=Release")
  foreach ($TargetName in $TargetNames) {
    Invoke-Checked "cmake" @("--build", "cpp\build", "--target", $TargetName, "--config", "Release")
  }

  foreach ($ExeName in Get-RequiredCppExeNames) {
    $Exe = Get-ChildItem "cpp\build" -Recurse -Filter $ExeName | Select-Object -First 1
    if (-not $Exe) {
      throw "Build finished, but $ExeName was not found under cpp\build."
    }
    $Target = Join-Path $Root "cpp\build\$ExeName"
    if ($Exe.FullName -ne $Target) {
      Copy-Item $Exe.FullName $Target -Force
    }
  }
}

function Copy-RootLauncher {
  if ($Profile -ne "pcd") {
    return
  }

  $LauncherExe = Get-ChildItem "cpp\build" -Recurse -Filter "moon_toolbox_launcher.exe" | Select-Object -First 1
  if (-not $LauncherExe) {
    throw "Build finished, but moon_toolbox_launcher.exe was not found under cpp\build."
  }
  Copy-Item $LauncherExe.FullName (Join-Path $StageDir "rostoolbox.exe") -Force
}

function Get-Download($Url, $Path) {
  if (Test-Path $Path) {
    return
  }

  New-Item -ItemType Directory -Force -Path (Split-Path $Path -Parent) | Out-Null
  Write-Host "Downloading $Url"
  Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $Path
}

function Enable-EmbeddedPythonSitePackages($PythonDir) {
  $PthFile = Get-ChildItem $PythonDir -Filter "python*._pth" | Select-Object -First 1
  if (-not $PthFile) {
    throw "Embedded Python ._pth file was not found under $PythonDir."
  }

  $Lines = @(Get-Content $PthFile.FullName)
  $Lines = @($Lines | ForEach-Object {
    if ($_ -eq "#import site") { "import site" } else { $_ }
  })

  if ($Lines -notcontains "Lib\site-packages") {
    $Lines += "Lib\site-packages"
  }

  Set-Content -Path $PthFile.FullName -Value $Lines -Encoding ASCII
}

function Install-EmbeddedPython($Destination) {
  $PythonZip = Join-Path $DownloadDir $PythonZipName
  $GetPip = Join-Path $DownloadDir "get-pip.py"

  Get-Download $PythonZipUrl $PythonZip
  Get-Download $GetPipUrl $GetPip

  if (Test-Path $Destination) {
    Remove-Item $Destination -Recurse -Force
  }
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  Expand-Archive -Path $PythonZip -DestinationPath $Destination -Force
  Enable-EmbeddedPythonSitePackages $Destination

  $RuntimePython = Join-Path $Destination "python.exe"
  Invoke-Checked $RuntimePython @($GetPip, "--no-warn-script-location")
  Invoke-Checked $RuntimePython @("-m", "pip", "install", "--no-warn-script-location", "--upgrade", "pip")
  Invoke-Checked $RuntimePython @("-m", "pip", "install", "--no-warn-script-location", "-r", "backend\requirements.txt")
  Invoke-Checked $RuntimePython @("-c", "import fastapi, uvicorn, yaml, PIL, websockets, pystray")
}

function Build-Frontend {
  Require-Command "npm.cmd" "Install Node.js LTS and add npm to PATH, then run this script again."

  Push-Location "frontend"
  try {
    if (-not (Test-Path "node_modules")) {
      Write-Host "Frontend node_modules not found; installing dependencies..."
      if (Test-Path "package-lock.json") {
        Invoke-Checked "npm.cmd" @("ci")
      } else {
        Invoke-Checked "npm.cmd" @("install")
      }
    }

    Invoke-Checked "npm.cmd" @("run", "build")
  } finally {
    Pop-Location
  }
}

function Remove-PcdOnlyUnusedRuntimeFiles {
  if ($Profile -ne "pcd") {
    return
  }

  # 功能说明：PCD 临时发行包只保留地图转换和切片所需的 Python 服务文件。
  $UnusedBackendServiceFiles = @(
    "backend\app\services\browser_bridge.py",
    "backend\app\services\costmap_playback.py",
    "backend\app\services\global_relocalization.py",
    "backend\app\services\mtslash_exporter.py",
    "backend\app\services\nav_offline_map.py",
    "backend\app\services\nav_recordings.py",
    "backend\app\services\network_scan.py",
    "backend\app\services\ros_data_source.py",
    "backend\app\services\ros_runtime_params.py"
  )

  foreach ($RelativePath in $UnusedBackendServiceFiles) {
    $Target = Join-Path $StageDir $RelativePath
    if (Test-Path $Target) {
      Remove-Item -LiteralPath $Target -Force
    }
  }

  # 功能说明：删除禁用模块的前端异步 chunk，避免 PCD 包携带不会被加载的页面代码。
  $UnusedFrontendAssetPatterns = @(
    "GlobalRelocalizationCandidateTool-*.js",
    "liveAdapter-*.js",
    "Nav3DViewer-*.js",
    "NavTopicPanelList-*.js",
    "OrbitControls-*.js",
    "NativeWebSocketTransport-*.js",
    "WsWebSocketTransport-*.js",
    "browser-*.js"
  )
  $FrontendAssetsDir = Join-Path $StageDir "frontend\dist\assets"
  if (Test-Path $FrontendAssetsDir) {
    foreach ($Pattern in $UnusedFrontendAssetPatterns) {
      Get-ChildItem $FrontendAssetsDir -Filter $Pattern -File -ErrorAction SilentlyContinue |
        Remove-Item -Force
    }
  }
}

Write-Host "[1/8] Checking local runtime outputs..."
Require-Path ".venv\Scripts\python.exe" "Run .\scripts\install_local.cmd first."

& ".venv\Scripts\python.exe" -c "import fastapi, uvicorn, yaml, PIL, websockets, pystray"
if ($LASTEXITCODE -ne 0) {
  throw ".venv is missing runtime Python dependencies. Run .\scripts\install_local.cmd and fix any pip errors first."
}

$RequiredExes = Get-RequiredCppExeNames

Write-Host "[2/8] Building C++ CLI targets..."
Build-CppTargets (Get-RequiredCppTargets)
foreach ($ExeName in $RequiredExes) {
  Require-Path (Join-Path "cpp\build" $ExeName) "Run .\scripts\install_local.cmd first."
}

Write-Host "[3/8] Building frontend..."
Build-Frontend
Require-Path "frontend\dist\index.html" "Frontend build did not produce frontend\dist\index.html."

Write-Host "[4/8] Cleaning release directory..."
if (Test-Path $StageDir) {
  [void](Remove-PathWithRetry -Path $StageDir)
}
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

Write-Host "[5/8] Copying app runtime files..."
Copy-Directory "backend" (Join-Path $StageDir "backend")
Copy-Directory "data" (Join-Path $StageDir "data")
Copy-Directory "frontend\dist" (Join-Path $StageDir "frontend\dist")
Remove-PcdOnlyUnusedRuntimeFiles
New-Item -ItemType Directory -Force -Path (Join-Path $StageDir "cpp\build") | Out-Null
foreach ($ExeName in $RequiredExes) {
  Copy-Item (Join-Path "cpp\build" $ExeName) (Join-Path $StageDir "cpp\build") -Force
}
Copy-RootLauncher
New-Item -ItemType Directory -Force -Path (Join-Path $StageDir "output_nav\recordings") | Out-Null

New-Item -ItemType Directory -Force -Path (Join-Path $StageDir "scripts") | Out-Null
Copy-Item "scripts\start_local.ps1" (Join-Path $StageDir "scripts") -Force
Copy-Item "scripts\start_local.cmd" (Join-Path $StageDir "scripts") -Force
Copy-Item "scripts\start_local.vbs" (Join-Path $StageDir "scripts") -Force
Copy-Item "scripts\stop_local.ps1" (Join-Path $StageDir "scripts") -Force
Copy-Item "scripts\stop_local.cmd" (Join-Path $StageDir "scripts") -Force
Copy-Item "scripts\tray_launcher.py" (Join-Path $StageDir "scripts") -Force
if ($Profile -ne "pcd") {
  Copy-Item "scripts\diagnose_mtslash.py" (Join-Path $StageDir "scripts") -Force
  Copy-Item "scripts\diagnose_mtslash.cmd" (Join-Path $StageDir "scripts") -Force
}
if ($Profile -eq "pcd") {
  $ReleaseProfileLines = @(
    "# 功能说明：PCD 临时发行包启动参数，避免与完整工具箱共用端口。",
    '$env:ROS_TOOL_PORT = "8010"',
    '$env:ROS_TOOL_GUARD_PORT = "38548"'
  )
  $Utf8NoBom = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText(
    (Join-Path $StageDir "scripts\release_profile.ps1"),
    ($ReleaseProfileLines -join [Environment]::NewLine),
    $Utf8NoBom
  )
}
if (Test-Path "assets\icons\runtime\setup.ico") {
  Copy-Item "assets\icons\runtime\setup.ico" (Join-Path $StageDir "MoonToolBox.ico") -Force
  Copy-Item "assets\icons\runtime\setup.ico" (Join-Path $ReleaseRoot "MoonToolBoxSetup.ico") -Force
} elseif (Test-Path "assets\icons\runtime\moontoolbox.ico") {
  Copy-Item "assets\icons\runtime\moontoolbox.ico" (Join-Path $StageDir "MoonToolBox.ico") -Force
}
Copy-Item "requirements.txt" $StageDir -Force
Copy-Item "README.md" $StageDir -Force
Copy-Item "LICENSE" $StageDir -Force

if ($Profile -eq "pcd") {
  $PcdModuleConfigDir = Join-Path $StageDir "data"
  New-Item -ItemType Directory -Force -Path $PcdModuleConfigDir | Out-Null
  $PcdModuleConfig = @{
    enabled_tools = @{
      pcd_map = $true
      pcd_tile = $true
      global_relocalization_candidates = $false
      network_scan = $false
      costmap = $false
      ros_nav_test = $false
      mtslash_export = $false
    }
  }
  $PcdModuleConfigJson = $PcdModuleConfig | ConvertTo-Json -Depth 4
  $Utf8NoBom = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText((Join-Path $PcdModuleConfigDir "tool_modules.json"), $PcdModuleConfigJson, $Utf8NoBom)
}

Write-Host "[6/8] Installing embedded Python runtime..."
Install-EmbeddedPython (Join-Path $StageDir "runtime\python")

Write-Host "[7/8] Removing non-runtime files..."
$CleanupPaths = @(
  "backend\__pycache__",
  "backend\app\__pycache__",
  "backend\app\api\__pycache__",
  "backend\app\services\__pycache__",
  "backend\data\_debug",
  "backend\data\browser_profiles",
  "backend\data\tool_preferences.json"
)
foreach ($RelativePath in $CleanupPaths) {
  $Target = Join-Path $StageDir $RelativePath
  if (Test-Path $Target) {
    [void](Remove-PathWithRetry -Path $Target)
  }
}

Write-Host "[8/8] Creating zip..."
$ActualZipPath = $ZipPath
if (Test-Path $ZipPath) {
  if (-not (Remove-PathWithRetry -Path $ZipPath)) {
    $Timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
    $ActualZipPath = Join-Path $ReleaseRoot "$DistName-$Timestamp.zip"
    Write-Warning "Existing zip is locked; writing a new zip instead: $ActualZipPath"
  }
}
Compress-Archive -Path $StageDir -DestinationPath $ActualZipPath -Force

$ActualDistDir = $DistDir
if ((Test-Path $DistDir) -and -not (Remove-PathWithRetry -Path $DistDir)) {
  $Timestamp = if ($Timestamp) { $Timestamp } else { Get-Date -Format "yyyyMMdd-HHmmss" }
  $ActualDistDir = Join-Path $ReleaseRoot "$DistName-$Timestamp"
  Write-Warning "Existing release folder is locked; writing a new folder instead: $ActualDistDir"
}
try {
  Copy-Item $StageDir $ActualDistDir -Recurse -Force -ErrorAction Stop
} catch {
  Write-Warning "Failed to refresh release folder: $ActualDistDir`n$($_.Exception.Message)"
  Write-Warning "Portable folder remains available at: $StageDir"
}

Write-Host ""
Write-Host "Release folder: $ActualDistDir"
Write-Host "Staging folder: $StageDir"
Write-Host "Release zip:    $ActualZipPath"
if ($Profile -eq "pcd") {
  Write-Host "Start with:     $DistName\rostoolbox.exe"
} else {
  Write-Host "Start with:     $DistName\scripts\start_local.vbs"
}
