#!/bin/bash
# setup.sh — Run once on a fresh Ubuntu 22.04+ VPS

set -e

echo "=== Telegram Task Bot — VPS Setup ==="

# 1. System packages
echo "[1/5] Installing system packages..."
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl git build-essential ffmpeg postgresql postgresql-contrib

# 2. Node.js (v20 LTS via NodeSource)
echo "[2/5] Installing Node.js v20 LTS..."
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# 3. pm2 (process manager)
echo "[3/5] Installing pm2..."
sudo npm install -g pm2

# 4. whisper.cpp (local speech-to-text)
echo "[4/5] Installing whisper.cpp..."
if [ ! -d "/opt/whisper.cpp" ]; then
  cd /opt
  sudo git clone https://github.com/ggerganov/whisper.cpp.git
  cd whisper.cpp
  sudo make
  # Download the "small" model — good balance of speed and accuracy for Spanish
  sudo bash models/download-ggml-model.sh small
else
  echo "whisper.cpp already installed, skipping..."
fi

# 5. PostgreSQL — create database and user
echo "[5/5] Setting up PostgreSQL..."
sudo -u postgres psql <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'taskbot') THEN
    CREATE USER taskbot WITH PASSWORD 'CHANGE_THIS_PASSWORD';
  END IF;
END
\$\$;

SELECT 'CREATE DATABASE taskbot_db OWNER taskbot'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'taskbot_db')\gexec

GRANT ALL PRIVILEGES ON DATABASE taskbot_db TO taskbot;
SQL

# Create log directory
sudo mkdir -p /var/log/taskbot
sudo chown $USER:$USER /var/log/taskbot

echo ""
echo "============================================"
echo "  Setup complete!"
echo "============================================"
echo ""
echo "Next steps:"
echo "  1. Edit .env with your tokens and passwords"
echo "  2. Run: npm install && npm run build"
echo "  3. Run: pm2 start ecosystem.config.js"
echo "  4. Run: pm2 startup && pm2 save"
echo ""
