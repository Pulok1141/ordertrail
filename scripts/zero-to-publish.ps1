<#
.SYNOPSIS
    OrderTrail Zero-to-Publish Automation Script (Windows PowerShell)

.DESCRIPTION
    Orchestrates the complete OrderTrail lifecycle from zero (toolchain checks,
    git & folder bootstrap, .env generation) through local dev, testing,
    100-conversation evaluation, production builds, Dockerization, and publishing.

.EXAMPLE
    .\scripts\zero-to-publish.ps1 -Stage all -DryRun
    .\scripts\zero-to-publish.ps1 -Stage init
    .\scripts\zero-to-publish.ps1 -Stage test
    .\scripts\zero-to-publish.ps1 -Stage publish -Version "v0.1.0"
#>

[CmdletBinding()]
param(
    [ValidateSet("init", "dev", "test", "eval", "build", "publish", "all")]
    [string]$Stage = "init",

    [string]$Version = "v0.1.0",

    [string]$Registry = $env:CONTAINER_REGISTRY,

    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$BackendDir = Join-Path $RootDir "backend"
$FrontendDir = Join-Path $RootDir "frontend"
$EvalDir = Join-Path $RootDir "evaluation"

function Write-Section([string]$Title) {
    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host "  OrderTrail :: $Title" -ForegroundColor Cyan
    Write-Host "============================================================" -ForegroundColor Cyan
}

function Write-Info([string]$Msg) {
    Write-Host "  [INFO] $Msg" -ForegroundColor Gray
}

function Write-Ok([string]$Msg) {
    Write-Host "  [ OK ] $Msg" -ForegroundColor Green
}

function Write-Warn([string]$Msg) {
    Write-Host "  [WARN] $Msg" -ForegroundColor Yellow
}

function Invoke-Step([string]$Description, [scriptblock]$Action) {
    if ($DryRun) {
        Write-Host "  [DRY-RUN] $Description" -ForegroundColor Magenta
        return
    }
    Write-Info $Description
    & $Action
    if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
        throw "Step failed (exit code $LASTEXITCODE): $Description"
    }
}

function Test-Tool([string]$Command, [string]$Label, [bool]$Required = $true) {
    $cmd = Get-Command $Command -ErrorAction SilentlyContinue
    if ($cmd) {
        Write-Ok "$Label found ($($cmd.Source))"
        return $true
    }
    if ($Required) {
        Write-Warn "$Label ('$Command') not found on PATH."
    } else {
        Write-Info "$Label ('$Command') not found (optional)."
    }
    return $false
}

function Stage-Init {
    Write-Section "Stage 0: Init & Workspace Bootstrap"

    Test-Tool -Command "git" -Label "Git" -Required $true | Out-Null
    Test-Tool -Command "python" -Label "Python 3.12+" -Required $true | Out-Null
    Test-Tool -Command "node" -Label "Node.js 20+" -Required $true | Out-Null
    Test-Tool -Command "docker" -Label "Docker" -Required $false | Out-Null
    Test-Tool -Command "gh" -Label "GitHub CLI" -Required $false | Out-Null

    if (-not (Test-Path (Join-Path $RootDir ".git"))) {
        Invoke-Step "Initialize Git repository on branch 'main'" {
            Push-Location $RootDir
            try { git init -b main } finally { Pop-Location }
        }
    } else {
        Write-Ok "Git repository already initialized."
    }

    $dirs = @(
        "backend\app\ai",
        "backend\app\api",
        "backend\app\db",
        "backend\app\orders",
        "backend\tests",
        "frontend\src\components\layout",
        "frontend\src\components\inbox",
        "frontend\src\components\chat",
        "frontend\src\components\order",
        "frontend\src\components\replay",
        "frontend\src\hooks",
        "frontend\src\lib",
        "frontend\src\locales",
        "frontend\src\store",
        "frontend\src\styles",
        "evaluation\conversations",
        "evaluation\adversarial",
        ".github\workflows"
    )

    foreach ($rel in $dirs) {
        $full = Join-Path $RootDir $rel
        if (-not (Test-Path $full)) {
            Invoke-Step "Create directory $rel" {
                New-Item -ItemType Directory -Path $full -Force | Out-Null
            }
        }
    }

    $envExample = Join-Path $RootDir ".env.example"
    if (-not (Test-Path $envExample)) {
        Invoke-Step "Generate .env.example template" {
            @"
# OrderTrail Environment Configuration
APP_ENV=development
APP_VERSION=0.1.0
API_PORT=8000
FRONTEND_PORT=5173

# PostgreSQL
DATABASE_URL=postgresql+asyncpg://ordertrail:ordertrail@localhost:5432/ordertrail

# AI Provider
AI_PROVIDER=gemini
GEMINI_API_KEY=replace_me
AI_MODEL=gemini-2.5-flash

# Deterministic Delivery Pricing (BDT)
DELIVERY_FEE_DHAKA_INSIDE=60
DELIVERY_FEE_DHAKA_OUTSIDE=120

# Publishing
CONTAINER_REGISTRY=ghcr.io/your-org
IMAGE_PREFIX=ordertrail
"@ | Set-Content -Path $envExample -Encoding UTF8
        }
    } else {
        Write-Ok ".env.example already exists."
    }

    $envFile = Join-Path $RootDir ".env"
    if (-not (Test-Path $envFile)) {
        Invoke-Step "Copy .env.example -> .env" {
            Copy-Item -Path $envExample -Destination $envFile
        }
    }

    Write-Ok "Init stage complete."
}

