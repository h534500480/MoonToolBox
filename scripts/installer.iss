#ifndef MyAppName
  #define MyAppName "MoonToolBox"
#endif
#define MyAppVersion "0.1.0"
#define MyAppPublisher "TreeMoon"
#ifndef MyAppExeName
  #define MyAppExeName "scripts\start_local.vbs"
#endif

#ifndef MyAppId
  #define MyAppId "{{47D9C134-6420-49E3-82DD-D27C5D4B4C46}"
#endif

#ifndef MyOutputBaseFilename
  #define MyOutputBaseFilename "MoonToolBoxSetup"
#endif

#ifndef PackageSourceDir
  #define PackageSourceDir "..\release\MoonToolBox"
#endif

#ifexist "{#PackageSourceDir}\MoonToolBox.ico"
  #define MyAppShortcutIconFile "{#PackageSourceDir}\MoonToolBox.ico"
#endif

#ifexist "..\release\MoonToolBoxSetup.ico"
  #define MySetupIconFile "..\release\MoonToolBoxSetup.ico"
#endif

[Setup]
AppId={#MyAppId}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir=..\release
OutputBaseFilename={#MyOutputBaseFilename}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\{#MyAppExeName}
SetupLogging=yes
#ifdef MySetupIconFile
SetupIconFile={#MySetupIconFile}
#endif

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#PackageSourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
#ifdef MyAppShortcutIconFile
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\MoonToolBox.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\MoonToolBox.ico"; Tasks: desktopicon
#else
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; Tasks: desktopicon
#endif

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent; WorkingDir: "{app}"
