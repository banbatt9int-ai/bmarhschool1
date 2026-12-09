import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express from 'express';
import type { Request, Response } from 'express';
import {
  formatRoleLabel,
  normalizePortalRole,
  resolveUserPermissions,
  sanitizePermissionList,
} from './src/lib/permissions.ts';
import type { PermissionKey, SchoolSettings, UserRole } from './src/types/school.ts';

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

type CredentialRole =
  | 'student'
  | 'teacher'
  | 'accountant'
  | 'receptionist'
  | 'parent'
  | 'scanner_device'
  | 'staff';

const VALID_CREDENTIAL_ROLES = new Set<CredentialRole>([
  'student',
  'teacher',
  'accountant',
  'receptionist',
  'parent',
  'scanner_device',
  'staff',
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
  if (!authUser) return null;

  if (authUser.email === BOOTSTRAP_ADMIN_EMAIL) {
    if (!authUser.emailVerified) return null;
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

  if (authUser.email === BOOTSTRAP_ADMIN_EMAIL) {
    if (!authUser.emailVerified) return null;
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
  email?: string;
  role: CredentialRole;
  recordId: string;
  linkedStudentId?: string;
  displayName: string;
  className?: string;
  section?: string;
  subject?: string;
  customPermissions?: PermissionKey[];
  customRestrictions?: PermissionKey[];
  salt: string;
  passwordHash: string;
  updatedAt: string;
  updatedBy: string;
}

interface PortalSessionPayload {
  uid: string;
  userId: string;
  role: CredentialRole;
  recordId: string;
  linkedStudentId?: string;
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

interface PendingPortalWrite {
  id: string;
  kind:
    | 'evaluation'
    | 'message'
    | 'attendance'
    | 'exam_mark'
    | 'student'
    | 'student_public'
    | 'teacher'
    | 'teacher_public'
    | 'qr_token'
    | 'fee'
    | 'ledger'
    | 'scanner_device'
    | 'notification';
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

interface ResolvedActor {
  source: 'firebase' | 'portal';
  uid: string;
  email: string;
  role: UserRole;
  displayName: string;
  recordId?: string;
  linkedStudentId?: string;
  permissions: Set<PermissionKey>;
  session?: PortalSessionPayload;
  liveCred?: PortalCredentialRecord;
}

function sanitizeDocId(raw: unknown, prefix = 'doc'): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  if (cleaned) return cleaned;
  return `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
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

function upsertPendingWrite(
  pending: PendingPortalWrite[],
  kind: PendingPortalWrite['kind'],
  docId: string,
  payload: Record<string, unknown>
): void {
  const existingIdx = pending.findIndex((p) => p.kind === kind && p.docId === docId);
  const entry: PendingPortalWrite = {
    id: `p_${kind}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    kind,
    docId,
    payload,
    createdAt: new Date().toISOString(),
  };
  if (existingIdx >= 0) {
    pending[existingIdx] = entry;
  } else {
    pending.push(entry);
  }
}

function upsertSnapshotItem(
  arr: Record<string, unknown>[],
  docId: string,
  item: Record<string, unknown>,
  prepend = true
): Record<string, unknown>[] {
  const copy = [...arr];
  const idx = copy.findIndex((x) => x.id === docId);
  if (idx >= 0) copy[idx] = { ...copy[idx], ...item, id: docId };
  else if (prepend) copy.unshift({ ...item, id: docId });
  else copy.push({ ...item, id: docId });
  return copy;
}

async function resolveActor(req: Request): Promise<ResolvedActor | null> {
  const snap = readPortalSnapshot();
  const settings = (snap.settings || null) as Partial<SchoolSettings> | null;

  const portalSession = verifyPortalToken(req);
  if (portalSession) {
    const creds = readPortalCredentials();
    const liveCred = creds[portalSession.userId.toLowerCase()];
    const rawRole = liveCred?.role || portalSession.role;
    const role = normalizePortalRole(rawRole);
    const snapTeacher = (snap.teachers || []).find((t) => t.id === portalSession.recordId);
    const linkedStudentId =
      rawRole === 'student'
        ? portalSession.recordId
        : rawRole === 'parent'
          ? liveCred?.linkedStudentId ||
            portalSession.linkedStudentId ||
            String(snapTeacher?.linkedStudentId || '')
          : '';
    const permissions = resolveUserPermissions(
      {
        uid: portalSession.uid,
        userId: portalSession.userId,
        role,
        customPermissions: liveCred?.customPermissions,
        customRestrictions: liveCred?.customRestrictions,
      },
      settings as SchoolSettings | null
    );
    return {
      source: 'portal',
      uid: portalSession.uid,
      email: `${portalSession.userId}@portal.local`,
      role,
      displayName: liveCred?.displayName || portalSession.displayName,
      recordId: portalSession.recordId,
      linkedStudentId,
      permissions,
      session: portalSession,
      liveCred,
    };
  }

  const fbUser = await verifyAuthenticatedUser(req);
  if (!fbUser) return null;

  if (fbUser.email === BOOTSTRAP_ADMIN_EMAIL) {
    if (!fbUser.emailVerified) return null;
    const permissions = resolveUserPermissions(
      { uid: fbUser.uid, role: 'super_admin' },
      settings as SchoolSettings | null
    );
    return {
      source: 'firebase',
      uid: fbUser.uid,
      email: fbUser.email,
      role: 'super_admin',
      displayName: fbUser.email,
      permissions,
    };
  }

  const { config } = getActiveFirebaseConfig();
  const dbId = config.firestoreDatabaseId || '(default)';
  try {
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      config.projectId
    )}/databases/${encodeURIComponent(dbId)}/documents/users/${encodeURIComponent(fbUser.uid)}`;
    const resp = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${fbUser.idToken}` },
    });
    if (!resp.ok) return null;
    const docJson = (await resp.json()) as {
      fields?: {
        role?: { stringValue?: string };
        displayName?: { stringValue?: string };
        linkedStudentId?: { stringValue?: string };
      };
    };
    const role = normalizePortalRole(docJson.fields?.role?.stringValue || 'student');
    const permissions = resolveUserPermissions(
      { uid: fbUser.uid, role },
      settings as SchoolSettings | null
    );
    return {
      source: 'firebase',
      uid: fbUser.uid,
      email: fbUser.email,
      role,
      displayName: docJson.fields?.displayName?.stringValue || fbUser.email,
      linkedStudentId: docJson.fields?.linkedStudentId?.stringValue || '',
      permissions,
    };
  } catch {
    return null;
  }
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

  // Authenticated Staff/Admin: Retrieve current workspace firestore.rules for Firebase Console publishing
  app.get('/api/firebase-rules', async (req: Request, res: Response) => {
    const staff = await verifyStaffOrAdmin(req);
    if (!staff) {
      res.status(403).json({ error: 'Staff or Admin authorization required.' });
      return;
    }
    try {
      const rulesPath = path.resolve(__dirname, 'firestore.rules');
      const rules = fs.readFileSync(rulesPath, 'utf8');
      res.json({ rules });
    } catch {
      res.status(404).json({ error: 'firestore.rules file not found.' });
    }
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
    const actor = await resolveActor(req);
    if (!actor) {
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
    const actor = await resolveActor(req);
    if (
      !actor ||
      !(
        actor.permissions.has('guardian_communication') ||
        actor.permissions.has('manage_students') ||
        actor.permissions.has('confirm_attendance') ||
        actor.permissions.has('daily_evaluation') ||
        actor.permissions.has('qr_scan') ||
        actor.permissions.has('manage_notices') ||
        actor.permissions.has('collect_fees') ||
        ['super_admin', 'school_admin', 'head_teacher'].includes(actor.role)
      )
    ) {
      res.status(403).json({ error: 'Authorization required to dispatch WhatsApp notifications.' });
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

  // Admin/Head/Permitted Staff: List sanitized portal credential accounts (no hashes/salts returned)
  app.get('/api/admin/portal-credentials', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    if (
      !actor ||
      !(
        ['super_admin', 'school_admin', 'head_teacher'].includes(actor.role) ||
        actor.permissions.has('manage_permissions') ||
        actor.permissions.has('manage_teachers') ||
        actor.permissions.has('manage_students')
      )
    ) {
      res.status(403).json({ error: 'Authorization required.' });
      return;
    }

    const creds = readPortalCredentials();
    const list = Object.values(creds)
      .map((c) => ({
        userId: c.userId,
        role: c.role,
        recordId: c.recordId,
        linkedStudentId: c.linkedStudentId || '',
        displayName: c.displayName,
        className: c.className || '',
        section: c.section || '',
        subject: c.subject || '',
        customPermissions: c.customPermissions || [],
        customRestrictions: c.customRestrictions || [],
        updatedAt: c.updatedAt,
        updatedBy: c.updatedBy,
      }))
      .sort((a, b) => a.userId.localeCompare(b.userId));

    res.json({ credentials: list });
  });

  // Admin/Head/Permitted Staff: Manage Portal Login Credentials (salted scrypt hashed on server)
  app.post('/api/admin/portal-credentials', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    const canManageTeachers =
      Boolean(actor) &&
      (['super_admin', 'school_admin', 'head_teacher'].includes(actor!.role) ||
        actor!.permissions.has('manage_teachers') ||
        actor!.permissions.has('manage_permissions'));
    const canManageStudents =
      Boolean(actor) &&
      (canManageTeachers || actor!.permissions.has('manage_students'));

    if (!actor || (!canManageTeachers && !canManageStudents)) {
      res.status(403).json({ error: 'Staff or Admin authorization required.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const rawUserId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const recordId = typeof body.recordId === 'string' ? body.recordId.trim() : '';
    const rawRole = typeof body.role === 'string' ? body.role.trim() : 'student';
    const role: CredentialRole = VALID_CREDENTIAL_ROLES.has(rawRole as CredentialRole)
      ? (rawRole as CredentialRole)
      : 'student';

    if (!canManageTeachers && role !== 'student' && role !== 'parent') {
      res.status(403).json({
        error: 'Only Admin, Head Teacher, or users with Staff Management permission can manage staff/device credentials.',
      });
      return;
    }

    const displayName = typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 160) : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const linkedStudentId =
      typeof body.linkedStudentId === 'string' ? body.linkedStudentId.trim().slice(0, 128) : undefined;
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

    const nextCustomPerms =
      Array.isArray(body.customPermissions)
        ? sanitizePermissionList(body.customPermissions)
        : existingForKey?.customPermissions;
    const nextCustomRestr =
      Array.isArray(body.customRestrictions)
        ? sanitizePermissionList(body.customRestrictions)
        : existingForKey?.customRestrictions;

    const emailVal =
      typeof body.email === 'string' && body.email.trim()
        ? body.email.trim().toLowerCase().slice(0, 160)
        : rawUserId.includes('@')
          ? rawUserId.toLowerCase().slice(0, 160)
          : existingForKey?.email;

    creds[normalizedKey] = {
      userId: rawUserId,
      email: emailVal,
      role,
      recordId,
      linkedStudentId: linkedStudentId ?? existingForKey?.linkedStudentId,
      displayName: displayName || existingForKey?.displayName || rawUserId,
      className: classNameVal,
      section: sectionVal,
      subject: subjectVal,
      customPermissions: nextCustomPerms,
      customRestrictions: nextCustomRestr,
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
      const idx = studentsArr.findIndex((s) => s.id === recordId);
      if (idx < 0) {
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
      } else {
        studentsArr[idx] = { ...studentsArr[idx], portalUserId: rawUserId };
      }
      writePortalSnapshot({ ...prevSnap, students: studentsArr });
    } else {
      const teachersArr = [...(prevSnap.teachers || [])];
      const idx = teachersArr.findIndex((t) => t.id === recordId);
      const roleBn = formatRoleLabel(role, 'bn');
      const roleEn = formatRoleLabel(role, 'en');
      if (idx < 0) {
        teachersArr.unshift({
          id: recordId,
          teacherCode: rawUserId,
          roleType: role,
          nameBn: displayName || rawUserId,
          nameEn: displayName || rawUserId,
          designationBn: roleBn,
          designationEn: roleEn,
          subject: subjectVal || 'General',
          portalUserId: rawUserId,
          linkedStudentId: linkedStudentId || '',
          phone: '',
          status: 'Active',
        });
      } else {
        teachersArr[idx] = {
          ...teachersArr[idx],
          roleType: role,
          portalUserId: rawUserId,
          linkedStudentId: linkedStudentId ?? teachersArr[idx].linkedStudentId ?? '',
        };
      }
      writePortalSnapshot({ ...prevSnap, teachers: teachersArr });
    }

    res.json({ ok: true, userId: rawUserId, role });
  });

  // Admin/Head Teacher: Update Dynamic Role Permissions, Per-User Overrides, and Portal Credential Overrides
  app.post('/api/admin/portal-permissions', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    if (
      !actor ||
      !(
        ['super_admin', 'school_admin', 'head_teacher'].includes(actor.role) ||
        actor.permissions.has('manage_permissions')
      )
    ) {
      res.status(403).json({ error: 'Admin or Head Teacher authorization required to manage permissions.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const snap = readPortalSnapshot();
    const prevSettings = (snap.settings || {}) as Record<string, unknown>;
    const nextSettings: Record<string, unknown> = { ...prevSettings };

    if (body.rolePermissions && typeof body.rolePermissions === 'object') {
      const cleanedRolePerms: Record<string, PermissionKey[]> = {};
      for (const [r, list] of Object.entries(body.rolePermissions as Record<string, unknown>)) {
        const normRole = normalizePortalRole(r);
        if (Array.isArray(list)) {
          cleanedRolePerms[normRole] = sanitizePermissionList(list);
        }
      }
      nextSettings.rolePermissions = cleanedRolePerms;
    }

    if (body.userPermissionOverrides && typeof body.userPermissionOverrides === 'object') {
      const cleanedOverrides: Record<string, { allow?: PermissionKey[]; deny?: PermissionKey[] }> = {};
      for (const [k, ov] of Object.entries(body.userPermissionOverrides as Record<string, unknown>)) {
        const cleanKey = String(k || '').trim().slice(0, 128);
        if (!cleanKey || !ov || typeof ov !== 'object') continue;
        const ovObj = ov as { allow?: unknown; deny?: unknown };
        const allow = sanitizePermissionList(ovObj.allow);
        const deny = sanitizePermissionList(ovObj.deny);
        if (allow.length > 0 || deny.length > 0) {
          cleanedOverrides[cleanKey] = {
            ...(allow.length > 0 ? { allow } : {}),
            ...(deny.length > 0 ? { deny } : {}),
          };
        }
      }
      nextSettings.userPermissionOverrides = cleanedOverrides;
    }

    // Also sync per-credential user overrides directly to portal-credentials.enc if provided
    if (typeof body.portalCredentialUserId === 'string' && body.portalCredentialUserId.trim()) {
      const credKey = body.portalCredentialUserId.trim().toLowerCase();
      const creds = readPortalCredentials();
      if (creds[credKey]) {
        creds[credKey] = {
          ...creds[credKey],
          customPermissions: Array.isArray(body.customPermissions)
            ? sanitizePermissionList(body.customPermissions)
            : creds[credKey].customPermissions,
          customRestrictions: Array.isArray(body.customRestrictions)
            ? sanitizePermissionList(body.customRestrictions)
            : creds[credKey].customRestrictions,
          updatedAt: new Date().toISOString(),
          updatedBy: actor.email,
        };
        writePortalCredentials(creds);
      }
    }

    writePortalSnapshot({ ...snap, settings: nextSettings });
    res.json({
      ok: true,
      rolePermissions: nextSettings.rolePermissions || null,
      userPermissionOverrides: nextSettings.userPermissionOverrides || null,
    });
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

    const mergeRecord = (arr: Record<string, unknown>[], docId: string, merged: Record<string, unknown>) => {
      const idx = arr.findIndex((item) => item.id === docId);
      if (idx >= 0) arr[idx] = { ...arr[idx], ...merged, id: docId };
      else arr.unshift(merged);
    };

    // Preserve un-flushed portal-pending items so admin sync never erases recent portal actions
    for (const p of pending) {
      const merged = { id: p.docId, ...p.payload, createdAt: p.createdAt };
      if (p.kind === 'attendance') {
        mergeRecord(nextAttendance, p.docId, merged);
      } else if (p.kind === 'evaluation') {
        mergeRecord(nextEvaluations, p.docId, merged);
      } else if (p.kind === 'message') {
        if (!nextMessages.some((m) => m.id === p.docId)) nextMessages.unshift(merged);
      } else if (p.kind === 'student') {
        if (p.payload._deleted === true) {
          const idx = nextStudents.findIndex((s) => s.id === p.docId);
          if (idx >= 0) nextStudents.splice(idx, 1);
        } else {
          mergeRecord(nextStudents, p.docId, merged);
        }
      } else if (p.kind === 'teacher') {
        mergeRecord(nextTeachers, p.docId, merged);
      } else if (p.kind === 'qr_token') {
        mergeRecord(nextQrTokens, p.docId, merged);
      } else if (p.kind === 'scanner_device') {
        mergeRecord(nextScanners, p.docId, merged);
      } else if (p.kind === 'exam_mark') {
        if (p.payload._deleted === true) {
          const idx = nextExamMarks.findIndex((m) => m.id === p.docId);
          if (idx >= 0) nextExamMarks.splice(idx, 1);
        } else {
          mergeRecord(nextExamMarks, p.docId, merged);
        }
      } else if (p.kind === 'fee') {
        mergeRecord(nextFees, p.docId, merged);
      } else if (p.kind === 'ledger') {
        if (p.payload._deleted === true) {
          const idx = nextLedger.findIndex((l) => l.id === p.docId);
          if (idx >= 0) nextLedger.splice(idx, 1);
        } else {
          mergeRecord(nextLedger, p.docId, merged);
        }
      }
    }

    const mergedSettings = body.settings
      ? {
          ...(prev.settings || {}),
          ...body.settings,
          rolePermissions: body.settings.rolePermissions ?? prev.settings?.rolePermissions,
          userPermissionOverrides:
            body.settings.userPermissionOverrides ?? prev.settings?.userPermissionOverrides,
        }
      : prev.settings;

    writePortalSnapshot({
      settings: mergedSettings,
      notices: Array.isArray(body.notices) ? body.notices : prev.notices || [],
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

  // Non-Firebase Portal Login using User ID + Password (supports all roles)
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
      res.status(400).json({ error: 'Email / User ID and password are required.' });
      return;
    }

    const creds = readPortalCredentials();
    let rec: PortalCredentialRecord | undefined = creds[normalizedKey];
    let verified = false;
    if (rec) {
      verified = await verifyPortalPassword(password, rec.salt, rec.passwordHash);
    } else if (normalizedKey.includes('@')) {
      const emailCandidates = Object.values(creds).filter(
        (c) => (c.email || '').trim().toLowerCase() === normalizedKey
      );
      for (const candidate of emailCandidates) {
        if (await verifyPortalPassword(password, candidate.salt, candidate.passwordHash)) {
          rec = candidate;
          verified = true;
          break;
        }
      }
    }

    if (!rec || !verified) {
      recordFailedLoginAttempt(rateKey);
      res.status(401).json({ error: 'Invalid Email / User ID or password.' });
      return;
    }

    clearFailedLoginAttempts(rateKey);

    const snap = readPortalSnapshot();
    const snapTeacher = (snap.teachers || []).find((t) => t.id === rec.recordId);
    const linkedStudentId =
      rec.role === 'student'
        ? rec.recordId
        : rec.role === 'parent'
          ? rec.linkedStudentId || String(snapTeacher?.linkedStudentId || '')
          : '';
    const linkedTeacherId = rec.role !== 'student' && rec.role !== 'parent' ? rec.recordId : '';

    const uid = `cred_${rec.role}_${rec.recordId}`;
    const normRole = normalizePortalRole(rec.role);
    const perms = resolveUserPermissions(
      {
        uid,
        userId: rec.userId,
        role: normRole,
        customPermissions: rec.customPermissions,
        customRestrictions: rec.customRestrictions,
      },
      (snap.settings || null) as SchoolSettings | null
    );

    const token = signPortalSession({
      uid,
      userId: rec.userId,
      role: rec.role,
      recordId: rec.recordId,
      linkedStudentId,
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
        role: normRole,
        linkedStudentId,
        linkedTeacherId,
        customPermissions: rec.customPermissions || [],
        customRestrictions: rec.customRestrictions || [],
      },
      permissions: Array.from(perms),
      recordId: rec.recordId,
    });
  });

  // Portal Data endpoint (dynamically filtered by live RBAC permissions & record ownership)
  app.get('/api/portal/data', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const actor = await resolveActor(req);
    if (!actor || actor.source !== 'portal' || !actor.session) {
      res.status(401).json({ error: 'Invalid or expired portal session.' });
      return;
    }

    const session = actor.session;
    const perms = actor.permissions;
    const snap = readPortalSnapshot();
    const rid = session.recordId;
    const allNotices = (snap.notices || []).filter(
      (n) => perms.has('manage_notices') || n.status === 'Published'
    );
    const allMessages = snap.messages || [];
    const allBooks = (snap.libraryBooks || []).filter(
      (b) => perms.has('manage_library') || b.published !== false
    );

    // 1. STUDENT PORTAL
    if (actor.role === 'student' && !perms.has('view_students')) {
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
      const visibleBooks = perms.has('view_library')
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
        resolvedPermissions: Array.from(perms),
        customPermissions: actor.liveCred?.customPermissions || [],
        customRestrictions: actor.liveCred?.customRestrictions || [],
        settings: snap.settings || null,
        students: stuProfile,
        teachers: [],
        peerTeachers: [],
        qrTokens: (snap.qrTokens || []).filter((q) => q.studentId === rid && q.active !== false),
        scanners: [],
        attendance: (snap.attendance || []).filter((a) => a.studentId === rid),
        evaluations: (snap.evaluations || []).filter((e) => e.studentId === rid),
        examMarks: (snap.examMarks || []).filter(
          (m) => m.studentId === rid && (m.published === true || perms.has('view_exams'))
        ),
        fees: (snap.fees || []).filter((f) => f.studentId === rid),
        ledger: perms.has('manage_cashbook') ? snap.ledger || [] : [],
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

    // 2. PARENT / GUARDIAN PORTAL (Strictly scoped to linked child)
    if (actor.role === 'parent' && !perms.has('view_students')) {
      const targetStudentId = actor.linkedStudentId || '';
      const matchedStudents = targetStudentId
        ? (snap.students || []).filter((s) => s.id === targetStudentId)
        : [];
      const childClassName = String(matchedStudents[0]?.className || session.className || '');
      const visibleBooks = perms.has('view_library')
        ? allBooks.filter((b) => {
            const vis = String(b.visibility || 'All');
            if (vis === 'Public' || vis === 'All' || vis === 'Students') return true;
            if (vis === 'Specific_Class') {
              return Boolean(childClassName) && String(b.targetClass || '') === childClassName;
            }
            return false;
          })
        : [];

      res.json({
        resolvedPermissions: Array.from(perms),
        customPermissions: actor.liveCred?.customPermissions || [],
        customRestrictions: actor.liveCred?.customRestrictions || [],
        settings: snap.settings || null,
        students: matchedStudents,
        teachers: [],
        peerTeachers: [],
        qrTokens: targetStudentId
          ? (snap.qrTokens || []).filter((q) => q.studentId === targetStudentId && q.active !== false)
          : [],
        scanners: [],
        attendance: targetStudentId
          ? (snap.attendance || []).filter((a) => a.studentId === targetStudentId)
          : [],
        evaluations: targetStudentId
          ? (snap.evaluations || []).filter((e) => e.studentId === targetStudentId)
          : [],
        examMarks: targetStudentId
          ? (snap.examMarks || []).filter(
              (m) => m.studentId === targetStudentId && (m.published === true || perms.has('view_exams'))
            )
          : [],
        fees: targetStudentId
          ? (snap.fees || []).filter((f) => f.studentId === targetStudentId)
          : [],
        ledger: [],
        notices: allNotices.filter((n) =>
          ['All', 'Students', 'Guardians'].includes(String(n.audience || 'All'))
        ),
        messages: allMessages.filter(
          (m) =>
            (targetStudentId && m.recipientId === targetStudentId) ||
            m.recipientId === rid ||
            m.senderUid === session.uid ||
            m.recipientUid === session.uid
        ),
        libraryBooks: visibleBooks,
      });
      return;
    }

    // 3. SCANNER DEVICE PORTAL (Zero PII unless extra permissions explicitly granted)
    if (
      actor.role === 'scanner_device' &&
      !perms.has('view_students') &&
      !perms.has('view_teachers') &&
      !perms.has('view_fees')
    ) {
      const todayStr = new Date().toISOString().slice(0, 10);
      const safeQrTokens = perms.has('qr_scan')
        ? (snap.qrTokens || []).map((q) => ({
            id: q.id,
            token: q.token,
            holderType: q.holderType || 'student',
            studentId: q.studentId,
            studentCode: q.studentCode,
            nameBn: q.nameBn,
            nameEn: q.nameEn,
            className: q.className,
            section: q.section,
            roll: q.roll,
            designationBn: q.designationBn,
            designationEn: q.designationEn,
            subject: q.subject,
            photoUrl: q.photoUrl,
            active: q.active !== false,
          }))
        : [];

      const safeTodayEvals = perms.has('qr_scan')
        ? (snap.evaluations || [])
            .filter((e) => e.date === todayStr)
            .map((e) => ({
              id: e.id,
              studentId: e.studentId,
              date: e.date,
              subject: e.subject,
              homeworkStatus: e.homeworkStatus,
              classworkStatus: e.classworkStatus,
              participation: e.participation,
              behavior: e.behavior,
            }))
        : [];

      const minimalSettings = snap.settings
        ? {
            nameBn: snap.settings.nameBn,
            nameEn: snap.settings.nameEn,
            eiin: snap.settings.eiin,
            academicYear: snap.settings.academicYear,
            lateEntryTime: snap.settings.lateEntryTime,
            earlyExitTime: snap.settings.earlyExitTime,
            duplicateScanWindowSec: snap.settings.duplicateScanWindowSec,
            whatsappEnabled: snap.settings.whatsappEnabled,
            whatsappTemplates: snap.settings.whatsappTemplates,
            rolePermissions: snap.settings.rolePermissions,
            userPermissionOverrides: snap.settings.userPermissionOverrides,
          }
        : null;

      res.json({
        resolvedPermissions: Array.from(perms),
        customPermissions: actor.liveCred?.customPermissions || [],
        customRestrictions: actor.liveCred?.customRestrictions || [],
        settings: minimalSettings,
        students: [],
        teachers: [],
        peerTeachers: [],
        qrTokens: safeQrTokens,
        scanners: perms.has('qr_scan') || perms.has('manage_scanner_devices') ? snap.scanners || [] : [],
        attendance:
          perms.has('qr_scan') || perms.has('view_attendance_log') ? snap.attendance || [] : [],
        evaluations: safeTodayEvals,
        examMarks: [],
        fees: [],
        ledger: [],
        notices: [],
        messages: [],
        libraryBooks: [],
      });
      return;
    }

    // 4. STAFF / TEACHER / ACCOUNTANT / RECEPTIONIST / CUSTOM ROLE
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
              designationBn: formatRoleLabel(actor.role, 'bn'),
              designationEn: formatRoleLabel(actor.role, 'en'),
              subject: session.subject || 'General',
              portalUserId: session.userId,
              phone: '',
              status: 'Active',
            },
          ];

    const canSeeStudentList =
      perms.has('view_students') ||
      perms.has('manage_students') ||
      perms.has('confirm_attendance') ||
      perms.has('daily_evaluation') ||
      perms.has('view_exams') ||
      perms.has('enter_marks') ||
      perms.has('view_fees') ||
      perms.has('collect_fees') ||
      perms.has('view_dashboard');
    const canSeeSensitive = perms.has('view_student_sensitive');
    const canSeePhone =
      canSeeSensitive ||
      perms.has('guardian_communication') ||
      perms.has('manage_students') ||
      perms.has('confirm_attendance');

    const scopedStudents = canSeeStudentList
      ? (snap.students || []).map((s) => ({
          ...s,
          ...(canSeeSensitive
            ? {}
            : {
                birthRegNo: '',
                dob: '',
                address: '',
                emergencyContact: '',
                previousSchool: '',
                guardianEmail: '',
              }),
          ...(canSeePhone
            ? {}
            : {
                guardianPhone: '',
                guardianWhatsapp: '',
              }),
        }))
      : [];

    const canSeeAllTeachers = perms.has('view_teachers') || perms.has('manage_teachers');
    const canSeeSalary = perms.has('manage_teachers') || perms.has('manage_cashbook');
    const teacherSource = canSeeAllTeachers ? snap.teachers || myTeacher : myTeacher;
    const scopedTeachers = teacherSource.map((t) =>
      canSeeSalary ? t : { ...t, salaryAmount: undefined, nidNumber: '' }
    );

    const directoryTeachers = (snap.teachers || [])
      .filter((t) => !['parent', 'scanner_device'].includes(String(t.roleType || 'teacher')))
      .map((t) => ({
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

    const canSeeAllQr =
      perms.has('qr_scan') ||
      perms.has('view_students') ||
      perms.has('manage_students') ||
      perms.has('view_teachers') ||
      perms.has('manage_teachers');

    const canSeeAtt =
      perms.has('view_attendance_log') ||
      perms.has('confirm_attendance') ||
      perms.has('daily_evaluation') ||
      perms.has('qr_scan') ||
      perms.has('view_dashboard');

    const canSeeEval =
      perms.has('daily_evaluation') || perms.has('view_students') || perms.has('view_dashboard');

    const canSeeExams =
      perms.has('view_exams') || perms.has('enter_marks') || perms.has('publish_marks');

    const canSeeFees =
      perms.has('view_fees') ||
      perms.has('collect_fees') ||
      perms.has('view_receipts') ||
      perms.has('view_dashboard');

    const visibleTeacherBooks = perms.has('view_library')
      ? allBooks.filter((b) => {
          if (perms.has('manage_library')) return true;
          const vis = String(b.visibility || 'All');
          return vis === 'Public' || vis === 'All' || vis === 'Teachers' || vis === 'Specific_Class';
        })
      : [];

    const isPortalHead = myTeacher.some((t) =>
      /head|principal|প্রধান/i.test(`${String(t.designationEn || '')} ${String(t.designationBn || '')}`)
    );

    res.json({
      resolvedPermissions: Array.from(perms),
      customPermissions: actor.liveCred?.customPermissions || [],
      customRestrictions: actor.liveCred?.customRestrictions || [],
      settings: snap.settings || null,
      students: scopedStudents,
      teachers: scopedTeachers,
      peerTeachers: directoryTeachers,
      qrTokens: canSeeAllQr
        ? snap.qrTokens || []
        : (snap.qrTokens || []).filter((q) => q.studentId === rid),
      scanners:
        perms.has('qr_scan') || perms.has('manage_scanner_devices') || perms.has('view_dashboard')
          ? snap.scanners || []
          : [],
      attendance: canSeeAtt ? snap.attendance || [] : [],
      evaluations: canSeeEval ? snap.evaluations || [] : [],
      examMarks: canSeeExams ? snap.examMarks || [] : [],
      fees: canSeeFees ? snap.fees || [] : [],
      ledger: perms.has('manage_cashbook') ? snap.ledger || [] : [],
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

  // Credential-authenticated user submits daily evaluation (permission-enforced)
  app.post('/api/portal/teacher-eval', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    if (!actor || actor.source !== 'portal' || !actor.session || !actor.permissions.has('daily_evaluation')) {
      res.status(403).json({ error: 'Daily Evaluation permission required.' });
      return;
    }
    const session = actor.session;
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

  // Credential-authenticated user confirms class attendance & triggers absent guardian alerts (permission-enforced)
  app.post('/api/portal/teacher-attendance', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    if (!actor || actor.source !== 'portal' || !actor.session || !actor.permissions.has('confirm_attendance')) {
      res.status(403).json({ error: 'Attendance confirmation permission required.' });
      return;
    }
    const session = actor.session;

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

  // Credential-authenticated Portal User sends message (permission-enforced)
  app.post('/api/portal/messages', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    if (
      !actor ||
      actor.source !== 'portal' ||
      !actor.session ||
      !(
        actor.permissions.has('guardian_communication') ||
        actor.permissions.has('daily_evaluation') ||
        actor.permissions.has('confirm_attendance') ||
        actor.permissions.has('manage_students') ||
        actor.permissions.has('manage_teachers')
      )
    ) {
      res.status(403).json({ error: 'Communication permission required.' });
      return;
    }
    const session = actor.session;

    const body = req.body as Record<string, unknown>;
    const subject = typeof body.subject === 'string' ? body.subject.trim().slice(0, 160) : '';
    const messageBody = typeof body.body === 'string' ? body.body.trim().slice(0, 1500) : '';
    const sendWhatsapp = Boolean(body.sendWhatsapp);

    if (!subject || !messageBody) {
      res.status(400).json({ error: 'Subject and message body are required.' });
      return;
    }

    type TargetRecipient = {
      recipientType:
        | 'teacher'
        | 'staff'
        | 'student'
        | 'all_staff'
        | 'accountant'
        | 'receptionist'
        | 'parent'
        | 'scanner_device';
      recipientId: string;
      recipientUid: string;
      recipientName: string;
      recipientPhone: string;
    };

    const VALID_RECIP_TYPES = new Set([
      'teacher',
      'staff',
      'student',
      'all_staff',
      'accountant',
      'receptionist',
      'parent',
      'scanner_device',
    ]);
    const normalizeRecipientType = (raw: unknown): TargetRecipient['recipientType'] =>
      typeof raw === 'string' && VALID_RECIP_TYPES.has(raw)
        ? (raw as TargetRecipient['recipientType'])
        : 'teacher';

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

  // Portal Mutation: Students (Admissions, Edit, QR Regen, Delete) — Permission-enforced
  app.post('/api/portal/students', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    if (!actor || actor.source !== 'portal') {
      res.status(403).json({ error: 'Portal session required.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : 'save';
    const docId = sanitizeDocId(body.docId, 'stu');
    const snap = readPortalSnapshot();
    const pending = readPortalPending();

    if (action === 'delete') {
      if (!actor.permissions.has('delete_students')) {
        res.status(403).json({ error: 'Permission denied: delete_students required.' });
        return;
      }
      const nextStudents = (snap.students || []).filter((s) => s.id !== docId);
      upsertPendingWrite(pending, 'student', docId, { _deleted: true });
      writePortalPending(pending);
      writePortalSnapshot({ ...snap, students: nextStudents });
      res.json({ ok: true, id: docId });
      return;
    }

    if (!actor.permissions.has('manage_students')) {
      res.status(403).json({ error: 'Permission denied: manage_students required.' });
      return;
    }

    if (action === 'regen_qr') {
      const tokenId = sanitizeDocId(body.token || `QR_STU_${docId}`, 'QR_STU');
      const existingStudent = (snap.students || []).find((s) => s.id === docId) || {};
      const tokenPayload: Record<string, unknown> = {
        token: tokenId,
        holderType: 'student',
        studentId: docId,
        studentCode: String(body.studentCode || existingStudent.studentCode || '').slice(0, 40),
        nameBn: String(body.nameBn || existingStudent.nameBn || 'Student').slice(0, 160),
        nameEn: String(body.nameEn || existingStudent.nameEn || 'Student').slice(0, 160),
        className: String(body.className || existingStudent.className || 'Class 6').slice(0, 40),
        section: String(body.section || existingStudent.section || 'A').slice(0, 40),
        roll: String(body.roll || existingStudent.roll || '01').slice(0, 20),
        photoUrl: String(body.photoUrl || existingStudent.photoUrl || '').slice(0, 1000),
        active: true,
        createdBy: actor.uid,
      };
      const nextTokens = (snap.qrTokens || []).map((t) =>
        t.studentId === docId && t.id !== tokenId ? { ...t, active: false } : t
      );
      const updatedTokens = upsertSnapshotItem(nextTokens, tokenId, tokenPayload);
      for (const t of nextTokens) {
        if (t.studentId === docId && t.id !== tokenId) {
          upsertPendingWrite(pending, 'qr_token', String(t.id), { active: false });
        }
      }
      upsertPendingWrite(pending, 'qr_token', tokenId, tokenPayload);
      writePortalPending(pending);
      writePortalSnapshot({ ...snap, qrTokens: updatedTokens });
      res.json({ ok: true, token: tokenId });
      return;
    }

    const stuPayload = (body.student && typeof body.student === 'object' ? body.student : {}) as Record<
      string,
      unknown
    >;
    const cleanStu: Record<string, unknown> = {
      studentCode: String(stuPayload.studentCode || '').trim().slice(0, 40),
      admissionNo: String(stuPayload.admissionNo || stuPayload.studentCode || '').trim().slice(0, 40),
      nameBn: String(stuPayload.nameBn || '').trim().slice(0, 160),
      nameEn: String(stuPayload.nameEn || '').trim().slice(0, 160),
      className: String(stuPayload.className || '').trim().slice(0, 40),
      section: String(stuPayload.section || 'A').trim().slice(0, 40),
      roll: String(stuPayload.roll || '01').trim().slice(0, 20),
      academicYear: String(stuPayload.academicYear || new Date().getFullYear()).trim().slice(0, 20),
      guardianName: String(stuPayload.guardianName || '').trim().slice(0, 160),
      guardianRelation: String(stuPayload.guardianRelation || 'Father').trim().slice(0, 60),
      guardianPhone: String(stuPayload.guardianPhone || '').trim().slice(0, 40),
      guardianWhatsapp: String(stuPayload.guardianWhatsapp || '').trim().slice(0, 40),
      guardianOptIn: Boolean(stuPayload.guardianOptIn),
      guardianEmail: String(stuPayload.guardianEmail || '').trim().slice(0, 160),
      emergencyContact: String(stuPayload.emergencyContact || '').trim().slice(0, 40),
      dob: String(stuPayload.dob || '').trim().slice(0, 20),
      gender: ['Male', 'Female', 'Other'].includes(String(stuPayload.gender || ''))
        ? stuPayload.gender
        : 'Male',
      bloodGroup: String(stuPayload.bloodGroup || '').trim().slice(0, 10),
      address: String(stuPayload.address || '').trim().slice(0, 300),
      previousSchool: String(stuPayload.previousSchool || '').trim().slice(0, 160),
      birthRegNo: String(stuPayload.birthRegNo || '').trim().slice(0, 80),
      portalUserId: String(stuPayload.portalUserId || '').trim().slice(0, 80),
      photoUrl: String(stuPayload.photoUrl || '').trim().slice(0, 1000),
      cloudinaryPublicId: String(stuPayload.cloudinaryPublicId || '').trim().slice(0, 300),
      status: ['Active', 'Leave', 'Transferred'].includes(String(stuPayload.status || ''))
        ? stuPayload.status
        : 'Active',
      createdBy: actor.uid,
    };

    if (!cleanStu.studentCode || !cleanStu.nameBn || !cleanStu.nameEn || !cleanStu.guardianName) {
      res.status(400).json({ error: 'Required student fields missing.' });
      return;
    }

    const publicPayload: Record<string, unknown> = {
      studentCode: cleanStu.studentCode,
      nameBn: cleanStu.nameBn,
      nameEn: cleanStu.nameEn,
      className: cleanStu.className,
      section: cleanStu.section,
      roll: cleanStu.roll,
      academicYear: cleanStu.academicYear,
      photoUrl: cleanStu.photoUrl,
      cloudinaryPublicId: cleanStu.cloudinaryPublicId,
      status: cleanStu.status,
      updatedBy: actor.uid,
    };

    const nextStudents = upsertSnapshotItem(snap.students || [], docId, cleanStu);
    let nextTokens = snap.qrTokens || [];
    if (typeof body.newQrToken === 'string' && body.newQrToken.trim()) {
      const tokenId = sanitizeDocId(body.newQrToken, 'QR_STU');
      const tokenPayload: Record<string, unknown> = {
        token: tokenId,
        holderType: 'student',
        studentId: docId,
        studentCode: cleanStu.studentCode,
        nameBn: cleanStu.nameBn,
        nameEn: cleanStu.nameEn,
        className: cleanStu.className,
        section: cleanStu.section,
        roll: cleanStu.roll,
        photoUrl: cleanStu.photoUrl,
        active: true,
        createdBy: actor.uid,
      };
      nextTokens = upsertSnapshotItem(nextTokens, tokenId, tokenPayload);
      upsertPendingWrite(pending, 'qr_token', tokenId, tokenPayload);
    }

    upsertPendingWrite(pending, 'student', docId, cleanStu);
    upsertPendingWrite(pending, 'student_public', docId, publicPayload);
    writePortalPending(pending);
    writePortalSnapshot({ ...snap, students: nextStudents, qrTokens: nextTokens });
    res.json({ ok: true, id: docId });
  });

  // Portal Mutation: Teachers / Staff / Devices — Permission-enforced
  app.post('/api/portal/teachers', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    if (!actor || actor.source !== 'portal' || !actor.permissions.has('manage_teachers')) {
      res.status(403).json({ error: 'Permission denied: manage_teachers required.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : 'save';
    const docId = sanitizeDocId(body.docId, 'tch');
    const snap = readPortalSnapshot();
    const pending = readPortalPending();

    if (action === 'regen_qr') {
      const tokenId = sanitizeDocId(body.token || `QR_TCH_${docId}`, 'QR_TCH');
      const existingT = (snap.teachers || []).find((t) => t.id === docId) || {};
      const holderType = String(body.holderType || existingT.roleType || 'teacher');
      const tokenPayload: Record<string, unknown> = {
        token: tokenId,
        holderType,
        studentId: docId,
        studentCode: String(body.teacherCode || existingT.teacherCode || '').slice(0, 40),
        nameBn: String(body.nameBn || existingT.nameBn || 'Staff').slice(0, 160),
        nameEn: String(body.nameEn || existingT.nameEn || 'Staff').slice(0, 160),
        className: 'Staff',
        section: holderType,
        roll: String(body.teacherCode || existingT.teacherCode || 'STF').slice(0, 20),
        designationBn: String(body.designationBn || existingT.designationBn || '').slice(0, 120),
        designationEn: String(body.designationEn || existingT.designationEn || '').slice(0, 120),
        subject: String(body.subject || existingT.subject || 'General').slice(0, 120),
        photoUrl: String(body.photoUrl || existingT.photoUrl || '').slice(0, 1000),
        active: true,
        createdBy: actor.uid,
      };
      const nextTokens = upsertSnapshotItem(snap.qrTokens || [], tokenId, tokenPayload);
      upsertPendingWrite(pending, 'qr_token', tokenId, tokenPayload);
      writePortalPending(pending);
      writePortalSnapshot({ ...snap, qrTokens: nextTokens });
      res.json({ ok: true, token: tokenId });
      return;
    }

    const tPayload = (body.teacher && typeof body.teacher === 'object' ? body.teacher : {}) as Record<
      string,
      unknown
    >;
    const roleTypeRaw = String(tPayload.roleType || 'teacher');
    const roleType = VALID_CREDENTIAL_ROLES.has(roleTypeRaw as CredentialRole) ? roleTypeRaw : 'teacher';
    const cleanTch: Record<string, unknown> = {
      teacherCode: String(tPayload.teacherCode || '').trim().slice(0, 40),
      roleType,
      nameBn: String(tPayload.nameBn || '').trim().slice(0, 160),
      nameEn: String(tPayload.nameEn || '').trim().slice(0, 160),
      designationBn: String(tPayload.designationBn || formatRoleLabel(roleType, 'bn')).trim().slice(0, 120),
      designationEn: String(tPayload.designationEn || formatRoleLabel(roleType, 'en')).trim().slice(0, 120),
      subject: String(tPayload.subject || 'General').trim().slice(0, 120),
      qualification: String(tPayload.qualification || '').trim().slice(0, 200),
      experience: String(tPayload.experience || '').trim().slice(0, 200),
      joiningDate: String(tPayload.joiningDate || '').trim().slice(0, 20),
      bloodGroup: String(tPayload.bloodGroup || '').trim().slice(0, 10),
      dob: String(tPayload.dob || '').trim().slice(0, 20),
      nidNumber: String(tPayload.nidNumber || '').trim().slice(0, 60),
      address: String(tPayload.address || '').trim().slice(0, 300),
      bioBn: String(tPayload.bioBn || '').trim().slice(0, 400),
      bioEn: String(tPayload.bioEn || '').trim().slice(0, 400),
      portalUserId: String(tPayload.portalUserId || '').trim().slice(0, 80),
      linkedStudentId: String(tPayload.linkedStudentId || '').trim().slice(0, 128),
      phone: String(tPayload.phone || '01700000000').trim().slice(0, 40),
      email: String(tPayload.email || '').trim().slice(0, 160),
      salaryAmount: Math.max(0, Number(tPayload.salaryAmount || 0)),
      assignedClasses: Array.isArray(tPayload.assignedClasses)
        ? tPayload.assignedClasses.slice(0, 10).map((c) => String(c).slice(0, 60))
        : [],
      photoUrl: String(tPayload.photoUrl || '').trim().slice(0, 1000),
      cloudinaryPublicId: String(tPayload.cloudinaryPublicId || '').trim().slice(0, 300),
      status: ['Active', 'OnLeave', 'Inactive'].includes(String(tPayload.status || ''))
        ? tPayload.status
        : 'Active',
      createdBy: actor.uid,
    };

    const publicTch: Record<string, unknown> = {
      teacherCode: cleanTch.teacherCode,
      roleType,
      nameBn: cleanTch.nameBn,
      nameEn: cleanTch.nameEn,
      designationBn: cleanTch.designationBn,
      designationEn: cleanTch.designationEn,
      subject: cleanTch.subject,
      qualification: cleanTch.qualification,
      experience: cleanTch.experience,
      joiningDate: cleanTch.joiningDate,
      bioBn: cleanTch.bioBn,
      bioEn: cleanTch.bioEn,
      assignedClasses: cleanTch.assignedClasses,
      photoUrl: cleanTch.photoUrl,
      cloudinaryPublicId: cleanTch.cloudinaryPublicId,
      status: cleanTch.status,
      updatedBy: actor.uid,
    };

    const nextTeachers = upsertSnapshotItem(snap.teachers || [], docId, cleanTch);
    let nextTokens = snap.qrTokens || [];
    if (typeof body.newQrToken === 'string' && body.newQrToken.trim()) {
      const tokenId = sanitizeDocId(body.newQrToken, 'QR_TCH');
      const tokenPayload: Record<string, unknown> = {
        token: tokenId,
        holderType: roleType,
        studentId: docId,
        studentCode: cleanTch.teacherCode,
        nameBn: cleanTch.nameBn,
        nameEn: cleanTch.nameEn,
        className: 'Staff',
        section: roleType,
        roll: cleanTch.teacherCode,
        designationBn: cleanTch.designationBn,
        designationEn: cleanTch.designationEn,
        subject: cleanTch.subject,
        photoUrl: cleanTch.photoUrl,
        active: true,
        createdBy: actor.uid,
      };
      nextTokens = upsertSnapshotItem(nextTokens, tokenId, tokenPayload);
      upsertPendingWrite(pending, 'qr_token', tokenId, tokenPayload);
    }

    upsertPendingWrite(pending, 'teacher', docId, cleanTch);
    upsertPendingWrite(pending, 'teacher_public', docId, publicTch);
    writePortalPending(pending);
    writePortalSnapshot({ ...snap, teachers: nextTeachers, qrTokens: nextTokens });
    res.json({ ok: true, id: docId });
  });

  // Portal Mutation: Exam Marks (Entry, Publish, Delete) — Permission-enforced
  app.post('/api/portal/exam-marks', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    if (!actor || actor.source !== 'portal') {
      res.status(403).json({ error: 'Portal session required.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : 'save';
    const snap = readPortalSnapshot();
    const pending = readPortalPending();
    let nextMarks = [...(snap.examMarks || [])];

    if (action === 'delete') {
      if (!actor.permissions.has('delete_marks')) {
        res.status(403).json({ error: 'Permission denied: delete_marks required.' });
        return;
      }
      const docId = sanitizeDocId(body.docId, 'mark');
      nextMarks = nextMarks.filter((m) => m.id !== docId);
      upsertPendingWrite(pending, 'exam_mark', docId, { _deleted: true });
      writePortalPending(pending);
      writePortalSnapshot({ ...snap, examMarks: nextMarks });
      res.json({ ok: true });
      return;
    }

    if (action === 'publish_bulk') {
      if (!actor.permissions.has('publish_marks')) {
        res.status(403).json({ error: 'Permission denied: publish_marks required.' });
        return;
      }
      const docIds = Array.isArray(body.docIds) ? (body.docIds as string[]) : [];
      for (const rawId of docIds.slice(0, 200)) {
        const docId = sanitizeDocId(rawId, 'mark');
        const idx = nextMarks.findIndex((m) => m.id === docId);
        if (idx >= 0) {
          nextMarks[idx] = { ...nextMarks[idx], published: true };
          upsertPendingWrite(pending, 'exam_mark', docId, { ...nextMarks[idx], published: true });
        }
      }
      writePortalPending(pending);
      writePortalSnapshot({ ...snap, examMarks: nextMarks });
      res.json({ ok: true });
      return;
    }

    if (!actor.permissions.has('enter_marks')) {
      res.status(403).json({ error: 'Permission denied: enter_marks required.' });
      return;
    }

    const docId = sanitizeDocId(body.docId, 'mark');
    const mark = (body.mark && typeof body.mark === 'object' ? body.mark : {}) as Record<string, unknown>;
    const existingMark = nextMarks.find((m) => m.id === docId);
    const wantsPublished = Boolean(mark.published);
    if ((wantsPublished || existingMark?.published === true) && !actor.permissions.has('publish_marks')) {
      res.status(403).json({ error: 'Permission denied: publish_marks required to publish or edit published marks.' });
      return;
    }

    const fullMarks = Math.min(1000, Math.max(1, Number(mark.fullMarks || 100)));
    const passMarks = Math.min(fullMarks, Math.max(0, Number(mark.passMarks || 33)));
    const marksObtained = Math.min(fullMarks, Math.max(0, Number(mark.marksObtained || 0)));

    const cleanMark: Record<string, unknown> = {
      examId: String(mark.examId || 'annual_exam').slice(0, 80),
      examNameBn: String(mark.examNameBn || '').slice(0, 160),
      examNameEn: String(mark.examNameEn || '').slice(0, 160),
      academicYear: String(mark.academicYear || new Date().getFullYear()).slice(0, 20),
      studentId: String(mark.studentId || '').slice(0, 128),
      studentCode: String(mark.studentCode || '').slice(0, 40),
      studentNameBn: String(mark.studentNameBn || '').slice(0, 160),
      studentNameEn: String(mark.studentNameEn || '').slice(0, 160),
      className: String(mark.className || '').slice(0, 40),
      section: String(mark.section || '').slice(0, 40),
      roll: String(mark.roll || '').slice(0, 20),
      subject: String(mark.subject || '').slice(0, 100),
      marksObtained,
      fullMarks,
      passMarks,
      grade: String(mark.grade || 'F').slice(0, 10),
      gpa: Math.min(5, Math.max(0, Number(mark.gpa || 0))),
      published: wantsPublished,
      recordedBy: actor.uid,
    };

    nextMarks = upsertSnapshotItem(nextMarks, docId, cleanMark);
    upsertPendingWrite(pending, 'exam_mark', docId, cleanMark);
    writePortalPending(pending);
    writePortalSnapshot({ ...snap, examMarks: nextMarks });
    res.json({ ok: true, id: docId });
  });

  // Portal Mutation: Student Fees & Payments — Permission-enforced
  app.post('/api/portal/fees', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    if (!actor || actor.source !== 'portal' || !actor.permissions.has('collect_fees')) {
      res.status(403).json({ error: 'Permission denied: collect_fees required.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const docId = sanitizeDocId(body.docId, 'fee');
    const fee = (body.fee && typeof body.fee === 'object' ? body.fee : {}) as Record<string, unknown>;

    const amountDue = Math.max(0, Number(fee.amountDue || 0));
    const discount = Math.max(0, Number(fee.discount || 0));
    const fine = Math.max(0, Number(fee.fine || 0));
    const amountPaid = Math.max(0, Number(fee.amountPaid || 0));
    const netDue = Math.max(0, amountDue - discount + fine);
    const status = amountPaid >= netDue ? 'Paid' : amountPaid > 0 ? 'Partial' : 'Unpaid';

    const cleanFee: Record<string, unknown> = {
      studentId: String(fee.studentId || '').slice(0, 128),
      studentCode: String(fee.studentCode || '').slice(0, 40),
      studentNameBn: String(fee.studentNameBn || '').slice(0, 160),
      studentNameEn: String(fee.studentNameEn || '').slice(0, 160),
      className: String(fee.className || '').slice(0, 40),
      subject: String(fee.subject || '').slice(0, 100),
      feeType: ['Admission', 'Monthly_Tuition', 'Exam', 'Session', 'Transport', 'Other'].includes(
        String(fee.feeType || '')
      )
        ? fee.feeType
        : 'Monthly_Tuition',
      monthLabel: String(fee.monthLabel || '').slice(0, 40),
      amountDue,
      discount,
      fine,
      amountPaid,
      status,
      receiptNo: String(fee.receiptNo || `RCP-${Date.now().toString().slice(-6)}`).slice(0, 60),
      paymentMethod: String(fee.paymentMethod || 'Cash').slice(0, 40),
      paidDate: String(fee.paidDate || new Date().toISOString().slice(0, 10)).slice(0, 20),
      collectedBy: actor.uid,
    };

    const snap = readPortalSnapshot();
    const pending = readPortalPending();
    const prevFee = (snap.fees || []).find((f) => f.id === docId);
    const prevPaid = Number(prevFee?.amountPaid || 0);
    const paymentDelta = Math.max(0, amountPaid - prevPaid);

    const nextFees = upsertSnapshotItem(snap.fees || [], docId, cleanFee);
    upsertPendingWrite(pending, 'fee', docId, cleanFee);

    let nextLedger = [...(snap.ledger || [])];
    if (paymentDelta > 0) {
      const ledgerId = sanitizeDocId(`led_fee_${Date.now()}`, 'led');
      const ledgerPayload: Record<string, unknown> = {
        type: 'Income',
        category: String(cleanFee.feeType || 'Fee Collection'),
        description: `${cleanFee.studentNameEn} (${cleanFee.studentCode}) - ${cleanFee.monthLabel}`,
        amount: paymentDelta,
        accountType: cleanFee.paymentMethod === 'Bank' ? 'Bank' : 'Cash',
        date: cleanFee.paidDate,
        referenceNo: cleanFee.receiptNo,
        recordedBy: actor.uid,
      };
      nextLedger = upsertSnapshotItem(nextLedger, ledgerId, ledgerPayload);
      upsertPendingWrite(pending, 'ledger', ledgerId, ledgerPayload);
    }

    writePortalPending(pending);
    writePortalSnapshot({ ...snap, fees: nextFees, ledger: nextLedger });
    res.json({ ok: true, id: docId, fee: { id: docId, ...cleanFee } });
  });

  // Portal Mutation: Finance Cashbook Ledger — Permission-enforced (manage_cashbook)
  app.post('/api/portal/ledger', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    if (!actor || actor.source !== 'portal' || !actor.permissions.has('manage_cashbook')) {
      res.status(403).json({ error: 'Permission denied: manage_cashbook required.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action : 'save';
    const docId = sanitizeDocId(body.docId, 'led');
    const snap = readPortalSnapshot();
    const pending = readPortalPending();

    if (action === 'delete') {
      const nextLedger = (snap.ledger || []).filter((l) => l.id !== docId);
      upsertPendingWrite(pending, 'ledger', docId, { _deleted: true });
      writePortalPending(pending);
      writePortalSnapshot({ ...snap, ledger: nextLedger });
      res.json({ ok: true });
      return;
    }

    const entry = (body.entry && typeof body.entry === 'object' ? body.entry : {}) as Record<
      string,
      unknown
    >;
    const cleanEntry: Record<string, unknown> = {
      type: entry.type === 'Expense' ? 'Expense' : 'Income',
      category: String(entry.category || 'General').trim().slice(0, 100),
      description: String(entry.description || '').trim().slice(0, 400),
      amount: Math.max(0, Number(entry.amount || 0)),
      accountType: entry.accountType === 'Bank' ? 'Bank' : 'Cash',
      date: String(entry.date || new Date().toISOString().slice(0, 10)).slice(0, 20),
      referenceNo: String(entry.referenceNo || '').slice(0, 60),
      recordedBy: actor.uid,
    };

    const nextLedger = upsertSnapshotItem(snap.ledger || [], docId, cleanEntry);
    upsertPendingWrite(pending, 'ledger', docId, cleanEntry);
    writePortalPending(pending);
    writePortalSnapshot({ ...snap, ledger: nextLedger });
    res.json({ ok: true, id: docId });
  });

  // Portal Mutation: QR Scan Attendance Event (Scanner Device / Permitted Staff)
  app.post('/api/portal/qr-scan', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    if (!actor || actor.source !== 'portal' || !actor.permissions.has('qr_scan')) {
      res.status(403).json({ error: 'Permission denied: qr_scan required.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const docId = sanitizeDocId(body.docId, 'att');
    const ev = (body.event && typeof body.event === 'object' ? body.event : {}) as Record<
      string,
      unknown
    >;
    const cleanEvent: Record<string, unknown> = {
      personType: String(ev.personType || 'student').slice(0, 40),
      studentId: String(ev.studentId || '').slice(0, 128),
      studentCode: String(ev.studentCode || '').slice(0, 40),
      studentNameBn: String(ev.studentNameBn || '').slice(0, 160),
      studentNameEn: String(ev.studentNameEn || '').slice(0, 160),
      className: String(ev.className || 'Staff').slice(0, 40),
      section: String(ev.section || '-').slice(0, 40),
      date: String(ev.date || new Date().toISOString().slice(0, 10)).slice(0, 20),
      timeLabel: String(ev.timeLabel || '').slice(0, 20),
      eventType: ['Entry', 'Exit', 'Manual_Present', 'Manual_Absent', 'Manual_Late'].includes(
        String(ev.eventType || '')
      )
        ? ev.eventType
        : 'Entry',
      subject: String(ev.subject || '').slice(0, 100),
      deviceId: String(ev.deviceId || actor.recordId || 'scanner_portal').slice(0, 128),
      deviceName: String(ev.deviceName || actor.displayName || 'Scanner').slice(0, 120),
      qrToken: String(ev.qrToken || '').slice(0, 128),
      operationId: String(ev.operationId || docId).slice(0, 128),
      isLate: Boolean(ev.isLate),
      isEarlyExit: Boolean(ev.isEarlyExit),
      recordedBy: actor.uid,
    };

    const snap = readPortalSnapshot();
    const pending = readPortalPending();
    const nextAttendance = upsertSnapshotItem(snap.attendance || [], docId, cleanEvent);
    upsertPendingWrite(pending, 'attendance', docId, cleanEvent);

    // Dispatch WhatsApp if guardian/staff phone is registered on student/teacher record in server snapshot
    let waStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = 'None';
    const waText = typeof body.whatsappMessage === 'string' ? body.whatsappMessage.trim().slice(0, 1000) : '';
    if (waText && cleanEvent.studentId) {
      const targetStu = (snap.students || []).find((s) => s.id === cleanEvent.studentId);
      const targetTch = (snap.teachers || []).find((t) => t.id === cleanEvent.studentId);
      const rawPhone =
        cleanEvent.personType === 'student'
          ? String(targetStu?.guardianWhatsapp || targetStu?.guardianPhone || '')
          : String(targetTch?.phone || snap.settings?.headTeacherPhone || '');
      const digits = rawPhone ? normalizeWhatsappDigits(rawPhone) : '';
      const eff = getEffectiveIntegrations();
      if (digits && eff.whatsappCloudToken && eff.whatsappPhoneNumberId) {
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
                text: { body: waText },
              }),
            }
          );
          waStatus = waResp.ok ? 'Sent' : 'Failed';
        } catch {
          waStatus = 'Failed';
        }
      } else if (digits) {
        waStatus = 'Pending';
      }
      if (waStatus !== 'None') {
        const notifId = sanitizeDocId(`notif_${docId}`, 'notif');
        upsertPendingWrite(pending, 'notification', notifId, {
          eventId: docId,
          recipientName: String(targetStu?.guardianName || cleanEvent.studentNameEn || 'Guardian').slice(0, 160),
          recipientPhone: rawPhone.slice(0, 40),
          studentId: cleanEvent.studentId,
          channel: 'WhatsApp',
          templateType: cleanEvent.eventType === 'Exit' ? 'Attendance_Exit_Evaluation' : 'Attendance_Entry',
          messageBn: waText,
          messageEn: waText,
          status: waStatus,
          createdBy: actor.uid,
        });
      }
    }

    writePortalPending(pending);
    writePortalSnapshot({ ...snap, attendance: nextAttendance });
    res.json({ ok: true, id: docId, whatsappStatus: waStatus });
  });

  // Portal Mutation: Scanner Device Status / Management — Permission-enforced
  app.post('/api/portal/scanner-device', async (req: Request, res: Response) => {
    const actor = await resolveActor(req);
    if (
      !actor ||
      actor.source !== 'portal' ||
      !(actor.permissions.has('manage_scanner_devices') || actor.permissions.has('qr_scan'))
    ) {
      res.status(403).json({ error: 'Permission denied: scanner permission required.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const docId = sanitizeDocId(body.docId, 'dev');
    const dev = (body.device && typeof body.device === 'object' ? body.device : {}) as Record<
      string,
      unknown
    >;
    const snap = readPortalSnapshot();
    const pending = readPortalPending();
    const existing = (snap.scanners || []).find((s) => s.id === docId) || {};

    const cleanDev: Record<string, unknown> = {
      deviceCode: String(dev.deviceCode || existing.deviceCode || docId).slice(0, 60),
      name: String(dev.name || existing.name || 'Scanner Terminal').slice(0, 120),
      location: String(dev.location || existing.location || 'Main Gate').slice(0, 160),
      mode: ['Entry', 'Exit', 'General'].includes(String(dev.mode || existing.mode || ''))
        ? String(dev.mode || existing.mode)
        : 'General',
      active: dev.active !== undefined ? Boolean(dev.active) : existing.active !== false,
      online: dev.online !== undefined ? Boolean(dev.online) : Boolean(existing.online),
      lastSeenAt: String(dev.lastSeenAt || new Date().toISOString()).slice(0, 40),
      createdBy: existing.createdBy || actor.uid,
    };

    const nextScanners = upsertSnapshotItem(snap.scanners || [], docId, cleanDev);
    upsertPendingWrite(pending, 'scanner_device', docId, cleanDev);
    writePortalPending(pending);
    writePortalSnapshot({ ...snap, scanners: nextScanners });
    res.json({ ok: true, id: docId, device: { id: docId, ...cleanDev } });
  });

  // Library PDF Upload (Permitted Staff/Teacher/Admin — magic-byte verified, path confined)
  app.post(
    '/api/library/upload-pdf',
    express.raw({ type: 'application/pdf', limit: '20mb' }),
    async (req: Request, res: Response) => {
      const actor = await resolveActor(req);
      if (
        !actor ||
        !(
          actor.permissions.has('manage_library') ||
          ['super_admin', 'school_admin', 'head_teacher', 'teacher'].includes(actor.role)
        )
      ) {
        res.status(403).json({ error: 'Library management authorization required to upload PDFs.' });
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
