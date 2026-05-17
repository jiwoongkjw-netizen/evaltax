; Inno Setup 6.x — evaltax setup.exe 빌드 스크립트
; **사용자별 설치** (Program Files 아닌 LocalAppData) — 자동 업데이트 시 관리자 권한 불필요
; 사용법: Inno Setup Compiler에 이 파일 끌어다 놓고 Compile (Ctrl+F9)

#define MyAppName "evaltax"
#define MyAppVersion "0.2.0"
#define MyAppPublisher "세담택스 경기남부지점"
#define MyAppExeName "evaltax.exe"

[Setup]
AppId={{8F2E1A55-7C4B-4E2A-9E1C-EVALTAX0001}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
; 사용자별 설치 (LocalAppData) — 표준 권한으로 자기 갱신 가능
DefaultDirName={localappdata}\Programs\evaltax
DefaultGroupName=evaltax
OutputDir=installer
OutputBaseFilename=evaltax-setup-{#MyAppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
DisableProgramGroupPage=yes
ShowLanguageDialog=no
LanguageDetectionMethod=none
; 같은 AppId의 기존 버전 자동 덮어쓰기
UsePreviousAppDir=yes
UsePreviousTasks=yes

[Languages]
Name: "korean"; MessagesFile: "compiler:Languages\Korean.isl"

[Tasks]
Name: "desktopicon"; Description: "바탕화면 바로가기 만들기"; GroupDescription: "추가 아이콘:"
Name: "startupauto"; Description: "Windows 시작 시 자동 실행"; GroupDescription: "시작 옵션:"; Flags: unchecked
Name: "firewallrule"; Description: "Windows 방화벽 예외 등록 (localhost:5577)"; GroupDescription: "방화벽:"; Flags: unchecked

[Files]
Source: "dist\evaltax.exe"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\evaltax"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\제거"; Filename: "{uninstallexe}"
Name: "{autodesktop}\evaltax"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
; 방화벽 예외 (선택, 관리자 권한 필요 시 사용자 elevation)
Filename: "netsh"; Parameters: "advfirewall firewall add rule name=""evaltax"" dir=in action=allow program=""{app}\{#MyAppExeName}"" enable=yes profile=any"; Flags: runhidden; Tasks: firewallrule
; 시작 시 자동 실행 (선택, HKCU)
Filename: "{cmd}"; Parameters: "/C reg add HKCU\Software\Microsoft\Windows\CurrentVersion\Run /v evaltax /t REG_SZ /d ""\""{app}\{#MyAppExeName}\"""" /f"; Flags: runhidden; Tasks: startupauto
; 설치 후 즉시 실행
Filename: "{app}\{#MyAppExeName}"; Description: "지금 evaltax 실행"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "netsh"; Parameters: "advfirewall firewall delete rule name=""evaltax"""; Flags: runhidden
Filename: "{cmd}"; Parameters: "/C reg delete HKCU\Software\Microsoft\Windows\CurrentVersion\Run /v evaltax /f"; Flags: runhidden

[UninstallDelete]
; 자동 업데이트 잔여 파일 정리
Type: files; Name: "{app}\evaltax.exe.new"
Type: files; Name: "{app}\evaltax.exe.new.version"
Type: files; Name: "{app}\_evaltax_apply_update.bat"
