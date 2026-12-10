<#
功能说明：构建 MoonToolBox Windows 安装包，可复用发行配置生成独立安装包。
#>

[CmdletBinding()]
param(
  [ValidateSet("full", "pcd")]
  [string] $Profile = "pcd"
)

$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

function Get-InnoCompiler {
  $Command = Get-Command "ISCC.exe" -ErrorAction SilentlyContinue
  if ($Command) {
    return $Command.Source
  }

  $RegistryKeys = @(
    "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*",
    "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*"
  )

  foreach ($RegistryKey in $RegistryKeys) {
    $Install = Get-ItemProperty $RegistryKey -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName -like "Inno Setup*" -and $_.InstallLocation } |
      Select-Object -First 1

    if ($Install) {
      $Candidate = Join-Path $Install.InstallLocation "ISCC.exe"
      if (Test-Path $Candidate) {
        return $Candidate
      }
    }
  }

  $Candidates = @(
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe",
    "${env:ProgramFiles(x86)}\Inno Setup 5\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 5\ISCC.exe"
  )

  foreach ($Candidate in $Candidates) {
    if ($Candidate -and (Test-Path $Candidate)) {
      return $Candidate
    }
  }

  throw "ISCC.exe not found. Install Inno Setup 6, then run this script again: https://jrsoftware.org/isinfo.php"
}

Write-Host "[1/3] Checking Inno Setup compiler..."
$Iscc = Get-InnoCompiler

Write-Host "[2/3] Building portable release folder..."
& ".\scripts\build_dist.ps1" -Profile $Profile
if ($LASTEXITCODE -ne 0) {
  throw "build_dist.ps1 failed with exit code $LASTEXITCODE"
}

Write-Host "[3/3] Building installer..."
$DistName = if ($Profile -eq "pcd") { "MoonToolBox-PCD" } else { "MoonToolBox" }
$AppName = if ($Profile -eq "pcd") { "MoonToolBox PCD" } else { "MoonToolBox" }
$OutputBaseFilename = if ($Profile -eq "pcd") { "MoonToolBox-PCD-Setup" } else { "MoonToolBoxSetup" }
$AppId = if ($Profile -eq "pcd") { "{{3D52E98B-454D-421C-B8E1-0E2BF1454C9F}" } else { "{{47D9C134-6420-49E3-82DD-D27C5D4B4C46}" }
$AppExeName = if ($Profile -eq "pcd") { "rostoolbox.exe" } else { "scripts\start_local.vbs" }
$PackageSourceDir = "..\release\_staging\$DistName"
& $Iscc "/DPackageSourceDir=$PackageSourceDir" "/DMyAppName=$AppName" "/DMyAppId=$AppId" "/DMyOutputBaseFilename=$OutputBaseFilename" "/DMyAppExeName=$AppExeName" ".\scripts\installer.iss"
if ($LASTEXITCODE -ne 0) {
  throw "Inno Setup compiler failed with exit code $LASTEXITCODE"
}

Write-Host ""
Write-Host "Installer: release\$OutputBaseFilename.exe"
