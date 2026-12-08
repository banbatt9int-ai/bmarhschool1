import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';

dotenv.config();

const scryptAsync = promisify(crypto.scrypt);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const RUNTIME_DIR = path.resolve(__dirname, '.runtime-data');
const LIBRARY_PDF_DIR = path.join(RUNTIME_DIR, 'library-pdfs');
const INTEGRATIONS_FILE = path.join(RUNTIME_DIR, 'integrations.enc');
const PORTAL_CREDS_FILE = path.join(RUNTIME_DIR, 'portal-credentials.enc');
const SUPER_ADMIN_FINANCE_FILE = path.join(RUNTIME_DIR, 'super-admin-finance.enc');
const PORTAL_SNAPSHOT_FILE = path.join(RUNTIME_DIR, 'portal-snapshot.json');
const PORTAL_PENDING_FILE = path.join(RUNTIME_DIR, 'portal-pending.json');
const FIREBASE_OVERRIDE_FILE = path.join(RUNTIME_DIR, 'firebase-config.json');
const DEFAULT_FIREBASE_CONFIG_FILE = path.resolve(__dirname, 'firebase-applet-config.json');

const BOOTSTRAP_ADMIN_EMAIL = 'banbatt9int@gmail.com';
const STAFF_ROLES = new Set([
  'super_admin',
  'school_admin',
  'head_teacher',
  'teacher',
  'accountant',
  'receptionist',
]);

const ALLOWED_CLOUDINARY_FOLDERS = new Set([
  'school/banners',
  'school/students',
  'school/teachers',
  'school/notices',
  'school/branding',
  'school/library',
]);

export interface IntegrationSecrets {
  cloudinaryCloudName?: string;
  cloudinaryApiKey?: string;
  cloudinaryApiSecret?: string;
  viteCloudinaryCloudName?: string;
  cloudinaryUploadPreset?: string;
  whatsappCloudToken?: string;
  whatsappPhoneNumberId?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface FirebaseWebConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
}

function readDefaultFirebaseConfig(): FirebaseWebConfig {
  const raw = fs.readFileSync(DEFAULT_FIREBASE_CONFIG_FILE, 'utf8');
  return JSON.parse(raw) as FirebaseWebConfig;
}

function getActiveFirebaseConfig(): { config: FirebaseWebConfig; isCustom: boolean } {
  try {
    if (fs.existsSync(FIREBASE_OVERRIDE_FILE)) {
      const raw = fs.readFileSync(FIREBASE_OVERRIDE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as FirebaseWebConfig;
      if (parsed.projectId && parsed.apiKey && parsed.appId && parsed.authDomain) {
        return { config: parsed, isCustom: true };
      }
    }
  } catch {
    // fallback to default
  }
  return { config: readDefaultFirebaseConfig(), isCustom: false };
}

function getEncryptionKey(): Buffer {
  const defaultFb = readDefaultFirebaseConfig();
  const secretSource =
    process.env.CONFIG_ENCRYPTION_KEY?.trim() ||
    `${defaultFb.projectId}:${defaultFb.appId}:provati-sms-key`;
  return crypto.scryptSync(secretSource, 'provati-school-runtime-salt', 32);
}

function readStoredIntegrations(): IntegrationSecrets {
  try {
    if (!fs.existsSync(INTEGRATIONS_FILE)) return {};
    const raw = fs.readFileSync(INTEGRATIONS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as { iv: string; tag: string; data: string };
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(parsed.iv, 'hex')
    );
    decipher.setAuthTag(Buffer.from(parsed.tag, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'hex')),
      decipher.final(),
    ]).toString('utf8');
    return JSON.parse(decrypted) as IntegrationSecrets;
  } catch {
    return {};
  }
}

function writeStoredIntegrations(data: IntegrationSecrets): void {
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(data), 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  fs.writeFileSync(
    INTEGRATIONS_FILE,
    JSON.stringify({
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      data: encrypted.toString('hex'),
    }),
    { mode: 0o600 }
  );
}

function getEffectiveIntegrations(): IntegrationSecrets {
  const stored = readStoredIntegrations();
  return {
    cloudinaryCloudName:
      stored.cloudinaryCloudName || process.env.CLOUDINARY_CLOUD_NAME?.trim() || '',
    cloudinaryApiKey:
      stored.cloudinaryApiKey || process.env.CLOUDINARY_API_KEY?.trim() || '',
    cloudinaryApiSecret:
      stored.cloudinaryApiSecret || process.env.CLOUDINARY_API_SECRET?.trim() || '',
    viteCloudinaryCloudName:
      stored.viteCloudinaryCloudName || process.env.VITE_CLOUDINARY_CLOUD_NAME?.trim() || '',
    cloudinaryUploadPreset:
      stored.cloudinaryUploadPreset || process.env.VITE_CLOUDINARY_UPLOAD_PRESET?.trim() || '',
    whatsappCloudToken:
      stored.whatsappCloudToken || process.env.WHATSAPP_CLOUD_TOKEN?.trim() || '',
    whatsappPhoneNumberId:
      stored.whatsappPhoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() || '',
    updatedAt: stored.updatedAt,
    updatedBy: stored.updatedBy,
  };
}

function maskSecret(val?: string): string {
  if (!val) return '';
  if (val.length <= 4) return '••••';
  return `••••${val.slice(-4)}`;
}

function normalizeWhatsappDigits(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let digits = raw.replace(/[^0-9]/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('01')) {
    digits = `880${digits.slice(1)}`;
  } else if (digits.length === 10 && digits.startsWith('1')) {
    digits = `880${digits}`;
  }
  if (digits.length < 8 || digits.length > 15) {
    return '';
  }
  return digits;
}

async function verifyAuthenticatedUser(req: Request): Promise<{
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
} | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ') || authHeader.length < 20) {
    return null;
  }
  const idToken = authHeader.slice(7).trim();
  const { config } = getActiveFirebaseConfig();

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(config.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: { localId?: string; email?: string; emailVerified?: boolean }[];
    };
    const u = data.users?.[0];
    if (!u?.localId || !u?.email) return null;
    return {
      uid: u.localId,
      email: u.email,
      emailVerified: Boolean(u.emailVerified),
      idToken,
    };
  } catch {
    return null;
  }
}

async function verifySuperAdmin(req: Request): Promise<{
  uid: string;
  email: string;
} | null> {
  const authUser = await verifyAuthenticatedUser(req);
  if (!authUser || !authUser.emailVerified) return null;

  if (authUser.email === BOOTSTRAP_ADMIN_EMAIL) {
    return { uid: authUser.uid, email: authUser.email };
  }

  const { config } = getActiveFirebaseConfig();
  const dbId = config.firestoreDatabaseId || '(default)';
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      config.projectId
    )}/databases/${encodeURIComponent(dbId)}/documents/users/${encodeURIComponent(authUser.uid)}`;
    const resp = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${authUser.idToken}` },
    });
    if (!resp.ok) return null;
    const docJson = (await resp.json()) as {
      fields?: { role?: { stringValue?: string } };
    };
    if (docJson.fields?.role?.stringValue === 'super_admin') {
      return { uid: authUser.uid, email: authUser.email };
    }
    return null;
  } catch {
    return null;
  }
}

async function verifyStaffOrAdmin(req: Request): Promise<{
  uid: string;
  email: string;
  role: string;
} | null> {
  const authUser = await verifyAuthenticatedUser(req);
  if (!authUser || !authUser.emailVerified) return null;

  if (authUser.email === BOOTSTRAP_ADMIN_EMAIL) {
    return { uid: authUser.uid, email: authUser.email, role: 'super_admin' };
  }

  const { config } = getActiveFirebaseConfig();
  const dbId = config.firestoreDatabaseId || '(default)';
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      config.projectId
    )}/databases/${encodeURIComponent(dbId)}/documents/users/${encodeURIComponent(authUser.uid)}`;
    const resp = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${authUser.idToken}` },
    });
    if (!resp.ok) return null;
    const docJson = (await resp.json()) as {
      fields?: { role?: { stringValue?: string } };
    };
    const role = docJson.fields?.role?.stringValue || '';
    if (STAFF_ROLES.has(role)) {
      return { uid: authUser.uid, email: authUser.email, role };
    }
    return null;
  } catch {
    return null;
  }
}

