#!/usr/bin/env bash
# Stage 1 — install prerequisites inside Ubuntu (WSL2): Docker Engine, Node 20, Go, jq, build tools.
# Must be run as root:  sudo bash 01-install-prereqs.sh    (or: wsl -u root bash ...)
# Idempotent: safe to re-run.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

[[ "$(id -u)" -eq 0 ]] || { echo "run as root (sudo)"; exit 1; }

TARGET_USER="${SUDO_USER:-$(logname 2>/dev/null || echo system)}"
CODENAME="$(grep -oP '^VERSION_CODENAME=\K.*' /etc/os-release)"
ARCH="$(dpkg --print-architecture)"
[[ -n "$CODENAME" && -n "$ARCH" ]] || { echo "cannot determine codename/arch"; exit 1; }
echo "codename=$CODENAME arch=$ARCH user=$TARGET_USER"

echo "### base packages"
rm -f /etc/apt/sources.list.d/docker.list   # remove any malformed prior entry
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg jq build-essential golang-go >/dev/null

echo "### docker apt repo + engine"
install -m 0755 -d /etc/apt/keyrings
[[ -s /etc/apt/keyrings/docker.asc ]] || curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu %s stable\n' \
  "$ARCH" "$CODENAME" > /etc/apt/sources.list.d/docker.list
apt-get update -qq
apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
systemctl enable docker >/dev/null 2>&1 || true
systemctl start docker
usermod -aG docker "$TARGET_USER" || true

echo "### Node.js 20 LTS (NodeSource)"
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v 2>/dev/null | cut -d. -f1)" != "v20" ]]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null 2>&1
  apt-get install -y -qq nodejs >/dev/null
fi

echo "### versions"
docker --version; docker compose version | head -1
echo "node $(node --version) / npm $(npm --version) / go $(go version | awk '{print $3}') / jq $(jq --version)"
echo "docker active: $(systemctl is-active docker)"
echo "DONE — open a NEW shell so '$TARGET_USER' picks up docker group membership."
