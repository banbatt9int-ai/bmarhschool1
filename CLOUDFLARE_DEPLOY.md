# GitHub → Cloudflare Pages Deployment Guide

This project is pre-configured for **GitHub + Cloudflare Pages** automatic CI/CD builds (`npm run build` → `dist/`) and Cloudflare Pages Functions (`functions/api/[[path]].ts`), as well as **Static Drag & Drop** (`dist/`).

---

## Option 1: Push to GitHub & Publish on Cloudflare Pages (Recommended)

### Step 1: Push Code to GitHub
Download & extract the `.zip` (or open your project folder in Terminal / PowerShell) and run:

```bash
git init
git add .
git commit -m "Initial commit: Baluata School SMS"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
git push -u origin main
```

### Step 2: Connect GitHub Repository to Cloudflare Pages
1. Open **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
2. Select your GitHub repository (`<YOUR_REPO>`) and click **Begin setup**.
3. Enter these exact build settings:
   - **Production branch**: `main`
   - **Framework preset**: `Vite` (or `None`)
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
4. Click **Save and Deploy**.
   *(Node 22 is automatically selected via `.node-version`.)*

### Step 3: Post-Deploy Setup (Required for Login & Images)
1. **Enable Google Login (Authorized Domains)**:
   - Copy your Cloudflare URL (e.g. `your-project.pages.dev`).
   - Go to **Firebase Console → Authentication → Settings → Authorized domains → Add domain** and add `your-project.pages.dev`.
2. **Enable Image Uploads (Cloudinary)**:
   - Sign in as Super Admin → **Settings → School Profile**.
   - Enter your **Cloudinary Cloud Name** and **Cloudinary Unsigned Upload Preset** (created in Cloudinary Dashboard → Settings → Upload → Unsigned mode).
3. **Optional — Enable Server Secrets & ID/Password Portal (`SCHOOL_KV`)**:
   - In **Cloudflare Dashboard → Storage & Databases → KV**, create a namespace (e.g. `SCHOOL_KV`).
   - Go to **Pages Project → Settings → Bindings → Add → KV Namespace** → Variable name: **`SCHOOL_KV`**.
   - Re-deploy once so ID+Password portal logins, Admin UI secret storage, and KV Firebase config switching become active.
   - Optionally add `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `WHATSAPP_CLOUD_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `CONFIG_ENCRYPTION_KEY` under **Pages → Settings → Environment variables**.

---

## Option 2: Static Drag & Drop (`dist/` Direct Upload)

```bash
npm install
npm run build
```
Then open **Cloudflare Dashboard → Workers & Pages → Create → Pages → Upload assets** and drag & drop the generated **`dist/`** folder.
