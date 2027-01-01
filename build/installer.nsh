; Registers Nebula JSON as an "Open with" choice. Defaults are left alone.
!macro nebulaRegister EXTENSION
  WriteRegNone HKLM "Software\Classes\${EXTENSION}\OpenWithProgids" "NebulaJSON.Document"
  WriteRegStr HKLM "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" "${EXTENSION}" ""
!macroend

!macro nebulaUnregister EXTENSION
  DeleteRegValue HKLM "Software\Classes\${EXTENSION}\OpenWithProgids" "NebulaJSON.Document"
  DeleteRegKey /ifempty HKLM "Software\Classes\${EXTENSION}\OpenWithProgids"
  DeleteRegKey /ifempty HKLM "Software\Classes\${EXTENSION}"
!macroend

!macro customInstall
  SetRegView 64
  WriteRegStr HKLM "Software\Classes\NebulaJSON.Document" "" "JSON document"
  WriteRegStr HKLM "Software\Classes\NebulaJSON.Document\Application" "ApplicationName" "Nebula JSON"
  WriteRegStr HKLM "Software\Classes\NebulaJSON.Document\DefaultIcon" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr HKLM "Software\Classes\NebulaJSON.Document\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKLM "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "Nebula JSON"
  WriteRegStr HKLM "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  !insertmacro nebulaRegister ".json"
  !insertmacro nebulaRegister ".jsonc"
  !insertmacro nebulaRegister ".geojson"
  !insertmacro nebulaRegister ".webmanifest"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  SetRegView lastused
!macroend

!macro customUnInstall
  SetRegView 64
  !insertmacro nebulaUnregister ".json"
  !insertmacro nebulaUnregister ".jsonc"
  !insertmacro nebulaUnregister ".geojson"
  !insertmacro nebulaUnregister ".webmanifest"
  DeleteRegKey HKLM "Software\Classes\NebulaJSON.Document"
  DeleteRegKey HKLM "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  SetRegView lastused
!macroend
