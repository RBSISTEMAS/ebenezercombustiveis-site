<#
  Cria a tarefa "Ebenezer Pontos - enviar XML" no Agendador de Tarefas do Windows,
  rodando enviar-xml.ps1 de hora em hora. Execute UMA vez, como Administrador:
    powershell -ExecutionPolicy Bypass -File .\instalar-tarefa.ps1
#>
$ErrorActionPreference = 'Stop'
$aqui   = Split-Path -Parent $MyInvocation.MyCommand.Path
$script = Join-Path $aqui 'enviar-xml.ps1'
$nome   = 'Ebenezer Pontos - enviar XML'

$acao    = New-ScheduledTaskAction -Execute 'powershell.exe' `
           -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$script`"" -WorkingDirectory $aqui
$gatilho = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
           -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Days 3650)
$ajustes = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries `
           -ExecutionTimeLimit (New-TimeSpan -Minutes 50) -MultipleInstances IgnoreNew
$quem    = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest

Register-ScheduledTask -TaskName $nome -Action $acao -Trigger $gatilho -Settings $ajustes -Principal $quem -Force | Out-Null
Write-Output "Tarefa '$nome' criada: roda $script de hora em hora."
Write-Output "Para testar agora: Start-ScheduledTask -TaskName '$nome'  (veja enviar-xml.log)"
