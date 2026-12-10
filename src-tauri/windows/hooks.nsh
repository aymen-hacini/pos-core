; Lets other tills in the shop reach this one when "Share this till" is on
; (Settings > Several tills). Private and domain networks only, this program only.
!macro NSIS_HOOK_POSTINSTALL
  nsExec::Exec 'netsh advfirewall firewall delete rule name="${PRODUCTNAME} - caisses du magasin"'
  nsExec::Exec 'netsh advfirewall firewall add rule name="${PRODUCTNAME} - caisses du magasin" dir=in action=allow protocol=TCP localport=47800 profile=private,domain program="$INSTDIR\${MAINBINARYNAME}.exe"'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  nsExec::Exec 'netsh advfirewall firewall delete rule name="${PRODUCTNAME} - caisses du magasin"'
!macroend
