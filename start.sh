#!/usr/bin/env bash
# =============================================================================
#  LifeLens AI — Local Full-Stack Launcher (Linux / macOS)
#  Starts the FastAPI backend (SQLite local DB, bound to 0.0.0.0:8000) and
#  the Expo / React Native Metro bundler (frontend) in one command.
#
#  Usage:
#    ./start.sh            -> Start backend + interactive Expo Metro bundler
#    ./start.sh --web      -> Start backend + Expo Web
#    ./start.sh --android  -> Start backend + Expo Android
#    ./start.sh --ios      -> Start backend + Expo iOS
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"
FRONTEND_DIR="$ROOT_DIR/frontend"
BACKEND_LOG="$ROOT_DIR/.backend.log"
BACKEND_PID=""

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

cleanup() {
  if [[ -n "$BACKEND_PID" ]] && kill -0 "$BACKEND_PID" 2>/dev/null; then
    echo ""
    echo -e "${YELLOW}Stopping LifeLens backend (PID $BACKEND_PID)...${NC}"
    kill "$BACKEND_PID" 2>/dev/null || true
    wait "$BACKEND_PID" 2>/dev/null || true
    echo -e "${GREEN}Backend stopped.${NC}"
  fi
}
trap cleanup EXIT INT TERM

get_lan_ip() {
  local ip=""
  if command -v hostname >/dev/null 2>&1; then
    ip="$(hostname -I 2>/dev/null | awk '{print $1}')"
  fi
  if [[ -z "$ip" ]] && command -v ipconfig >/dev/null 2>&1; then
    ip="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
  fi
  echo "${ip:-localhost}"
}

echo -e "${BOLD}${BLUE}Starting LifeLens AI (Local Mode)...${NC}"

# ── 1. Check prerequisites ────────────────────────────────────────────────────
if ! command -v python3 >/dev/null 2>&1; then
  echo -e "${RED}Error: python3 is not installed. Please install Python 3.10+.${NC}"
  exit 1
fi

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo -e "${RED}Error: Node.js / npm not found. Please install Node.js 18+.${NC}"
  exit 1
fi

# ── 2. Backend setup (.venv + .env) ───────────────────────────────────────────
VENV_DIR="$BACKEND_DIR/.venv"
if [[ ! -x "$VENV_DIR/bin/python" ]]; then
  echo -e "${YELLOW}Creating Python virtual environment in backend/.venv...${NC}"
  python3 -m venv "$VENV_DIR"
  echo -e "${YELLOW}Installing backend Python dependencies...${NC}"
  "$VENV_DIR/bin/pip" install --upgrade pip
  "$VENV_DIR/bin/pip" install -r "$BACKEND_DIR/requirements.txt"
fi

if [[ ! -f "$BACKEND_DIR/.env" ]]; then
  echo -e "${YELLOW}Creating default local backend/.env (SQLite)...${NC}"
  cat > "$BACKEND_DIR/.env" <<'EOF'
DATABASE_URL=sqlite+aiosqlite:///./lifelens_local.db
REDIS_URL=redis://localhost:6379/0
SECRET_KEY=lifelens-dev-secret-key-32-bytes-minimum-length-for-hs256!
ACCESS_TOKEN_EXPIRE_MINUTES=30
ENVIRONMENT=development
FRONTEND_URL=http://localhost:8081
EOF
fi

# ── 3. Start Backend (FastAPI / Uvicorn on 0.0.0.0:8000) ──────────────────────
if lsof -i :8000 -sTCP:LISTEN -t >/dev/null 2>&1 || ss -ltn 2>/dev/null | grep -q ':8000 '; then
  echo -e "${YELLOW}Port 8000 is already in use — assuming LifeLens backend is already running.${NC}"
else
  echo -e "${CYAN}Starting FastAPI backend on http://0.0.0.0:8000 ...${NC}"
  (
    cd "$BACKEND_DIR"
    exec "$VENV_DIR/bin/uvicorn" app.main:app --host 0.0.0.0 --port 8000 --reload
  ) > "$BACKEND_LOG" 2>&1 &
  BACKEND_PID=$!

  echo -n "Waiting for backend healthcheck"
  READY=0
  for _ in $(seq 1 30); do
    if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
      echo ""
      echo -e "${RED}Backend exited unexpectedly. Last log lines:${NC}"
      tail -n 30 "$BACKEND_LOG" || true
      exit 1
    fi
    if "$VENV_DIR/bin/python" -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=1)" >/dev/null 2>&1; then
      READY=1
      break
    fi
    echo -n "."
    sleep 0.5
  done
  echo ""

  if [[ "$READY" -eq 1 ]]; then
    echo -e "${GREEN}Backend is healthy!${NC}"
  else
    echo -e "${YELLOW}Backend is still starting up (check .backend.log if it fails).${NC}"
  fi
fi

LAN_IP="$(get_lan_ip)"
echo ""
echo -e "${BOLD}Backend endpoints:${NC}"
echo -e "  Local:    ${CYAN}http://localhost:8000${NC}"
echo -e "  Network:  ${CYAN}http://${LAN_IP}:8000${NC}  (for installed phone app on same Wi-Fi)"
echo -e "  API Docs: ${CYAN}http://localhost:8000/docs${NC}"
echo -e "  Logs:     ${CYAN}${BACKEND_LOG}${NC}"
echo ""

# ── 4. Frontend setup & Expo Metro Bundler ────────────────────────────────────
if [[ ! -d "$FRONTEND_DIR/node_modules" ]]; then
  echo -e "${YELLOW}Installing frontend dependencies (npm install)...${NC}"
  (cd "$FRONTEND_DIR" && npm install)
fi

echo -e "${CYAN}Starting Expo Metro bundler in frontend/...${NC}"
echo -e "Press ${BOLD}Ctrl+C${NC} to stop both the app bundler and the backend."
echo ""

cd "$FRONTEND_DIR"
npx expo start "$@"
