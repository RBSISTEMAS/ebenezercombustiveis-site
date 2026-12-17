<#
  Ebenezer Pontos — envia os XMLs de NFC-e do posto para o sistema de pontos.
  Roda de hora em hora pelo Agendador de Tarefas (veja instalar-tarefa.ps1).

  - Lê config.json na mesma pasta deste arquivo.
  - Procura *.xml (inclusive subpastas) modificados nos últimos "diasParaTras" dias.
  - Envia só os que ainda não foram aceitos (lista em enviados.txt).
  - Recusa definitiva do servidor (422: nota de teste, de outro posto etc.) também
    entra na lista, para não reenviar sempre. Falha de rede/servidor tenta de novo
    na próxima hora.
  Compatível com Windows PowerShell 5.1 e PowerShell 7.
#>
$ErrorActionPreference = 'Stop'
$aqui      = Split-Path -Parent $MyInvocation.MyCommand.Path
$cfgPath   = Join-Path $aqui 'config.json'
$enviados  = Join-Path $aqui 'enviados.txt'
$logPath   = Join-Path $aqui 'enviar-xml.log'

function Log([string]$msg) {
  $linha = '{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $msg
  Add-Content -Path $logPath -Value $linha -Encoding UTF8
  Write-Output $linha
}

# Log não cresce para sempre: acima de 5 MB vira .old
if ((Test-Path $logPath) -and (Get-Item $logPath).Length -gt 5MB) {
  Move-Item -Force $logPath "$logPath.old"
}

if (-not (Test-Path $cfgPath)) { Log "ERRO: falta $cfgPath (copie config.exemplo.json)"; exit 2 }
$cfg = Get-Content -Raw -Encoding UTF8 $cfgPath | ConvertFrom-Json
foreach ($campo in 'pastaXml','url','token') {
  if (-not $cfg.$campo -or $cfg.$campo -match 'CAMINHO|SEU-PROJETO|COLE-AQUI') { Log "ERRO: preencha '$campo' em config.json"; exit 2 }
}
if (-not (Test-Path -LiteralPath $cfg.pastaXml)) { Log "ERRO: pasta não encontrada: $($cfg.pastaXml)"; exit 2 }
$dias = if ($cfg.diasParaTras) { [int]$cfg.diasParaTras } else { 10 }

# Windows PowerShell 5.1 precisa de TLS 1.2 ligado explicitamente
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$feitos = New-Object 'System.Collections.Generic.HashSet[string]'
if (Test-Path $enviados) { Get-Content -Encoding UTF8 $enviados | ForEach-Object { [void]$feitos.Add($_) } }

# Impede duas execuções ao mesmo tempo
$trava = Join-Path $aqui 'enviar-xml.lock'
try { $lock = [IO.File]::Open($trava, 'OpenOrCreate', 'ReadWrite', 'None') }
catch { Log 'Outra execução em andamento; saindo.'; exit 0 }

$limite = (Get-Date).AddDays(-$dias)
$arquivos = Get-ChildItem -LiteralPath $cfg.pastaXml -Recurse -File -Filter *.xml |
  Where-Object { $_.LastWriteTime -ge $limite } | Sort-Object LastWriteTime

$ok = 0; $recusados = 0; $falhas = 0; $pulados = 0
try {
  foreach ($arq in $arquivos) {
    $id = '{0}|{1}' -f $arq.FullName, $arq.Length
    if ($feitos.Contains($id)) { $pulados++; continue }

    # Arquivo ainda sendo gravado pelo AppPosto: deixa para a próxima hora
    if ($arq.LastWriteTime -gt (Get-Date).AddMinutes(-2)) { continue }

    $bytes = [IO.File]::ReadAllBytes($arq.FullName)
    $status = 0; $corpo = ''
    try {
      $resp = Invoke-WebRequest -Uri $cfg.url -Method Post -Body $bytes -UseBasicParsing -TimeoutSec 60 `
        -ContentType 'application/xml; charset=utf-8' -Headers @{ 'x-token-importacao' = $cfg.token }
      $status = [int]$resp.StatusCode; $corpo = $resp.Content
    } catch {
      $r = $_.Exception.Response
      if ($r) {
        $status = [int]$r.StatusCode
        if ($_.ErrorDetails -and $_.ErrorDetails.Message) { $corpo = $_.ErrorDetails.Message }   # PowerShell 7 e 5.1
        else { try { $corpo = (New-Object IO.StreamReader($r.GetResponseStream())).ReadToEnd() } catch { $corpo = '' } }
      } else { $corpo = $_.Exception.Message }
    }

    $corpo = ([string]$corpo -replace '\s+', ' ').Trim()   # uma linha por registro no log
    if ($status -eq 200) {
      Add-Content -Path $enviados -Value $id -Encoding UTF8; [void]$feitos.Add($id); $ok++
      Log "OK   $($arq.Name) $corpo"
    } elseif ($status -eq 422) {
      Add-Content -Path $enviados -Value $id -Encoding UTF8; [void]$feitos.Add($id); $recusados++
      Log "IGN  $($arq.Name) $corpo"
    } elseif ($status -eq 401) {
      Log "ERRO token recusado pelo servidor (confira 'token' em config.json). Parando."; $falhas++; break
    } else {
      $falhas++
      Log "FALHA $($arq.Name) status=$status $corpo (tenta de novo na próxima execução)"
    }
  }
} finally {
  $lock.Close(); Remove-Item -Force $trava -ErrorAction SilentlyContinue
}
Log "Resumo: $ok enviados, $recusados ignorados, $falhas falhas, $pulados já enviados antes."
if ($falhas -gt 0) { exit 1 }
