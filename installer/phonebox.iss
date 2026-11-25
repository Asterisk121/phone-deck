; Phone Deck installer (Inno Setup 6). Built by scripts\build-release.ps1, which passes AppVersion and SourceDir.
; Installs for the current user only: no administrator rights, nothing outside the user's own folders.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\release\PhoneDeck"
#endif

[Setup]
AppId={{8B2F6C41-3E1D-4F0A-9C55-2A7D4E9B1F60}
AppName=Phone Deck
AppVersion={#AppVersion}
AppVerName=Phone Deck {#AppVersion}
DefaultDirName={localappdata}\Programs\Phone Deck
DefaultGroupName=Phone Deck
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
OutputBaseFilename=PhoneDeck-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\PhoneDeckTray.exe
UninstallDisplayName=Phone Deck
CloseApplications=yes
SetupLogging=yes

[Tasks]
Name: "startup"; Description: "Start Phone Deck when I sign in"; GroupDescription: "When to run:"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{autoprograms}\Phone Deck"; Filename: "{app}\PhoneDeckTray.exe"; Comment: "Shows Phone Deck in the system tray and starts it"
Name: "{autoprograms}\Phone Deck Settings"; Filename: "{app}\scripts\settings.cmd"; IconFilename: "{app}\PhoneDeckTray.exe"; Comment: "Opens the Phone Deck settings in your browser"
Name: "{userstartup}\Phone Deck"; Filename: "{app}\PhoneDeckTray.exe"; Tasks: startup

[Run]
Filename: "{app}\PhoneDeckTray.exe"; Description: "Start Phone Deck now"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/IM PhoneDeckTray.exe /F"; Flags: runhidden; RunOnceId: "StopTray"
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\autostart.ps1"" stop"; Flags: runhidden; RunOnceId: "StopAgent"

[UninstallDelete]
Type: files; Name: "{userstartup}\Phone Deck.lnk"

[Code]
// Settings, phone keys, certificates and history live outside the app folder, so a reinstall picks them up.
// The uninstaller asks whether to remove them too; the default is to keep them.
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  dataDir: String;
begin
  if (CurUninstallStep = usPostUninstall) and (not UninstallSilent) then
  begin
    dataDir := ExpandConstant('{%USERPROFILE}') + '\.phonebox-safe';
    if DirExists(dataDir) then
      if MsgBox('Also delete your Phone Deck settings, phone keys and history?' + #13#10#13#10 + dataDir + #13#10#13#10 +
                'Choose No to keep them, so a later reinstall picks up where you left off.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
        DelTree(dataDir, True, True, True);
  end;
end;
