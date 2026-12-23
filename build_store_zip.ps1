# LiSpeak — Empacotador Oficial para Chrome Web Store (Build Limpo e Seguro)
$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$distDir = Join-Path $root "dist"
$stagingDir = Join-Path $distDir "staging"
$zipPath = Join-Path $distDir "lispeak-chrome-store.zip"

if (Test-Path $stagingDir) { Remove-Item $stagingDir -Recurse -Force }
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
New-Item -ItemType Directory -Path $stagingDir -Force | Out-Null

$files = @(
  "manifest.json",
  "background.js",
  "content.js",
  "content.css",
  "page-bridge.js",
  "popup.html",
  "popup.css",
  "popup.js"
)

foreach ($f in $files) {
  Copy-Item (Join-Path $root $f) (Join-Path $stagingDir $f)
}
Copy-Item (Join-Path $root "icons") (Join-Path $stagingDir "icons") -Recurse

# Restringe host_permissions no manifest empacotado para a Chrome Web Store (remove wildcards e 127.0.0.1 se Cloud URL estiver configurada)
$bg = Get-Content (Join-Path $root "background.js") -Raw
$cloudMatch = [regex]::Match($bg, "const DEFAULT_CLOUD_API_URL = '([^']*)';")
$cloudUrl = if ($cloudMatch.Success) { $cloudMatch.Groups[1].Value.Trim() } else { "" }

$manifestPath = Join-Path $stagingDir "manifest.json"
$manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
if ($cloudUrl -and $cloudUrl.StartsWith("https://")) {
  $uri = [System.Uri]$cloudUrl
  $exactHost = "$($uri.Scheme)://$($uri.Host)/*"
  $manifest.host_permissions = @(
    "https://www.youtube.com/*",
    "https://translate.googleapis.com/*",
    $exactHost
  )
  $jsonOut = $manifest | ConvertTo-Json -Depth 10
  [System.IO.File]::WriteAllText($manifestPath, $jsonOut, (New-Object System.Text.UTF8Encoding $false))
  Write-Output "MANIFEST_HARDENED: host_permissions restrito a $exactHost"
} else {
  Write-Warning "ATENCAO: DEFAULT_CLOUD_API_URL ainda esta vazio em background.js. Antes de enviar para a Chrome Web Store, preencha com a URL HTTPS oficial do seu backend e rode este script novamente."
}

Compress-Archive -Path (Join-Path $stagingDir "*") -DestinationPath $zipPath -Force
Remove-Item $stagingDir -Recurse -Force

$sizeKb = [Math]::Round((Get-Item $zipPath).Length / 1KB, 1)
Write-Output "PACOTE PRONTO: $zipPath ($sizeKb KB)"
