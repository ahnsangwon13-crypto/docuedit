!macro killDocuEditApp
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /T /IM DocuEdit.exe'
  Pop $0
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /T /IM "DocuEdit 실행.exe"'
  Pop $0
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /T /IM "Uninstall DocuEdit.exe"'
  Pop $0
  Sleep 400
!macroend

!macro unlockDocuEditInstallDir
  SetOutPath "$PLUGINSDIR"
  nsExec::Exec '"$SYSDIR\cmd.exe" /C if exist "$INSTDIR\*.*" attrib -R -S -H /S /D "$INSTDIR\*.*"'
  Pop $0
  nsExec::Exec '"$SYSDIR\cmd.exe" /C if exist "$INSTDIR\DocuEdit.exe" move /Y "$INSTDIR\DocuEdit.exe" "$PLUGINSDIR\DocuEdit.exe.bak"'
  Pop $0
  Delete "$PLUGINSDIR\DocuEdit.exe.bak"
  nsExec::Exec '"$SYSDIR\cmd.exe" /C if exist "$INSTDIR" rmdir /s /q "$INSTDIR"'
  Pop $0
  CreateDirectory "$INSTDIR"
!macroend

!macro removePortableDesktopExe
  Delete "$DESKTOP\DocuEdit 실행.exe"
  Delete "$DESKTOP\DocuEdit실행.exe"
!macroend

!macro customInit
  !insertmacro killDocuEditApp
  !insertmacro removePortableDesktopExe
!macroend

!macro customCheckAppRunning
  !insertmacro killDocuEditApp
  !insertmacro unlockDocuEditInstallDir
!macroend

!macro customUnInstallCheck
  ClearErrors
  Push 0
  Pop $R0
!macroend

!macro customUnInstallCheckCurrentUser
  ClearErrors
  Push 0
  Pop $R0
!macroend

!macro customInstall
  !insertmacro removePortableDesktopExe
!macroend