function Stage-Dev {
    Write-Section "Stage 1: Local Development Stack"

    $compose = Join-Path $RootDir "docker-compose.yml"
    if (Test-Path $compose) {
        Invoke-Step "Start PostgreSQL via Docker Compose" {
            Push-Location $RootDir
            try { docker compose up -d db } finally { Pop-Location }
        }
    } else {
        Write-Warn "docker-compose.yml not found yet; skipping PostgreSQL container startup."
    }

    if (Test-Path (Join-Path $BackendDir "alembic.ini")) {
        Invoke-Step "Run Alembic database migrations" {
            Push-Location $BackendDir
            try { alembic upgrade head } finally { Pop-Location }
        }
    } else {
        Write-Warn "backend/alembic.ini not found yet; skipping migrations."
    }

    if (Test-Path (Join-Path $BackendDir "app\db\seed.py")) {
        Invoke-Step "Seed demo catalog & synthetic Banglish threads" {
            Push-Location $BackendDir
            try { python -m app.db.seed } finally { Pop-Location }
        }
    } else {
        Write-Warn "backend/app/db/seed.py not found yet; skipping seed."
    }

    Write-Info "Start dev servers in two terminals:"
    Write-Info "  Backend : cd backend; uvicorn app.main:app --reload --port 8000"
    Write-Info "  Frontend: cd frontend; pnpm dev"
}

function Get-BackendPython {
    $venvPy = Join-Path $BackendDir ".venv\Scripts\python.exe"
    if (Test-Path $venvPy) { return $venvPy }
    return "python"
}

function Get-NodePm {
    if (Get-Command "pnpm.cmd" -ErrorAction SilentlyContinue) { return "pnpm.cmd" }
    return "npm.cmd"
}

function Stage-Test {
    Write-Section "Stage 2: Quality Gate (Lint, Typecheck & Tests)"

    if (Test-Path (Join-Path $BackendDir "pyproject.toml")) {
        $py = Get-BackendPython
        Invoke-Step "Run backend tests (pytest)" {
            Push-Location $BackendDir
            try { & $py -m pytest -q } finally { Pop-Location }
        }
    } else {
        Write-Warn "backend/pyproject.toml not found yet; skipping backend tests."
    }

    if (Test-Path (Join-Path $FrontendDir "package.json")) {
        $pm = Get-NodePm
        Invoke-Step "Run frontend lint & typecheck ($pm)" {
            Push-Location $FrontendDir
            try {
                & $pm run lint
                & $pm run typecheck
            } finally { Pop-Location }
        }
        Invoke-Step "Run frontend unit tests ($pm)" {
            Push-Location $FrontendDir
            try { & $pm test -- --run } finally { Pop-Location }
        }
    } else {
        Write-Warn "frontend/package.json not found yet; skipping frontend tests."
    }

    Write-Ok "Test stage complete."
}

