# Runs MITHRA on this computer and gives it a public HTTPS address through Tailscale Funnel.
#   start:  powershell -ExecutionPolicy Bypass -File scripts\host-laptop.ps1
#   stop:   powershell -ExecutionPolicy Bypass -File scripts\host-laptop.ps1 -Stop   (closes the public address)
# Uses HTTPS port 8443, so another app published on the usual port is left alone. Keep this window open.
param([switch]$Stop)
$port = 8443
$ts = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
if (-not $ts) { $ts = 'C:\Program Files\Tailscale\tailscale.exe' }
if ($Stop) { & $ts funnel --https=$port off; exit $LASTEXITCODE }

if (Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue) { Write-Host 'MITHRA is already running on this computer.'; exit 0 }
# Just after Windows starts, Tailscale may need a moment to connect.
$name = $null
foreach ($i in 1..60) {
  $st = & $ts status --json 2>$null | ConvertFrom-Json
  if ($st.BackendState -eq 'Running' -and $st.Self.DNSName) { $name = $st.Self.DNSName.TrimEnd('.'); break }
  Start-Sleep 3
}
if (-not $name) { Write-Host 'Tailscale is not signed in on this computer.'; exit 1 }
$url = "https://${name}:$port"
Set-Location (Split-Path $PSScriptRoot -Parent)
$env:NODE_ENV = 'production'
$env:API_HOST = '127.0.0.1'   # only Tailscale reaches it, never the Wi-Fi
$env:PUBLIC_URL = $url
$env:MAPPLS_PROXY_ALLOWED_ORIGINS = "$url,http://localhost:8787,http://127.0.0.1:8787"
$host.UI.RawUI.WindowTitle = 'MITHRA server - keep open'
& $ts funnel --bg --https=$port http://127.0.0.1:8787
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "MITHRA is public at $url  (keep this window open)"
while ($true) {
  npm start
  Write-Host 'The server stopped. Starting it again in 5 seconds. Close this window to stop it for good.'
  Start-Sleep 5
}
