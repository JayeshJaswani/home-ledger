# Home Ledger 🧾🇦🇪

A household expense-tracking Progressive Web App (PWA) engineered for fast mobile receipt scanning, deterministic **integer-fils (`0.01 AED`)** accounting, and **UAE VAT-inclusive (`taxInclusive: true`)** bookkeeping.

---

## Live Status Trackers

[![Netlify Status](https://api.netlify.com/api/v1/badges/2ca03cf3-678a-494c-9983-111d5ea3de18/deploy-status)](https://app.netlify.com/projects/jaswani-home-ledger/deploys)
[![AI Receipt Parser (Gemini)](https://img.shields.io/badge/AI%20Parser%20(Gemini)-Live%20via%20Netlify%20Functions-4285F4?logo=google&logoColor=white)](https://status.cloud.google.com/)
[![Firebase Status](https://img.shields.io/badge/Firebase%20%26%20Storage-Live%20Status-FFCA28?logo=firebase&logoColor=black)](https://status.firebase.google.com/)
[![GitHub Last Sync](https://img.shields.io/github/last-commit/JayeshJaswani/home-ledger?label=Last%20Sync)](https://github.com/JayeshJaswani/home-ledger)

| Component | Role in Home Ledger | Real-Time Status |
| :--- | :--- | :--- |
| **Netlify (Frontend PWA)** | Serves the production Vite build (`dist/`) with SPA fallback routing | [Netlify Deploy Logs](https://app.netlify.com/) · [Netlify Status](https://www.netlifystatus.com/) |
| **AI Receipt Parser (`/api/receipts/parse`)** | Runs server-side via Netlify Functions (`/.netlify/functions/receipts-parse`) using Gemini Flash / Flash-Lite models | [Google Cloud / Gemini Status](https://status.cloud.google.com/) |
| **Firebase Auth / Firestore / Storage** | Authentication, real-time household ledger sync, and compressed receipt archive (`us-east1`) | [Firebase Status Dashboard](https://status.firebase.google.com/) |
| **GitHub (`JayeshJaswani/home-ledger`)** | Source of truth linking **Google AI Studio** two-way sync and **Netlify** CI/CD | [Commit History](https://github.com/JayeshJaswani/home-ledger/commits/main) |

---

## System Architecture & Data Flow

1. **AI Studio ↔ GitHub ↔ Netlify CI/CD:** Two-way sync keeps the Google AI Studio workspace aligned with `JayeshJaswani/home-ledger`. Every push to `main` automatically triggers a Netlify build that publishes the frontend PWA and bundles the serverless receipt parser (`esbuild`).
2. **Client-Side Compression & Upload:** Uploaded photos (including iPhone HEIC/TIFF captures) are normalized and downscaled client-side to **`< 500 KB` JPEG** before uploading to Firebase Cloud Storage (`gen-lang-client-0578366419.firebasestorage.app`, `US-EAST1`).
3. **Serverless AI Extraction:** The frontend sends a relative `POST /api/receipts/parse` request (mapped via `netlify.toml` to `/.netlify/functions/receipts-parse`). `GEMINI_API_KEY` stays strictly server-side.
4. **Deterministic Ledger Sync:** Parsed line items and totals are validated in integer **fils** (`1 AED = 100 fils`) with **UAE VAT-inclusive (`taxInclusive: true`)** math and synced in real time via Firestore.

---

## Engineering Highlights & Cost Guardrails

* **Zero Floating-Point Drift:** All currency storage and math use integer fils (`0.01 AED`).
* **UAE VAT-Inclusive Bookkeeping:** Native `taxInclusive: true` handling for 5% UAE VAT receipts.
* **Cost & Quota Protection:**
  * Client-side JPEG compression keeping receipts under `500 KB` to minimize Cloud Storage egress and vision token usage.
  * Single-retry cap on Flash-Lite models with explicit user opt-in for stronger model retries.
  * Cloud Storage bucket provisioned in `US-EAST1` (eligible for Firebase's no-cost tier) with authenticated security rules (`request.auth != null`).
  * Google Cloud Billing budget alerts configured for early spend visibility.
* **Netlify Serverless Compatibility:** `jose` is pinned to `^5.10.0` (flat and nested under `jwks-rsa`) in `package.json` (`overrides` + `resolutions`), paired with `node_bundler = "esbuild"` in `netlify.toml` to avoid `ERR_REQUIRE_ESM` crashes inside `firebase-admin`.

---

## Tech Stack

* **Frontend:** React, TypeScript, Vite, Tailwind CSS (iOS-friendly PWA)
* **Serverless API:** Netlify Functions (`netlify/functions/receipts-parse.ts`) + local `server.ts` for dev / AI Studio preview
* **Backend Services:** Firebase Authentication, Cloud Firestore, Firebase Cloud Storage (`us-east1`)
* **AI Extraction:** Google Gemini API (`@google/genai`)

---

## Local Development

```bash
# 1. Install dependencies
npm install

# 2. Copy environment template and add your keys
cp .env.example .env

# 3. Run the development server
npm run dev
```

### Environment Variables

Configure locally in `.env` and on **Netlify → Site configuration → Environment variables**:

| Variable | Scope | Description |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | **Server-only** (never prefix with `VITE_`) | Gemini API key used by `/api/receipts/parse` |
| `APP_URL` | Server / Config | Live app URL (e.g., `https://<your-site>.netlify.app`) |
| `VITE_FIREBASE_*` | Client (optional overrides) | Firebase web config overrides if not using `firebase-applet-config.json` |

---

## Deployment Checklist (Netlify + Firebase)

1. Confirm `netlify.toml` sets `node_bundler = "esbuild"` under `[functions]` and places the `/api/receipts/parse` → `/.netlify/functions/receipts-parse` (`status = 200`) redirect **before** the `/*` → `/index.html` SPA fallback.
2. Add `GEMINI_API_KEY` and `APP_URL` in Netlify Environment Variables.
3. Whitelist your `*.netlify.app` hostname under **Firebase Console → Authentication → Settings → Authorized domains**.
4. Open the live Netlify URL in Safari on iOS and use **Share → Add to Home Screen** to install the PWA.

---

## Git Diagram

[![Architecture diagram of jayeshjaswani/home-ledger](https://gitdiagram.com/jayeshjaswani/home-ledger/diagram.png)](https://gitdiagram.com/jayeshjaswani/home-ledger?utm_source=readme&utm_medium=picture)

---

## License

Portfolio / Private Household Project — © Jayesh Jaswani