function Stage-Eval {
    Write-Section "Stage 3: 100-Conversation Accuracy & Security Evaluation"

    $evalScript = Join-Path $EvalDir "run_eval.py"
    if (Test-Path $evalScript) {
        $py = Get-BackendPython
        Invoke-Step "Run OrderTrail evaluation benchmark & security suite" {
            Push-Location $RootDir
            try {
                & $py evaluation/run_eval.py --compare-baseline --min-accuracy 0.92 --output evaluation/report.md
            } finally { Pop-Location }
        }
    } else {
        Write-Warn "evaluation/run_eval.py not found yet; skipping benchmark."
    }

    Write-Ok "Eval stage complete."
}

function Stage-Build {
    Write-Section "Stage 4: Production Build & Docker Images ($Version)"

    if (Test-Path (Join-Path $FrontendDir "package.json")) {
        $pm = Get-NodePm
        Invoke-Step "Build production frontend bundle ($pm run build)" {
            Push-Location $FrontendDir
            try { & $pm run build } finally { Pop-Location }
        }
    } else {
        Write-Warn "frontend/package.json not found yet; skipping frontend build."
    }

    $prefix = if ($Registry) { "$Registry/ordertrail" } else { "ordertrail" }

    if (Test-Path (Join-Path $BackendDir "Dockerfile")) {
        Invoke-Step "Build backend Docker image ($prefix-api:$Version)" {
            docker build -t "${prefix}-api:${Version}" -t "${prefix}-api:latest" $BackendDir
        }
    } else {
        Write-Warn "backend/Dockerfile not found yet; skipping backend image build."
    }

    if (Test-Path (Join-Path $FrontendDir "Dockerfile")) {
        Invoke-Step "Build frontend Docker image ($prefix-web:$Version)" {
            docker build -t "${prefix}-web:${Version}" -t "${prefix}-web:latest" $FrontendDir
        }
    } else {
        Write-Warn "frontend/Dockerfile not found yet; skipping frontend image build."
    }

    Write-Ok "Build stage complete."
}

function Stage-Publish {
    Write-Section "Stage 5: Release Gate, Tag & Publish ($Version)"

    if ($Version -notmatch '^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') {
        throw "Version '$Version' must follow SemVer with leading 'v' (e.g., v0.1.0 or v1.0.0-rc.1)."
    }

    Stage-Test
    Stage-Eval
    Stage-Build

    if (-not $DryRun) {
        Push-Location $RootDir
        try {
            $status = git status --porcelain
            if ($status) {
                throw "Working tree is not clean. Commit or stash changes before publishing."
            }
        } finally { Pop-Location }
    }

    $prefix = if ($Registry) { "$Registry/ordertrail" } else { "" }
    if ($prefix) {
        Invoke-Step "Push Docker images to $Registry" {
            docker push "${prefix}-api:${Version}"
            docker push "${prefix}-api:latest"
            docker push "${prefix}-web:${Version}"
            docker push "${prefix}-web:latest"
        }
    } else {
        Write-Info "CONTAINER_REGISTRY not set; skipping Docker registry push."
    }

    Invoke-Step "Create and push annotated Git tag $Version" {
        Push-Location $RootDir
        try {
            git tag -a $Version -m "OrderTrail release $Version"
            git push origin $Version
        } finally { Pop-Location }
    }

    if (Get-Command "gh" -ErrorAction SilentlyContinue) {
        Invoke-Step "Create GitHub Release $Version" {
            Push-Location $RootDir
            try {
                gh release create $Version --title "OrderTrail $Version" --generate-notes
            } finally { Pop-Location }
        }
    } else {
        Write-Info "GitHub CLI ('gh') not found; create the GitHub Release manually for tag $Version."
    }

    Write-Ok "Publish stage complete for $Version!"
}

switch ($Stage) {
    "init"    { Stage-Init }
    "dev"     { Stage-Dev }
    "test"    { Stage-Test }
    "eval"    { Stage-Eval }
    "build"   { Stage-Build }
    "publish" { Stage-Publish }
    "all"     {
        Stage-Init
        Stage-Publish
    }
}
