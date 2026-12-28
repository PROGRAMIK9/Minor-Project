#!/usr/bin/env bash
set -eu

cd "$(dirname "$0")"

command -v docker >/dev/null 2>&1 || {
  echo "Docker is required. Start Docker Desktop, then try again."
  exit 1
}

command -v npm >/dev/null 2>&1 || {
  echo "Node.js/npm is required. Install it, then try again."
  exit 1
}

docker compose up --build -d

if [ ! -d node_modules ]; then
  npm install
fi

echo "Website: http://localhost:5173"
echo "API docs: http://localhost:8000/docs"
npm run dev -- --host 0.0.0.0
