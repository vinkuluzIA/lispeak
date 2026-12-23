# LiSpeak — Sincronizador Profissional (Desenvolvedor -> Cliente + Chrome Web Store)
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$devDir = Join-Path $root "desenvolvedor"
$cliDir = Join-Path $root "cliente"
$cliExtDir = Join-Path $cliDir "03_Extensao_LiSpeak"
$cliZip = Join-Path $cliDir "03_LiSpeak_Extensao_Chrome_Edge.zip"

New-Item -ItemType Directory -Path $devDir -Force | Out-Null
New-Item -ItemType Directory -Path $cliDir -Force | Out-Null

# 1. Atualiza pasta limpa da extensao para o cliente
if (Test-Path $cliExtDir) { Remove-Item $cliExtDir -Recurse -Force }
New-Item -ItemType Directory -Path $cliExtDir -Force | Out-Null

$extFiles = @(
  "manifest.json",
  "background.js",
  "content.js",
  "content.css",
  "page-bridge.js",
  "popup.html",
  "popup.css",
  "popup.js"
)
foreach ($f in $extFiles) {
  Copy-Item (Join-Path $root $f) (Join-Path $cliExtDir $f) -Force
}
Copy-Item (Join-Path $root "icons") (Join-Path $cliExtDir "icons") -Recurse -Force

# 2. Gera ZIP pronto para entregar ao cliente
if (Test-Path $cliZip) { Remove-Item $cliZip -Force }
Compress-Archive -Path (Join-Path $cliExtDir "*") -DestinationPath $cliZip -Force

# 3. Sincroniza espelhos tecnicos dentro de desenvolvedor/
foreach ($folder in @("backend", "landing", "store_assets", "docs", "server")) {
  $src = Join-Path $root $folder
  $dst = Join-Path $devDir $folder
  if (Test-Path $src) {
    if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
    Copy-Item $src $dst -Recurse -Force
  }
}

Write-Output "SINCRONIZACAO CONCLUIDA!"
Write-Output "  -> Cliente: $cliExtDir"
Write-Output "  -> ZIP Cliente: $cliZip"
Write-Output "  -> Desenvolvedor: $devDir"
