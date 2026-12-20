param(
    [switch]$WithFrontend,
    # Optional: also build Linux server binary for container-less deployment.
    [switch]$LinuxServer
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

function Find-Go {
    $local = Join-Path $root '.tools\go\bin\go.exe'
    if (Test-Path $local) { return @{ Exe = $local; Root = (Join-Path $root '.tools\go') } }
    $cmd = Get-Command go -ErrorAction SilentlyContinue
    if ($cmd) { return @{ Exe = $cmd.Source; Root = (Split-Path -Parent (Split-Path -Parent $cmd.Source)) } }
    throw 'Go toolchain not found. Install Go 1.25+ or extract it to .tools\go.'
}

$goInfo = Find-Go
$go = $goInfo.Exe
$env:GOROOT = $goInfo.Root
$env:PATH = (Join-Path $goInfo.Root 'bin') + ';' + $env:PATH
$env:GOPATH = Join-Path $root '.gopath'
$env:GOCACHE = Join-Path $root '.gocache'
if (-not $env:GOPROXY) { $env:GOPROXY = 'https://goproxy.cn,direct' }

$dist = Join-Path $root 'dist'
$data = Join-Path $root 'data'
$agentExe = Join-Path $dist 'agent-template.exe'
$builderExe = Join-Path $dist 'aurora-builder.exe'
New-Item -ItemType Directory -Force -Path $dist, $data, $env:GOPATH, $env:GOCACHE | Out-Null

Push-Location $root
try {
    Write-Host '==> building aurora-server.exe'
    $env:GOOS = 'windows'; $env:GOARCH = 'amd64'; $env:CGO_ENABLED = '0'
    & $go build -trimpath -ldflags '-s -w' -o (Join-Path $dist 'aurora-server.exe') ./server/cmd/aurora-server
    if ($LASTEXITCODE -ne 0) { throw 'server build failed' }

    Write-Host '==> building agent-template.exe'
    Push-Location (Join-Path $root 'agent')
    try {
        & $go build -trimpath -ldflags '-s -w' -o $agentExe ./cmd/aurora-agent
        Write-Host ("    agent build exit=$LASTEXITCODE exists=$(Test-Path -LiteralPath $agentExe)")
        if ($LASTEXITCODE -ne 0) { throw 'agent build failed' }
        & $go build -trimpath -ldflags '-s -w' -o $builderExe ./cmd/aurora-builder
        if ($LASTEXITCODE -ne 0) { throw 'builder build failed' }
    } finally { Pop-Location }

    if (-not (Test-Path -LiteralPath $agentExe)) { throw "agent template was not produced at $agentExe" }
    Copy-Item -LiteralPath $agentExe -Destination (Join-Path $data 'agent-template.exe') -Force

    if ($LinuxServer) {
        Write-Host '==> building linux server binary'
        $env:GOOS = 'linux'; $env:GOARCH = 'amd64'; $env:CGO_ENABLED = '0'
        & $go build -trimpath -ldflags '-s -w' -o (Join-Path $dist 'aurora-server-linux-amd64') ./server/cmd/aurora-server
        if ($LASTEXITCODE -ne 0) { throw 'linux server build failed' }
        $env:GOOS = 'windows'
    }

    if ($WithFrontend) {
        Write-Host '==> building frontend'
        Push-Location (Join-Path $root 'frontend')
        try {
            if (Test-Path 'package-lock.json') { & npm ci } else { & npm install }
            if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
            & npm run build
            if ($LASTEXITCODE -ne 0) { throw 'frontend build failed' }
        } finally { Pop-Location }
    }
} finally {
    Pop-Location
}

Get-ChildItem $dist | Select-Object Name, Length
