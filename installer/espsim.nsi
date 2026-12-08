; ESPSIM installer (NSIS). Per-user install: no admin rights needed.
; Installs to %LOCALAPPDATA%\Programs\ESPSIM with Start menu and desktop
; shortcuts and an entry in Settings > Apps for uninstalling.
Unicode true
!include "MUI2.nsh"

!define APPNAME "ESPSIM"
!define VERSION "1.0.0"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ESPSIM"

Name "${APPNAME} ${VERSION}"
OutFile "..\out\ESPSIM-Setup-${VERSION}-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\ESPSIM"
InstallDirRegKey HKCU "Software\ESPSIM" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma

!define MUI_ICON "..\desktop\icons\icon.ico"
!define MUI_UNICON "..\desktop\icons\icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\espsim.exe"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  SetOutPath "$INSTDIR"
  File "..\desktop\target\x86_64-pc-windows-gnu\release\espsim.exe"
  File "..\desktop\target\x86_64-pc-windows-gnu\release\WebView2Loader.dll"
  SetOutPath "$INSTDIR\arduino-cli"
  File "..\vendor\arduino-cli\arduino-cli.exe"
  SetOutPath "$INSTDIR\licenses"
  File "licenses\*.txt"
  SetOutPath "$INSTDIR"

  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\ESPSIM"
  CreateShortcut "$SMPROGRAMS\ESPSIM\ESPSIM.lnk" "$INSTDIR\espsim.exe"
  CreateShortcut "$DESKTOP\ESPSIM.lnk" "$INSTDIR\espsim.exe"

  WriteRegStr HKCU "Software\ESPSIM" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "ESPSIM"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "ESPSIM"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\espsim.exe"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1

  ; ESPSIM draws its window with Microsoft Edge WebView2, built into
  ; Windows 11 and most Windows 10 PCs. Warn if it is missing.
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  ReadRegStr $1 HKCU "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" "pv"
  StrCmp "$0$1" "" 0 +2
    MessageBox MB_OK "ESPSIM needs the Microsoft Edge WebView2 Runtime, which this PC does not seem to have. Install it from Microsoft's website (search 'WebView2 Runtime'), then start ESPSIM."
SectionEnd

Section "Uninstall"
  Delete "$INSTDIR\espsim.exe"
  Delete "$INSTDIR\WebView2Loader.dll"
  RMDir /r "$INSTDIR\arduino-cli"
  RMDir /r "$INSTDIR\licenses"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\ESPSIM\ESPSIM.lnk"
  RMDir "$SMPROGRAMS\ESPSIM"
  Delete "$DESKTOP\ESPSIM.lnk"
  DeleteRegKey HKCU "${UNINSTKEY}"
  DeleteRegKey HKCU "Software\ESPSIM"
  ; Your projects live in the app's WebView storage and build folder
  ; (%LOCALAPPDATA%\app.espsim.desktop). They are kept, so a reinstall finds them.
SectionEnd
