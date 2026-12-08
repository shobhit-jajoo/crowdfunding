#!/usr/bin/env bash
# Expose ONLY the Razorpay webhook to the internet, for local development.
#
#   internet ──HTTPS──> Cloudflare quick tunnel ──> webhook gateway (127.0.0.1:4001)
#                                                    │ only POST /api/payments/webhook
#                                                    │ HMAC verified, size/rate limited
#                                                    └──> backend (127.0.0.1:4000), verified again
#
# The backend API, frontend, database and Fabric are never reachable through the tunnel.
# Prereqs: backend running (npm run dev), RAZORPAY_WEBHOOK_SECRET set in backend/.env,
#          cloudflared installed (winget install Cloudflare.cloudflared).
# Usage:   npm run webhook:tunnel      (Ctrl+C stops both the tunnel and the gateway)
# Then set the printed URL as the webhook URL in Razorpay Dashboard → Settings → Webhooks (Test mode),
# with the same secret as RAZORPAY_WEBHOOK_SECRET and events payment.captured + payment.failed.
# Quick-tunnel URLs change on every start; for a stable URL use a named Cloudflare tunnel (docs/SECURITY.md).
set -euo pipefail
cd "$(dirname "$0")/.."

CF="$(command -v cloudflared || true)"
for p in "/c/Program Files (x86)/cloudflared/cloudflared.exe" "/c/Program Files/cloudflared/cloudflared.exe"; do
  [[ -z "$CF" && -x "$p" ]] && CF="$p"
done
[[ -n "$CF" ]] || { echo "cloudflared not found — install: winget install Cloudflare.cloudflared"; exit 1; }

GW_PORT="${WEBHOOK_GATEWAY_PORT:-4001}"
node scripts/webhook-gateway.js &
GW_PID=$!
LOG="$(mktemp)"
cleanup() { kill "$GW_PID" "${CF_PID:-}" 2>/dev/null || true; rm -f "$LOG"; echo "tunnel + gateway stopped"; }
trap cleanup EXIT INT TERM

sleep 1
kill -0 "$GW_PID" 2>/dev/null || { echo "gateway failed to start"; exit 1; }

# --no-autoupdate: no surprise binary swaps; tunnel targets the gateway only.
"$CF" tunnel --no-autoupdate --url "http://127.0.0.1:${GW_PORT}" >"$LOG" 2>&1 &
CF_PID=$!

URL=""
for _ in $(seq 1 30); do
  URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -1 || true)"
  [[ -n "$URL" ]] && break
  sleep 1
done
[[ -n "$URL" ]] || { echo "tunnel did not come up:"; cat "$LOG"; exit 1; }

echo ""
echo "================================================================"
echo " Razorpay webhook URL:  ${URL}/api/payments/webhook"
echo " (everything else on ${URL} returns 404)"
echo "================================================================"
wait "$CF_PID"
