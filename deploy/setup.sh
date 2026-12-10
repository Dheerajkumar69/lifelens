#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "=========================================="
echo "  LifeLens AI — Production VPS Bootstrap"
echo "=========================================="
echo

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: docker is not installed. Install Docker Engine first: https://docs.docker.com/engine/install/"
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Error: 'docker compose' plugin is not available."
  exit 1
fi

if ! command -v openssl >/dev/null 2>&1; then
  echo "Error: openssl is required to generate secure random secrets."
  exit 1
fi

ENV_FILE="$ROOT_DIR/.env.prod"

if [ -f "$ENV_FILE" ]; then
  read -r -p ".env.prod already exists. Overwrite it? [y/N] " overwrite
  if [[ ! "$overwrite" =~ ^[Yy]$ ]]; then
    echo "Keeping existing .env.prod and starting services..."
    docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" up -d --build
    exit 0
  fi
fi

read -r -p "Web App domain (e.g. app.yourdomain.com): " APP_DOMAIN
read -r -p "API domain (e.g. api.yourdomain.com): " API_DOMAIN

if [ -z "$APP_DOMAIN" ] || [ -z "$API_DOMAIN" ]; then
  echo "Error: Both APP_DOMAIN and API_DOMAIN are required."
  exit 1
fi

read -r -p "Gemini API key (optional, press Enter to skip): " GEMINI_API_KEY
read -r -p "Email provider [console/resend/sendgrid/postmark] (default: console): " EMAIL_PROVIDER
EMAIL_PROVIDER="${EMAIL_PROVIDER:-console}"

EMAIL_API_KEY=""
EMAIL_FROM="LifeLens AI <noreply@${APP_DOMAIN#app.}>"
if [ "$EMAIL_PROVIDER" != "console" ]; then
  read -r -p "Email provider API key: " EMAIL_API_KEY
  read -r -p "From email address (default: $EMAIL_FROM): " custom_from
  EMAIL_FROM="${custom_from:-$EMAIL_FROM}"
fi

POSTGRES_PASSWORD="$(openssl rand -hex 24)"
SECRET_KEY="$(openssl rand -hex 32)"
FINANCIAL_WEBHOOK_SECRET="$(openssl rand -hex 32)"

umask 077
cat > "$ENV_FILE" <<EOF
APP_DOMAIN=$APP_DOMAIN
API_DOMAIN=$API_DOMAIN
APP_PUBLIC_URL=https://$APP_DOMAIN
EXPO_PUBLIC_API_URL=https://$API_DOMAIN
ALLOWED_ORIGINS=https://$APP_DOMAIN

POSTGRES_PASSWORD=$POSTGRES_PASSWORD
SECRET_KEY=$SECRET_KEY
FINANCIAL_WEBHOOK_SECRET=$FINANCIAL_WEBHOOK_SECRET

GEMINI_API_KEY=$GEMINI_API_KEY
LLM_PROVIDER=auto
LLM_MODEL=gemini-1.5-pro

EMAIL_PROVIDER=$EMAIL_PROVIDER
EMAIL_FROM=$EMAIL_FROM
EMAIL_API_KEY=$EMAIL_API_KEY

LOG_LEVEL=INFO
EOF

chmod 600 "$ENV_FILE"
echo
echo "Generated $ENV_FILE with 256-bit random secrets."
echo "Building and starting production containers..."
echo

docker compose -f docker-compose.prod.yml --env-file "$ENV_FILE" up -d --build

echo
echo "Waiting for API health check..."
HEALTHY=false
for i in $(seq 1 30); do
  if curl -sf http://127.0.0.1:8000/health >/dev/null 2>&1; then
    echo "API is healthy!"
    HEALTHY=true
    break
  fi
  sleep 2
done

if [ "$HEALTHY" != "true" ]; then
  echo "ERROR: API failed to become healthy within 60s. Check logs with: make prod-logs" >&2
  exit 1
fi

echo
echo "=========================================="
echo "  Deployment complete!"
echo "  Web App: https://$APP_DOMAIN"
echo "  API:     https://$API_DOMAIN/health"
echo "  Logs:    make prod-logs"
echo "=========================================="
