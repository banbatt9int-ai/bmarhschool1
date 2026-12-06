# Cloudflare Pages Deployment Guide (Static Drag & Drop Ready)

This application builds into a **100% static website** inside the `dist/` folder (`npm run build`), ready for **Cloudflare Pages Drag & Drop (Direct Upload)** as well as Git/Wrangler deployment.

---

## Option 1: Cloudflare Pages Drag & Drop (Recommended — No Git / No CLI Server Needed)

1. **Export & Extract**: Download the `.zip` from AI Studio (**Export**) and extract it on your computer.
2. **Build Static Files**: Open Terminal / PowerShell inside the extracted folder and run:
   ```bash
   npm install
   npm run build
   ```
   This creates the ready-to-upload **`dist/`** folder containing `index.html`, `_headers`, `assets/`, and `src/assets/`.
3. **Drag & Drop to Cloudflare Pages**:
   - Open **Cloudflare Dashboard → Workers & Pages → Create → Pages → Upload assets** (Direct Upload).
   - Enter a project name (e.g. `baluata-school`).
   - Drag and drop the **`dist`** folder into the upload box and click **Deploy site**.
4. **Post-Deploy Setup (Important — 2 Minutes)**:
   - **Authorize Domain for Google Login**: Copy your Cloudflare URL (e.g. `https://baluata-school.pages.dev`) and add the hostname (`baluata-school.pages.dev`) to:
     **Firebase Console → Authentication → Settings → Authorized domains**
   - **Image Uploads (Cloudinary Unsigned)**: Log in as Super Admin → **Settings → School Profile**, and enter your **Cloudinary Cloud Name** and **Cloudinary Unsigned Upload Preset**. (In Cloudinary Dashboard → Settings → Upload → Add upload preset → Signing Mode: `Unsigned`).
   - **Custom Firebase Project (Optional)**: Under **Settings → Firebase Project**, Super Admin can connect a different Firebase project (saved securely in the browser on static sites).
   - **WhatsApp Notifications (Static Mode)**: Under **Settings → WhatsApp Queue**, use the 1-click **WhatsApp** link button to open `wa.me` and send queued parent messages directly.

---

## Option 2: Cloudflare Pages via Git or Wrangler CLI (Optional Backend Features)

If you also want server-side features (`functions/api/[[path]].ts` + Cloudflare KV for Student/Teacher ID+Password Login, Signed Cloudinary uploads, and automated WhatsApp Cloud API):

1. Bind a KV Namespace named **`SCHOOL_KV`** under **Pages → Settings → Bindings**.
2. Optionally add environment variables under **Pages → Settings → Environment variables**:
   `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `WHATSAPP_CLOUD_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `CONFIG_ENCRYPTION_KEY`.
3. Deploy with Git (`Build command: npm run build`, `Output directory: dist`) or run `npm run cf:deploy`.
