# Arogya Nidaan — Domain, Production Budget & Real-Time Sync Guide

A concise launch & budget blueprint for taking **Arogya Nidaan** (Website, PWA, Cloud API, Neon Postgres, and Android APK) live under your own custom domain.

---

## 1. Domain Name Options & Annual Cost

| Domain Option | Best For | Registrar | Est. Cost / Year | Notes |
| --- | --- | --- | --- | --- |
| **`arogyanidaan.in`** *(Recommended for India / MMCH / IIT KGP)* | National / West Bengal health portal | **Porkbun** *(Cloudflare Registrar does not support `.in`)* | **\$5.00–\$6.50** *(~₹450–₹575/yr)* | Includes free WHOIS privacy & free DNS; transparent renewals |
| **`arogyanidaan.com`** *(or `.org`)* | Global / journal / multi-institutional brand | **Cloudflare Registrar** (at-cost) or **Porkbun** | **~\$11.17** *(~₹975/yr)* | Zero-markup renewal pricing |

> If you buy `arogyanidaan.in` on Porkbun (or BigRock/GoDaddy), avoid 1st-year-only promo traps with high Year-2 renewals, or check the exact Year-2 renewal price before checkout.

---

## 2. Full System Hosting & Infrastructure Budget

Your stack already runs live on **Vercel + Neon Lakebase Postgres + Neon Functions + Neon Auth**. Choose the tier matching your deployment stage:

| Component | Pilot / Academic Free Tier (Current Live) | Production / Always-On Paid Tier |
| --- | --- | --- |
| **Domain** (`arogyanidaan.in`) | ₹450–₹575 / year | ₹450–₹575 / year |
| **Website & PWA** (Vercel) | **\$0 / mo** *(Hobby — personal/academic pilot)* | **\$20 / seat / mo** *(Pro — team/commercial, 1 TB bandwidth)* |
| **Database + Auth + Cloud API** (Neon Postgres + Neon Auth + Neon Functions) | **\$0 / mo** *(Neon Free Plan — subject to monthly CU-hour/egress limits)* | **Pay-as-you-go Launch Plan** (`\$0.106 / CU-hr` + `\$0.35 / GB-mo`, scales to zero when idle — typical low-traffic clinical pilot runs **~\$5–\$15/mo**) |
| **Python OpenCV ML Server** *(Optional — only if you want server-side EfficientNet/OpenCV Wagner segmentation in addition to client canvas quality checks)* | Local PC / laptop (`₹0`) | **Render Starter \$7 / mo** *(512 MB RAM always-on)* or Ubuntu VPS (`₹450–₹900 / mo`) |
| **Android APK Distribution** | **₹0** *(Direct APK share or PWA "Install App" on `arogyanidaan.in`)* | **\$25 one-time** *(~₹2,150 Google Play Console registration)* |
| **Estimated Total** | **~₹500 / year** *(domain only)* | **~₹1,000–₹3,000 / mo** *(or ~₹2,700–₹3,500/mo with Vercel Pro)* |

---

## 3. Website ↔ APK Real-Time Synchronization Architecture

### What Is Already Live & Connected Today
Both your **Website/PWA** (`https://doctor-dashboard-mu.vercel.app`) and the rebuilt **Android APK** (`ArogyaNidaan.apk`) talk to the **same Neon Function REST API** (`https://br-orange-haze-bdhm47c5-api.compute.c-8.us-east-2.aws.neon.tech`) backed by one **Neon Lakebase PostgreSQL** database:
- User sign-ups & Admin approvals reflect immediately across both Website and APK.
- Field-worker 3/6-photo uploads, Moderator reviews/reverts, Doctor notes/validations, and Admin ₹ credits write directly into PostgreSQL (`workflow_media` stores photos & reports durably).

### Making Updates Appear Automatically Without Clicking Refresh
Currently, dashboards (`Moderator`, `Doctor Queue`, `Admin`) fetch live PostgreSQL data when a screen opens or when **`↻ Refresh`** is tapped. To make every open Website & APK screen update **automatically in real time** without manual refresh:
1. **Immediate (Zero extra cost):** Add lightweight **10–15s foreground auto-polling** + window-focus refetch on `ModeratorDashboard`, `DoctorDashboard`, `AdminDashboard`, `AdminUsersPage`, and mobile queue screens.
2. **True Instant Push (Sub-second):** Upgrade to **Neon Realtime** / WebSockets (`@neon/functions` WebSocket server or Neon Realtime query subscriptions) so a submission approved on the phone pops up live on the Doctor's browser within ~1 second.

---

## 4. Custom Domain Go-Live Checklist (Once You Buy the Domain)

1. **Purchase Domain** (e.g. `arogyanidaan.in` on Porkbun or `arogyanidaan.com` on Cloudflare Registrar).
2. **Connect Main Domain to Website (Vercel):**
   - Add `arogyanidaan.in` & `www.arogyanidaan.in` in **Vercel → `doctor-dashboard` → Settings → Domains** and add the `A` / `CNAME` records Vercel displays.
3. **Register Domain in Neon Auth:**
   - Run `neon neon-auth domain add https://arogyanidaan.in --branch production` (so login redirects & cookies work on the new domain).
4. **Connect API Subdomain (Optional):**
   - Point `api.arogyanidaan.in` to your Neon Function API (or Render backend) and set `VITE_API_BASE_URL=https://api.arogyanidaan.in` on Vercel + `DEFAULT_PRODUCTION_URL` in `mobile-app/src/config/api.ts`, then rebuild `ArogyaNidaan.apk` once.
5. **Google Play Store (Optional):**
   - Pay the one-time **\$25** Play Console fee, upload the signed `.aab` (`./gradlew bundleRelease`), and link your live Privacy Policy URL (`https://arogyanidaan.in/privacy-policy.html`).
