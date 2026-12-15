$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "[1/3] Starting PostgreSQL 17 + pgvector container (:5435)..."
docker compose up -d postgres

Write-Host "[2/3] Running Alembic migrations and starting FastAPI backend (:8000)..."
$BackendScript = @"
Set-Location '$Root\backend'
if (Test-Path '.venv\Scripts\alembic.exe') {
  .\.venv\Scripts\alembic.exe upgrade head
  .\.venv\Scripts\uvicorn.exe app.main:app --reload --host 0.0.0.0 --port 8000
} else {
  alembic upgrade head
  uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
}
"@
Start-Process powershell -ArgumentList "-NoExit", "-Command", $BackendScript

Write-Host "[3/3] Starting Next.js workbench (:3000)..."
$WebScript = "Set-Location '$Root\web'; npm run dev"
Start-Process powershell -ArgumentList "-NoExit", "-Command", $WebScript

Write-Host "VeriRAG starting: Web http://localhost:3000 | API http://localhost:8000/api/health"
