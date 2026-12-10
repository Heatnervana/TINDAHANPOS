; TindahanPOS NSIS hooks (task T009; FR-002, FR-003, ADR-0003).
; Business data lives in %PROGRAMDATA%\TindahanPOS, outside the program folder.
; Install creates it and grants local Users "Modify" so a standard-user till can write its store DB.
; Uninstall never touches it: business data is preserved (FR-003).

!macro customInstall
  ReadEnvStr $0 PROGRAMDATA
  StrCmp $0 "" 0 +2
    StrCpy $0 "C:\ProgramData"
  CreateDirectory "$0\TindahanPOS"
  CreateDirectory "$0\TindahanPOS\stores"
  ; S-1-5-32-545 = BUILTIN\Users (SID, so it works on non-English Windows).
  nsExec::ExecToLog "$SYSDIR\icacls.exe" "$0\TindahanPOS" /grant *S-1-5-32-545:(OI)(CI)M /T /C /Q
  Pop $1
  DetailPrint "Data folder $0\TindahanPOS prepared (icacls exit $1)"
!macroend

!macro customUnInstall
  ; Intentionally empty: the data folder and every store in it are kept on uninstall (FR-003).
!macroend
