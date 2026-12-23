# LiSpeak — Gerador Rápido de Chave Pro (Para vendas no Pix, Mercado Livre ou Hotmart)
param(
  [string]$ApiUrl = "",
  [string]$AdminSecret = "",
  [string]$Email = "",
  [int]$Dias = 365
)

Write-Host "==============================================" -ForegroundColor Yellow
Write-Host "   LISPEAK PRO — GERADOR DE CHAVE DE CLIENTE  " -ForegroundColor Yellow
Write-Host "==============================================" -ForegroundColor Yellow

if (-not $ApiUrl) {
  $ApiUrl = Read-Host "URL da sua Cloud API (ex: https://lispeak-api.onrender.com)"
}
$ApiUrl = $ApiUrl.TrimEnd("/")

if (-not $AdminSecret) {
  $AdminSecret = Read-Host "Sua senha ADMIN_SECRET do servidor"
}
if (-not $Email) {
  $Email = Read-Host "E-mail do cliente"
}
$diasInput = Read-Host "Validade em dias (Enter para 365 dias / Anual, ou digite 30 para Mensal)"
if ($diasInput -match '^\d+$') { $Dias = [int]$diasInput }

$expiresAt = (Get-Date).ToUniversalTime().AddDays($Dias).ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
$body = @{ email = $Email; expiresAt = $expiresAt } | ConvertTo-Json

try {
  $res = Invoke-RestMethod -Uri "$ApiUrl/v1/admin/licenses" -Method Post `
    -Headers @{ "X-Admin-Secret" = $AdminSecret; "Content-Type" = "application/json" } `
    -Body $body

  $chave = $res.license.key
  $msg = @"
Pagamento confirmado! Muito obrigado por escolher o LiSpeak Pro!

Sua Chave Exclusiva Pro: $chave
Validade: $Dias dias (ativa em ate 5 computadores)

Como ativar (10 segundos):
1. Clique no icone dourado do LiSpeak no Chrome/Edge
2. Clique em "Chave Pro"
3. Cole a chave acima e clique em "Ativar"

Qualquer duvida estou a disposicao!
"@

  Set-Clipboard -Value $msg
  Write-Host ""
  Write-Host "CHAVE GERADA COM SUCESSO: $chave" -ForegroundColor Green
  Write-Host "Mensagem pronta de entrega COPIADA para sua area de transferencia (Ctrl + V no WhatsApp/ML)!" -ForegroundColor Cyan
} catch {
  Write-Host "Erro ao gerar chave: $($_.Exception.Message)" -ForegroundColor Red
}
