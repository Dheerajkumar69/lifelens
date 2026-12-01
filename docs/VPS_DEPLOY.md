# Deploying LifeLens on a VPS

This guide deploys the full LifeLens stack (PostgreSQL, Redis, FastAPI, Celery worker/beat, Expo Web, and Caddy with automatic HTTPS) on any Linux VPS.

## 1. Prerequisites
- A Linux VPS (2+ vCPU, 4 GB RAM recommended) with **Docker** and **Docker Compose** installed.
- Ports **80** and **443** open in your firewall / security group.
- Two DNS `A` records pointing to your VPS IP:
  - `app.yourdomain.com` → `<VPS_IP>` (Web app)
  - `api.yourdomain.com` → `<VPS_IP>` (Backend API)

## 2. One-Command Setup & Launch
```bash
git clone <your-repo-url> lifelens && cd lifelens
./deploy/setup.sh
```
`setup.sh` prompts for your domains, optional Gemini API key, and email provider, auto-generates strong random secrets into `.env.prod`, and runs:
```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```
Caddy automatically provisions and renews Let's Encrypt HTTPS certificates for both domains.

## 3. Day-2 Operations
- **View logs:** `make prod-logs`
- **Update & redeploy:** `git pull && make prod-up`
- **Backup database:** `make prod-backup` (writes gzipped SQL to `deploy/backups/`)
- **Stop stack:** `make prod-down`

## 4. Inviting Users
- **Web Users:** Share `https://app.yourdomain.com` — users can register immediately.
- **Mobile Testers (Android / iOS):** Follow [`docs/eas-release-setup.md`](./eas-release-setup.md) and set `EXPO_PUBLIC_API_URL=https://api.yourdomain.com` in EAS secrets before running `eas build`.
- **Verification Emails:** If you start with `EMAIL_PROVIDER=console`, verification links appear in `make prod-logs`. Switch `EMAIL_PROVIDER` to `resend`, `sendgrid`, or `postmark` in `.env.prod` and run `make prod-up` when ready for real inbox delivery.
