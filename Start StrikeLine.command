#!/bin/bash
set -e

cd "$(dirname "$0")"
PORT=8080
URL="http://localhost:${PORT}/"

echo "=========================================="
echo "  StrikeLine — Monster Strike Assistant"
echo "=========================================="
echo "Folder : $(pwd)"
echo "URL    : ${URL}"
echo ""

if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 was not found. Opening index.html directly instead..."
  open "index.html"
  exit 0
fi

# Open the browser shortly after the local server starts listening
(sleep 1 && open "${URL}") &

echo "Server running at ${URL}"
echo "Keep this window open while using StrikeLine."
echo "Press Ctrl+C to stop the server."
echo ""

python3 -m http.server "${PORT}" --bind 127.0.0.1
