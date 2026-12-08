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

[InstallDelete]
; scripts only for making releases, which earlier versions put in the app folder
Type: files; Name: "{app}\scripts\android-release.ps1"
Type: files; Name: "{app}\scripts\build-release.ps1"
Type: files; Name: "{app}\scripts\update-this-pc.ps1"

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
const
  FirewallRule = 'Phone Deck Wi-Fi'; // the same name as FIREWALL_RULE in agent\src\setup-tools.ts

function PowerShellExe(): String;
begin
  Result := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
end;

// Installing over an earlier Phone Deck: stop the tray and the agent first, so no file is in use and the agent's
// restart loop can't start the old copy again mid-install. Settings, phone keys and history live outside the app
// folder (%USERPROFILE%\.phonebox-safe), so they are kept; the tray starts the new copy at the end.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  code: Integer;
  stopper: String;
begin
  Result := '';
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/IM PhoneDeckTray.exe /F', '', SW_HIDE, ewWaitUntilTerminated, code);
  stopper := ExpandConstant('{app}\scripts\autostart.ps1');
  if FileExists(stopper) then
    Exec(PowerShellExe(), '-NoProfile -ExecutionPolicy Bypass -File "' + stopper + '" stop', '', SW_HIDE, ewWaitUntilTerminated, code);
end;

// A quiet update (/VERYSILENT, as an update script would run it) still brings Phone Deck back afterwards.
procedure CurStepChanged(CurStep: TSetupStep);
var
  code: Integer;
begin
  if (CurStep = ssPostInstall) and WizardSilent then
    ExecAsOriginalUser(ExpandConstant('{app}\PhoneDeckTray.exe'), '', ExpandConstant('{app}'), SW_SHOWNORMAL, ewNoWait, code);
end;

// The Wi-Fi firewall rule was added with administrator rights from Settings, so removing it needs them too.
// Checking for it needs none; the owner is asked (and Windows asks again) only when the rule is really there.
procedure RemoveFirewallRule();
var
  code: Integer;
begin
  if not Exec(PowerShellExe(), '-NoProfile -NonInteractive -Command "if (Get-NetFirewallRule -DisplayName ''' + FirewallRule +
              ''' -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"', '', SW_HIDE, ewWaitUntilTerminated, code) then exit;
  if code <> 0 then exit;
  if MsgBox('Also remove the "' + FirewallRule + '" firewall rule that let the phone reach this PC over Wi-Fi?' + #13#10#13#10 +
            'Windows will ask for administrator permission.', mbConfirmation, MB_YESNO) <> IDYES then exit;
  ShellExec('runas', PowerShellExe(), '-NoProfile -NonInteractive -WindowStyle Hidden -Command "Remove-NetFirewallRule -DisplayName ''' +
            FirewallRule + '''"', '', SW_HIDE, ewWaitUntilTerminated, code);
end;

// Settings, phone keys, certificates and history live outside the app folder, so a reinstall picks them up.
// The uninstaller asks whether to remove them too; the default is to keep them.
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  dataDir: String;
begin
  if (CurUninstallStep = usPostUninstall) and (not UninstallSilent) then
  begin
    RemoveFirewallRule();
    dataDir := ExpandConstant('{%USERPROFILE}') + '\.phonebox-safe';
    if DirExists(dataDir) then
      if MsgBox('Also delete your Phone Deck settings, phone keys and history?' + #13#10#13#10 + dataDir + #13#10#13#10 +
                'Choose No to keep them, so a later reinstall picks up where you left off.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
        DelTree(dataDir, True, True, True);
  end;
end;
