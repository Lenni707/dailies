#!/usr/bin/env bash
set -euo pipefail

SERVER="${1:-lennart@158.180.37.39}"
REMOTE_DIR="/home/lennart/dailies"

echo "==> Building linux/amd64 image locally..."
docker build --platform linux/amd64 -t dailies:latest .

echo "==> Ensuring remote directory exists..."
ssh "$SERVER" "mkdir -p $REMOTE_DIR"

echo "==> Copying docker-compose.yml..."
scp docker-compose.yml "$SERVER:$REMOTE_DIR/docker-compose.yml"

echo "==> Streaming image to $SERVER..."
docker save dailies:latest | gzip | ssh "$SERVER" "gunzip | docker load"

echo "==> Restarting container on $SERVER..."
ssh "$SERVER" "cd $REMOTE_DIR && docker compose up -d --force-recreate && docker image prune -f"

echo "==> Verifying health..."
ssh "$SERVER" "sleep 2 && curl -fsS http://127.0.0.1:8090/api/health && echo ''"
echo "Done!"
