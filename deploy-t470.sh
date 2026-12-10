#!/usr/bin/env bash
# Run on the T470 from inside the unzipped website/ folder.
set -euo pipefail
DEST="$HOME/curling-website"
mkdir -p "$DEST"
rsync -av --exclude clubsites.db --exclude news_cache.json --exclude __pycache__ ./ "$DEST"/
if [ ! -f "$DEST/.admin_token" ]; then
  python3 -c "import secrets; print(secrets.token_urlsafe(32))" > "$DEST/.admin_token"
  chmod 600 "$DEST/.admin_token"
fi
TOKEN="$(cat "$DEST/.admin_token")"
sudo tee /etc/systemd/system/curling-website.service >/dev/null <<EOF
[Unit]
Description=Canadian Curling Clubs directory + club sites
After=network.target
[Service]
User=$USER
WorkingDirectory=$DEST
Environment=BASE_DOMAIN=curling.boozedonkey.com
Environment=PORT=3002
Environment=ADMIN_TOKEN=$TOKEN
ExecStart=/usr/bin/python3 $DEST/server.py
Restart=on-failure
[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now curling-website
sleep 2
curl -fsS -o /dev/null -w "local site HTTP %{http_code}\n" http://localhost:3002/
echo "Admin token saved at $DEST/.admin_token (keep it private)"
echo "Next: add Cloudflare Tunnel hostnames curling.boozedonkey.com and *.curling.boozedonkey.com -> localhost:3002"
