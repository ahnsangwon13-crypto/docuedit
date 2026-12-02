; Skips the running-process check. It can block reinstall on a process the user cannot see; locked files still surface as NSIS errors.
!macro customCheckAppRunning
!macroend

; Runs before any install/uninstall step. An app.asar held open by another process (e.g. an IDE helper) cannot be renamed, and the NSIS upgrade path would otherwise loop on a misleading "DocuEdit cannot be closed" dialog with partial changes.
!macro customInit
  ${If} ${FileExists} "$INSTDIR\resources\app.asar"
    ClearErrors
    Rename "$INSTDIR\resources\app.asar" "$INSTDIR\resources\app.asar.probe"
    ${If} ${Errors}
      MessageBox MB_OK|MB_ICONEXCLAMATION|MB_TOPMOST "DocuEdit 파일이 다른 프로그램에서 사용 중이므로 설치를 진행할 수 없습니다. 파일을 열고 있는 프로그램(예: Cursor)을 종료한 뒤 다시 실행해 주세요.$\r$\n$\r$\nDocuEdit files are in use by another program and cannot be replaced. Close the program holding them (for example Cursor) and run the installer again."
      Quit
    ${Else}
      Rename "$INSTDIR\resources\app.asar.probe" "$INSTDIR\resources\app.asar"
    ${EndIf}
  ${EndIf}
!macroend
