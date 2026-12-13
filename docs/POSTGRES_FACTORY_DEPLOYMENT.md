# DiabetesCare AI — Factory Production Deployment (PostgreSQL + FastAPI + Vercel/APK)

When multiple Doctors, ASHA/ICDS/CHO Field Workers, Moderators, and Patients log in from different phones or browsers, all accounts, patient vitals, screening photos, diagnoses, and ₹ payouts must land in **one centralized PostgreSQL database** rather than local browser storage (`localStorage`) or on-device phone storage (`mobileSandbox`).

---

## Architecture Overview

```
[Web / PWA Users]  (https://doctor-dashboard-mu.vercel.app)  ──┐
  └─ Requires Vercel env var: VITE_API_BASE_URL                │
                                                                ▼
[Android APK Users] (DiabetesCareAI.apk)             ──► [FastAPI + OpenCV Backend]
  └─ Settings -> Backend URL = https://<backend>                │
                                                                ▼
                                                     [PostgreSQL 16 Database]
                                                       • app_users & moderator hierarchy
                                                       • workflow_submissions (5 segments)
                                                       • workflow_photos & reports
                                                       • workflow_media (BYTEA photo blobs)
                                                       • workflow_payments & rates
```

---

## Option A — 1-Click Cloud Deploy on Render (Managed PostgreSQL + FastAPI)

This repository includes a production `render.yaml` blueprint that provisions both:
1. **`diabetescare-pg`** (Managed PostgreSQL database)
2. **`diabetescare-ai-workstation`** (Gunicorn + Uvicorn FastAPI service with `DATABASE_URL` auto-wired)

### Steps
1. Open [Render Dashboard](https://dashboard.render.com) → **New + → Blueprint**.
2. Connect GitHub repository `saugata-malakar/Mobile-app-Updated` and apply `render.yaml`.
3. Wait for build + health check (`GET /health`). Verify `/health` returns:
   ```json
   {
     "status": "ok",
     "database": { "backend": "postgresql", "pooled": true, "connected": true }
   }
   ```
4. Copy your live Render service URL (for example: `https://diabetescare-ai-workstation.onrender.com`).

---

## Option B — Managed PostgreSQL (Neon / Supabase) + Any Cloud / VPS

1. Provision a PostgreSQL instance (Neon, Supabase, AWS RDS, or Ubuntu PostgreSQL).
2. Set `DATABASE_URL=postgresql://USER:PASS@HOST:5432/DBNAME?sslmode=require` in your backend host environment.
3. For a Docker VPS, set `POSTGRES_PASSWORD` and `SECRET_KEY` and run:
   ```bash
   docker compose up -d --build
   ```

---

## Connect Vercel Frontend & Android Users to PostgreSQL

### 1. Vercel Web & PWA (`doctor-dashboard`)
1. Go to **Vercel Project Settings → Environment Variables**.
2. Add:
   - **Key:** `VITE_API_BASE_URL`
   - **Value:** `https://<your-live-backend-domain>` (e.g., `https://diabetescare-ai-workstation.onrender.com`)
3. Redeploy Vercel (`Deployments → Redeploy`).
4. Log in as **Admin** (`admin@hospital.in` / `admin123` or your `ADMIN_PASSWORD`) and check the Admin Control Center banner:
   - Green badge **`● Centralized Backend Online (POSTGRESQL)`** confirms every user across every device is writing to PostgreSQL.
   - Amber badge **`● Local Browser Sandbox Only`** means `VITE_API_BASE_URL` is not set or the backend is unreachable.

### 2. Inspecting & Exporting All Data from the Backend
- **Admin Dashboard UI:** Use **Manage Users**, **Inspect Submissions**, **Payout Ledger**, **`⬇ Export CSV`**, or **`{ } Export JSON`**.
- **Direct API Endpoints:**
  - `GET /health` — Live PostgreSQL connection & pool health
  - `GET /api/v1/storage/status` — Live row counts (`app_users`, `workflow_submissions`, `workflow_media`, `patients`, `wound_sessions`, `foot_photos`)
  - `GET /api/v1/admin/export?format=json` — Complete JSON export (requires Admin Bearer token)
  - `GET /api/v1/admin/export?format=csv` — Spreadsheet CSV export (requires Admin Bearer token)
  - `GET /stored_photos/{filename}` — Serves photos from disk or transparently from PostgreSQL `workflow_media` (`BYTEA`) even after container restarts.
