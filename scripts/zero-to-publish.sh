#!/usr/bin/env bash
# OrderTrail Zero-to-Publish Automation Script (Linux / macOS / CI)
#
# Usage:
#   ./scripts/zero-to-publish.sh --stage all --dry-run
#   ./scripts/zero-to-publish.sh --stage init
#   ./scripts/zero-to-publish.sh --stage test
#   ./scripts/zero-to-publish.sh --stage publish --version v0.1.0

set -euo pipefail

STAGE="init"
VERSION="v0.1.0"
REGISTRY="${CONTAINER_REGISTRY:-}"
DRY_RUN=false

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
EVAL_DIR="$ROOT_DIR/evaluation"

usage() {
  cat <<EOF
OrderTrail Zero-to-Publish Script

Options:
  --stage <name>      One of: init, dev, test, eval, build, publish, all (default: init)
  --version <semver>  Release tag with leading 'v' (default: v0.1.0)
  --registry <url>    Container registry prefix (e.g. ghcr.io/your-org)
  --dry-run           Preview actions without executing destructive changes
  -h, --help          Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --stage)    STAGE="$2"; shift 2 ;;
    --version)  VERSION="$2"; shift 2 ;;
    --registry) REGISTRY="$2"; shift 2 ;;
    --dry-run)  DRY_RUN=true; shift ;;
    -h|--help)  usage; exit 0 ;;
    *)          echo "Unknown argument: $1" >&2; usage; exit 1 ;;
  esac
done

section() {
  printf "\n============================================================\n"
  printf "  OrderTrail :: %s\n" "$1"
  printf "============================================================\n"
}

info() { printf "  [INFO] %s\n" "$1"; }
ok()   { printf "  [ OK ] %s\n" "$1"; }
warn() { printf "  [WARN] %s\n" "$1"; }

run_step() {
  local desc="$1"
  shift
  if [[ "$DRY_RUN" == "true" ]]; then
    printf "  [DRY-RUN] %s\n" "$desc"
    return 0
  fi
  info "$desc"
  "$@"
}

check_tool() {
  local cmd="$1"
  local label="$2"
  if command -v "$cmd" >/dev/null 2>&1; then
    ok "$label found ($(command -v "$cmd"))"
  else
    warn "$label ('$cmd') not found on PATH."
  fi
}

stage_init() {
  section "Stage 0: Init & Workspace Bootstrap"
  check_tool git "Git"
  check_tool python3 "Python 3.12+"
  check_tool node "Node.js 20+"
  check_tool docker "Docker"
  check_tool gh "GitHub CLI"

  if [[ ! -d "$ROOT_DIR/.git" ]]; then
    run_step "Initialize Git repository on branch 'main'" git -C "$ROOT_DIR" init -b main
  else
    ok "Git repository already initialized."
  fi

  local dirs=(
    "backend/app/ai"
    "backend/app/api"
    "backend/app/db"
    "backend/app/orders"
    "backend/tests"
    "frontend/src/components/layout"
    "frontend/src/components/inbox"
    "frontend/src/components/chat"
    "frontend/src/components/order"
    "frontend/src/components/replay"
    "frontend/src/hooks"
    "frontend/src/lib"
    "frontend/src/locales"
    "frontend/src/store"
    "frontend/src/styles"
    "evaluation/conversations"
    "evaluation/adversarial"
    ".github/workflows"
  )

  for rel in "${dirs[@]}"; do
    if [[ ! -d "$ROOT_DIR/$rel" ]]; then
      run_step "Create directory $rel" mkdir -p "$ROOT_DIR/$rel"
    fi
  done

  if [[ ! -f "$ROOT_DIR/.env.example" ]]; then
    if [[ "$DRY_RUN" == "true" ]]; then
      printf "  [DRY-RUN] Generate .env.example template\n"
    else
      info "Generate .env.example template"
      cat > "$ROOT_DIR/.env.example" <<'ENVEOF'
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
ENVEOF
    fi
  else
    ok ".env.example already exists."
  fi

  if [[ ! -f "$ROOT_DIR/.env" && -f "$ROOT_DIR/.env.example" ]]; then
    run_step "Copy .env.example -> .env" cp "$ROOT_DIR/.env.example" "$ROOT_DIR/.env"
  fi

  ok "Init stage complete."
}

stage_dev() {
  section "Stage 1: Local Development Stack"

  if [[ -f "$ROOT_DIR/docker-compose.yml" ]]; then
    run_step "Start PostgreSQL via Docker Compose" docker compose -f "$ROOT_DIR/docker-compose.yml" up -d db
  else
    warn "docker-compose.yml not found yet; skipping PostgreSQL container startup."
  fi

  if [[ -f "$BACKEND_DIR/alembic.ini" ]]; then
    run_step "Run Alembic database migrations" bash -c "cd '$BACKEND_DIR' && alembic upgrade head"
  else
    warn "backend/alembic.ini not found yet; skipping migrations."
  fi

  if [[ -f "$BACKEND_DIR/app/db/seed.py" ]]; then
    run_step "Seed demo catalog & synthetic Banglish threads" bash -c "cd '$BACKEND_DIR' && python3 -m app.db.seed"
  else
    warn "backend/app/db/seed.py not found yet; skipping seed."
  fi

  info "Start dev servers in two terminals:"
  info "  Backend : cd backend && uvicorn app.main:app --reload --port 8000"
  info "  Frontend: cd frontend && pnpm dev"
}

