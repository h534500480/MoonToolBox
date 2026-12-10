<#
功能说明：使用 Windows 自带 IExpress 生成 PCD 临时发行包自解压安装程序。
#>

[CmdletBinding()]
param(
  [ValidateSet("pcd")]
  [string] $Profile = "pcd"
)

$ErrorActionPreference = "Stop"

$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

$ReleaseRoot = Join-Path $Root "release"
$DistName = "MoonToolBox-PCD"
$ReleaseDir = Join-Path $ReleaseRoot $DistName
$PackageSourceDir = Join-Path $ReleaseRoot "_staging\$DistName"
$PayloadDir = Join-Path $ReleaseRoot "_iexpress_payload"
$PayloadZip = Join-Path $PayloadDir "$DistName.zip"
$PayloadInstaller = Join-Path $PayloadDir "install_pcd.ps1"
$SedPath = Join-Path $PayloadDir "rostoolbox-pcd.sed"
$InstallerPath = Join-Path $ReleaseRoot "rostoolbox-pcd-setup.exe"

function Invoke-IExpressChecked {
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

function Require-Path {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Path,
    [Parameter(Mandatory = $true)]
    [string] $Message
  )

  if (-not (Test-Path $Path)) {
    throw $Message
  }
}

Write-Host "[1/4] Building PCD portable release..."
& ".\scripts\build_dist.ps1" -Profile $Profile
if ($LASTEXITCODE -ne 0) {
  throw "build_dist.ps1 failed with exit code $LASTEXITCODE"
}
Require-Path (Join-Path $PackageSourceDir "rostoolbox.exe") "PCD staging folder did not produce rostoolbox.exe."

Write-Host "[2/4] Preparing installer payload..."
if (Test-Path $PayloadDir) {
  Remove-Item -LiteralPath $PayloadDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $PayloadDir | Out-Null
Copy-Item -LiteralPath "scripts\install_pcd_payload.ps1" -Destination $PayloadInstaller -Force

if (Test-Path $PayloadZip) {
  Remove-Item -LiteralPath $PayloadZip -Force
}
Compress-Archive -Path (Join-Path $PackageSourceDir "*") -DestinationPath $PayloadZip -Force

Write-Host "[3/4] Writing IExpress config..."
$SedContent = @"
[Version]
Class=IEXPRESS
SEDVersion=3

[Options]
PackagePurpose=InstallApp
ShowInstallProgramWindow=1
HideExtractAnimation=1
UseLongFileName=1
InsideCompressed=0
CAB_FixedSize=0
CAB_ResvCodeSigning=0
RebootMode=N
InstallPrompt=
DisplayLicense=
FinishMessage=rostoolbox PCD installed.
TargetName=$InstallerPath
FriendlyName=rostoolbox PCD Installer
AppLaunched=powershell.exe -NoProfile -ExecutionPolicy Bypass -File install_pcd.ps1
PostInstallCmd=<None>
AdminQuietInstCmd=powershell.exe -NoProfile -ExecutionPolicy Bypass -File install_pcd.ps1
UserQuietInstCmd=powershell.exe -NoProfile -ExecutionPolicy Bypass -File install_pcd.ps1
SourceFiles=SourceFiles

[Strings]
FILE0="$DistName.zip"
FILE1="install_pcd.ps1"

[SourceFiles]
SourceFiles0=$PayloadDir

[SourceFiles0]
%FILE0%=
%FILE1%=
"@

[System.IO.File]::WriteAllText($SedPath, $SedContent, [System.Text.Encoding]::Default)

Write-Host "[4/4] Building installer exe..."
$IExpress = (Get-Command "iexpress.exe" -ErrorAction SilentlyContinue).Source
if (-not $IExpress) {
  $IExpress = Join-Path $env:WINDIR "System32\iexpress.exe"
}
Require-Path $IExpress "iexpress.exe not found. This Windows installation cannot build the self-extracting installer."
$IExpressProcess = Start-Process -FilePath $IExpress -ArgumentList @("/N", $SedPath) -Wait -PassThru -WindowStyle Hidden
if ($IExpressProcess.ExitCode -ne 0) {
  throw "iexpress.exe failed with exit code $($IExpressProcess.ExitCode)"
}
Require-Path $InstallerPath "IExpress did not produce installer: $InstallerPath"

Write-Host ""
Write-Host "Installer: $InstallerPath"
