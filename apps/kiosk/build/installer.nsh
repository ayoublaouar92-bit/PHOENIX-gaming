!define NOXUS_KIOSK_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define NOXUS_KIOSK_RUN_NAME "Noxus Kiosk"

!macro customInstall
  WriteRegStr HKCU "${NOXUS_KIOSK_RUN_KEY}" "${NOXUS_KIOSK_RUN_NAME}" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
!macroend

!macro customUnInstall
  ReadRegStr $0 HKCU "${NOXUS_KIOSK_RUN_KEY}" "${NOXUS_KIOSK_RUN_NAME}"
  StrCpy $1 '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  ${If} $0 == $1
    DeleteRegValue HKCU "${NOXUS_KIOSK_RUN_KEY}" "${NOXUS_KIOSK_RUN_NAME}"
  ${EndIf}
  ${IfNot} ${isUpdated}
    IfSilent noxus_keep_pairing
    IfFileExists "$APPDATA\Noxus Kiosk\station.json" noxus_confirm_pairing
    IfFileExists "$APPDATA\noxus-kiosk\station.json" noxus_confirm_pairing noxus_keep_pairing
    noxus_confirm_pairing:
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also remove the saved pairing for this Windows account?" IDNO noxus_keep_pairing
      Delete "$APPDATA\Noxus Kiosk\station.json"
      Delete "$APPDATA\noxus-kiosk\station.json"
    noxus_keep_pairing:
  ${EndIf}
!macroend
