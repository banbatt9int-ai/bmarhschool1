import { arrayUnion, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { getApp, getApps, initializeApp } from 'firebase/app';
import { getMessaging, getToken } from 'firebase/messaging';
import { auth, db } from './firebase';
import type { NotificationQueueItem, SchoolSettings, UserAccount } from '../types/school';

export function cleanMessengerPageUsername(raw?: string): string {
  if (!raw) return '';
  let val = raw.trim();
  if (!val) return '';
  val = val
    .replace(/^https?:\/\/(www\.)?(m\.me|messenger\.com\/t|facebook\.com)\//i, '')
    .replace(/^@/, '')
    .split(/[?#]/)[0]
    .replace(/\/+$/, '')
    .trim();
  return val;
}

export function buildMessengerConnectUrl(
  pageUsername: string | undefined,
  code: string | undefined,
  name: string | undefined
): string {
  const cleanPage = cleanMessengerPageUsername(pageUsername);
  if (!cleanPage) return '';
  const safeCode = (code || '').trim();
  const safeName = (name || '').trim();
  const textPayload = [safeCode, safeName].filter(Boolean).join(' ');
  const params = new URLSearchParams();
  if (safeCode) params.set('ref', safeCode);
  if (textPayload) params.set('text', textPayload);
  const qs = params.toString();
  return `https://m.me/${encodeURIComponent(cleanPage)}${qs ? `?${qs}` : ''}`;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export interface RegisterPushOptions {
  settings: SchoolSettings;
  user: UserAccount;
  portalToken?: string | null;
  studentId?: string;
  teacherId?: string;
  serverVapidPublicKey?: string;
}

export interface RegisterPushResult {
  ok: boolean;
  permission: NotificationPermission | 'unsupported';
  tokensCount: number;
  error?: string;
}

export async function registerPushForActiveUser({
  settings,
  user,
  portalToken,
  studentId,
  teacherId,
  serverVapidPublicKey,
}: RegisterPushOptions): Promise<RegisterPushResult> {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    !('serviceWorker' in navigator)
  ) {
    return { ok: false, permission: 'unsupported', tokensCount: 0, error: 'Browser push is not supported here.' };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      tokensCount: 0,
      error: permission === 'denied' ? 'Browser notification permission denied.' : 'Permission dismissed.',
    };
  }

  const collectedTokens: string[] = [];
  let registration: ServiceWorkerRegistration | null = null;
  try {
    registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
  } catch (err) {
    return {
      ok: false,
      permission,
      tokensCount: 0,
      error: err instanceof Error ? err.message : 'Service worker registration failed.',
    };
  }

  // 1. Standard Web Push subscription (works when browser is closed without needing GCP IAM/SA key)
  let vapidKeyToUse = (serverVapidPublicKey || '').trim() || (settings.pushConfig?.vapidKey || '').trim();
  if (!vapidKeyToUse) {
    try {
      const h = await fetch('/api/health');
      if (h.ok) {
        const hj = (await h.json()) as { vapidPublicKey?: string };
        if (hj.vapidPublicKey) vapidKeyToUse = hj.vapidPublicKey;
      }
    } catch {
      // Ignore
    }
  }

  if ('PushManager' in window && registration && vapidKeyToUse) {
    const candidateKeys = Array.from(
      new Set([serverVapidPublicKey?.trim(), settings.pushConfig?.vapidKey?.trim(), vapidKeyToUse].filter(Boolean))
    ) as string[];

    for (const key of candidateKeys) {
      try {
        let existingSub = await registration.pushManager.getSubscription();
        if (!existingSub) {
          existingSub = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(key) as BufferSource,
          });
        }
        if (existingSub) {
          const jsonStr = JSON.stringify(existingSub.toJSON());
          if (jsonStr && jsonStr.length <= 1000) {
            collectedTokens.push(jsonStr);
            break;
          }
        }
      } catch {
        // Try next candidate VAPID key if format didn't match
      }
    }
  }

  // 2. Optional Firebase Cloud Messaging token (if Super Admin entered complete Firebase Push Config)
  const cfg = settings.pushConfig;
  if (cfg?.apiKey && cfg?.projectId && cfg?.vapidKey && cfg?.messagingSenderId && cfg?.appId && registration) {
    try {
      const pushAppName = 'school_push_client';
      const existingApps = getApps();
      const pushApp =
        existingApps.find((a) => a.name === pushAppName) ||
        initializeApp(
          {
            apiKey: cfg.apiKey.trim(),
            projectId: cfg.projectId.trim(),
            messagingSenderId: cfg.messagingSenderId.trim(),
            appId: cfg.appId.trim(),
          },
          pushAppName
        ) ||
        getApp();
      const messaging = getMessaging(pushApp);
      const fcmToken = await getToken(messaging, {
        vapidKey: cfg.vapidKey.trim(),
        serviceWorkerRegistration: registration,
      });
      if (fcmToken && !collectedTokens.includes(fcmToken)) {
        collectedTokens.push(fcmToken);
      }
    } catch {
      // Optional FCM config may be partial; Web Push subscription handles delivery
    }
  }

  if (collectedTokens.length === 0) {
    return {
      ok: false,
      permission,
      tokensCount: 0,
      error: 'Push subscription could not be created (check VAPID configuration).',
    };
  }

  // Persist to backend API (works for both Portal Token & Firebase Auth Token)
  let bearerToken = portalToken || '';
  if (!bearerToken && auth.currentUser) {
    try {
      bearerToken = await auth.currentUser.getIdToken();
    } catch {
      bearerToken = '';
    }
  }

  if (bearerToken) {
    try {
      await fetch('/api/portal/push-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bearerToken}`,
        },
        body: JSON.stringify({
          tokens: collectedTokens,
          studentId: studentId || user.linkedStudentId || user.linkedStudentIds?.[0] || undefined,
          teacherId: teacherId || user.linkedTeacherId || undefined,
        }),
      });
    } catch {
      // Non-fatal
    }
  }

  // Also persist directly to Firestore for Firebase-authenticated sessions
  if (!portalToken && auth.currentUser) {
    try {
      await updateDoc(doc(db, 'users', auth.currentUser.uid), {
        pushTokens: arrayUnion(...collectedTokens.slice(0, 3)),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Ignore if user doc doesn't exist yet
    }
    const targetStudentId = studentId || user.linkedStudentId || user.linkedStudentIds?.[0];
    if (targetStudentId) {
      try {
        await updateDoc(doc(db, 'students', targetStudentId), {
          pushTokens: arrayUnion(...collectedTokens.slice(0, 3)),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Ignore if student rule does not match current role
      }
    }
    const targetTeacherId = teacherId || user.linkedTeacherId;
    if (targetTeacherId) {
      try {
        await updateDoc(doc(db, 'teachers', targetTeacherId), {
          pushTokens: arrayUnion(...collectedTokens.slice(0, 3)),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Ignore if teacher rule does not match current role
      }
    }
  }

  return { ok: true, permission, tokensCount: collectedTokens.length };
}

export interface MultiChannelDispatchParams {
  settings: SchoolSettings;
  portalToken?: string | null;
  targetType: 'student' | 'teacher' | 'head_teacher' | 'all_staff' | 'all_students' | 'broadcast';
  studentId?: string;
  teacherId?: string;
  recipientName?: string;
  recipientPhone?: string;
  titleBn?: string;
  messageBn: string;
  url?: string;
  skipWhatsapp?: boolean;
  audience?: 'All' | 'Teachers' | 'Students' | 'Guardians';
  targetClass?: string;
}

export type DeliveryChannelStatus = 'None' | 'Pending' | 'Sent' | 'Failed';

export function resolveQueueChannelFromFlags(flags: {
  whatsapp?: boolean;
  messenger?: boolean;
  push?: boolean;
}): NotificationQueueItem['channel'] {
  const wa = Boolean(flags.whatsapp);
  const ms = Boolean(flags.messenger);
  const pu = Boolean(flags.push);
  const count = (wa ? 1 : 0) + (ms ? 1 : 0) + (pu ? 1 : 0);
  if (count >= 3) return 'All';
  if (count === 2) return 'Both';
  if (ms) return 'Messenger';
  if (pu) return 'Push';
  return 'WhatsApp';
}

export function buildInitialQueueState(
  settings: SchoolSettings | undefined,
  options?: { allowWhatsapp?: boolean; hasPhone?: boolean }
): {
  channel: NotificationQueueItem['channel'];
  status: NotificationQueueItem['status'];
  messengerStatus: DeliveryChannelStatus;
  pushStatus: DeliveryChannelStatus;
  errorReason: string;
} {
  const waOn = Boolean(settings?.whatsappEnabled) && options?.allowWhatsapp !== false;
  const msOn = Boolean(settings?.messengerEnabled);
  const puOn = Boolean(settings?.pushEnabled);
  const hasPhone = options?.hasPhone ?? true;
  const channel = resolveQueueChannelFromFlags({
    whatsapp: waOn,
    messenger: msOn,
    push: puOn,
  });
  const waOnlyFailed = waOn && !hasPhone && !msOn && !puOn;
  return {
    channel,
    status: waOnlyFailed ? 'Failed' : 'Pending',
    messengerStatus: msOn ? 'Pending' : 'None',
    pushStatus: puOn ? 'Pending' : 'None',
    errorReason: waOn && !hasPhone ? 'Missing valid phone number' : '',
  };
}

export async function dispatchMultiChannelNotification(
  params: MultiChannelDispatchParams
): Promise<{
  whatsappSent?: boolean;
  messengerSent?: boolean;
  pushSent?: boolean;
  whatsappStatus?: DeliveryChannelStatus;
  messengerStatus?: DeliveryChannelStatus;
  pushStatus?: DeliveryChannelStatus;
  error?: string;
}> {
  const { settings, portalToken, ...rest } = params;
  const anyEnabled = Boolean(
    settings.whatsappEnabled || settings.messengerEnabled || settings.pushEnabled
  );
  if (!anyEnabled) return {};

  // For Messenger / Push (or full multi-channel when requested), send through server
  if (!settings.messengerEnabled && !settings.pushEnabled && params.skipWhatsapp) {
    return {};
  }

  let bearer = portalToken || '';
  if (!bearer && auth.currentUser) {
    try {
      bearer = await auth.currentUser.getIdToken();
    } catch {
      bearer = '';
    }
  }
  if (!bearer) return {};

  try {
    const resp = await fetch('/api/notifications/dispatch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        ...rest,
        whatsappEnabled: Boolean(settings.whatsappEnabled),
        messengerEnabled: Boolean(settings.messengerEnabled),
        pushEnabled: Boolean(settings.pushEnabled),
        headTeacherPhone: settings.headTeacherPhone || '',
        staffAlertPhones: settings.staffAlertPhones || '',
      }),
    });
    if (!resp.ok) {
      const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
      return { error: errJson.error || `HTTP ${resp.status}` };
    }
    return (await resp.json()) as {
      whatsappSent?: boolean;
      messengerSent?: boolean;
      pushSent?: boolean;
      whatsappStatus?: DeliveryChannelStatus;
      messengerStatus?: DeliveryChannelStatus;
      pushStatus?: DeliveryChannelStatus;
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Multi-channel dispatch failed' };
  }
}
