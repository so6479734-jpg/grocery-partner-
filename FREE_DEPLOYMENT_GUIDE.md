# Free Online Publishing Guide (No Credit Card / No Google Cloud Billing Required)

Your project uses **Firebase Spark Plan (Free)** (`gen-lang-client-07965881-cf287`) and a lightweight **Express + Node 22 SQLite server (`server.ts`)**. Because AI Studio's built-in "Publish" button deploys to Google Cloud Run (which asks for a Cloud Billing account), you can publish this exact app online **100% FREE with no credit card** on **Render.com**.

---

## Step 1: Download & Push to GitHub (Free)
1. Click **Download** (top-right in AI Studio) to download the project ZIP and extract it.
2. Create a free account on [github.com](https://github.com) and create a **New Repository** (e.g. `freshkirana-grocery`).
3. Upload all extracted project files (including `render.yaml`, `.node-version`, `package.json`, `server.ts`, `firebase-applet-config.json`, `src/`, and `public/`).
   - Do **not** upload `.env` or `data/` (already ignored in `.gitignore`).

---

## Step 2: Deploy Free on Render.com (No Credit Card Needed)
1. Sign up free at [render.com](https://render.com) using your GitHub account.
2. Click **New + → Blueprint** (or **New + → Web Service**):
   - Select your `freshkirana-grocery` GitHub repository.
   - `render.yaml` automatically configures:
     - **Plan**: `Free ($0/month)`
     - **Runtime**: `Node 22.20.0`
     - **Build Command**: `npm install && npm run build`
     - **Start Command**: `NODE_ENV=production node server.ts`
     - **Health Check Path**: `/api/health`
3. When prompted for environment variables, enter:
   - `ADMIN_MASTER_KEY` — Your Permanent Admin Login key
   - `SMTP_HOST` (e.g. `smtp.gmail.com`), `SMTP_USER`, `SMTP_PASS` (for Store Owner Email OTP)
4. Click **Apply / Deploy**. Once finished, Render gives you a live public HTTPS URL (e.g. `https://freshkirana-grocery-platform.onrender.com`).

---

## Step 3: Authorize Your Live Domain in Firebase (Required for Google Login)
1. Open [Firebase Console](https://console.firebase.google.com) → project **`gen-lang-client-07965881-cf287`**.
2. Go to **Authentication → Settings → Authorized domains → Add domain**.
3. Paste your Render domain (e.g. `freshkirana-grocery-platform.onrender.com`, without `https://`) and click **Add**.
4. Keep your Firebase project on the **Spark (Free)** plan — no Blaze upgrade is needed.

---

## Important Free-Tier Notes
- **Render Free Tier Sleep**: After 15 minutes of inactivity, Render's free server sleeps and wakes up automatically in ~20–40 seconds on the next visit.
- **SQLite Persistence**: Customer accounts, shops, products, categories, market prices, and orders live permanently in **Cloud Firestore** (safe across server restarts). Store Owner SQLite login accounts (`server.ts`) sit on Render's ephemeral container disk on the free plan, so keep your `ADMIN_MASTER_KEY` configured in Render Environment Variables to sign back in or re-register if Render recycles the container.