interface PortalCredentialRecord {
  userId: string;
  role: 'student' | 'teacher' | 'staff';
  recordId: string;
  displayName: string;
  className?: string;
  section?: string;
  subject?: string;
  salt: string;
  passwordHash: string;
  updatedAt: string;
  updatedBy: string;
}

interface PortalSessionPayload {
  uid: string;
  userId: string;
  role: 'student' | 'teacher' | 'staff';
  recordId: string;
  displayName: string;
  className?: string;
  section?: string;
  subject?: string;
  exp: number;
}

interface PortalSnapshot {
  settings?: Record<string, unknown>;
  notices?: Record<string, unknown>[];
  students?: Record<string, unknown>[];
  teachers?: Record<string, unknown>[];
  qrTokens?: Record<string, unknown>[];
  attendance?: Record<string, unknown>[];
  evaluations?: Record<string, unknown>[];
  examMarks?: Record<string, unknown>[];
  fees?: Record<string, unknown>[];
  messages?: Record<string, unknown>[];
  libraryBooks?: Record<string, unknown>[];
  syncedAt?: string;
}

interface PendingPortalWrite {
  id: string;
  kind: 'evaluation' | 'message' | 'attendance';
  docId: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

let cachedEncryptionKey: Buffer | null = null;
function getCachedEncryptionKey(): Buffer {
  if (!cachedEncryptionKey) {
    cachedEncryptionKey = getEncryptionKey();
  }
  return cachedEncryptionKey;
}

function atomicWriteFileSync(targetPath: string, data: string | Buffer, mode = 0o600): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  fs.writeFileSync(tmpPath, data, { mode });
  fs.renameSync(tmpPath, targetPath);
}

let cachedPortalCredentials: Record<string, PortalCredentialRecord> | null = null;
let cachedPortalSnapshot: PortalSnapshot | null = null;
let cachedPortalPending: PendingPortalWrite[] | null = null;

function readPortalCredentials(): Record<string, PortalCredentialRecord> {
  if (cachedPortalCredentials) return cachedPortalCredentials;
  try {
    if (!fs.existsSync(PORTAL_CREDS_FILE)) {
      cachedPortalCredentials = {};
      return cachedPortalCredentials;
    }
    const raw = fs.readFileSync(PORTAL_CREDS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as { iv: string; tag: string; data: string };
    const key = getCachedEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(parsed.tag, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'hex')),
      decipher.final(),
    ]).toString('utf8');
    cachedPortalCredentials = JSON.parse(decrypted) as Record<string, PortalCredentialRecord>;
    return cachedPortalCredentials;
  } catch {
    cachedPortalCredentials = {};
    return cachedPortalCredentials;
  }
}

function writePortalCredentials(creds: Record<string, PortalCredentialRecord>): void {
  cachedPortalCredentials = creds;
  const key = getCachedEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(creds), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  atomicWriteFileSync(
    PORTAL_CREDS_FILE,
    JSON.stringify({
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      data: encrypted.toString('hex'),
    }),
    0o600
  );
}

async function hashPortalPassword(
  password: string,
  salt?: string
): Promise<{ salt: string; hash: string }> {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, actualSalt, 64)) as Buffer;
  return { salt: actualSalt, hash: derived.toString('hex') };
}

async function verifyPortalPassword(
  password: string,
  salt: string,
  storedHash: string
): Promise<boolean> {
  try {
    const computed = (await scryptAsync(password, salt, 64)) as Buffer;
    const storedBuf = Buffer.from(storedHash, 'hex');
    if (computed.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(computed, storedBuf);
  } catch {
    return false;
  }
}

interface FinancePasswordRecord {
  salt: string;
  passwordHash: string;
  updatedAt: string;
  updatedBy: string;
}

function readSuperAdminFinanceRecord(): FinancePasswordRecord | null {
  try {
    if (!fs.existsSync(SUPER_ADMIN_FINANCE_FILE)) return null;
    const raw = fs.readFileSync(SUPER_ADMIN_FINANCE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as { iv: string; tag: string; data: string };
    const key = getCachedEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(parsed.tag, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(parsed.data, 'hex')),
      decipher.final(),
    ]).toString('utf8');
    const record = JSON.parse(decrypted) as FinancePasswordRecord;
    return record?.salt && record?.passwordHash ? record : null;
  } catch {
    return null;
  }
}

function writeSuperAdminFinanceRecord(rec: FinancePasswordRecord): void {
  const key = getCachedEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(rec), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  atomicWriteFileSync(
    SUPER_ADMIN_FINANCE_FILE,
    JSON.stringify({
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      data: encrypted.toString('hex'),
    }),
    0o600
  );
}

function signPortalSession(payload: Omit<PortalSessionPayload, 'exp'>): string {
  const full: PortalSessionPayload = {
    ...payload,
    exp: Date.now() + 12 * 60 * 60 * 1000,
  };
  const body = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getCachedEncryptionKey())
    .update(body)
    .digest('base64url');
  return `ps1.${body}.${sig}`;
}

function verifyPortalToken(req: Request): PortalSessionPayload | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ps1.')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'ps1') return null;
  const [, body, sig] = parts;
  if (!body || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getCachedEncryptionKey())
    .update(body)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as PortalSessionPayload;
    if (!decoded.exp || decoded.exp < Date.now() || !decoded.recordId) return null;
    return decoded;
  } catch {
    return null;
  }
}

function readPortalSnapshot(): PortalSnapshot {
  if (cachedPortalSnapshot) return cachedPortalSnapshot;
  try {
    if (!fs.existsSync(PORTAL_SNAPSHOT_FILE)) {
      cachedPortalSnapshot = {};
      return cachedPortalSnapshot;
    }
    cachedPortalSnapshot = JSON.parse(fs.readFileSync(PORTAL_SNAPSHOT_FILE, 'utf8')) as PortalSnapshot;
    return cachedPortalSnapshot;
  } catch {
    cachedPortalSnapshot = {};
    return cachedPortalSnapshot;
  }
}

function writePortalSnapshot(snapshot: PortalSnapshot): void {
  cachedPortalSnapshot = snapshot;
  atomicWriteFileSync(PORTAL_SNAPSHOT_FILE, JSON.stringify(snapshot), 0o600);
}

function readPortalPending(): PendingPortalWrite[] {
  if (cachedPortalPending) return cachedPortalPending;
  try {
    if (!fs.existsSync(PORTAL_PENDING_FILE)) {
      cachedPortalPending = [];
      return cachedPortalPending;
    }
    cachedPortalPending = JSON.parse(
      fs.readFileSync(PORTAL_PENDING_FILE, 'utf8')
    ) as PendingPortalWrite[];
    return cachedPortalPending;
  } catch {
    cachedPortalPending = [];
    return cachedPortalPending;
  }
}

function writePortalPending(items: PendingPortalWrite[]): void {
  cachedPortalPending = items;
  atomicWriteFileSync(PORTAL_PENDING_FILE, JSON.stringify(items), 0o600);
}

const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function isLoginRateLimited(key: string): boolean {
  const now = Date.now();
  const rec = loginAttempts.get(key);
  if (!rec) return false;
  if (rec.resetAt < now) {
    loginAttempts.delete(key);
    return false;
  }
  return rec.count >= 15;
}

function recordFailedLoginAttempt(key: string): void {
  const now = Date.now();
  if (loginAttempts.size > 500) {
    for (const [k, v] of loginAttempts.entries()) {
      if (v.resetAt < now) loginAttempts.delete(k);
    }
  }
  const rec = loginAttempts.get(key);
  if (!rec || rec.resetAt < now) {
    loginAttempts.set(key, { count: 1, resetAt: now + 10 * 60 * 1000 });
  } else {
    rec.count += 1;
  }
}

function clearFailedLoginAttempts(key: string): void {
  loginAttempts.delete(key);
}

