import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  initializeAuth,
  signOut,
  updateProfile,
  type Auth,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';
import defaultFirebaseConfig from '../../firebase-applet-config.json';

export interface FirebaseRuntimeConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
}

export let activeFirebaseConfig: FirebaseRuntimeConfig = defaultFirebaseConfig;
export let isCustomFirebaseConfig = false;

let app: FirebaseApp;
export let db: Firestore;
export let auth: Auth;
export const googleProvider = new GoogleAuthProvider();

function initWithConfig(cfg: FirebaseRuntimeConfig, isCustom: boolean): void {
  activeFirebaseConfig = cfg;
  isCustomFirebaseConfig = isCustom;
  app = initializeApp(cfg);
  db = cfg.firestoreDatabaseId
    ? getFirestore(app, cfg.firestoreDatabaseId)
    : getFirestore(app);
  auth = getAuth(app);
}

export async function initFirebaseRuntime(): Promise<void> {
  if (app) return;

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1500);
    const resp = await fetch('/api/firebase-config', { signal: controller.signal });
    window.clearTimeout(timer);
    if (resp.ok) {
      const data = (await resp.json()) as {
        config?: FirebaseRuntimeConfig;
        isCustom?: boolean;
      };
      if (data.config?.apiKey && data.config?.projectId && data.config?.appId) {
        initWithConfig(data.config, Boolean(data.isCustom));
        void testConnection();
        return;
      }
    }
  } catch {
    // Offline or timeout: fall back cleanly to bundled config
  }

  initWithConfig(defaultFirebaseConfig, false);
  void testConnection();
}

export function normalizePortalIdentifierToEmail(rawIdentifier: string): {
  email: string;
  userId: string;
} {
  const trimmed = rawIdentifier.trim();
  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase();
    return { email, userId: trimmed };
  }
  const cleanLocal = trimmed.toLowerCase().replace(/[^a-z0-9._-]/g, '');
  return {
    email: cleanLocal ? `${cleanLocal}@provati.school` : '',
    userId: trimmed,
  };
}

export async function createSecondaryFirebaseUser(
  rawIdentifier: string,
  password: string,
  displayName?: string
): Promise<{ uid: string; email: string; userId: string }> {
  const { email, userId } = normalizePortalIdentifierToEmail(rawIdentifier);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Please enter a valid Email or User ID (e.g. teacher@school.com or TCH-105).');
  }
  if (!password || password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  const secName = `user_creator_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  let secApp: FirebaseApp | null = null;
  let secAuth: Auth | null = null;
  try {
    secApp = initializeApp(activeFirebaseConfig, secName);
    secAuth = initializeAuth(secApp, { persistence: inMemoryPersistence });
    const cred = await createUserWithEmailAndPassword(secAuth, email, password);
    const cleanName = (displayName || userId || email.split('@')[0]).trim().slice(0, 160);
    if (cleanName) {
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
    }
    return {
      uid: cred.user.uid,
      email: cred.user.email || email,
      userId,
    };
  } finally {
    if (secAuth) {
      await signOut(secAuth).catch(() => {});
    }
    if (secApp) {
      await deleteApp(secApp).catch(() => {});
    }
  }
}

export async function testFirebaseConfigConnection(
  candidate: FirebaseRuntimeConfig
): Promise<{ ok: boolean; message: string }> {
  const probeName = `probe_${Date.now()}`;
  let tempApp: FirebaseApp | null = null;
  try {
    tempApp = initializeApp(candidate, probeName);
    const tempDb = candidate.firestoreDatabaseId
      ? getFirestore(tempApp, candidate.firestoreDatabaseId)
      : getFirestore(tempApp);
    await getDocFromServer(doc(tempDb, 'test', 'connection'));
    return { ok: true, message: `Connected to ${candidate.projectId}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('missing or insufficient')) {
      return { ok: true, message: `Connected to ${candidate.projectId} (Firestore reachable)` };
    }
    return { ok: false, message: msg };
  } finally {
    if (tempApp) {
      await deleteApp(tempApp).catch(() => {});
    }
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}
