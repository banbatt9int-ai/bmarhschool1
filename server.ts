import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import {
  resolveUserPermissions,
  type PermissionKey,
} from './src/lib/permissions.ts';
import type { SchoolSettings, UserRole } from './src/types/school.ts';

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
  'scanner',
]);

type PortalRole =
  | 'student'
  | 'teacher'
  | 'staff'
  | 'accountant'
  | 'receptionist'
  | 'parent'
  | 'scanner'
  | 'head_teacher'
  | 'school_admin'
  | 'super_admin';

const VALID_PORTAL_ROLES = new Set<PortalRole>([
  'student',
  'teacher',
  'staff',
  'accountant',
  'receptionist',
  'parent',
  'scanner',
  'head_teacher',
  'school_admin',
  'super_admin',
]);

function mapPortalRoleToUserRole(role: PortalRole): UserRole {
  if (role === 'staff') return 'teacher';
  return role;
}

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
  const portalSess = verifyPortalToken(req);
  if (portalSess && portalSess.role === 'super_admin') {
    return { uid: portalSess.uid, email: `${portalSess.userId}@portal.local` };
  }

  const authUser = await verifyAuthenticatedUser(req);
  if (!authUser) return null;

  if (authUser.email === BOOTSTRAP_ADMIN_EMAIL && authUser.emailVerified) {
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
  if (!authUser) return null;

  if (authUser.email === BOOTSTRAP_ADMIN_EMAIL && authUser.emailVerified) {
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
  role: PortalRole;
  recordId: string;
  linkedStudentIds?: string[];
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
  role: PortalRole;
  recordId: string;
  linkedStudentIds?: string[];
  displayName: string;
  className?: string;
  section?: string;
  subject?: string;
  exp: number;
}

interface PortalSnapshot {
  settings?: Record<string, unknown>;
  banners?: Record<string, unknown>[];
  notices?: Record<string, unknown>[];
  students?: Record<string, unknown>[];
  teachers?: Record<string, unknown>[];
  qrTokens?: Record<string, unknown>[];
  scanners?: Record<string, unknown>[];
  attendance?: Record<string, unknown>[];
  evaluations?: Record<string, unknown>[];
  examMarks?: Record<string, unknown>[];
  fees?: Record<string, unknown>[];
  ledger?: Record<string, unknown>[];
  messages?: Record<string, unknown>[];
  libraryBooks?: Record<string, unknown>[];
  syncedAt?: string;
}

type PendingWriteKind =
  | 'evaluation'
  | 'message'
  | 'attendance'
  | 'exam_mark'
  | 'exam_mark_delete'
  | 'student_upsert'
  | 'teacher_upsert'
  | 'qr_token_upsert'
  | 'fee_upsert'
  | 'fee_delete'
  | 'ledger_upsert'
  | 'ledger_delete'
  | 'notification'
  | 'scanner_upsert'
  | 'notice_upsert'
  | 'notice_delete'
  | 'banner_upsert'
  | 'banner_delete'
  | 'settings_upsert';

interface PendingPortalWrite {
  id: string;
  kind: PendingWriteKind;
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

interface ResolvedActor {
  kind: 'firebase' | 'portal';
  uid: string;
  email: string;
  userId?: string;
  role: UserRole;
  portalRole?: PortalRole;
  displayName: string;
  recordId?: string;
  linkedStudentIds?: string[];
  perms: Set<PermissionKey>;
}

function resolvePortalSessionPermissions(
  session: { uid: string; userId?: string; role: PortalRole },
  settings?: Record<string, unknown> | null
): Set<PermissionKey> {
  return resolveUserPermissions(
    {
      uid: session.uid,
      userId: session.userId,
      role: mapPortalRoleToUserRole(session.role),
    },
    (settings || undefined) as SchoolSettings | undefined
  );
}

async function resolveAnyActor(req: Request): Promise<ResolvedActor | null> {
  const snap = readPortalSnapshot();
  const portalSess = verifyPortalToken(req);
  if (portalSess) {
    const mappedRole = mapPortalRoleToUserRole(portalSess.role);
    return {
      kind: 'portal',
      uid: portalSess.uid,
      email: `${portalSess.userId}@portal.local`,
      userId: portalSess.userId,
      role: mappedRole,
      portalRole: portalSess.role,
      displayName: portalSess.displayName,
      recordId: portalSess.recordId,
      linkedStudentIds: portalSess.linkedStudentIds,
      perms: resolvePortalSessionPermissions(portalSess, snap.settings),
    };
  }

  const fbStaff = await verifyStaffOrAdmin(req);
  if (fbStaff) {
    const fbRole = (fbStaff.role || 'teacher') as UserRole;
    return {
      kind: 'firebase',
      uid: fbStaff.uid,
      email: fbStaff.email,
      userId: fbStaff.email,
      role: fbRole,
      displayName: fbStaff.email,
      perms: resolveUserPermissions(
        { uid: fbStaff.uid, userId: fbStaff.email, role: fbRole },
        (snap.settings || undefined) as SchoolSettings | undefined
      ),
    };
  }

  return null;
}

async function requireActorPermission(
  req: Request,
  allowedPerms: PermissionKey[]
): Promise<ResolvedActor | null> {
  const actor = await resolveAnyActor(req);
  if (!actor) return null;
  if (actor.role === 'super_admin') return actor;
  if (allowedPerms.length === 0 || allowedPerms.some((p) => actor.perms.has(p))) {
    return actor;
  }
  return null;
}

async function dispatchWhatsAppText(
  toRaw: unknown,
  messageText: string
): Promise<'None' | 'Pending' | 'Sent' | 'Failed'> {
  const msgText = messageText.trim().slice(0, 1500);
  const digits = typeof toRaw === 'string' ? normalizeWhatsappDigits(toRaw) : '';
  if (!msgText || !digits) return 'Failed';
  const eff = getEffectiveIntegrations();
  if (!eff.whatsappCloudToken || !eff.whatsappPhoneNumberId) return 'Pending';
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
    return waResp.ok ? 'Sent' : 'Failed';
  } catch {
    return 'Failed';
  }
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
    const portalSess = verifyPortalToken(req);
    const authUser = portalSess ? null : await verifyAuthenticatedUser(req);
    if (!portalSess && !authUser) {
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
    const portalSess = verifyPortalToken(req);
    const authUser = portalSess ? null : await verifyAuthenticatedUser(req);
    if (!portalSess && !authUser) {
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

  // Staff/Admin: Manage Portal Login Credentials across all school roles (salted scrypt hashed on server)
  app.get('/api/admin/portal-credentials', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, [
      'teachers_manage',
      'students_admission',
      'settings_manage',
      'system_settings',
    ]);
    if (!actor) {
      res.status(403).json({ error: 'Staff or Admin authorization required.' });
      return;
    }
    const creds = readPortalCredentials();
    const items = Object.values(creds).map((c) => ({
      userId: c.userId,
      role: c.role,
      recordId: c.recordId,
      linkedStudentIds: c.linkedStudentIds || [],
      displayName: c.displayName,
      updatedAt: c.updatedAt,
    }));
    res.json({ items });
  });

  app.post('/api/admin/portal-credentials', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, [
      'teachers_manage',
      'students_admission',
      'system_settings',
    ]);
    if (!actor) {
      res.status(403).json({ error: 'Staff or Admin authorization required.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const rawUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const recordId = typeof body.recordId === 'string' ? body.recordId.trim() : '';
    const requestedRole = typeof body.role === 'string' ? body.role.trim() : 'student';
    const role: PortalRole = VALID_PORTAL_ROLES.has(requestedRole as PortalRole)
      ? (requestedRole as PortalRole)
      : 'student';
    if (role === 'super_admin' && actor.role !== 'super_admin') {
      res.status(403).json({ error: 'Only Super Admin can assign Super Admin credentials.' });
      return;
    }
    const displayName = typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 160) : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const remove = body.remove === true;
    const linkedStudentIds = Array.isArray(body.linkedStudentIds)
      ? (body.linkedStudentIds as unknown[])
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim().slice(0, 128))
          .slice(0, 20)
      : undefined;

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
      if (v.recordId === recordId && v.role === role && k !== normalizedKey) {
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
      linkedStudentIds: linkedStudentIds ?? existingForKey?.linkedStudentIds,
      displayName: displayName || existingForKey?.displayName || rawUserId,
      className: classNameVal,
      section: sectionVal,
      subject: subjectVal,
      salt,
      passwordHash: hash,
      updatedAt: new Date().toISOString(),
      updatedBy: actor.email,
    };

    writePortalCredentials(creds);

    // Ensure portal snapshot immediately reflects newly credentialed profile for instant login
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
    } else if (role !== 'parent') {
      const teachersArr = [...(prevSnap.teachers || [])];
      if (!teachersArr.some((t) => t.id === recordId)) {
        teachersArr.unshift({
          id: recordId,
          teacherCode: rawUserId,
          roleType: role,
          nameBn: displayName || rawUserId,
          nameEn: displayName || rawUserId,
          designationBn: role === 'teacher' ? 'শিক্ষক' : role,
          designationEn: role,
          subject: subjectVal || 'General',
          portalUserId: rawUserId,
          linkedStudentIds: linkedStudentIds ?? [],
          phone: '',
          status: 'Active',
        });
        writePortalSnapshot({ ...prevSnap, teachers: teachersArr });
      }
    }

    res.json({ ok: true, userId: rawUserId, role });
  });

  // Staff/Admin: Sync school snapshot for ID+Password portal sessions
  app.post('/api/admin/portal-sync', async (req: Request, res: Response) => {
    const actor = await resolveAnyActor(req);
    if (!actor || actor.role === 'student' || actor.role === 'parent' || actor.role === 'scanner') {
      res.status(403).json({ error: 'Staff authorization required.' });
      return;
    }
    const body = req.body as PortalSnapshot;
    const prev = readPortalSnapshot();
    const pending = readPortalPending();

    let nextSettings = body.settings ? { ...(prev.settings || {}), ...body.settings } : prev.settings;
    const nextBanners = Array.isArray(body.banners) ? [...body.banners] : [...(prev.banners || [])];
    const nextNotices = Array.isArray(body.notices) ? [...body.notices] : [...(prev.notices || [])];
    const nextStudents = Array.isArray(body.students) ? [...body.students] : [...(prev.students || [])];
    const nextTeachers = Array.isArray(body.teachers) ? [...body.teachers] : [...(prev.teachers || [])];
    const nextQrTokens = Array.isArray(body.qrTokens) ? [...body.qrTokens] : [...(prev.qrTokens || [])];
    const nextScanners = Array.isArray(body.scanners) ? [...body.scanners] : [...(prev.scanners || [])];
    const nextAttendance = Array.isArray(body.attendance) ? [...body.attendance] : [...(prev.attendance || [])];
    const nextEvaluations = Array.isArray(body.evaluations) ? [...body.evaluations] : [...(prev.evaluations || [])];
    const nextExamMarks = Array.isArray(body.examMarks) ? [...body.examMarks] : [...(prev.examMarks || [])];
    const nextFees = Array.isArray(body.fees) ? [...body.fees] : [...(prev.fees || [])];
    const nextLedger = Array.isArray(body.ledger) ? [...body.ledger] : [...(prev.ledger || [])];
    const nextMessages = Array.isArray(body.messages) ? [...body.messages] : [...(prev.messages || [])];

    const upsertById = (arr: Record<string, unknown>[], docId: string, merged: Record<string, unknown>) => {
      const idx = arr.findIndex((item) => item.id === docId);
      if (idx >= 0) arr[idx] = merged;
      else arr.unshift(merged);
    };
    const removeById = (arr: Record<string, unknown>[], docId: string) => {
      const idx = arr.findIndex((item) => item.id === docId);
      if (idx >= 0) arr.splice(idx, 1);
    };

    // Preserve un-flushed portal-pending items so admin sync never erases recent portal actions
    for (const p of pending) {
      const merged = { id: p.docId, ...p.payload, createdAt: p.payload.createdAt || p.createdAt };
      if (p.kind === 'attendance') upsertById(nextAttendance, p.docId, merged);
      else if (p.kind === 'evaluation') upsertById(nextEvaluations, p.docId, merged);
      else if (p.kind === 'message') {
        if (!nextMessages.some((m) => m.id === p.docId)) nextMessages.unshift(merged);
      } else if (p.kind === 'exam_mark') upsertById(nextExamMarks, p.docId, merged);
      else if (p.kind === 'exam_mark_delete') removeById(nextExamMarks, p.docId);
      else if (p.kind === 'student_upsert') upsertById(nextStudents, p.docId, merged);
      else if (p.kind === 'teacher_upsert') upsertById(nextTeachers, p.docId, merged);
      else if (p.kind === 'qr_token_upsert') upsertById(nextQrTokens, p.docId, merged);
      else if (p.kind === 'fee_upsert') upsertById(nextFees, p.docId, merged);
      else if (p.kind === 'fee_delete') removeById(nextFees, p.docId);
      else if (p.kind === 'ledger_upsert') upsertById(nextLedger, p.docId, merged);
      else if (p.kind === 'ledger_delete') removeById(nextLedger, p.docId);
      else if (p.kind === 'scanner_upsert') upsertById(nextScanners, p.docId, merged);
      else if (p.kind === 'notice_upsert') upsertById(nextNotices, p.docId, merged);
      else if (p.kind === 'notice_delete') removeById(nextNotices, p.docId);
      else if (p.kind === 'banner_upsert') upsertById(nextBanners, p.docId, merged);
      else if (p.kind === 'banner_delete') removeById(nextBanners, p.docId);
      else if (p.kind === 'settings_upsert') {
        nextSettings = { ...(nextSettings || {}), ...p.payload };
      }
    }

    writePortalSnapshot({
      settings: nextSettings,
      banners: nextBanners,
      notices: nextNotices,
      students: nextStudents,
      teachers: nextTeachers,
      qrTokens: nextQrTokens,
      scanners: nextScanners,
      attendance: nextAttendance,
      evaluations: nextEvaluations,
      examMarks: nextExamMarks,
      fees: nextFees,
      ledger: nextLedger,
      messages: nextMessages,
      libraryBooks: Array.isArray(body.libraryBooks)
        ? body.libraryBooks
        : prev.libraryBooks || [],
      syncedAt: new Date().toISOString(),
    });
    res.json({ ok: true });
  });

  // Staff/Admin: Fetch & Acknowledge pending writes submitted from ID+Password portal sessions
  app.get('/api/admin/portal-pending', async (req: Request, res: Response) => {
    const actor = await resolveAnyActor(req);
    if (!actor || actor.role === 'student' || actor.role === 'parent' || actor.role === 'scanner') {
      res.status(403).json({ error: 'Staff authorization required.' });
      return;
    }
    res.json({ items: readPortalPending() });
  });

  app.post('/api/admin/portal-pending/ack', async (req: Request, res: Response) => {
    const actor = await resolveAnyActor(req);
    if (!actor || actor.role === 'student' || actor.role === 'parent' || actor.role === 'scanner') {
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

  // All Portal Roles Login using User ID + Password (no Firebase Auth required)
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

    const snap = readPortalSnapshot();
    const matchedTeacherRec = (snap.teachers || []).find((t) => t.id === rec.recordId);
    let linkedStudentIds: string[] = [];
    if (rec.role === 'student') {
      linkedStudentIds = [rec.recordId];
    } else if (rec.role === 'parent') {
      if (Array.isArray(rec.linkedStudentIds) && rec.linkedStudentIds.length > 0) {
        linkedStudentIds = rec.linkedStudentIds;
      } else if (Array.isArray(matchedTeacherRec?.linkedStudentIds) && matchedTeacherRec.linkedStudentIds.length > 0) {
        linkedStudentIds = matchedTeacherRec.linkedStudentIds as string[];
      } else if (rec.recordId.startsWith('parent_')) {
        linkedStudentIds = [rec.recordId.slice('parent_'.length)];
      }
    }

    const mappedUserRole = mapPortalRoleToUserRole(rec.role);
    const uid = `cred_${rec.role}_${rec.recordId}`;
    const token = signPortalSession({
      uid,
      userId: rec.userId,
      role: rec.role,
      recordId: rec.recordId,
      linkedStudentIds,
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
        role: mappedUserRole,
        linkedStudentId: linkedStudentIds[0] || '',
        linkedStudentIds,
        linkedTeacherId: rec.role !== 'student' && rec.role !== 'parent' ? rec.recordId : '',
      },
      recordId: rec.recordId,
    });
  });

  // Portal Data endpoint (strictly ownership/role & dynamic-permission filtered by signed HMAC token)
  app.get('/api/portal/data', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = verifyPortalToken(req);
    if (!session) {
      res.status(401).json({ error: 'Invalid or expired portal session.' });
      return;
    }

    const snap = readPortalSnapshot();
    const rid = session.recordId;
    const perms = resolvePortalSessionPermissions(session, snap.settings);
    const allNotices = (snap.notices || []).filter((n) => n.status === 'Published');
    const allMessages = snap.messages || [];
    const allBooks = (snap.libraryBooks || []).filter((b) => b.published !== false);

    if (session.role === 'scanner' && !perms.has('students_view')) {
      res.json({
        settings: snap.settings || null,
        students: [],
        teachers: [],
        peerTeachers: [],
        qrTokens: (snap.qrTokens || [])
          .filter((q) => q.active !== false)
          .map((q) => ({
            id: q.id,
            token: q.token || q.tokenValue || q.id,
            tokenValue: q.tokenValue || q.token || q.id,
            holderType: q.holderType || 'student',
            studentId: q.studentId,
            studentCode: q.studentCode,
            nameBn: q.nameBn,
            nameEn: q.nameEn,
            className: q.className,
            section: q.section,
            roll: q.roll,
            active: q.active !== false,
          })),
        scanners: snap.scanners || [],
        attendance: (snap.attendance || []).slice(0, 80).map((a) => ({
          id: a.id,
          personType: a.personType || 'student',
          studentId: a.studentId,
          studentCode: a.studentCode || '',
          studentNameBn: a.studentNameBn || '',
          studentNameEn: a.studentNameEn || '',
          className: a.className || '',
          section: a.section || '',
          date: a.date,
          timeLabel: a.timeLabel || '',
          eventType: a.eventType,
          timestamp: a.timestamp,
          status: a.status,
          source: a.source,
          deviceId: a.deviceId,
          deviceName: a.deviceName,
        })),
        evaluations: [],
        examMarks: [],
        fees: [],
        ledger: [],
        banners: [],
        notices: [],
        messages: [],
        libraryBooks: [],
      });
      return;
    }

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
      const visibleBooks = perms.has('library_access')
        ? allBooks.filter((b) => {
            const vis = String(b.visibility || 'All');
            if (vis === 'Public' || vis === 'All' || vis === 'Students') return true;
            if (vis === 'Specific_Class') {
              return Boolean(studentClassName) && String(b.targetClass || '') === studentClassName;
            }
            return false;
          })
        : [];

      res.json({
        settings: snap.settings || null,
        students: stuProfile,
        teachers: [],
        scanners: [],
        qrTokens: (snap.qrTokens || []).filter((q) => q.studentId === rid && q.active !== false),
        attendance: (snap.attendance || []).filter((a) => a.studentId === rid),
        evaluations: (snap.evaluations || []).filter((e) => e.studentId === rid),
        examMarks: (snap.examMarks || []).filter((m) => m.studentId === rid && m.published === true),
        fees: (snap.fees || []).filter((f) => f.studentId === rid),
        ledger: [],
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

    if (session.role === 'parent') {
      const matchedParentRec = (snap.teachers || []).find((t) => t.id === rid);
      const linkedIds = Array.from(
        new Set([
          ...(session.linkedStudentIds || []),
          ...(Array.isArray(matchedParentRec?.linkedStudentIds)
            ? (matchedParentRec.linkedStudentIds as string[])
            : []),
          ...(rid.startsWith('parent_') ? [rid.slice('parent_'.length)] : []),
        ])
      ).filter(Boolean);
      const linkedSet = new Set(linkedIds);
      const myChildren = (snap.students || []).filter((s) => linkedSet.has(String(s.id || '')));
      const childClasses = new Set(myChildren.map((s) => String(s.className || '')).filter(Boolean));
      const visibleParentBooks = perms.has('library_access')
        ? allBooks.filter((b) => {
            const vis = String(b.visibility || 'All');
            if (vis === 'Public' || vis === 'All' || vis === 'Students') return true;
            if (vis === 'Specific_Class') return childClasses.has(String(b.targetClass || ''));
            return false;
          })
        : [];

      res.json({
        settings: snap.settings || null,
        students: myChildren,
        teachers: [],
        scanners: [],
        qrTokens: (snap.qrTokens || []).filter(
          (q) => linkedSet.has(String(q.studentId || '')) && q.active !== false
        ),
        attendance: (snap.attendance || []).filter((a) => linkedSet.has(String(a.studentId || ''))),
        evaluations: (snap.evaluations || []).filter((e) => linkedSet.has(String(e.studentId || ''))),
        examMarks: (snap.examMarks || []).filter(
          (m) => linkedSet.has(String(m.studentId || '')) && m.published === true
        ),
        fees: (snap.fees || []).filter((f) => linkedSet.has(String(f.studentId || ''))),
        ledger: [],
        notices: allNotices.filter((n) =>
          ['All', 'Guardians', 'Students'].includes(String(n.audience || 'All'))
        ),
        messages: allMessages.filter(
          (m) =>
            m.recipientId === rid ||
            linkedSet.has(String(m.recipientId || '')) ||
            m.senderUid === session.uid ||
            m.recipientUid === session.uid
        ),
        libraryBooks: visibleParentBooks,
      });
      return;
    }

    // Teacher, Staff, Accountant, Receptionist, Head Teacher, School Admin, Super/System Admin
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
              designationBn: session.role === 'teacher' ? 'শিক্ষক' : session.role,
              designationEn: session.role,
              subject: session.subject || 'General',
              portalUserId: session.userId,
              phone: '',
              status: 'Active',
            },
          ];

    const canViewStudents =
      perms.has('students_view') ||
      perms.has('students_admission') ||
      perms.has('class_attendance') ||
      perms.has('daily_eval') ||
      perms.has('exams_marks') ||
      perms.has('finance_fees') ||
      perms.has('qr_scan') ||
      perms.has('guardian_contact');

    const canManageTeachers =
      perms.has('teachers_manage') ||
      perms.has('view_dashboard') ||
      perms.has('settings_manage') ||
      perms.has('system_settings');

    const activeStudents = canViewStudents ? snap.students || [] : [];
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

    const visibleTeacherBooks = perms.has('library_access')
      ? allBooks.filter((b) => {
          const vis = String(b.visibility || 'All');
          return vis === 'Public' || vis === 'All' || vis === 'Teachers' || vis === 'Specific_Class';
        })
      : [];

    const isPortalHead =
      session.role === 'head_teacher' ||
      session.role === 'school_admin' ||
      session.role === 'super_admin' ||
      myTeacher.some((t) =>
        /head|principal|প্রধান/i.test(`${String(t.designationEn || '')} ${String(t.designationBn || '')}`)
      );

    res.json({
      settings: snap.settings || null,
      students: activeStudents,
      teachers: canManageTeachers ? snap.teachers || [] : myTeacher,
      peerTeachers:
        perms.has('guardian_contact') || canManageTeachers ? directoryTeachers : [],
      qrTokens:
        perms.has('qr_scan') || canViewStudents
          ? snap.qrTokens || []
          : (snap.qrTokens || []).filter((q) => q.studentId === rid),
      scanners:
        perms.has('scanner_status') || perms.has('qr_scan') ? snap.scanners || [] : [],
      attendance:
        perms.has('class_attendance') ||
        perms.has('view_dashboard') ||
        perms.has('qr_scan') ||
        perms.has('daily_eval')
          ? snap.attendance || []
          : [],
      evaluations:
        perms.has('daily_eval') || perms.has('view_dashboard')
          ? snap.evaluations || []
          : [],
      examMarks:
        perms.has('exams_marks') || perms.has('view_dashboard')
          ? snap.examMarks || []
          : [],
      fees:
        perms.has('finance_fees') || perms.has('view_dashboard')
          ? snap.fees || []
          : [],
      ledger:
        perms.has('finance_ledger') || perms.has('view_dashboard')
          ? snap.ledger || []
          : [],
      banners: perms.has('notices_manage') ? snap.banners || [] : undefined,
      notices: perms.has('notices_manage') ? snap.notices || [] : allNotices,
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

  function isServerWhatsappTemplateEnabled(
    settingsObj: Record<string, unknown> | undefined,
    key: string
  ): boolean {
    if (!settingsObj?.whatsappEnabled) return false;
    const disabledMap = settingsObj.whatsappTemplatesDisabled as Record<string, boolean> | undefined;
    return !disabledMap?.[key];
  }

  // Credential-authenticated Teacher or Staff submits daily evaluation (with optional attendance fallback)
  app.post('/api/portal/teacher-eval', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, ['daily_eval', 'class_attendance']);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'Authorized daily evaluation session required.' });
      return;
    }
    const items = Array.isArray(req.body?.items)
      ? (req.body.items as { docId: string; payload: Record<string, unknown> }[])
      : [];
    const attendanceItems = Array.isArray(req.body?.attendanceItems)
      ? (req.body.attendanceItems as { docId: string; payload: Record<string, unknown> }[])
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

    if (items.length === 0 && attendanceItems.length === 0 && headAlerts.length === 0) {
      res.status(400).json({ error: 'Evaluation or attendance items required.' });
      return;
    }

    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const evals = [...(snap.evaluations || [])];
    const attArr = [...(snap.attendance || [])];
    const msgArr = [...(snap.messages || [])];

    for (const item of items.slice(0, 80)) {
      const safeDocId = String(item.docId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      if (!safeDocId || !item.payload) continue;
      const sanitizedPayload = {
        ...item.payload,
        teacherUid: actor.uid,
        teacherName: actor.displayName,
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

    for (const item of attendanceItems.slice(0, 150)) {
      const safeDocId = String(item.docId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      if (!safeDocId || !item.payload) continue;
      const sanitizedPayload = {
        ...item.payload,
        recordedBy: actor.uid,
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

    const evalAbsentGuardianWaOn = isServerWhatsappTemplateEnabled(snap.settings, 'classAbsentGuardianBn');
    for (const alert of absentAlerts.slice(0, 150)) {
      const msgText = String(alert.messageBn || '').trim().slice(0, 1500);
      if (!alert.studentId || !msgText) continue;
      const shouldSendWa = Boolean(alert.sendWhatsapp && evalAbsentGuardianWaOn);
      const whatsappStatus = shouldSendWa
        ? await dispatchWhatsAppText(alert.recipientPhone, msgText)
        : 'None';
      const msgDocId = `msg_abs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const msgPayload: Record<string, unknown> = {
        senderUid: actor.uid,
        senderName: actor.displayName,
        senderRole: actor.role,
        recipientType: 'student',
        recipientId: String(alert.studentId).slice(0, 128),
        recipientUid: String(alert.recipientUid || '').slice(0, 128),
        recipientName: String(alert.recipientName || 'Student').slice(0, 160),
        recipientPhone: String(alert.recipientPhone || '').slice(0, 40),
        subject: `${String(alert.subject || 'Class').slice(0, 80)} — অনুপস্থিতির বার্তা`,
        body: msgText,
        sendWhatsapp: shouldSendWa,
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

    const evalHeadAlertWaOn = isServerWhatsappTemplateEnabled(snap.settings, 'classAbsentHeadBn');
    for (const alert of headAlerts.slice(0, 80)) {
      const msgText = String(alert.messageBn || '').trim().slice(0, 1500);
      if (!alert.studentId || !msgText) continue;
      const safeDocId = String(alert.docId || `msg_htabs_${alert.studentId}_${Date.now()}`)
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 120);
      if (msgArr.some((m) => m.id === safeDocId) || pending.some((p) => p.docId === safeDocId)) {
        continue;
      }

      const shouldSendWa = Boolean(alert.sendWhatsapp && evalHeadAlertWaOn);
      const whatsappStatus = shouldSendWa
        ? await dispatchWhatsAppText(alert.recipientPhone, msgText)
        : 'None';

      const msgPayload: Record<string, unknown> = {
        senderUid: actor.uid,
        senderName: actor.displayName,
        senderRole: actor.role,
        recipientType: 'teacher',
        recipientId: String(alert.recipientId || 'head_teacher').slice(0, 128),
        recipientUid: String(alert.recipientUid || '').slice(0, 128),
        recipientName: String(alert.recipientName || 'Head Teacher').slice(0, 160),
        recipientPhone: String(alert.recipientPhone || '').slice(0, 40),
        subject: String(alert.subject || 'ক্লাশে অনুপস্থিত (প্রধান শিক্ষক এলার্ট)').slice(0, 160),
        body: msgText,
        sendWhatsapp: shouldSendWa,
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
    writePortalSnapshot({ ...snap, evaluations: evals, attendance: attArr, messages: msgArr });
    res.json({ ok: true, count: items.length || attendanceItems.length });
  });

  // Credential-authenticated Teacher or Staff confirms class attendance & triggers absent guardian alerts
  app.post('/api/portal/teacher-attendance', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, ['class_attendance', 'daily_eval']);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'Authorized class attendance session required.' });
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
        recordedBy: actor.uid,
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

    let waSentCount = 0;
    const attAbsentGuardianWaOn = isServerWhatsappTemplateEnabled(snap.settings, 'classAbsentGuardianBn');
    for (const alert of absentAlerts.slice(0, 150)) {
      const msgText = String(alert.messageBn || '').trim().slice(0, 1500);
      if (!alert.studentId || !msgText) continue;
      const shouldSendWa = Boolean(alert.sendWhatsapp && attAbsentGuardianWaOn);
      const whatsappStatus = shouldSendWa
        ? await dispatchWhatsAppText(alert.recipientPhone, msgText)
        : 'None';
      if (whatsappStatus === 'Sent') waSentCount += 1;

      const msgDocId = `msg_abs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const msgPayload: Record<string, unknown> = {
        senderUid: actor.uid,
        senderName: actor.displayName,
        senderRole: actor.role,
        recipientType: 'student',
        recipientId: String(alert.studentId).slice(0, 128),
        recipientUid: String(alert.recipientUid || '').slice(0, 128),
        recipientName: String(alert.recipientName || 'Student').slice(0, 160),
        recipientPhone: String(alert.recipientPhone || '').slice(0, 40),
        subject: `${String(alert.subject || 'Class').slice(0, 80)} — অনুপস্থিতির বার্তা`,
        body: msgText,
        sendWhatsapp: shouldSendWa,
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

    const attHeadAlertWaOn = isServerWhatsappTemplateEnabled(snap.settings, 'classAbsentHeadBn');
    for (const alert of headAlerts.slice(0, 150)) {
      const msgText = String(alert.messageBn || '').trim().slice(0, 1500);
      if (!alert.studentId || !msgText) continue;
      const safeDocId = String(alert.docId || `msg_htabs_${alert.studentId}_${Date.now()}`)
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 120);
      if (msgArr.some((m) => m.id === safeDocId) || pending.some((p) => p.docId === safeDocId)) {
        continue;
      }

      const shouldSendWa = Boolean(alert.sendWhatsapp && attHeadAlertWaOn);
      const whatsappStatus = shouldSendWa
        ? await dispatchWhatsAppText(alert.recipientPhone, msgText)
        : 'None';
      if (whatsappStatus === 'Sent') waSentCount += 1;

      const msgPayload: Record<string, unknown> = {
        senderUid: actor.uid,
        senderName: actor.displayName,
        senderRole: actor.role,
        recipientType: 'teacher',
        recipientId: String(alert.recipientId || 'head_teacher').slice(0, 128),
        recipientUid: String(alert.recipientUid || '').slice(0, 128),
        recipientName: String(alert.recipientName || 'Head Teacher').slice(0, 160),
        recipientPhone: String(alert.recipientPhone || '').slice(0, 40),
        subject: String(alert.subject || 'ক্লাশে অনুপস্থিত (প্রধান শিক্ষক এলার্ট)').slice(0, 160),
        body: msgText,
        sendWhatsapp: shouldSendWa,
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
    res.json({
      ok: true,
      count: items.length,
      absentCount: absentAlerts.length,
      headAlertCount: headAlerts.length,
      waSentCount,
    });
  });

  // Credential-authenticated Portal User sends message (supports single, recipients[], or class_students fallback)
  app.post('/api/portal/messages', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, [
      'guardian_contact',
      'class_attendance',
      'daily_eval',
      'teachers_manage',
      'students_admission',
    ]);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'Authorized staff portal session required.' });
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

    const snap = readPortalSnapshot();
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
    } else if (body.targetMode === 'class_students') {
      const targetClass = typeof body.className === 'string' ? body.className.trim() : '';
      const activeStudents = (snap.students || []).filter(
        (s) => s.status !== 'Archived' && (!targetClass || String(s.className || '') === targetClass)
      );
      targets = activeStudents.slice(0, 400).map((s) => ({
        recipientType: 'student',
        recipientId: String(s.id || ''),
        recipientUid: String(s.linkedUserId || ''),
        recipientName: String(s.nameBn || s.nameEn || 'Student').slice(0, 160),
        recipientPhone: String(s.guardianPhone || ''),
      }));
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

    const pending = readPortalPending();
    const newMsgs: Record<string, unknown>[] = [];
    const directMsgWaEnabled = isServerWhatsappTemplateEnabled(snap.settings, 'directMessageBn');
    const allowWaDispatch = Boolean(sendWhatsapp && directMsgWaEnabled);
    let lastWhatsappStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = allowWaDispatch ? 'Pending' : 'None';

    const directTplRaw =
      (snap.settings?.whatsappTemplates as Record<string, string> | undefined)?.directMessageBn ||
      '[{subject}] {body} — {sender}';
    const schoolName = String(snap.settings?.nameBn || '');

    let waSentCount = 0;
    for (let idx = 0; idx < targets.length; idx += 1) {
      const target = targets[idx];
      let whatsappStatus: 'None' | 'Pending' | 'Sent' | 'Failed' =
        allowWaDispatch && target.recipientPhone ? 'Pending' : 'None';
      if (allowWaDispatch && target.recipientPhone) {
        const waVars: Record<string, string> = {
          subject,
          body: messageBody,
          sender: actor.displayName,
          recipient: target.recipientName,
          school: schoolName,
        };
        const formattedWa = directTplRaw
          .replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, tok: string) => waVars[tok] ?? '')
          .replace(/\s{2,}/g, ' ')
          .trim();
        whatsappStatus = await dispatchWhatsAppText(
          target.recipientPhone,
          formattedWa || `[${subject}] ${messageBody} — ${actor.displayName}`
        );
        if (whatsappStatus === 'Sent') waSentCount += 1;
      }
      lastWhatsappStatus = whatsappStatus;

      const docId = `msg_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
      const payload: Record<string, unknown> = {
        senderUid: actor.uid,
        senderName: (actor.displayName || 'Teacher').trim().slice(0, 160) || 'Teacher',
        senderRole: (actor.role || 'teacher').trim().slice(0, 60) || 'teacher',
        recipientType: target.recipientType,
        recipientId: target.recipientId,
        recipientUid: target.recipientUid,
        recipientName: target.recipientName,
        recipientPhone: target.recipientPhone,
        subject,
        body: messageBody,
        sendWhatsapp: allowWaDispatch,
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

  // Portal Exam Marks Upsert/Delete (Teachers, Head Teacher, School Admin, Super Admin)
  app.post('/api/portal/exam-marks', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, ['exams_marks']);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'Exam marks permission required.' });
      return;
    }
    const items = Array.isArray(req.body?.items)
      ? (req.body.items as { docId: string; payload: Record<string, unknown> }[])
      : [];
    const deleteIds = Array.isArray(req.body?.deleteIds)
      ? (req.body.deleteIds as string[])
      : [];
    if (items.length === 0 && deleteIds.length === 0) {
      res.status(400).json({ error: 'Exam marks items or deleteIds required.' });
      return;
    }

    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const marksArr = [...(snap.examMarks || [])];

    for (const delId of deleteIds.slice(0, 100)) {
      const safeId = String(delId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      if (!safeId) continue;
      pending.push({
        id: `pemdel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'exam_mark_delete',
        docId: safeId,
        payload: {},
        createdAt: new Date().toISOString(),
      });
      const idx = marksArr.findIndex((m) => m.id === safeId);
      if (idx >= 0) marksArr.splice(idx, 1);
    }

    for (const item of items.slice(0, 200)) {
      const safeId = String(item.docId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
      if (!safeId || !item.payload) continue;
      const payload = { ...item.payload, updatedBy: actor.uid };
      pending.push({
        id: `pem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'exam_mark',
        docId: safeId,
        payload,
        createdAt: new Date().toISOString(),
      });
      const idx = marksArr.findIndex((m) => m.id === safeId);
      const merged = { id: safeId, ...payload };
      if (idx >= 0) marksArr[idx] = merged;
      else marksArr.unshift(merged);
    }

    writePortalPending(pending);
    writePortalSnapshot({ ...snap, examMarks: marksArr });
    res.json({ ok: true, count: items.length, deleted: deleteIds.length });
  });

  // Portal Students Upsert (Receptionist, Head Teacher, School Admin, Super Admin)
  app.post('/api/portal/students', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, ['students_admission']);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'Student admission permission required.' });
      return;
    }
    const docId = String(req.body?.docId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    const payload = (req.body?.payload || {}) as Record<string, unknown>;
    if (!docId || !payload.nameBn) {
      res.status(400).json({ error: 'Student docId and payload required.' });
      return;
    }

    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const studentsArr = [...(snap.students || [])];
    const qrTokensArr = [...(snap.qrTokens || [])];

    const merged = { id: docId, ...payload };
    const idx = studentsArr.findIndex((s) => s.id === docId);
    if (idx >= 0) studentsArr[idx] = merged;
    else studentsArr.unshift(merged);

    if (req.body?.qrToken && typeof req.body.qrToken === 'object') {
      const qr = req.body.qrToken as Record<string, unknown>;
      const qId = String(qr.id || qr.token || docId);
      const qrMerged = { ...qr, id: qId };
      const qIdx = qrTokensArr.findIndex((q) => q.id === qId || q.studentId === docId);
      if (qIdx >= 0) qrTokensArr[qIdx] = qrMerged;
      else qrTokensArr.unshift(qrMerged);
      pending.push({
        id: `pqr_tok_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'qr_token_upsert',
        docId: qId,
        payload: qrMerged,
        createdAt: new Date().toISOString(),
      });
    }

    pending.push({
      id: `pstu_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'student_upsert',
      docId,
      payload,
      createdAt: new Date().toISOString(),
    });

    const creds = readPortalCredentials();
    let credsChanged = false;
    const stuCred = req.body?.portalCredential as
      | { userId?: string; password?: string; displayName?: string }
      | undefined;
    if (stuCred?.userId && stuCred.userId.trim().length >= 3) {
      const uidRaw = stuCred.userId.trim().slice(0, 80);
      const key = uidRaw.toLowerCase();
      const existing = creds[key];
      if (!existing || existing.recordId === docId) {
        for (const [k, v] of Object.entries(creds)) {
          if (v.recordId === docId && v.role === 'student' && k !== key) delete creds[k];
        }
        const passTrim = (stuCred.password || '').trim();
        if (passTrim.length >= 6 || existing) {
          const { salt, hash } =
            passTrim.length >= 6
              ? await hashPortalPassword(passTrim)
              : { salt: existing.salt, hash: existing.passwordHash };
          creds[key] = {
            userId: uidRaw,
            role: 'student',
            recordId: docId,
            linkedStudentIds: [docId],
            displayName: stuCred.displayName || String(payload.nameBn || uidRaw),
            className: String(payload.className || ''),
            section: String(payload.section || ''),
            salt,
            passwordHash: hash,
            updatedAt: new Date().toISOString(),
            updatedBy: actor.email,
          };
          credsChanged = true;
        }
      }
    }

    const parCred = req.body?.parentCredential as
      | { userId?: string; password?: string; displayName?: string }
      | undefined;
    if (parCred?.userId && parCred.userId.trim().length >= 3) {
      const uidRaw = parCred.userId.trim().slice(0, 80);
      const key = uidRaw.toLowerCase();
      const parentRecId = `parent_${docId}`;
      const existing = creds[key];
      if (!existing || existing.recordId === parentRecId) {
        for (const [k, v] of Object.entries(creds)) {
          if (v.recordId === parentRecId && v.role === 'parent' && k !== key) delete creds[k];
        }
        const passTrim = (parCred.password || '').trim();
        if (passTrim.length >= 6 || existing) {
          const { salt, hash } =
            passTrim.length >= 6
              ? await hashPortalPassword(passTrim)
              : { salt: existing.salt, hash: existing.passwordHash };
          creds[key] = {
            userId: uidRaw,
            role: 'parent',
            recordId: parentRecId,
            linkedStudentIds: [docId],
            displayName: parCred.displayName || String(payload.guardianName || uidRaw),
            salt,
            passwordHash: hash,
            updatedAt: new Date().toISOString(),
            updatedBy: actor.email,
          };
          credsChanged = true;
        }
      }
    }
    if (credsChanged) writePortalCredentials(creds);

    writePortalPending(pending);
    writePortalSnapshot({ ...snap, students: studentsArr, qrTokens: qrTokensArr });
    res.json({ ok: true, id: docId });
  });

  // Portal Teachers/Staff Upsert (Head Teacher, School Admin, Super Admin)
  app.post('/api/portal/teachers', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, ['teachers_manage', 'system_settings']);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'Teachers/staff management permission required.' });
      return;
    }
    const docId = String(req.body?.docId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    const payload = (req.body?.payload || {}) as Record<string, unknown>;
    if (!docId || !payload.nameBn) {
      res.status(400).json({ error: 'Teacher docId and payload required.' });
      return;
    }

    const reqRole = String(payload.roleType || 'teacher');
    if (reqRole === 'super_admin' && actor.role !== 'super_admin') {
      res.status(403).json({ error: 'Only Super Admin can create or edit Super Admin accounts.' });
      return;
    }

    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const teachersArr = [...(snap.teachers || [])];
    const merged = { id: docId, ...payload };
    const idx = teachersArr.findIndex((t) => t.id === docId);
    if (idx >= 0) teachersArr[idx] = merged;
    else teachersArr.unshift(merged);

    pending.push({
      id: `ptch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'teacher_upsert',
      docId,
      payload,
      createdAt: new Date().toISOString(),
    });

    const cred = req.body?.portalCredential as
      | { userId?: string; password?: string; role?: string; displayName?: string; linkedStudentIds?: string[] }
      | undefined;
    if (cred?.userId && cred.userId.trim().length >= 3) {
      const uidRaw = cred.userId.trim().slice(0, 80);
      const key = uidRaw.toLowerCase();
      const targetRole: PortalRole = VALID_PORTAL_ROLES.has((cred.role || reqRole) as PortalRole)
        ? ((cred.role || reqRole) as PortalRole)
        : 'teacher';
      if (targetRole === 'super_admin' && actor.role !== 'super_admin') {
        res.status(403).json({ error: 'Only Super Admin can assign Super Admin credentials.' });
        return;
      }
      const creds = readPortalCredentials();
      const existing = creds[key];
      if (existing && existing.recordId !== docId) {
        res.status(409).json({ error: 'This User ID is already assigned to another record.' });
        return;
      }
      for (const [k, v] of Object.entries(creds)) {
        if (v.recordId === docId && k !== key) delete creds[k];
      }
      const passTrim = (cred.password || '').trim();
      if (passTrim.length >= 6 || existing) {
        const { salt, hash } =
          passTrim.length >= 6
            ? await hashPortalPassword(passTrim)
            : { salt: existing.salt, hash: existing.passwordHash };
        creds[key] = {
          userId: uidRaw,
          role: targetRole,
          recordId: docId,
          linkedStudentIds: Array.isArray(cred.linkedStudentIds)
            ? cred.linkedStudentIds
            : (payload.linkedStudentIds as string[] | undefined) || existing?.linkedStudentIds,
          displayName: cred.displayName || String(payload.nameBn || uidRaw),
          subject: String(payload.subject || ''),
          salt,
          passwordHash: hash,
          updatedAt: new Date().toISOString(),
          updatedBy: actor.email,
        };
        writePortalCredentials(creds);
      }
    }

    const qrTokensArr = [...(snap.qrTokens || [])];
    if (req.body?.qrToken && typeof req.body.qrToken === 'object') {
      const qr = req.body.qrToken as Record<string, unknown>;
      const qId = String(qr.id || qr.token || docId);
      if (req.body?.deactivatePreviousQr) {
        for (let qi = 0; qi < qrTokensArr.length; qi += 1) {
          const prevQr = qrTokensArr[qi] as Record<string, unknown>;
          if (prevQr.studentId === docId && prevQr.active !== false) {
            const oldId = String(prevQr.id || prevQr.token || '');
            const updatedOld: Record<string, unknown> = { ...prevQr, id: oldId, active: false };
            qrTokensArr[qi] = updatedOld;
            if (oldId) {
              pending.push({
                id: `pqr_old_${Date.now()}_${qi}`,
                kind: 'qr_token_upsert',
                docId: oldId,
                payload: updatedOld,
                createdAt: new Date().toISOString(),
              });
            }
          }
        }
      }
      const qrMerged = { ...qr, id: qId };
      const qIdx = qrTokensArr.findIndex((q) => q.id === qId || q.studentId === docId);
      if (qIdx >= 0 && !req.body?.deactivatePreviousQr) qrTokensArr[qIdx] = qrMerged;
      else qrTokensArr.unshift(qrMerged);
      pending.push({
        id: `pqr_tch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'qr_token_upsert',
        docId: qId,
        payload: qrMerged,
        createdAt: new Date().toISOString(),
      });
    }

    writePortalPending(pending);
    writePortalSnapshot({ ...snap, teachers: teachersArr, qrTokens: qrTokensArr });
    res.json({ ok: true, id: docId });
  });

  // Portal Fees Collect/Update/Delete (Accountant, Receptionist, Head Teacher, School Admin, Super Admin)
  app.post('/api/portal/fees', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, ['finance_fees']);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'Fee management permission required.' });
      return;
    }
    const action = req.body?.action === 'delete' ? 'delete' : 'upsert';
    const docId = String(req.body?.docId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    if (!docId) {
      res.status(400).json({ error: 'Fee docId required.' });
      return;
    }
    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const feesArr = [...(snap.fees || [])];

    if (action === 'delete') {
      const idx = feesArr.findIndex((f) => f.id === docId);
      if (idx >= 0) feesArr.splice(idx, 1);
      pending.push({
        id: `pfeedel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'fee_delete',
        docId,
        payload: {},
        createdAt: new Date().toISOString(),
      });
    } else {
      const payload = (req.body?.payload || {}) as Record<string, unknown>;
      const merged = { id: docId, ...payload };
      const idx = feesArr.findIndex((f) => f.id === docId);
      if (idx >= 0) feesArr[idx] = merged;
      else feesArr.unshift(merged);
      pending.push({
        id: `pfee_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'fee_upsert',
        docId,
        payload,
        createdAt: new Date().toISOString(),
      });
    }

    let waStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = 'None';
    if (req.body?.sendWhatsapp && req.body?.messageBn && req.body?.phone) {
      waStatus = await dispatchWhatsAppText(req.body.phone, String(req.body.messageBn));
    }

    writePortalPending(pending);
    writePortalSnapshot({ ...snap, fees: feesArr });
    res.json({ ok: true, id: docId, whatsappStatus: waStatus });
  });

  // Portal Finance Ledger Add/Update/Delete (Accountant, Head Teacher, School Admin, Super Admin)
  app.post('/api/portal/ledger', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, ['finance_ledger']);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'Finance ledger permission required.' });
      return;
    }
    const action = req.body?.action === 'delete' ? 'delete' : 'upsert';
    const docId = String(req.body?.docId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    if (!docId) {
      res.status(400).json({ error: 'Ledger docId required.' });
      return;
    }
    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const ledgerArr = [...(snap.ledger || [])];

    if (action === 'delete') {
      const idx = ledgerArr.findIndex((l) => l.id === docId);
      if (idx >= 0) ledgerArr.splice(idx, 1);
      pending.push({
        id: `pldgdel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'ledger_delete',
        docId,
        payload: {},
        createdAt: new Date().toISOString(),
      });
    } else {
      const payload = (req.body?.payload || {}) as Record<string, unknown>;
      const merged = { id: docId, ...payload };
      const idx = ledgerArr.findIndex((l) => l.id === docId);
      if (idx >= 0) ledgerArr[idx] = merged;
      else ledgerArr.unshift(merged);
      pending.push({
        id: `pldg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'ledger_upsert',
        docId,
        payload,
        createdAt: new Date().toISOString(),
      });
    }

    writePortalPending(pending);
    writePortalSnapshot({ ...snap, ledger: ledgerArr });
    res.json({ ok: true, id: docId });
  });

  // Portal QR Scan Event Creator (Scanner Device, Teacher, Receptionist, Admins)
  app.post('/api/portal/qr-scan', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, ['qr_scan']);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'QR scan permission required.' });
      return;
    }
    const qrValue =
      typeof req.body?.qrValue === 'string'
        ? req.body.qrValue.trim()
        : typeof req.body?.rawToken === 'string'
          ? req.body.rawToken.trim()
          : '';
    const directStudentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
    const snap = readPortalSnapshot();

    let resolvedPersonId = directStudentId;
    let matchedQr: Record<string, unknown> | undefined;
    if (!resolvedPersonId && qrValue) {
      matchedQr = (snap.qrTokens || []).find(
        (q) =>
          q.active !== false &&
          (String(q.token || '').trim() === qrValue ||
            String(q.tokenValue || '').trim() === qrValue)
      );
      if (matchedQr) resolvedPersonId = String(matchedQr.studentId || '');
    }
    if (!resolvedPersonId && qrValue) {
      const byCode = (snap.students || []).find(
        (s) =>
          String(s.studentCode || '').trim().toLowerCase() === qrValue.toLowerCase() ||
          String(s.id || '').trim() === qrValue
      );
      if (byCode) resolvedPersonId = String(byCode.id || '');
    }
    if (!resolvedPersonId && qrValue) {
      const byTchCode = (snap.teachers || []).find(
        (t) =>
          String(t.teacherCode || '').trim().toLowerCase() === qrValue.toLowerCase() ||
          String(t.id || '').trim() === qrValue
      );
      if (byTchCode) resolvedPersonId = String(byTchCode.id || '');
    }

    const student = (snap.students || []).find((s) => s.id === resolvedPersonId);
    const teacher = !student
      ? (snap.teachers || []).find((t) => t.id === resolvedPersonId)
      : undefined;
    const holderType = String(
      matchedQr?.holderType || (teacher ? teacher.roleType || 'teacher' : 'student')
    );

    if (!student && !teacher && !matchedQr) {
      res.status(404).json({ error: 'Valid student or staff QR code not found.' });
      return;
    }

    const cooldownSec = Math.max(
      5,
      Number(snap.settings?.duplicateScanWindowSec || snap.settings?.duplicateScanCooldownSec || 120)
    );
    const nowMs = Date.now();
    const attArr = [...(snap.attendance || [])];
    const recentDup = attArr.find((a) => {
      if (a.studentId !== resolvedPersonId) return false;
      if (typeof a.timestamp === 'string') {
        const diff = nowMs - new Date(a.timestamp).getTime();
        if (diff >= 0 && diff < cooldownSec * 1000) return true;
      }
      const opSuffix = Number(String(a.operationId || '').split('_').pop() || 0);
      if (Number.isFinite(opSuffix) && opSuffix > 1_000_000_000_000) {
        const diff = nowMs - opSuffix;
        if (diff >= 0 && diff < cooldownSec * 1000) return true;
      }
      return false;
    });
    if (recentDup) {
      res.status(409).json({
        error: `ডুপ্লিকেট স্ক্যান: ${cooldownSec} সেকেন্ডের মধ্যে আবার স্ক্যান করা যাবে না।`,
        duplicate: true,
        student: {
          id: resolvedPersonId,
          nameBn: student?.nameBn || teacher?.nameBn || matchedQr?.nameBn || '',
          className: student?.className || matchedQr?.className || '',
          section: student?.section || matchedQr?.section || '',
          roll: student?.roll || matchedQr?.roll || '',
        },
      });
      return;
    }

    const today =
      typeof req.body?.date === 'string' && req.body.date
        ? req.body.date
        : new Date().toISOString().split('T')[0];
    const timeLabel =
      typeof req.body?.timeLabel === 'string' && req.body.timeLabel
        ? req.body.timeLabel
        : new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const eventType =
      typeof req.body?.eventType === 'string'
        ? req.body.eventType
        : typeof req.body?.scanMode === 'string'
          ? req.body.scanMode
          : 'Entry';
    const operationId = `qr_${resolvedPersonId}_${eventType}_${nowMs}`;
    const docId = operationId;
    const scannerId =
      typeof req.body?.scannerId === 'string'
        ? req.body.scannerId
        : typeof req.body?.deviceId === 'string'
          ? req.body.deviceId
          : actor.recordId || 'portal_scanner';
    const scannerName =
      typeof req.body?.deviceName === 'string' ? req.body.deviceName : 'Web Kiosk Scanner';

    const personCode = String(
      student?.studentCode || teacher?.teacherCode || matchedQr?.studentCode || resolvedPersonId
    ).slice(0, 40);
    const personNameBn = String(
      student?.nameBn || teacher?.nameBn || matchedQr?.nameBn || ''
    ).slice(0, 160);
    const personNameEn = String(
      student?.nameEn || teacher?.nameEn || matchedQr?.nameEn || ''
    ).slice(0, 160);
    const personClass = String(
      student?.className || matchedQr?.className || (teacher ? 'Faculty' : '')
    ).slice(0, 40);
    const personSection = String(
      student?.section || matchedQr?.section || teacher?.designationBn || ''
    ).slice(0, 40);

    const payload: Record<string, unknown> = {
      personType: holderType,
      studentId: resolvedPersonId,
      studentCode: personCode,
      studentNameBn: personNameBn,
      studentNameEn: personNameEn,
      className: personClass,
      section: personSection,
      date: today,
      timeLabel,
      eventType,
      timestamp: new Date().toISOString(),
      status: 'Present',
      source: 'QR_Scan',
      deviceId: scannerId,
      deviceName: scannerName,
      qrToken: qrValue || String(matchedQr?.token || ''),
      operationId,
      isLate: Boolean(req.body?.isLate),
      isEarlyExit: Boolean(req.body?.isEarlyExit),
      recordedBy: actor.uid,
    };

    const pending = readPortalPending();
    pending.push({
      id: `pqr_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'attendance',
      docId,
      payload,
      createdAt: new Date().toISOString(),
    });
    attArr.unshift({ id: docId, ...payload });

    const scannersArr = [...(snap.scanners || [])];
    const scIdx = scannersArr.findIndex((sc) => sc.id === scannerId);
    if (scIdx >= 0) {
      scannersArr[scIdx] = { ...scannersArr[scIdx], online: true, lastSeenAt: new Date().toISOString() };
      pending.push({
        id: `psc_${nowMs}`,
        kind: 'scanner_upsert',
        docId: scannerId,
        payload: scannersArr[scIdx],
        createdAt: new Date().toISOString(),
      });
    }

    const qrTplKey =
      holderType === 'student'
        ? eventType === 'Exit'
          ? 'studentExitBn'
          : 'studentEntryBn'
        : 'staffScanBn';
    const qrWaAllowed = isServerWhatsappTemplateEnabled(snap.settings, qrTplKey);
    let waStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = 'None';
    if (req.body?.sendWhatsapp && qrWaAllowed && student && student.guardianOptIn && student.guardianPhone) {
      const msg =
        typeof req.body?.whatsappMessage === 'string' && req.body.whatsappMessage.trim()
          ? req.body.whatsappMessage.trim()
          : `${personNameBn} (${today}) — উপস্থিতি নিশ্চিত (${eventType === 'Exit' ? 'প্রস্থান' : 'প্রবেশ'})`;
      waStatus = await dispatchWhatsAppText(student.guardianPhone, msg);
    }

    writePortalPending(pending);
    writePortalSnapshot({ ...snap, attendance: attArr, scanners: scannersArr });
    res.json({
      ok: true,
      event: { id: docId, ...payload },
      student: {
        id: resolvedPersonId,
        nameBn: personNameBn,
        nameEn: personNameEn,
        className: personClass,
        section: personSection,
        roll: student?.roll || matchedQr?.roll || '',
        studentCode: personCode,
      },
      whatsappStatus: waStatus,
    });
  });

  // Portal Scanner Device Registration / Status Update (Scanner Device, Admins)
  app.post('/api/portal/scanner-device', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, ['scanner_status', 'qr_scan']);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'Scanner status permission required.' });
      return;
    }
    const docId = String(req.body?.docId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    const payload = (req.body?.payload || {}) as Record<string, unknown>;
    if (!docId) {
      res.status(400).json({ error: 'Scanner docId required.' });
      return;
    }
    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const scannersArr = [...(snap.scanners || [])];
    const merged = { id: docId, ...payload };
    const idx = scannersArr.findIndex((s) => s.id === docId);
    if (idx >= 0) scannersArr[idx] = merged;
    else scannersArr.unshift(merged);

    pending.push({
      id: `psc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'scanner_upsert',
      docId,
      payload,
      createdAt: new Date().toISOString(),
    });
    writePortalPending(pending);
    writePortalSnapshot({ ...snap, scanners: scannersArr });
    res.json({ ok: true, id: docId });
  });

  // Portal School / System Settings Update (enforces system_settings for rolePermissions/userPermissionOverrides)
  app.post('/api/portal/settings', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, ['settings_manage', 'system_settings']);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'Settings permission required.' });
      return;
    }
    const incoming = { ...((req.body?.payload || {}) as Record<string, unknown>) };
    const canManageSystem = actor.role === 'super_admin' || actor.perms.has('system_settings');
    if (!canManageSystem) {
      delete incoming.rolePermissions;
      delete incoming.userPermissionOverrides;
    }

    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const nextSettings = { ...(snap.settings || {}), ...incoming };
    pending.push({
      id: `pset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      kind: 'settings_upsert',
      docId: 'main',
      payload: incoming,
      createdAt: new Date().toISOString(),
    });
    writePortalPending(pending);
    writePortalSnapshot({ ...snap, settings: nextSettings });
    res.json({ ok: true });
  });

  // Portal Notices & Banners Upsert/Delete (Head Teacher, School Admin, Super Admin)
  app.post('/api/portal/notices', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, ['notices_manage']);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'Notices management permission required.' });
      return;
    }
    const action = req.body?.action === 'delete' ? 'delete' : 'upsert';
    const docId = String(req.body?.docId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    if (!docId) {
      res.status(400).json({ error: 'Notice docId required.' });
      return;
    }
    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const noticesArr = [...(snap.notices || [])];
    if (action === 'delete') {
      const idx = noticesArr.findIndex((n) => n.id === docId);
      if (idx >= 0) noticesArr.splice(idx, 1);
      pending.push({
        id: `pntdel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'notice_delete',
        docId,
        payload: {},
        createdAt: new Date().toISOString(),
      });
    } else {
      const payload = (req.body?.payload || {}) as Record<string, unknown>;
      const merged = { id: docId, ...payload };
      const idx = noticesArr.findIndex((n) => n.id === docId);
      if (idx >= 0) noticesArr[idx] = merged;
      else noticesArr.unshift(merged);
      pending.push({
        id: `pnt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'notice_upsert',
        docId,
        payload,
        createdAt: new Date().toISOString(),
      });
    }
    writePortalPending(pending);
    writePortalSnapshot({ ...snap, notices: noticesArr });
    res.json({ ok: true, id: docId });
  });

  // Portal Banners Upsert/Toggle/Delete (Head Teacher, School Admin, Super Admin)
  app.post('/api/portal/banners', async (req: Request, res: Response) => {
    const actor = await requireActorPermission(req, ['notices_manage']);
    if (!actor || actor.kind !== 'portal') {
      res.status(403).json({ error: 'Banner management permission required.' });
      return;
    }
    const action = req.body?.action === 'delete' ? 'delete' : 'upsert';
    const docId = String(req.body?.docId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    if (!docId) {
      res.status(400).json({ error: 'Banner docId required.' });
      return;
    }
    const pending = readPortalPending();
    const snap = readPortalSnapshot();
    const bannersArr = [...(snap.banners || [])];
    if (action === 'delete') {
      const idx = bannersArr.findIndex((b) => b.id === docId);
      if (idx >= 0) bannersArr.splice(idx, 1);
      pending.push({
        id: `pbndel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'banner_delete',
        docId,
        payload: {},
        createdAt: new Date().toISOString(),
      });
    } else {
      const payload = (req.body?.payload || {}) as Record<string, unknown>;
      const existing = bannersArr.find((b) => b.id === docId) || {};
      const merged = { ...existing, ...payload, id: docId };
      const idx = bannersArr.findIndex((b) => b.id === docId);
      if (idx >= 0) bannersArr[idx] = merged;
      else bannersArr.unshift(merged);
      pending.push({
        id: `pbn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'banner_upsert',
        docId,
        payload,
        createdAt: new Date().toISOString(),
      });
    }
    writePortalPending(pending);
    writePortalSnapshot({ ...snap, banners: bannersArr });
    res.json({ ok: true, id: docId });
  });

  // Library PDF Upload (Staff/Teacher/Admin only, magic-byte verified, path confined)
  app.post(
    '/api/library/upload-pdf',
    express.raw({ type: 'application/pdf', limit: '20mb' }),
    async (req: Request, res: Response) => {
      const actor = await resolveAnyActor(req);
      if (!actor || actor.role === 'student' || actor.role === 'parent' || actor.role === 'scanner') {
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