async function startServer(): Promise<void> {
  const app = express();
  const port = 3000;

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  // Public health & non-secret client capability probe
  app.get('/api/health', (_req: Request, res: Response) => {
    const eff = getEffectiveIntegrations();
    const cloudinarySignedReady = Boolean(
      eff.cloudinaryCloudName && eff.cloudinaryApiKey && eff.cloudinaryApiSecret
    );
    const whatsappReady = Boolean(eff.whatsappCloudToken && eff.whatsappPhoneNumberId);
    res.json({
      ok: true,
      cloudinarySignedReady,
      whatsappReady,
      publicCloudName: eff.viteCloudinaryCloudName || eff.cloudinaryCloudName || '',
      publicUploadPreset: eff.cloudinaryUploadPreset || '',
    });
  });

  // Public active Firebase web config (non-secret browser client configuration)
  app.get('/api/firebase-config', (_req: Request, res: Response) => {
    const active = getActiveFirebaseConfig();
    res.json({
      config: active.config,
      isCustom: active.isCustom,
    });
  });

  // Super Admin: Get masked integration configuration
  app.get('/api/admin/integrations', async (req: Request, res: Response) => {
    const admin = await verifySuperAdmin(req);
    if (!admin) {
      res.status(403).json({ error: 'Super Admin authorization required.' });
      return;
    }
    const eff = getEffectiveIntegrations();
    res.json({
      cloudinaryCloudName: eff.cloudinaryCloudName || '',
      cloudinaryApiKey: eff.cloudinaryApiKey || '',
      hasCloudinaryApiSecret: Boolean(eff.cloudinaryApiSecret),
      cloudinaryApiSecretMasked: maskSecret(eff.cloudinaryApiSecret),
      viteCloudinaryCloudName: eff.viteCloudinaryCloudName || '',
      cloudinaryUploadPreset: eff.cloudinaryUploadPreset || '',
      hasWhatsappCloudToken: Boolean(eff.whatsappCloudToken),
      whatsappCloudTokenMasked: maskSecret(eff.whatsappCloudToken),
      whatsappPhoneNumberId: eff.whatsappPhoneNumberId || '',
      updatedAt: eff.updatedAt || null,
      updatedBy: eff.updatedBy || null,
    });
  });

  // Super Admin: Update Cloudinary & WhatsApp credentials (stored encrypted on server)
  app.post('/api/admin/integrations', async (req: Request, res: Response) => {
    const admin = await verifySuperAdmin(req);
    if (!admin) {
      res.status(403).json({ error: 'Super Admin authorization required.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const current = readStoredIntegrations();
    const cleanStr = (v: unknown, max = 240) =>
      typeof v === 'string' ? v.trim().slice(0, max) : undefined;

    const next: IntegrationSecrets = {
      ...current,
      cloudinaryCloudName:
        cleanStr(body.cloudinaryCloudName, 120) ?? current.cloudinaryCloudName,
      cloudinaryApiKey:
        cleanStr(body.cloudinaryApiKey, 120) ?? current.cloudinaryApiKey,
      viteCloudinaryCloudName:
        cleanStr(body.viteCloudinaryCloudName, 120) ?? current.viteCloudinaryCloudName,
      cloudinaryUploadPreset:
        cleanStr(body.cloudinaryUploadPreset, 120) ?? current.cloudinaryUploadPreset,
      whatsappPhoneNumberId:
        cleanStr(body.whatsappPhoneNumberId, 120) ?? current.whatsappPhoneNumberId,
      updatedAt: new Date().toISOString(),
      updatedBy: admin.email,
    };

    // Write-only secret updates (keep existing if blank unless clear flag passed)
    if (body.clearCloudinaryApiSecret === true) {
      delete next.cloudinaryApiSecret;
    } else {
      const secretVal = cleanStr(body.cloudinaryApiSecret, 256);
      if (secretVal) next.cloudinaryApiSecret = secretVal;
    }

    if (body.clearWhatsappCloudToken === true) {
      delete next.whatsappCloudToken;
    } else {
      const tokenVal = cleanStr(body.whatsappCloudToken, 512);
      if (tokenVal) next.whatsappCloudToken = tokenVal;
    }

    writeStoredIntegrations(next);

    const eff = getEffectiveIntegrations();
    res.json({
      ok: true,
      cloudinarySignedReady: Boolean(
        eff.cloudinaryCloudName && eff.cloudinaryApiKey && eff.cloudinaryApiSecret
      ),
      whatsappReady: Boolean(eff.whatsappCloudToken && eff.whatsappPhoneNumberId),
      hasCloudinaryApiSecret: Boolean(eff.cloudinaryApiSecret),
      cloudinaryApiSecretMasked: maskSecret(eff.cloudinaryApiSecret),
      hasWhatsappCloudToken: Boolean(eff.whatsappCloudToken),
      whatsappCloudTokenMasked: maskSecret(eff.whatsappCloudToken),
    });
  });

  // Super Admin: Switch or reset active Firebase Web Config
  app.post('/api/admin/firebase-config', async (req: Request, res: Response) => {
    const admin = await verifySuperAdmin(req);
    if (!admin) {
      res.status(403).json({ error: 'Super Admin authorization required.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    if (body.reset === true) {
      if (fs.existsSync(FIREBASE_OVERRIDE_FILE)) {
        fs.unlinkSync(FIREBASE_OVERRIDE_FILE);
      }
      res.json({ ok: true, isCustom: false, config: readDefaultFirebaseConfig() });
      return;
    }

    const reqStr = (k: string, max = 300) =>
      typeof body[k] === 'string' ? (body[k] as string).trim().slice(0, max) : '';

    const candidate: FirebaseWebConfig = {
      projectId: reqStr('projectId', 128),
      appId: reqStr('appId', 200),
      apiKey: reqStr('apiKey', 200),
      authDomain: reqStr('authDomain', 200),
      firestoreDatabaseId: reqStr('firestoreDatabaseId', 128) || '(default)',
      storageBucket: reqStr('storageBucket', 200),
      messagingSenderId: reqStr('messagingSenderId', 80),
      measurementId: reqStr('measurementId', 80),
    };

    if (!candidate.projectId || !candidate.appId || !candidate.apiKey || !candidate.authDomain) {
      res.status(400).json({
        error: 'projectId, appId, apiKey, and authDomain are required.',
      });
      return;
    }

    fs.mkdirSync(RUNTIME_DIR, { recursive: true });
    fs.writeFileSync(FIREBASE_OVERRIDE_FILE, JSON.stringify(candidate, null, 2), {
      mode: 0o600,
    });

    res.json({ ok: true, isCustom: true, config: candidate });
  });

  // Server-side Cloudinary upload signature generator
  app.post('/api/cloudinary/sign', async (req: Request, res: Response) => {
    const authUser = await verifyAuthenticatedUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required for signed uploads.' });
      return;
    }

    const eff = getEffectiveIntegrations();
    const cloudName = eff.cloudinaryCloudName || eff.viteCloudinaryCloudName;
    const apiKey = eff.cloudinaryApiKey;
    const apiSecret = eff.cloudinaryApiSecret;

    if (!cloudName || !apiKey || !apiSecret) {
      res.json({ signed: false });
      return;
    }

    const requestedFolder = typeof req.body?.folder === 'string' ? req.body.folder : 'school/banners';
    const folder = ALLOWED_CLOUDINARY_FOLDERS.has(requestedFolder)
      ? requestedFolder
      : 'school/banners';
    const timestamp = Math.floor(Date.now() / 1000);

    const paramsToSign = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
    const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');

    res.json({
      signed: true,
      cloudName,
      apiKey,
      timestamp,
      folder,
      signature,
    });
  });

  // Server-side Meta WhatsApp Business Cloud API dispatcher
  app.post('/api/whatsapp/dispatch', async (req: Request, res: Response) => {
    const authUser = await verifyAuthenticatedUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Authentication required to dispatch notifications.' });
      return;
    }

    const eff = getEffectiveIntegrations();
    const token = eff.whatsappCloudToken;
    const phoneNumberId = eff.whatsappPhoneNumberId;
    const normalizedTo = normalizeWhatsappDigits(req.body?.to);
    const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 1000) : '';

    if (!normalizedTo || !message) {
      res.status(400).json({
        dispatched: false,
        status: 'Failed',
        errorReason: 'Invalid phone number (use full mobile number e.g. +88017XXXXXXXX) or empty message.',
      });
      return;
    }

    if (!token || !phoneNumberId) {
      res.json({
        dispatched: false,
        status: 'Pending',
        normalizedTo,
        errorReason:
          'Meta WhatsApp Cloud API credentials not configured; queued in delivery log.',
      });
      return;
    }

    try {
      const response = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: normalizedTo,
            type: 'text',
            text: { body: message },
          }),
        }
      );

      const data = (await response.json()) as {
        messages?: { id?: string }[];
        error?: { message?: string };
      };

      if (!response.ok) {
        res.json({
          dispatched: false,
          status: 'Failed',
          normalizedTo,
          errorReason: data.error?.message || `WhatsApp API HTTP ${response.status}`,
        });
        return;
      }

      res.json({
        dispatched: true,
        status: 'Sent',
        normalizedTo,
        messageId: data.messages?.[0]?.id || '',
      });
    } catch (err) {
      res.json({
        dispatched: false,
        status: 'Failed',
        normalizedTo,
        errorReason: err instanceof Error ? err.message : 'Network failure contacting WhatsApp API',
      });
    }
  });

  // Super Admin: Finance Account Purge Password Status / Setup / Verification
  app.get('/api/admin/finance-password/status', async (req: Request, res: Response) => {
    const admin = await verifySuperAdmin(req);
    if (!admin) {
      res.status(403).json({ error: 'Super Admin authorization required.' });
      return;
    }
    const envPass = process.env.SUPER_ADMIN_FINANCE_PASSWORD?.trim();
    if (envPass) {
      res.json({ configured: true, source: 'env' });
      return;
    }
    const stored = readSuperAdminFinanceRecord();
    if (stored) {
      res.json({ configured: true, source: 'stored', updatedAt: stored.updatedAt });
      return;
    }
    res.json({ configured: false, source: 'unset' });
  });

  app.post('/api/admin/finance-password/setup', async (req: Request, res: Response) => {
    const admin = await verifySuperAdmin(req);
    if (!admin) {
      res.status(403).json({ error: 'Super Admin authorization required.' });
      return;
    }
    if (process.env.SUPER_ADMIN_FINANCE_PASSWORD?.trim()) {
      res.status(400).json({ error: 'Finance password is managed by server environment variable.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword.trim() : '';
    if (newPassword.length < 6 || newPassword.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }

    const existing = readSuperAdminFinanceRecord();
    const rateKey = `finsetup:${admin.uid}:${req.ip || 'local'}`;
    if (existing) {
      if (isLoginRateLimited(rateKey)) {
        res.status(429).json({ error: 'Too many attempts. Please wait 10 minutes.' });
        return;
      }
      if (!currentPassword || !(await verifyPortalPassword(currentPassword, existing.salt, existing.passwordHash))) {
        recordFailedLoginAttempt(rateKey);
        res.status(401).json({ error: 'Current finance password is incorrect.' });
        return;
      }
      clearFailedLoginAttempts(rateKey);
    }

    const { salt, hash } = await hashPortalPassword(newPassword);
    writeSuperAdminFinanceRecord({
      salt,
      passwordHash: hash,
      updatedAt: new Date().toISOString(),
      updatedBy: admin.email,
    });
    res.json({ ok: true, configured: true, source: 'stored' });
  });

  app.post('/api/admin/finance-password/verify', async (req: Request, res: Response) => {
    const admin = await verifySuperAdmin(req);
    if (!admin) {
      res.status(403).json({ error: 'Super Admin authorization required.' });
      return;
    }
    const rateKey = `finverify:${admin.uid}:${req.ip || 'local'}`;
    if (isLoginRateLimited(rateKey)) {
      res.status(429).json({ error: 'Too many failed password attempts. Please wait 10 minutes.' });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
    if (!password) {
      res.status(400).json({ error: 'Password is required.' });
      return;
    }

    const envPass = process.env.SUPER_ADMIN_FINANCE_PASSWORD?.trim();
    if (envPass) {
      const a = crypto.createHash('sha256').update(password).digest();
      const b = crypto.createHash('sha256').update(envPass).digest();
      if (!crypto.timingSafeEqual(a, b)) {
        recordFailedLoginAttempt(rateKey);
        res.status(401).json({ error: 'Incorrect Super Admin finance password.' });
        return;
      }
      clearFailedLoginAttempts(rateKey);
      res.json({ ok: true, verified: true });
      return;
    }

    const stored = readSuperAdminFinanceRecord();
    if (!stored) {
      res.status(400).json({
        error: 'Super Admin finance password is not configured yet.',
        code: 'UNCONFIGURED',
      });
      return;
    }

    const valid = await verifyPortalPassword(password, stored.salt, stored.passwordHash);
    if (!valid) {
      recordFailedLoginAttempt(rateKey);
      res.status(401).json({ error: 'Incorrect Super Admin finance password.' });
      return;
    }
    clearFailedLoginAttempts(rateKey);
    res.json({ ok: true, verified: true });
  });

  // Staff/Admin: Manage Student/Teacher/Staff Portal Login Credentials (salted scrypt hashed on server)
  app.post('/api/admin/portal-credentials', async (req: Request, res: Response) => {
    const staff = await verifyStaffOrAdmin(req);
    if (!staff) {
      res.status(403).json({ error: 'Staff or Admin authorization required.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const rawUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const recordId = typeof body.recordId === 'string' ? body.recordId.trim() : '';
    const role = body.role === 'teacher' || body.role === 'staff' ? body.role : 'student';
    const displayName = typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 160) : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const remove = body.remove === true;

    if (!rawUserId || !recordId || rawUserId.length < 3 || rawUserId.length > 80) {
      res.status(400).json({ error: 'Valid User ID (3-80 characters) and recordId are required.' });
      return;
    }

    const normalizedKey = rawUserId.toLowerCase();
    const creds = readPortalCredentials();

    if (remove) {
      if (creds[normalizedKey]?.recordId === recordId) {
        delete creds[normalizedKey];
        writePortalCredentials(creds);
      }
      res.json({ ok: true });
      return;
    }

    const existingForKey = creds[normalizedKey];
    if (existingForKey && existingForKey.recordId !== recordId) {
      res.status(409).json({ error: 'This User ID is already assigned to another record.' });
      return;
    }

    // Remove previous old userId for the same recordId if renamed
    for (const [k, v] of Object.entries(creds)) {
      if (v.recordId === recordId && k !== normalizedKey) {
        delete creds[k];
      }
    }

    if (!existingForKey && password.trim().length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    if (password.trim().length > 0 && password.trim().length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const { salt, hash } =
      password.trim().length >= 6
        ? await hashPortalPassword(password.trim())
        : { salt: existingForKey.salt, hash: existingForKey.passwordHash };

    const classNameVal =
      typeof body.className === 'string' ? body.className.trim().slice(0, 40) : existingForKey?.className;
    const sectionVal =
      typeof body.section === 'string' ? body.section.trim().slice(0, 40) : existingForKey?.section;
    const subjectVal =
      typeof body.subject === 'string' ? body.subject.trim().slice(0, 120) : existingForKey?.subject;

    creds[normalizedKey] = {
      userId: rawUserId,
      role,
      recordId,
      displayName: displayName || existingForKey?.displayName || rawUserId,
      className: classNameVal,
      section: sectionVal,
      subject: subjectVal,
      salt,
      passwordHash: hash,
      updatedAt: new Date().toISOString(),
      updatedBy: staff.email,
    };

    writePortalCredentials(creds);

    // Ensure portal snapshot immediately reflects newly credentialed profile for instant mobile login
    const prevSnap = readPortalSnapshot();
    if (role === 'student') {
      const studentsArr = [...(prevSnap.students || [])];
      if (!studentsArr.some((s) => s.id === recordId)) {
        studentsArr.unshift({
          id: recordId,
          studentCode: rawUserId,
          admissionNo: rawUserId,
          nameBn: displayName || rawUserId,
          nameEn: displayName || rawUserId,
          className: classNameVal || 'Class 9',
          section: sectionVal || 'A',
          roll: '01',
          academicYear: new Date().getFullYear().toString(),
          guardianName: '',
          guardianPhone: '',
          guardianOptIn: false,
          portalUserId: rawUserId,
          status: 'Active',
        });
        writePortalSnapshot({ ...prevSnap, students: studentsArr });
      }
    } else {
      const teachersArr = [...(prevSnap.teachers || [])];
      if (!teachersArr.some((t) => t.id === recordId)) {
        teachersArr.unshift({
          id: recordId,
          teacherCode: rawUserId,
          roleType: role,
          nameBn: displayName || rawUserId,
          nameEn: displayName || rawUserId,
          designationBn: role === 'teacher' ? 'শিক্ষক' : 'কর্মচারী',
          designationEn: role === 'teacher' ? 'Teacher' : 'Staff',
          subject: subjectVal || 'General',
          portalUserId: rawUserId,
          phone: '',
          status: 'Active',
        });
        writePortalSnapshot({ ...prevSnap, teachers: teachersArr });
      }
    }

    res.json({ ok: true, userId: rawUserId });
  });

  // Staff/Admin: Sync school snapshot for ID+Password portal sessions
  app.post('/api/admin/portal-sync', async (req: Request, res: Response) => {
    const staff = await verifyStaffOrAdmin(req);
    if (!staff) {
      res.status(403).json({ error: 'Staff authorization required.' });
      return;
    }
    const body = req.body as PortalSnapshot;
    const prev = readPortalSnapshot();
    const pending = readPortalPending();
    const nextAttendance = Array.isArray(body.attendance) ? [...body.attendance] : [...(prev.attendance || [])];
    const nextEvaluations = Array.isArray(body.evaluations) ? [...body.evaluations] : [...(prev.evaluations || [])];
    const nextMessages = Array.isArray(body.messages) ? [...body.messages] : [...(prev.messages || [])];

    // Preserve un-flushed portal-pending items so admin sync never erases recent teacher/staff actions
    for (const p of pending) {
      const merged = { id: p.docId, ...p.payload, createdAt: p.createdAt };
      if (p.kind === 'attendance') {
        const idx = nextAttendance.findIndex((a) => a.id === p.docId);
        if (idx >= 0) nextAttendance[idx] = merged;
        else nextAttendance.unshift(merged);
      } else if (p.kind === 'evaluation') {
        const idx = nextEvaluations.findIndex((e) => e.id === p.docId);
        if (idx >= 0) nextEvaluations[idx] = merged;
        else nextEvaluations.unshift(merged);
      } else if (p.kind === 'message') {
        const idx = nextMessages.findIndex((m) => m.id === p.docId);
        if (idx < 0) nextMessages.unshift(merged);
      }
    }

    writePortalSnapshot({
      settings: body.settings ?? prev.settings,
      notices: Array.isArray(body.notices) ? body.notices : prev.notices || [],
      students: Array.isArray(body.students) ? body.students : prev.students || [],
      teachers: Array.isArray(body.teachers) ? body.teachers : prev.teachers || [],
      qrTokens: Array.isArray(body.qrTokens) ? body.qrTokens : prev.qrTokens || [],
      attendance: nextAttendance,
      evaluations: nextEvaluations,
      examMarks: Array.isArray(body.examMarks) ? body.examMarks : prev.examMarks || [],
      fees: Array.isArray(body.fees) ? body.fees : prev.fees || [],
      messages: nextMessages,
      libraryBooks: Array.isArray(body.libraryBooks)
        ? body.libraryBooks
        : prev.libraryBooks || [],
      syncedAt: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  // Staff/Admin: Fetch & Acknowledge pending writes submitted from ID+Password teacher sessions
  app.get('/api/admin/portal-pending', async (req: Request, res: Response) => {
    const staff = await verifyStaffOrAdmin(req);
    if (!staff) {
      res.status(403).json({ error: 'Staff authorization required.' });
      return;
    }
    res.json({ items: readPortalPending() });
  });

  app.post('/api/admin/portal-pending/ack', async (req: Request, res: Response) => {
    const staff = await verifyStaffOrAdmin(req);
    if (!staff) {
      res.status(403).json({ error: 'Staff authorization required.' });
      return;
    }
    const ids = Array.isArray(req.body?.ids) ? new Set(req.body.ids as string[]) : null;
    if (!ids) {
      res.status(400).json({ error: 'ids array required.' });
      return;
    }
    const remaining = readPortalPending().filter((item) => !ids.has(item.id));
    writePortalPending(remaining);
    res.json({ ok: true, remaining: remaining.length });
  });

  // Student / Teacher / Staff Login using User ID + Password (async non-blocking for 100+ concurrent logins)
  app.post('/api/portal/login', async (req: Request, res: Response) => {
    const userIdRaw = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const normalizedKey = userIdRaw.toLowerCase();
    const rateKey = `${req.ip || 'local'}:${normalizedKey}`;

    if (isLoginRateLimited(rateKey)) {
      res.status(429).json({
        error: 'Too many failed login attempts. Please wait 10 minutes before trying again.',
      });
      return;
    }

    if (!userIdRaw || !password) {
      res.status(400).json({ error: 'User ID and password are required.' });
      return;
    }

    const creds = readPortalCredentials();
    const rec = creds[normalizedKey];
    if (!rec || !(await verifyPortalPassword(password, rec.salt, rec.passwordHash))) {
      recordFailedLoginAttempt(rateKey);
      res.status(401).json({ error: 'Invalid User ID or password.' });
      return;
    }

    clearFailedLoginAttempts(rateKey);

    const uid = `cred_${rec.role}_${rec.recordId}`;
    const token = signPortalSession({
      uid,
      userId: rec.userId,
      role: rec.role,
      recordId: rec.recordId,
      displayName: rec.displayName,
      className: rec.className,
      section: rec.section,
      subject: rec.subject,
    });

    res.json({
      token,
      user: {
        uid,
        userId: rec.userId,
        displayName: rec.displayName,
        email: `${rec.userId}@portal.local`,
        role: rec.role,
        linkedStudentId: rec.role === 'student' ? rec.recordId : '',
        linkedTeacherId: rec.role !== 'student' ? rec.recordId : '',
      },
      recordId: rec.recordId,
    });
  });

  // Portal Data endpoint (strictly ownership/role filtered by signed HMAC token)
  app.get('/api/portal/data', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = verifyPortalToken(req);
    if (!session) {
      res.status(401).json({ error: 'Invalid or expired portal session.' });
      return;
    }

    const snap = readPortalSnapshot();
    const rid = session.recordId;
    const allNotices = (snap.notices || []).filter((n) => n.status === 'Published');
    const allMessages = snap.messages || [];
    const allBooks = (snap.libraryBooks || []).filter((b) => b.published !== false);

    if (session.role === 'student') {
      const matchedStudents = (snap.students || []).filter((s) => s.id === rid);
      const stuProfile =
        matchedStudents.length > 0
          ? matchedStudents
          : [
              {
                id: rid,
                studentCode: session.userId,
                admissionNo: session.userId,
                nameBn: session.displayName,
                nameEn: session.displayName,
                className: session.className || 'Class 9',
                section: session.section || 'A',
                roll: '-',
                academicYear: new Date().getFullYear().toString(),
                guardianName: '',
                guardianPhone: '',
                guardianOptIn: false,
                portalUserId: session.userId,
                status: 'Active',
              },
            ];
      const studentClassName = String(stuProfile[0]?.className || session.className || '');
      const visibleBooks = allBooks.filter((b) => {
        const vis = String(b.visibility || 'All');
        if (vis === 'Public' || vis === 'All' || vis === 'Students') return true;
        if (vis === 'Specific_Class') {
          return Boolean(studentClassName) && String(b.targetClass || '') === studentClassName;
        }
        return false;
      });

      res.json({
        settings: snap.settings || null,
        students: stuProfile,
        teachers: [],
        qrTokens: (snap.qrTokens || []).filter((q) => q.studentId === rid && q.active !== false),
        attendance: (snap.attendance || []).filter((a) => a.studentId === rid),
        evaluations: (snap.evaluations || []).filter((e) => e.studentId === rid),
        examMarks: (snap.examMarks || []).filter((m) => m.studentId === rid && m.published === true),
        fees: (snap.fees || []).filter((f) => f.studentId === rid),
        notices: allNotices.filter((n) =>
          ['All', 'Students', 'Guardians'].includes(String(n.audience || 'All'))
        ),
        messages: allMessages.filter(
          (m) => m.recipientId === rid || m.senderUid === session.uid || m.recipientUid === session.uid
        ),
        libraryBooks: visibleBooks,
      });
      return;
    }

    // Teacher or Staff session
    const matchedTeacher = (snap.teachers || []).filter((t) => t.id === rid);
    const myTeacher =
      matchedTeacher.length > 0
        ? matchedTeacher
        : [
            {
              id: rid,
              teacherCode: session.userId,
              roleType: session.role,
              nameBn: session.displayName,
              nameEn: session.displayName,
              designationBn: session.role === 'teacher' ? 'শিক্ষক' : 'কর্মচারী',
              designationEn: session.role === 'teacher' ? 'Teacher' : 'Staff',
              subject: session.subject || 'General',
              portalUserId: session.userId,
              phone: '',
              status: 'Active',
            },
          ];

    const activeStudents = snap.students || [];
    const directoryTeachers = (snap.teachers || []).map((t) => ({
      id: t.id,
      teacherCode: t.teacherCode,
      roleType: t.roleType,
      nameBn: t.nameBn,
      nameEn: t.nameEn,
      designationBn: t.designationBn,
      designationEn: t.designationEn,
      subject: t.subject,
      phone: t.phone,
    }));

    const visibleTeacherBooks = allBooks.filter((b) => {
      const vis = String(b.visibility || 'All');
      return vis === 'Public' || vis === 'All' || vis === 'Teachers' || vis === 'Specific_Class';
    });

    const isPortalHead = myTeacher.some((t) =>
      /head|principal|প্রধান/i.test(`${String(t.designationEn || '')} ${String(t.designationBn || '')}`)
    );

    res.json({
      settings: snap.settings || null,
      students: activeStudents,
      teachers: myTeacher,
      peerTeachers: directoryTeachers,
      qrTokens: (snap.qrTokens || []).filter((q) => q.studentId === rid),
      attendance: snap.attendance || [],
      evaluations: snap.evaluations || [],
      examMarks: [],
      fees: [],
      notices: allNotices,
      messages: allMessages.filter(
        (m) =>
          m.recipientId === rid ||
          (isPortalHead && m.recipientId === 'head_teacher') ||
          m.senderUid === session.uid ||
          m.recipientUid === session.uid ||
          m.recipientType === 'all_staff'
      ),
      libraryBooks: visibleTeacherBooks,
    });
  });

  // Credential-authenticated Teacher or Staff submits daily evaluation
  app.post('/api/portal/teacher-eval', async (req: Request, res: Response) => {
    const session = verifyPortalToken(req);
    if (!session || session.role === 'student') {
      res.status(403).json({ error: 'Teacher or staff portal session required.' });
      return;
    }
    const items = Array.isArray(req.body?.items) ? (req.body.items as { docId: string; payload: Record<string, unknown> }[]) : [];
    const headAlerts = Array.isArray(req.body?.headAlerts)
      ? (req.body.headAlerts as {
          docId?: string;
          studentId: string;
          recipientId?: string;
          recipientUid?: string;
          recipientName: string;
          recipientPhone?: string;
          subject: string;
          messageBn: string;
          sendWhatsapp?: boolean;
        }[])
      : [];
    if (items.length === 0 && headAlerts.length === 0) {
      res.status(400).json({ error: 'Evaluation items required.' });
      return;
    }

    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const evals = [...(snap.evaluations || [])];
    const msgArr = [...(snap.messages || [])];

    for (const item of items.slice(0, 80)) {
      const safeDocId = String(item.docId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      if (!safeDocId || !item.payload) continue;
      const sanitizedPayload = {
        ...item.payload,
        teacherUid: session.uid,
        teacherName: session.displayName,
      };
      pending.push({
        id: `peval_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        kind: 'evaluation',
        docId: safeDocId,
        payload: sanitizedPayload,
        createdAt: new Date().toISOString(),
      });
      const existingIdx = evals.findIndex((e) => e.id === safeDocId);
      const merged = { id: safeDocId, ...sanitizedPayload };
      if (existingIdx >= 0) evals[existingIdx] = merged;
      else evals.unshift(merged);
    }

    const eff = getEffectiveIntegrations();
    for (const alert of headAlerts.slice(0, 80)) {
      const msgText = String(alert.messageBn || '').trim().slice(0, 1500);
      if (!alert.studentId || !msgText) continue;
      const safeDocId = String(
        alert.docId || `msg_htabs_${alert.studentId}_${Date.now()}`
      )
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 120);
      if (msgArr.some((m) => m.id === safeDocId) || pending.some((p) => p.docId === safeDocId)) {
        continue;
      }

      const digits = alert.recipientPhone ? normalizeWhatsappDigits(alert.recipientPhone) : '';
      let whatsappStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = alert.sendWhatsapp ? 'Pending' : 'None';
      if (alert.sendWhatsapp && eff.whatsappCloudToken && eff.whatsappPhoneNumberId && digits) {
        try {
          const waResp = await fetch(
            `https://graph.facebook.com/v21.0/${encodeURIComponent(eff.whatsappPhoneNumberId)}/messages`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${eff.whatsappCloudToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                messaging_product: 'whatsapp',
                to: digits,
                type: 'text',
                text: { body: msgText },
              }),
            }
          );
          whatsappStatus = waResp.ok ? 'Sent' : 'Failed';
        } catch {
          whatsappStatus = 'Failed';
        }
      }

      const msgPayload: Record<string, unknown> = {
        senderUid: session.uid,
        senderName: session.displayName,
        senderRole: session.role,
        recipientType: 'teacher',
        recipientId: String(alert.recipientId || 'head_teacher').slice(0, 128),
        recipientUid: String(alert.recipientUid || '').slice(0, 128),
        recipientName: String(alert.recipientName || 'Head Teacher').slice(0, 160),
        recipientPhone: String(alert.recipientPhone || '').slice(0, 40),
        subject: String(alert.subject || 'ক্লাশে অনুপস্থিত (প্রধান শিক্ষক এলার্ট)').slice(0, 160),
        body: msgText,
        sendWhatsapp: Boolean(alert.sendWhatsapp),
        whatsappStatus,
        read: false,
      };
      pending.push({
        id: `pmsg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'message',
        docId: safeDocId,
        payload: msgPayload,
        createdAt: new Date().toISOString(),
      });
      msgArr.unshift({ id: safeDocId, ...msgPayload, createdAt: new Date().toISOString() });
    }

    writePortalPending(pending);
    writePortalSnapshot({ ...snap, evaluations: evals, messages: msgArr });
    res.json({ ok: true, count: items.length });
  });

  // Credential-authenticated Teacher or Staff confirms class attendance & triggers absent guardian alerts
  app.post('/api/portal/teacher-attendance', async (req: Request, res: Response) => {
    const session = verifyPortalToken(req);
    if (!session || session.role === 'student') {
      res.status(403).json({ error: 'Teacher or staff portal session required.' });
      return;
    }

    const items = Array.isArray(req.body?.items)
      ? (req.body.items as { docId: string; payload: Record<string, unknown> }[])
      : [];
    const absentAlerts = Array.isArray(req.body?.absentAlerts)
      ? (req.body.absentAlerts as {
          studentId: string;
          recipientName: string;
          recipientPhone?: string;
          recipientUid?: string;
          subject: string;
          messageBn: string;
          sendWhatsapp?: boolean;
        }[])
      : [];
    const headAlerts = Array.isArray(req.body?.headAlerts)
      ? (req.body.headAlerts as {
          docId?: string;
          studentId: string;
          recipientId?: string;
          recipientUid?: string;
          recipientName: string;
          recipientPhone?: string;
          subject: string;
          messageBn: string;
          sendWhatsapp?: boolean;
        }[])
      : [];

    if (items.length === 0) {
      res.status(400).json({ error: 'Attendance items required.' });
      return;
    }

    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const attArr = [...(snap.attendance || [])];
    const msgArr = [...(snap.messages || [])];

    for (const item of items.slice(0, 150)) {
      const safeDocId = String(item.docId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      if (!safeDocId || !item.payload) continue;
      const sanitizedPayload = {
        ...item.payload,
        recordedBy: session.uid,
      };
      pending.push({
        id: `patt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        kind: 'attendance',
        docId: safeDocId,
        payload: sanitizedPayload,
        createdAt: new Date().toISOString(),
      });
      const existingIdx = attArr.findIndex((a) => a.id === safeDocId);
      const merged = { id: safeDocId, ...sanitizedPayload };
      if (existingIdx >= 0) attArr[existingIdx] = merged;
      else attArr.unshift(merged);
    }

    const eff = getEffectiveIntegrations();
    let waSentCount = 0;
    for (const alert of absentAlerts.slice(0, 150)) {
      const msgText = String(alert.messageBn || '').trim().slice(0, 1500);
      if (!alert.studentId || !msgText) continue;
      const digits = alert.recipientPhone ? normalizeWhatsappDigits(alert.recipientPhone) : '';
      let whatsappStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = alert.sendWhatsapp ? 'Pending' : 'None';
      if (alert.sendWhatsapp && eff.whatsappCloudToken && eff.whatsappPhoneNumberId && digits) {
        try {
          const waResp = await fetch(
            `https://graph.facebook.com/v21.0/${encodeURIComponent(eff.whatsappPhoneNumberId)}/messages`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${eff.whatsappCloudToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                messaging_product: 'whatsapp',
                to: digits,
                type: 'text',
                text: { body: msgText },
              }),
            }
          );
          if (waResp.ok) {
            whatsappStatus = 'Sent';
            waSentCount += 1;
          } else {
            whatsappStatus = 'Failed';
          }
        } catch {
          whatsappStatus = 'Failed';
        }
      }

      const msgDocId = `msg_abs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const msgPayload: Record<string, unknown> = {
        senderUid: session.uid,
        senderName: session.displayName,
        senderRole: session.role,
        recipientType: 'student',
        recipientId: String(alert.studentId).slice(0, 128),
        recipientUid: String(alert.recipientUid || '').slice(0, 128),
        recipientName: String(alert.recipientName || 'Student').slice(0, 160),
        recipientPhone: String(alert.recipientPhone || '').slice(0, 40),
        subject: `${String(alert.subject || 'Class').slice(0, 80)} — অনুপস্থিতির বার্তা`,
        body: msgText,
        sendWhatsapp: Boolean(alert.sendWhatsapp),
        whatsappStatus,
        read: false,
      };
      pending.push({
        id: `pmsg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'message',
        docId: msgDocId,
        payload: msgPayload,
        createdAt: new Date().toISOString(),
      });
      msgArr.unshift({ id: msgDocId, ...msgPayload, createdAt: new Date().toISOString() });
    }

    for (const alert of headAlerts.slice(0, 150)) {
      const msgText = String(alert.messageBn || '').trim().slice(0, 1500);
      if (!alert.studentId || !msgText) continue;
      const safeDocId = String(
        alert.docId || `msg_htabs_${alert.studentId}_${Date.now()}`
      )
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 120);
      if (msgArr.some((m) => m.id === safeDocId) || pending.some((p) => p.docId === safeDocId)) {
        continue;
      }

      const digits = alert.recipientPhone ? normalizeWhatsappDigits(alert.recipientPhone) : '';
      let whatsappStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = alert.sendWhatsapp ? 'Pending' : 'None';
      if (alert.sendWhatsapp && eff.whatsappCloudToken && eff.whatsappPhoneNumberId && digits) {
        try {
          const waResp = await fetch(
            `https://graph.facebook.com/v21.0/${encodeURIComponent(eff.whatsappPhoneNumberId)}/messages`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${eff.whatsappCloudToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                messaging_product: 'whatsapp',
                to: digits,
                type: 'text',
                text: { body: msgText },
              }),
            }
          );
          if (waResp.ok) {
            whatsappStatus = 'Sent';
            waSentCount += 1;
          } else {
            whatsappStatus = 'Failed';
          }
        } catch {
          whatsappStatus = 'Failed';
        }
      }

      const msgPayload: Record<string, unknown> = {
        senderUid: session.uid,
        senderName: session.displayName,
        senderRole: session.role,
        recipientType: 'teacher',
        recipientId: String(alert.recipientId || 'head_teacher').slice(0, 128),
        recipientUid: String(alert.recipientUid || '').slice(0, 128),
        recipientName: String(alert.recipientName || 'Head Teacher').slice(0, 160),
        recipientPhone: String(alert.recipientPhone || '').slice(0, 40),
        subject: String(alert.subject || 'ক্লাশে অনুপস্থিত (প্রধান শিক্ষক এলার্ট)').slice(0, 160),
        body: msgText,
        sendWhatsapp: Boolean(alert.sendWhatsapp),
        whatsappStatus,
        read: false,
      };
      pending.push({
        id: `pmsg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'message',
        docId: safeDocId,
        payload: msgPayload,
        createdAt: new Date().toISOString(),
      });
      msgArr.unshift({ id: safeDocId, ...msgPayload, createdAt: new Date().toISOString() });
    }

    writePortalPending(pending);
    writePortalSnapshot({ ...snap, attendance: attArr, messages: msgArr });
    res.json({ ok: true, count: items.length, absentCount: absentAlerts.length, headAlertCount: headAlerts.length, waSentCount });
  });

  // Credential-authenticated Portal User sends message (supports single or bulk class-student recipients)
  app.post('/api/portal/messages', async (req: Request, res: Response) => {
    const session = verifyPortalToken(req);
    if (!session || session.role === 'student') {
      res.status(403).json({ error: 'Teacher or staff portal session required.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const subject = typeof body.subject === 'string' ? body.subject.trim().slice(0, 160) : '';
    const messageBody = typeof body.body === 'string' ? body.body.trim().slice(0, 1500) : '';
    const sendWhatsapp = Boolean(body.sendWhatsapp);

    if (!subject || !messageBody) {
      res.status(400).json({ error: 'Subject and message body are required.' });
      return;
    }

    type TargetRecipient = {
      recipientType: 'teacher' | 'staff' | 'student' | 'all_staff';
      recipientId: string;
      recipientUid: string;
      recipientName: string;
      recipientPhone: string;
    };

    const normalizeRecipientType = (raw: unknown): TargetRecipient['recipientType'] =>
      raw === 'teacher' || raw === 'staff' || raw === 'student' || raw === 'all_staff' ? raw : 'teacher';

    let targets: TargetRecipient[] = [];
    if (Array.isArray(body.recipients) && body.recipients.length > 0) {
      targets = (body.recipients as Record<string, unknown>[])
        .slice(0, 400)
        .map((r) => ({
          recipientType: normalizeRecipientType(r.recipientType),
          recipientId: typeof r.recipientId === 'string' ? r.recipientId.trim().slice(0, 128) : '',
          recipientUid: typeof r.recipientUid === 'string' ? r.recipientUid.trim().slice(0, 128) : '',
          recipientName:
            (typeof r.recipientName === 'string' ? r.recipientName.trim().slice(0, 160) : '') || 'Student',
          recipientPhone: typeof r.recipientPhone === 'string' ? r.recipientPhone.trim().slice(0, 40) : '',
        }))
        .filter((r) => Boolean(r.recipientId));
    } else {
      const recipientId = typeof body.recipientId === 'string' ? body.recipientId.trim().slice(0, 128) : '';
      const recipientName = typeof body.recipientName === 'string' ? body.recipientName.trim().slice(0, 160) : '';
      if (recipientId && recipientName) {
        targets = [
          {
            recipientType: normalizeRecipientType(body.recipientType),
            recipientId,
            recipientUid: typeof body.recipientUid === 'string' ? body.recipientUid.trim().slice(0, 128) : '',
            recipientName,
            recipientPhone: typeof body.recipientPhone === 'string' ? body.recipientPhone.trim().slice(0, 40) : '',
          },
        ];
      }
    }

    if (targets.length === 0) {
      res.status(400).json({ error: 'At least one valid recipient is required.' });
      return;
    }

    const eff = getEffectiveIntegrations();
    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const newMsgs: Record<string, unknown>[] = [];
    let lastWhatsappStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = sendWhatsapp ? 'Pending' : 'None';

    const directTplRaw =
      (snap.settings?.whatsappTemplates as Record<string, string> | undefined)?.directMessageBn ||
      '[{subject}] {body} — {sender}';
    const schoolName = String(snap.settings?.nameBn || '');

    let waSentCount = 0;
    for (let idx = 0; idx < targets.length; idx += 1) {
      const target = targets[idx];
      let whatsappStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = sendWhatsapp && target.recipientPhone ? 'Pending' : 'None';
      if (sendWhatsapp && target.recipientPhone) {
        const digits = normalizeWhatsappDigits(target.recipientPhone);
        if (eff.whatsappCloudToken && eff.whatsappPhoneNumberId && digits) {
          const waVars: Record<string, string> = {
            subject,
            body: messageBody,
            sender: session.displayName,
            recipient: target.recipientName,
            school: schoolName,
          };
          const formattedWa = directTplRaw
            .replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, tok: string) => waVars[tok] ?? '')
            .replace(/\s{2,}/g, ' ')
            .trim();
          try {
            const waResp = await fetch(
              `https://graph.facebook.com/v21.0/${encodeURIComponent(eff.whatsappPhoneNumberId)}/messages`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${eff.whatsappCloudToken}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  messaging_product: 'whatsapp',
                  to: digits,
                  type: 'text',
                  text: { body: formattedWa || `[${subject}] ${messageBody} — ${session.displayName}` },
                }),
              }
            );
            if (waResp.ok) {
              whatsappStatus = 'Sent';
              waSentCount += 1;
            } else {
              whatsappStatus = 'Failed';
            }
          } catch {
            whatsappStatus = 'Failed';
          }
        }
      }
      lastWhatsappStatus = whatsappStatus;

      const docId = `msg_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
      const payload: Record<string, unknown> = {
        senderUid: session.uid,
        senderName: (session.displayName || 'Teacher').trim().slice(0, 160) || 'Teacher',
        senderRole: (session.role || 'teacher').trim().slice(0, 60) || 'teacher',
        recipientType: target.recipientType,
        recipientId: target.recipientId,
        recipientUid: target.recipientUid,
        recipientName: target.recipientName,
        recipientPhone: target.recipientPhone,
        subject,
        body: messageBody,
        sendWhatsapp,
        whatsappStatus,
        read: false,
      };

      pending.push({
        id: `pmsg_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'message',
        docId,
        payload,
        createdAt: new Date().toISOString(),
      });
      newMsgs.push({ id: docId, ...payload, createdAt: new Date().toISOString() });
    }

    writePortalPending(pending);
    writePortalSnapshot({
      ...snap,
      messages: [...newMsgs, ...(snap.messages || [])],
    });

    res.json({ ok: true, count: newMsgs.length, waSentCount, whatsappStatus: lastWhatsappStatus });
  });

  // Library PDF Upload (Staff/Teacher/Admin only, magic-byte verified, path confined)
  app.post(
    '/api/library/upload-pdf',
    express.raw({ type: 'application/pdf', limit: '20mb' }),
    async (req: Request, res: Response) => {
      const staff = await verifyStaffOrAdmin(req);
      if (!staff) {
        res.status(403).json({ error: 'Teacher or Admin authorization required to upload PDFs.' });
        return;
      }

      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.length < 16 || buf.length > 20 * 1024 * 1024) {
        res.status(400).json({ error: 'Valid PDF file (up to 20 MB) is required.' });
        return;
      }

      if (buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
        res.status(400).json({ error: 'Invalid PDF file signature.' });
        return;
      }

      const rawOriginal =
        typeof req.headers['x-file-name'] === 'string'
          ? decodeURIComponent(req.headers['x-file-name'])
          : 'book.pdf';
      const sanitizedDisplay =
        path.basename(rawOriginal).replace(/[^\w.\-\s()]/g, '_').slice(0, 180) || 'book.pdf';

      // Prefer uploading directly to Cloudinary if configured
      const eff = getEffectiveIntegrations();
      const cloudName = eff.cloudinaryCloudName || eff.viteCloudinaryCloudName;
      if (
        cloudName &&
        ((eff.cloudinaryApiKey && eff.cloudinaryApiSecret) || eff.cloudinaryUploadPreset)
      ) {
        try {
          const folder = 'school/library';
          const fd = new FormData();
          fd.append('file', new Blob([new Uint8Array(buf)], { type: 'application/pdf' }), sanitizedDisplay);
          if (eff.cloudinaryApiKey && eff.cloudinaryApiSecret) {
            const timestamp = Math.floor(Date.now() / 1000);
            const paramsToSign = `folder=${folder}&timestamp=${timestamp}${eff.cloudinaryApiSecret}`;
            const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');
            fd.append('api_key', eff.cloudinaryApiKey);
            fd.append('timestamp', String(timestamp));
            fd.append('folder', folder);
            fd.append('signature', signature);
          } else if (eff.cloudinaryUploadPreset) {
            fd.append('upload_preset', eff.cloudinaryUploadPreset);
            fd.append('folder', folder);
          }

          const cldResp = await fetch(
            `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/raw/upload`,
            { method: 'POST', body: fd }
          );
          if (cldResp.ok) {
            const cldJson = (await cldResp.json()) as {
              secure_url?: string;
              public_id?: string;
              bytes?: number;
            };
            if (cldJson.secure_url) {
              res.json({
                ok: true,
                pdfUrl: cldJson.secure_url,
                publicId: cldJson.public_id || '',
                fileName: sanitizedDisplay,
                sizeBytes: cldJson.bytes || buf.length,
                storage: 'cloudinary',
              });
              return;
            }
          }
        } catch {
          // Fall back to local server storage if Cloudinary upload fails
        }
      }

      const safeFileName = `lib_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.pdf`;

      fs.mkdirSync(LIBRARY_PDF_DIR, { recursive: true });
      const targetPath = path.resolve(LIBRARY_PDF_DIR, safeFileName);
      if (!targetPath.startsWith(LIBRARY_PDF_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid storage path.' });
        return;
      }

      atomicWriteFileSync(targetPath, buf, 0o600);
      res.json({
        ok: true,
        pdfUrl: `/api/library/pdf/${safeFileName}`,
        fileName: sanitizedDisplay,
        sizeBytes: buf.length,
        storage: 'local',
      });
    }
  );

  // Authenticated Library PDF Download/Stream
  app.get('/api/library/pdf/:fileName', async (req: Request, res: Response) => {
    const portalSess = verifyPortalToken(req);
    const fbUser = portalSess ? null : await verifyAuthenticatedUser(req);
    if (!portalSess && !fbUser) {
      res.status(401).json({ error: 'Authentication required to access library PDF files.' });
      return;
    }

    const fileName = String(req.params.fileName || '');
    if (!/^[a-zA-Z0-9_-]+\.pdf$/.test(fileName)) {
      res.status(400).json({ error: 'Invalid PDF filename.' });
      return;
    }

    const targetPath = path.resolve(LIBRARY_PDF_DIR, fileName);
    if (!targetPath.startsWith(LIBRARY_PDF_DIR + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Library PDF not found.' });
      return;
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
    res.sendFile(targetPath);
  });

  app.all('/api/*', (req: Request, res: Response) => {
    res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`School Management System server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
