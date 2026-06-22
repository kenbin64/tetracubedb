#!/usr/bin/env bash
# Turnkey setup for the TetraCubeDB manifold server on Ubuntu 22.04/24.04.
# Run on the new PC as a normal user that has sudo. It installs Node 20 LTS, clones the repo,
# builds the dependencies (including the native better-sqlite3), and installs+starts a systemd
# service so the server comes back on boot. It does NOT open any ports; Cloudflare Tunnel
# (set up separately, see deploy/README.md) carries traffic in over an outbound connection.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/kenbin64/tetracubedb.git}"
BRANCH="${BRANCH:-deploy/manifold-fasttrack}"
APP_DIR="${APP_DIR:-$HOME/tetracubedb}"
PORT="${PORT:-4747}"
SVC_USER="$(id -un)"

echo "== 1. system packages =="
sudo apt-get update -y
sudo apt-get install -y curl git build-essential python3 ca-certificates

echo "== 2. Node 20 LTS =="
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//;s/\..*//')" -lt 18 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
echo "node $(node -v), npm $(npm -v)"

echo "== 3. clone / update repo =="
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch --all -q && git -C "$APP_DIR" checkout "$BRANCH" && git -C "$APP_DIR" pull -q
else
  git clone -q "$REPO_URL" "$APP_DIR"
  git -C "$APP_DIR" checkout "$BRANCH"
fi

echo "== 4. install dependencies (express + native better-sqlite3) =="
cd "$APP_DIR/server"
npm install --omit=dev

echo "== 5. quick self-test (in-memory, scratch port) =="
PORT=4798 TCDB_STORE=memory node -e '
const cp=require("child_process");
const s=cp.spawn(process.execPath,["index.js"],{env:{...process.env,PORT:"4798",TCDB_STORE:"memory"}});
setTimeout(()=>{const http=require("http");http.get("http://localhost:4798/health",r=>{let d="";r.on("data",c=>d+=c);r.on("end",()=>{console.log("health:",d);s.kill();process.exit(d.includes("\"ok\":true")?0:1);});}).on("error",e=>{console.log("ERR",e.message);s.kill();process.exit(1);});},1200);
'

echo "== 6. install + start systemd service =="
SVC=/etc/systemd/system/tetracubedb.service
sudo tee "$SVC" >/dev/null <<UNIT
[Unit]
Description=TetraCubeDB - ButterflyFx manifold database + FastTrack
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$SVC_USER
WorkingDirectory=$APP_DIR/server
Environment=PORT=$PORT
Environment=NODE_ENV=production
# To allow writes, set a secret here (reads stay public, writes need x-write-key):
Environment=DATASET_WRITE_KEY=
ExecStart=/usr/bin/node $APP_DIR/server/index.js
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable --now tetracubedb
sleep 1
sudo systemctl --no-pager --full status tetracubedb | head -n 8 || true

echo
echo "Server is live on http://localhost:$PORT (local only)."
echo "Next: set up Cloudflare Tunnel to publish it. See deploy/README.md, phase 4."
