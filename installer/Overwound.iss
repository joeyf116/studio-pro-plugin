; Overwound Windows installer (Inno Setup 6).
;
; Installs the Overwound app and the Overwound VST3 together.
; AppId never changes, so running a newer installer upgrades the existing
; installation in place: same folder, same Start menu entry, one entry in
; "Installed apps". Settings and saved songs in %APPDATA%\StudioProTab are
; never touched by installing, upgrading or uninstalling.
;
; Versions up to 1.11 were called StudioProTab. Upgrading one removes its app,
; shortcuts and VST3; the folder in Program Files keeps its original name.
;
; Build:  iscc /DAppVersion=1.2.3 /DSourceDir=<staging folder> installer\Overwound.iss
; The staging folder holds "Overwound.exe", Overwound.vst3\ and README.md.

#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist\Overwound-windows-x64"
#endif
#ifndef OutputDir
  #define OutputDir "..\dist"
#endif

#define AppName "Overwound"
#define AppExe "Overwound.exe"

[Setup]
; Do not change: this id is how Windows recognises an existing install to upgrade.
AppId={{65776865-05DD-4C57-9D1E-40C8C055B494}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Overwound
AppPublisherURL=https://github.com/joeyf116/studio-pro-plugin
AppSupportURL=https://github.com/joeyf116/studio-pro-plugin/issues
AppUpdatesURL=https://github.com/joeyf116/studio-pro-plugin/releases
VersionInfoVersion={#AppVersion}
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
; Upgrades reuse the folder chosen the first time.
UsePreviousAppDir=yes
; Not the Start menu folder: that would keep the old name after an upgrade.
UsePreviousGroup=no
UsePreviousTasks=yes
; The VST3 goes to Common Files\VST3, which needs admin rights.
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
; Close the app (and ask to close Studio Pro if it has the plugin loaded) before replacing files.
CloseApplications=yes
RestartApplications=no
SetupIconFile=..\branding\icon.ico
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
OutputDir={#OutputDir}
OutputBaseFilename=Overwound-Setup-{#AppVersion}-x64

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[InstallDelete]
; Replace the whole VST3 bundle, so files dropped from a newer version don't linger.
Type: filesandordirs; Name: "{commoncf64}\VST3\Overwound.vst3"
; Leftovers from StudioProTab 1.11 and earlier. Two VST3s with one plugin id would confuse the DAW.
Type: filesandordirs; Name: "{commoncf64}\VST3\StudioProTab.vst3"
Type: files; Name: "{app}\StudioProTab Practice.exe"
Type: filesandordirs; Name: "{commonprograms}\StudioProTab"
Type: files; Name: "{autodesktop}\StudioProTab Practice.lnk"

[Files]
Source: "{#SourceDir}\{#AppExe}"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourceDir}\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#SourceDir}\Overwound.vst3\*"; DestDir: "{commoncf64}\VST3\Overwound.vst3"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\Overwound"; Filename: "{app}\{#AppExe}"
Name: "{group}\Uninstall Overwound"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Overwound"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "{cm:LaunchProgram,Overwound}"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{commoncf64}\VST3\Overwound.vst3"

[Code]
// The tab view runs in Microsoft Edge WebView2. It ships with Windows 11 and
// current Windows 10; warn (don't block) if it is missing.
function WebView2Installed(): Boolean;
var
  Version: String;
begin
  Result :=
    RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version) or
    RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', Version);
  Result := Result and (Version <> '') and (Version <> '0.0.0.0');
end;

// A program that is running can't be deleted, and [InstallDelete] skips it silently.
function CanReplace(FileName: String): Boolean;
var
  Attempt: Integer;
  Stream: TFileStream;
begin
  Result := not FileExists(FileName);
  // The old app starts this installer just before it closes, so give it a few seconds.
  for Attempt := 1 to 20 do
  begin
    if Result then
      exit;
    try
      Stream := TFileStream.Create(FileName, fmOpenReadWrite or fmShareExclusive);
      Stream.Free;
      Result := True;
    except
      Sleep(500);
    end;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not CanReplace(ExpandConstant('{app}\StudioProTab Practice.exe')) then
    Result := 'StudioProTab Practice is still running. Close it, then run this installer again.'
  else if not CanReplace(ExpandConstant('{commoncf64}\VST3\StudioProTab.vst3\Contents\x86_64-win\StudioProTab.vst3')) then
    Result := 'The StudioProTab plugin is in use. Close Studio Pro (or your DAW), then run this installer again.';
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if (CurStep = ssPostInstall) and (not WizardSilent()) and (not WebView2Installed()) then
    MsgBox('The tab view needs the Microsoft Edge WebView2 Runtime, which was not found.' + #13#10 +
           'Download it from https://developer.microsoft.com/microsoft-edge/webview2/', mbInformation, MB_OK);
end;
