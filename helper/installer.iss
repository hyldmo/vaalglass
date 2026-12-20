; Per-user installer for the Vaalglass Helper. helper/build.ts compiles it with Inno Setup 7.
#ifndef MyAppVersion
#error MyAppVersion is required
#endif
#ifndef SourceDir
#error SourceDir is required
#endif
#ifndef OutputDir
#error OutputDir is required
#endif

[Setup]
AppId={{8F9864E1-8F45-4B7F-8203-AD6025060850}
AppName=Vaalglass Helper
AppVersion={#MyAppVersion}
AppPublisher=Vaalglass
AppPublisherURL=https://vaalglass.hyldmo.workers.dev
DefaultDirName={localappdata}\Programs\Vaalglass Helper
DisableDirPage=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename=VaalglassHelperSetup
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
; build.ts exe writes helper.ico from the logo.
SetupIconFile={#SourceDir}\helper.ico
; PrepareToInstall stops the helper itself, so Restart Manager has nothing to ask about.
CloseApplications=no
UninstallDisplayIcon={app}\VaalglassHelper.exe
UninstallDisplayName=Vaalglass Helper
#ifdef SignToolName
; The compiler signs Setup and the uninstaller that Setup writes as unins000.exe.
SignTool={#SignToolName}
SignedUninstaller=yes
#endif

[Files]
Source: "{#SourceDir}\VaalglassHelper.exe"; DestDir: "{app}"; Flags: ignoreversion
; The helper draws its popups in Cinzel, so the font licence goes with it.
Source: "{#SourceDir}\..\OFL.txt"; DestDir: "{app}"; DestName: "Cinzel-OFL.txt"; Flags: ignoreversion

[Icons]
Name: "{userprograms}\Vaalglass Helper"; Filename: "{app}\VaalglassHelper.exe"

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "Vaalglass Helper"; ValueData: """{app}\VaalglassHelper.exe"""; Flags: uninsdeletevalue

[Run]
; No postinstall flag, so this also runs after the silent installs that updates use.
Filename: "{app}\VaalglassHelper.exe"; Flags: nowait

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/IM VaalglassHelper.exe /F"; RunOnceId: "StopHelper"; Flags: runhidden waituntilterminated

[UninstallDelete]
; The state folder holds the pairing token.
Type: filesandordirs; Name: "{userappdata}\Vaalglass Helper"
Type: filesandordirs; Name: "{localappdata}\Vaalglass Helper"

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  { Windows keeps a running exe locked, so stop the helper before copying. }
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM VaalglassHelper.exe /F', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(500);
  Result := '';
end;
