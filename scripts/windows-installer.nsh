!macro customInstall
  # Retire the old Council Desk shortcut while keeping the optional Research Desk link.
  ${if} $keepShortcuts == "true"
  ${andIf} $oldDesktopLink != $newDesktopLink
  ${andIf} ${FileExists} "$oldDesktopLink"
    WinShell::UninstShortcut "$oldDesktopLink"
    Delete "$oldDesktopLink"
  ${endIf}
  ${ifNot} ${FileExists} "$newStartMenuLink"
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  ${endIf}
  CreateShortCut "$INSTDIR\卸载研读台.lnk" "$INSTDIR\${UNINSTALL_FILENAME}" "" "$INSTDIR\${UNINSTALL_FILENAME}" 0 "" "" "卸载研读台并保留科研数据"
  !ifdef APP_INSTALLER_STORE_FILE
    # Manual upgrades do not use electron-builder's cached installer.
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endIf}
    Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
    ${GetParent} "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}" $0
    RMDir "$0"
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endIf}
  !endif
!macroend

!macro customFinishPage
  Function CreateOptionalDesktopShortcut
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  FunctionEnd

  Function StartResearchDesk
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "创建桌面快捷方式"
  !define MUI_FINISHPAGE_RUN_FUNCTION CreateOptionalDesktopShortcut
  !define MUI_FINISHPAGE_RUN_NOTCHECKED
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "立即启动研读台"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION StartResearchDesk
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
  !insertmacro MUI_PAGE_FINISH
!macroend

!macro customUnWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "卸载研读台"
  !define MUI_WELCOMEPAGE_TEXT "继续后将卸载研读台应用。论文、译稿、讨论记录和模型设置会保留在当前 Windows 用户的数据目录。"
  !insertmacro MUI_UNPAGE_WELCOME
!macroend

!macro customUnInstall
  ${ifNot} ${isKeepShortcuts}
    WinShell::UninstShortcut "$oldDesktopLink"
    Delete "$oldDesktopLink"
  ${endIf}
!macroend
