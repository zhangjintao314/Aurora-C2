param(
    [string]$HostName = 'localhost',
    [string]$OutDir = 'certs'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$absOut = Join-Path $root $OutDir
New-Item -ItemType Directory -Force -Path $absOut | Out-Null

$openssl = Get-Command openssl -ErrorAction SilentlyContinue
if (-not $openssl) {
    throw 'openssl was not found. Install OpenSSL (Git for Windows includes it) or use certificates from your CA.'
}
& $openssl.Source req -x509 -newkey rsa:2048 -nodes `
    -keyout (Join-Path $absOut 'privkey.pem') `
    -out (Join-Path $absOut 'fullchain.pem') `
    -days 365 `
    -subj "/CN=$HostName" `
    -addext "subjectAltName=DNS:$HostName"
if ($LASTEXITCODE -ne 0) { throw 'openssl failed' }
Write-Host "Self-signed certificate written to $absOut"
Write-Host 'For a lab only. Use a trusted certificate in production.'
