#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[1/3] Starting PostgreSQL 17 + pgvector (:5435)..."
docker compose up -d postgres

echo "[2/3] Running Alembic migrations & starting FastAPI backend (:8000)..."
(
  cd "$ROOT_DIR/backend"
  alembic upgrade head
  uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
) &
BACKEND_PID=$!

echo "[3/3] Starting Next.js workbench (:3000)..."
(
  cd "$ROOT_DIR/web"
  npm run dev
) &
WEB_PID=$!

trap 'kill "$BACKEND_PID" "$WEB_PID" 2>/dev/null || true' EXIT
echo "VeriRAG running: Web http://localhost:3000 | API http://localhost:8000/api/health"
wait