stage_test() {
  section "Stage 2: Quality Gate (Lint, Typecheck & Tests)"

  if [[ -f "$BACKEND_DIR/pyproject.toml" ]]; then
    run_step "Run backend tests (pytest)" bash -c "cd '$BACKEND_DIR' && python3 -m pytest -q"
  else
    warn "backend/pyproject.toml not found yet; skipping backend tests."
  fi

  if [[ -f "$FRONTEND_DIR/package.json" ]]; then
    local pm="npm"
    command -v pnpm >/dev/null 2>&1 && pm="pnpm"
    run_step "Run frontend lint & typecheck ($pm)" bash -c "cd '$FRONTEND_DIR' && $pm run lint && $pm run typecheck"
    run_step "Run frontend unit tests ($pm)" bash -c "cd '$FRONTEND_DIR' && $pm test -- --run"
  else
    warn "frontend/package.json not found yet; skipping frontend tests."
  fi

  ok "Test stage complete."
}

stage_eval() {
  section "Stage 3: 100-Conversation Accuracy & Security Evaluation"

  if [[ -f "$EVAL_DIR/run_eval.py" ]]; then
    run_step "Run OrderTrail evaluation benchmark & security suite" \
      python3 "$EVAL_DIR/run_eval.py" --compare-baseline --min-accuracy 0.92 --output "$EVAL_DIR/report.md"
  else
    warn "evaluation/run_eval.py not found yet; skipping benchmark."
  fi

  ok "Eval stage complete."
}

stage_build() {
  section "Stage 4: Production Build & Docker Images ($VERSION)"

  if [[ -f "$FRONTEND_DIR/package.json" ]]; then
    local pm="npm"
    command -v pnpm >/dev/null 2>&1 && pm="pnpm"
    run_step "Build production frontend bundle ($pm run build)" bash -c "cd '$FRONTEND_DIR' && $pm run build"
  else
    warn "frontend/package.json not found yet; skipping frontend build."
  fi

  local prefix="ordertrail"
  [[ -n "$REGISTRY" ]] && prefix="${REGISTRY}/ordertrail"

  if [[ -f "$BACKEND_DIR/Dockerfile" ]]; then
    run_step "Build backend Docker image (${prefix}-api:${VERSION})" \
      docker build -t "${prefix}-api:${VERSION}" -t "${prefix}-api:latest" "$BACKEND_DIR"
  else
    warn "backend/Dockerfile not found yet; skipping backend image build."
  fi

  if [[ -f "$FRONTEND_DIR/Dockerfile" ]]; then
    run_step "Build frontend Docker image (${prefix}-web:${VERSION})" \
      docker build -t "${prefix}-web:${VERSION}" -t "${prefix}-web:latest" "$FRONTEND_DIR"
  else
    warn "frontend/Dockerfile not found yet; skipping frontend image build."
  fi

  ok "Build stage complete."
}

stage_publish() {
  section "Stage 5: Release Gate, Tag & Publish ($VERSION)"

  if [[ ! "$VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
    echo "Error: Version '$VERSION' must follow SemVer with leading 'v' (e.g. v0.1.0)." >&2
    exit 1
  fi

  stage_test
  stage_eval
  stage_build

  if [[ "$DRY_RUN" == "false" ]]; then
    if [[ -n "$(git -C "$ROOT_DIR" status --porcelain)" ]]; then
      echo "Error: Working tree is not clean. Commit or stash changes before publishing." >&2
      exit 1
    fi
  fi

  if [[ -n "$REGISTRY" ]]; then
    local prefix="${REGISTRY}/ordertrail"
    run_step "Push backend Docker images to $REGISTRY" docker push "${prefix}-api:${VERSION}"
    run_step "Push backend latest tag" docker push "${prefix}-api:latest"
    run_step "Push frontend Docker images to $REGISTRY" docker push "${prefix}-web:${VERSION}"
    run_step "Push frontend latest tag" docker push "${prefix}-web:latest"
  else
    info "CONTAINER_REGISTRY not set; skipping Docker registry push."
  fi

  run_step "Create annotated Git tag $VERSION" git -C "$ROOT_DIR" tag -a "$VERSION" -m "OrderTrail release $VERSION"
  run_step "Push Git tag $VERSION" git -C "$ROOT_DIR" push origin "$VERSION"

  if command -v gh >/dev/null 2>&1; then
    run_step "Create GitHub Release $VERSION" gh release create "$VERSION" --title "OrderTrail $VERSION" --generate-notes
  else
    info "GitHub CLI ('gh') not found; create the GitHub Release manually for tag $VERSION."
  fi

  ok "Publish stage complete for $VERSION!"
}

case "$STAGE" in
  init)    stage_init ;;
  dev)     stage_dev ;;
  test)    stage_test ;;
  eval)    stage_eval ;;
  build)   stage_build ;;
  publish) stage_publish ;;
  all)
    stage_init
    stage_publish
    ;;
  *)
    echo "Invalid stage: $STAGE" >&2
    usage
    exit 1
    ;;
esac
