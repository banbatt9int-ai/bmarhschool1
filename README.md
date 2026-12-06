# Baluata M.A Rashid High School — School Management System

Bilingual (**Bangla & English**) Single-School Management System built with **React 19, TypeScript, Tailwind CSS v4, Firebase Auth & Firestore**, **Cloudinary**, and **Cloudflare Pages**.

## Core Features
- **Public School Portal**: School branding, photo carousel banners, published notices, teacher/staff directory, and student honor roll.
- **Role-Based Workspaces**: Super Admin, School Admin, Head Teacher, Teacher, Accountant, Receptionist, Student, and Guardian views protected by Firestore Security Rules.
- **QR Code ID Card & Attendance Scanner**: Camera-based continuous QR check-in/check-out with automatic late/early-exit status and offline IndexedDB sync.
- **Daily Subject Evaluations, Exams & Finance**: Marks entry, printable bilingual marksheets, fee collection, and ledger tracking.
- **Bilingual (বাংলা / English) & Dark/Light Theme**.

## Deploy via GitHub → Cloudflare Pages
See [`CLOUDFLARE_DEPLOY.md`](./CLOUDFLARE_DEPLOY.md) for full GitHub push + Cloudflare Pages setup instructions:
- **Build command**: `npm run build`
- **Build output directory**: `dist`
- **Node.js version**: `22` (configured in `.node-version`)

## Local Development
```bash
npm install
npm run dev
```
