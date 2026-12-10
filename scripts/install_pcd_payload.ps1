<#
功能说明：PCD 自解压安装包的安装阶段脚本，负责解压应用、创建快捷方式并启动 rostoolbox。
#>

[CmdletBinding()]
param(
  [string] $Archive = "MoonToolBox-PCD.zip",
  [string] $AppName = "MoonToolBox PCD",
  [string] $InstallFolderName = "MoonToolBox PCD",
  [string] $InstallDir = "",
  [switch] $SkipShortcuts,
  [switch] $SkipLaunch
)

$ErrorActionPreference = "Stop"

function Resolve-PayloadPath {
  param(
    [Parameter(Mandatory = $true)]
    [string] $RelativePath
  )

  return Join-Path $PSScriptRoot $RelativePath
}

function Assert-LocalAppDataChild {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Path
  )

  $LocalAppData = [System.IO.Path]::GetFullPath($env:LOCALAPPDATA)
  $FullPath = [System.IO.Path]::GetFullPath($Path)
  if (-not $FullPath.StartsWith($LocalAppData, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "安装目录不在 LOCALAPPDATA 下，已拒绝继续: $FullPath"
  }
}

function Stop-InstalledRuntime {
  param(
    [Parameter(Mandatory = $true)]
    [string] $InstallDir
  )

  $Processes = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
      $_.CommandLine -and
      $_.CommandLine.IndexOf($InstallDir, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
    }

  foreach ($Process in $Processes) {
    Stop-Process -Id $Process.ProcessId -Force -ErrorAction SilentlyContinue
  }
}

function New-Shortcut {
  param(
    [Parameter(Mandatory = $true)]
    [string] $ShortcutPath,
    [Parameter(Mandatory = $true)]
    [string] $TargetPath,
    [Parameter(Mandatory = $true)]
    [string] $WorkingDirectory,
    [string] $IconPath = ""
  )

  $ShortcutDir = Split-Path -Parent $ShortcutPath
  New-Item -ItemType Directory -Force -Path $ShortcutDir | Out-Null

  $Shell = New-Object -ComObject WScript.Shell
  $Shortcut = $Shell.CreateShortcut($ShortcutPath)
  $Shortcut.TargetPath = $TargetPath
  $Shortcut.WorkingDirectory = $WorkingDirectory
  if ($IconPath -and (Test-Path $IconPath)) {
    $Shortcut.IconLocation = $IconPath
  }
  $Shortcut.Save()
}

$ArchivePath = Resolve-PayloadPath $Archive
if (-not (Test-Path $ArchivePath)) {
  throw "安装包缺少应用压缩包: $ArchivePath"
}

if (-not $InstallDir) {
  $InstallDir = Join-Path $env:LOCALAPPDATA $InstallFolderName
  Assert-LocalAppDataChild $InstallDir
} else {
  $InstallDir = [System.IO.Path]::GetFullPath($InstallDir)
}
Stop-InstalledRuntime $InstallDir

$TempRoot = Join-Path $env:TEMP ("rostoolbox-install-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $TempRoot | Out-Null

try {
  Expand-Archive -LiteralPath $ArchivePath -DestinationPath $TempRoot -Force
  $SourceDir = Join-Path $TempRoot "MoonToolBox-PCD"
  if (-not (Test-Path $SourceDir)) {
    $SourceDir = $TempRoot
  }

  if (Test-Path $InstallDir) {
    Remove-Item -LiteralPath $InstallDir -Recurse -Force
  }
  New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
  Copy-Item -Path (Join-Path $SourceDir "*") -Destination $InstallDir -Recurse -Force

  $ExePath = Join-Path $InstallDir "rostoolbox.exe"
  if (-not (Test-Path $ExePath)) {
    throw "安装后未找到启动程序: $ExePath"
  }

  $IconPath = Join-Path $InstallDir "MoonToolBox.ico"
  $DesktopShortcut = Join-Path ([Environment]::GetFolderPath("Desktop")) "rostoolbox.lnk"
  $StartMenuShortcut = Join-Path ([Environment]::GetFolderPath("Programs")) "rostoolbox.lnk"
  if (-not $SkipShortcuts) {
    New-Shortcut -ShortcutPath $DesktopShortcut -TargetPath $ExePath -WorkingDirectory $InstallDir -IconPath $IconPath
    New-Shortcut -ShortcutPath $StartMenuShortcut -TargetPath $ExePath -WorkingDirectory $InstallDir -IconPath $IconPath
  }

  if (-not $SkipLaunch) {
    Start-Process -FilePath $ExePath -WorkingDirectory $InstallDir
  }
} finally {
  if (Test-Path $TempRoot) {
    Remove-Item -LiteralPath $TempRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}
