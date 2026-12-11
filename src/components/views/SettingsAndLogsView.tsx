import React, { useEffect, useState } from 'react';
import {
  Save,
  CheckCircle2,
  RefreshCw,
  Eye,
  EyeOff,
  AlertCircle,
  Database,
  KeyRound,
  RotateCcw,
  Trash2,
  Link2,
  MessageCircle,
  ExternalLink,
  Send,
  X,
  Calendar,
  Plus,
  Shield,
  BookOpen,
  Edit3,
  UserPlus,
  Check,
  Bell,
  Copy,
  MessageSquare,
} from 'lucide-react';
import { deleteDoc, doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  activeFirebaseConfig,
  auth,
  createSecondaryFirebaseUser,
  db,
  handleFirestoreError,
  isCustomFirebaseConfig,
  normalizePortalIdentifierToEmail,
  OperationType,
  testFirebaseConfigConnection,
  type FirebaseRuntimeConfig,
} from '../../lib/firebase';
import { useT } from '../../i18n/translations';
import {
  getCategoryLabel,
  getRoleDefaultPermissions,
  getRoleEffectivePermissions,
  hasPermission,
  MANAGEABLE_ROLES,
  PERMISSION_CATALOG,
  type PermissionKey,
} from '../../lib/permissions';
import { CloudinaryImageUpload } from '../CloudinaryImageUpload';
import {
  formatWhatsappNumber,
  isValidWhatsappPhone,
  normalizeWhatsappDigits,
} from '../../lib/phone';
import {
  DEFAULT_SCHOOL_CLASSES,
  DEFAULT_WHATSAPP_TEMPLATES,
  getConfiguredSubjectsEntry,
  getSchoolClassOptions,
  STANDARD_SCHOOL_SUBJECTS,
  WHATSAPP_TEMPLATE_META,
} from '../../lib/whatsappTemplates';
import {
  cleanMessengerPageUsername,
  dispatchMultiChannelNotification,
  type DeliveryChannelStatus,
} from '../../lib/notifications';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  type AuditLog,
  type Language,
  type NotificationQueueItem,
  type QrToken,
  type SchoolSettings,
  type StudentPrivateRecord,
  type TeacherPrivateRecord,
  type UserAccount,
  type UserRole,
  type WhatsAppTemplates,
} from '../../types/school';

interface PortalCredentialSummary {
  key: string;
  userId: string;
  role: UserRole;
  recordId: string;
  displayName?: string;
  linkedStudentIds?: string[];
  updatedAt?: string;
}

interface SettingsAndLogsViewProps {
  lang: Language;
  user: UserAccount;
  settings: SchoolSettings;
  usersList: UserAccount[];
  students: StudentPrivateRecord[];
  teachers: TeacherPrivateRecord[];
  qrTokens?: QrToken[];
  notifications: NotificationQueueItem[];
  auditLogs: AuditLog[];
  serverCapabilities: {
    cloudinarySignedReady: boolean;
    whatsappReady: boolean;
    messengerReady?: boolean;
    pushReady?: boolean;
    vapidPublicKey?: string;
  };
  portalToken?: string | null;
  onPortalSyncSuccess?: () => void | Promise<void>;
  onCapabilitiesChange?: (caps: {
    cloudinarySignedReady: boolean;
    whatsappReady: boolean;
    messengerReady?: boolean;
    pushReady?: boolean;
    vapidPublicKey?: string;
  }) => void;
}

export const SettingsAndLogsView: React.FC<SettingsAndLogsViewProps> = ({
  lang,
  user,
  settings,
  usersList,
  students,
  teachers,
  qrTokens = [],
  notifications,
  auditLogs,
  serverCapabilities,
  portalToken,
  onPortalSyncSuccess,
  onCapabilitiesChange,
}) => {
  const t = useT(lang);
  const canManageSystem = hasPermission(user, settings, 'system_settings');
  const canManageSettings = canManageSystem || hasPermission(user, settings, 'settings_manage');
  const isSuperAdmin = user.role === 'super_admin' || canManageSystem;
  const isAdmin = isSuperAdmin || user.role === 'school_admin' || user.role === 'head_teacher';
  const [confirmClearWhatsapp, setConfirmClearWhatsapp] = useState(false);
  const [confirmClearAudit, setConfirmClearAudit] = useState(false);
  const [confirmDeleteUserUid, setConfirmDeleteUserUid] = useState<string | null>(null);
  const [waComposeItem, setWaComposeItem] = useState<NotificationQueueItem | null>(null);
  const [waComposePhone, setWaComposePhone] = useState('');
  const [waComposeMsg, setWaComposeMsg] = useState('');
  const [waSending, setWaSending] = useState(false);
  const [waFeedback, setWaFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [queueChannelFilter, setQueueChannelFilter] = useState<'all' | 'whatsapp' | 'messenger' | 'push'>('all');
  const [queueStatusFilter, setQueueStatusFilter] = useState<'all' | 'Sent' | 'Pending' | 'Failed'>('all');
  const [retryingQueueId, setRetryingQueueId] = useState<string | null>(null);
  const [portalCreds, setPortalCreds] = useState<PortalCredentialSummary[]>([]);
  const [portalCredsLoading, setPortalCredsLoading] = useState(false);
  const [overrideTarget, setOverrideTarget] = useState<{
    key: string;
    label: string;
    role: UserRole;
  } | null>(null);

  const [subTab, setSubTab] = useState<
    'general' | 'integrations' | 'firebase' | 'whatsapp' | 'roles' | 'audit'
  >('general');
  const [form, setForm] = useState<SchoolSettings>({
    ...settings,
    weeklyHolidays: settings.weeklyHolidays ?? [5],
    holidayDates: settings.holidayDates ?? [],
    whatsappTemplates: {
      ...DEFAULT_WHATSAPP_TEMPLATES,
      ...(settings.whatsappTemplates || {}),
    },
    whatsappTemplatesDisabled: settings.whatsappTemplatesDisabled || {},
    messengerEnabled: Boolean(settings.messengerEnabled),
    pushEnabled: Boolean(settings.pushEnabled),
    messengerPageUsername: settings.messengerPageUsername || '',
    pushConfig: {
      apiKey: settings.pushConfig?.apiKey || '',
      projectId: settings.pushConfig?.projectId || '',
      vapidKey: settings.pushConfig?.vapidKey || '',
      messagingSenderId: settings.pushConfig?.messagingSenderId || '',
      appId: settings.pushConfig?.appId || '',
    },
    classSubjects: settings.classSubjects || {},
  });
  const [newHolidayDate, setNewHolidayDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [selectedSubjectClass, setSelectedSubjectClass] = useState<string>('Class 9');
  const [newClassName, setNewClassName] = useState('');
  const [newSubjectName, setNewSubjectName] = useState('');
  const [editingSubjectIdx, setEditingSubjectIdx] = useState<number | null>(null);
  const [editingSubjectVal, setEditingSubjectVal] = useState('');

  const [fbNewIdentifier, setFbNewIdentifier] = useState('');
  const [fbNewPassword, setFbNewPassword] = useState('');
  const [fbShowPassword, setFbShowPassword] = useState(false);
  const [fbNewName, setFbNewName] = useState('');
  const [fbNewRole, setFbNewRole] = useState<UserRole>('teacher');
  const [fbNewLink, setFbNewLink] = useState('none');
  const [fbCreatingUser, setFbCreatingUser] = useState(false);
  const [fbUserFeedback, setFbUserFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [webhookCopied, setWebhookCopied] = useState(false);

  // Super Admin Server Integrations State
  const [integrationsLoading, setIntegrationsLoading] = useState(false);
  const [showCloudinarySecret, setShowCloudinarySecret] = useState(false);
  const [showWhatsappToken, setShowWhatsappToken] = useState(false);
  const [showMessengerToken, setShowMessengerToken] = useState(false);
  const [showVapidPrivate, setShowVapidPrivate] = useState(false);
  const [showFcmKey, setShowFcmKey] = useState(false);
  const [integForm, setIntegForm] = useState({
    cloudinaryCloudName: settings.cloudinaryCloudName || '',
    cloudinaryApiKey: '',
    cloudinaryApiSecret: '',
    viteCloudinaryCloudName: settings.cloudinaryCloudName || '',
    cloudinaryUploadPreset: settings.cloudinaryUploadPreset || '',
    whatsappCloudToken: '',
    whatsappPhoneNumberId: '',
    hasCloudinaryApiSecret: false,
    cloudinaryApiSecretMasked: '',
    hasWhatsappCloudToken: false,
    whatsappCloudTokenMasked: '',
    messengerPageAccessToken: '',
    hasMessengerPageAccessToken: false,
    messengerPageAccessTokenMasked: '',
    messengerVerifyToken: 'provati_messenger_verify',
    vapidPublicKey: '',
    vapidPrivateKey: '',
    hasVapidPrivateKey: false,
    vapidPrivateKeyMasked: '',
    fcmServerKey: '',
    hasFcmServerKey: false,
    fcmServerKeyMasked: '',
  });

  // Super Admin Firebase Config State
  const [fbForm, setFbForm] = useState<FirebaseRuntimeConfig>({
    ...activeFirebaseConfig,
  });
  const [fbSnippet, setFbSnippet] = useState('');
  const [fbTesting, setFbTesting] = useState(false);
  const [fbTestResult, setFbTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    setForm({
      ...settings,
      weeklyHolidays: settings.weeklyHolidays ?? [5],
      holidayDates: settings.holidayDates ?? [],
      whatsappTemplates: {
        ...DEFAULT_WHATSAPP_TEMPLATES,
        ...(settings.whatsappTemplates || {}),
      },
      whatsappTemplatesDisabled: settings.whatsappTemplatesDisabled || {},
      messengerEnabled: Boolean(settings.messengerEnabled),
      pushEnabled: Boolean(settings.pushEnabled),
      messengerPageUsername: settings.messengerPageUsername || '',
      pushConfig: {
        apiKey: settings.pushConfig?.apiKey || '',
        projectId: settings.pushConfig?.projectId || '',
        vapidKey: settings.pushConfig?.vapidKey || '',
        messagingSenderId: settings.pushConfig?.messagingSenderId || '',
        appId: settings.pushConfig?.appId || '',
      },
      classSubjects: settings.classSubjects || {},
      rolePermissions: settings.rolePermissions || {},
      userPermissionOverrides: settings.userPermissionOverrides || {},
    });
  }, [settings]);

  const getActorToken = async (): Promise<string | null> => {
    if (portalToken) return portalToken;
    return auth.currentUser?.getIdToken().catch(() => null) || null;
  };

  useEffect(() => {
    if (!canManageSystem || subTab !== 'integrations') return;
    let cancelled = false;

    const loadIntegrations = async () => {
      setIntegrationsLoading(true);
      try {
        const token = portalToken || (await auth.currentUser?.getIdToken().catch(() => null));
        if (!token) return;
        const resp = await fetch('/api/admin/integrations', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!resp.ok || cancelled) return;
        const data = (await resp.json()) as {
          cloudinaryCloudName: string;
          cloudinaryApiKey: string;
          hasCloudinaryApiSecret: boolean;
          cloudinaryApiSecretMasked: string;
          viteCloudinaryCloudName: string;
          cloudinaryUploadPreset: string;
          hasWhatsappCloudToken: boolean;
          whatsappCloudTokenMasked: string;
          whatsappPhoneNumberId: string;
          hasMessengerPageAccessToken?: boolean;
          messengerPageAccessTokenMasked?: string;
          messengerVerifyToken?: string;
          vapidPublicKey?: string;
          hasVapidPrivateKey?: boolean;
          vapidPrivateKeyMasked?: string;
          hasFcmServerKey?: boolean;
          fcmServerKeyMasked?: string;
        };
        if (cancelled) return;
        setIntegForm((prev) => ({
          ...prev,
          cloudinaryCloudName: data.cloudinaryCloudName || '',
          cloudinaryApiKey: data.cloudinaryApiKey || '',
          cloudinaryApiSecret: '',
          viteCloudinaryCloudName: data.viteCloudinaryCloudName || '',
          cloudinaryUploadPreset: data.cloudinaryUploadPreset || '',
          whatsappCloudToken: '',
          whatsappPhoneNumberId: data.whatsappPhoneNumberId || '',
          hasCloudinaryApiSecret: data.hasCloudinaryApiSecret,
          cloudinaryApiSecretMasked: data.cloudinaryApiSecretMasked,
          hasWhatsappCloudToken: data.hasWhatsappCloudToken,
          whatsappCloudTokenMasked: data.whatsappCloudTokenMasked,
          messengerPageAccessToken: '',
          hasMessengerPageAccessToken: Boolean(data.hasMessengerPageAccessToken),
          messengerPageAccessTokenMasked: data.messengerPageAccessTokenMasked || '',
          messengerVerifyToken: data.messengerVerifyToken || 'provati_messenger_verify',
          vapidPublicKey: data.vapidPublicKey || '',
          vapidPrivateKey: '',
          hasVapidPrivateKey: Boolean(data.hasVapidPrivateKey),
          vapidPrivateKeyMasked: data.vapidPrivateKeyMasked || '',
          fcmServerKey: '',
          hasFcmServerKey: Boolean(data.hasFcmServerKey),
          fcmServerKeyMasked: data.fcmServerKeyMasked || '',
        }));
      } catch {
        // ignore network error
      } finally {
        if (!cancelled) setIntegrationsLoading(false);
      }
    };

    void loadIntegrations();
    return () => {
      cancelled = true;
    };
  }, [canManageSystem, subTab, portalToken]);

  useEffect(() => {
    if (subTab !== 'roles') return;
    let cancelled = false;
    const loadPortalCreds = async () => {
      setPortalCredsLoading(true);
      try {
        const token = portalToken || (await auth.currentUser?.getIdToken().catch(() => null));
        if (!token) return;
        const resp = await fetch('/api/admin/portal-credentials', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!resp.ok || cancelled) return;
        const data = (await resp.json()) as { credentials?: PortalCredentialSummary[] };
        if (!cancelled && Array.isArray(data.credentials)) {
          setPortalCreds(data.credentials);
        }
      } catch {
        // ignore network error
      } finally {
        if (!cancelled) setPortalCredsLoading(false);
      }
    };
    void loadPortalCreds();
    return () => {
      cancelled = true;
    };
  }, [subTab, portalToken]);

  const buildSettingsPayload = (overridePermissions?: {
    rolePermissions?: Partial<Record<UserRole, string[]>>;
    userPermissionOverrides?: Record<
      string,
      { allow?: string[]; deny?: string[] }
    >;
  }): Record<string, unknown> => {
    const base: Record<string, unknown> = {
      nameBn: form.nameBn.trim(),
      nameEn: form.nameEn.trim(),
      eiin: form.eiin.trim(),
      established: (form.established || '1986').trim(),
      addressBn: (form.addressBn || '').trim(),
      addressEn: (form.addressEn || '').trim(),
      phone: (form.phone || '').trim(),
      email: (form.email || '').trim(),
      website: (form.website || '').trim(),
      logoUrl: form.logoUrl || '',
      headTeacherNameBn: (form.headTeacherNameBn || '').trim(),
      headTeacherNameEn: (form.headTeacherNameEn || '').trim(),
      headTeacherPhotoUrl: form.headTeacherPhotoUrl || '',
      missionBn: (form.missionBn || '').trim(),
      missionEn: (form.missionEn || '').trim(),
      aboutBn: (form.aboutBn || '').trim(),
      aboutEn: (form.aboutEn || '').trim(),
      academicYear: form.academicYear.trim(),
      lateEntryTime: form.lateEntryTime || '08:15',
      earlyExitTime: form.earlyExitTime || '13:30',
      duplicateScanWindowSec: Number(form.duplicateScanWindowSec) || 120,
      weeklyHolidays: Array.from(
        new Set((form.weeklyHolidays ?? [5]).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
      ).sort((a, b) => a - b),
      holidayDates: Array.from(
        new Set((form.holidayDates ?? []).map((s) => s.trim()).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s)))
      )
        .sort()
        .slice(0, 150),
      cloudinaryCloudName: (form.cloudinaryCloudName || '').trim(),
      cloudinaryUploadPreset: (form.cloudinaryUploadPreset || '').trim(),
      whatsappEnabled: Boolean(form.whatsappEnabled),
      messengerEnabled: Boolean(form.messengerEnabled),
      pushEnabled: Boolean(form.pushEnabled),
      messengerPageUsername: (form.messengerPageUsername || '').trim().slice(0, 160),
      pushConfig: {
        apiKey: (form.pushConfig?.apiKey || '').trim().slice(0, 200),
        projectId: (form.pushConfig?.projectId || '').trim().slice(0, 160),
        vapidKey: (form.pushConfig?.vapidKey || '').trim().slice(0, 240),
        messagingSenderId: (form.pushConfig?.messagingSenderId || '').trim().slice(0, 120),
        appId: (form.pushConfig?.appId || '').trim().slice(0, 200),
      },
      headTeacherPhone: (form.headTeacherPhone || '').trim().slice(0, 40),
      staffAlertPhones: (form.staffAlertPhones || '').trim().slice(0, 300),
      whatsappTemplates: {
        studentEntryBn: (form.whatsappTemplates?.studentEntryBn ?? DEFAULT_WHATSAPP_TEMPLATES.studentEntryBn).trim().slice(0, 600),
        studentExitBn: (form.whatsappTemplates?.studentExitBn ?? DEFAULT_WHATSAPP_TEMPLATES.studentExitBn).trim().slice(0, 600),
        staffScanBn: (form.whatsappTemplates?.staffScanBn ?? DEFAULT_WHATSAPP_TEMPLATES.staffScanBn).trim().slice(0, 600),
        homeworkIncompleteBn: (form.whatsappTemplates?.homeworkIncompleteBn ?? DEFAULT_WHATSAPP_TEMPLATES.homeworkIncompleteBn).trim().slice(0, 600),
        classAbsentGuardianBn: (form.whatsappTemplates?.classAbsentGuardianBn ?? DEFAULT_WHATSAPP_TEMPLATES.classAbsentGuardianBn).trim().slice(0, 600),
        classAbsentHeadBn: (form.whatsappTemplates?.classAbsentHeadBn ?? DEFAULT_WHATSAPP_TEMPLATES.classAbsentHeadBn).trim().slice(0, 600),
        noticeAlertBn: (form.whatsappTemplates?.noticeAlertBn ?? DEFAULT_WHATSAPP_TEMPLATES.noticeAlertBn).trim().slice(0, 600),
        directMessageBn: (form.whatsappTemplates?.directMessageBn ?? DEFAULT_WHATSAPP_TEMPLATES.directMessageBn).trim().slice(0, 600),
      },
      whatsappTemplatesDisabled: WHATSAPP_TEMPLATE_META.reduce<
        Partial<Record<keyof WhatsAppTemplates, boolean>>
      >((acc, meta) => {
        if (form.whatsappTemplatesDisabled?.[meta.key]) {
          acc[meta.key] = true;
        }
        return acc;
      }, {}),
      classSubjects: Object.entries(form.classSubjects || {})
        .slice(0, 50)
        .reduce<Record<string, string[]>>((acc, [clsKey, list]) => {
          const cleanCls = clsKey.trim().slice(0, 40);
          if (!cleanCls || !Array.isArray(list)) return acc;
          const cleanSubjects = Array.from(
            new Set(list.map((s) => String(s || '').trim().slice(0, 100)).filter(Boolean))
          ).slice(0, 60);
          acc[cleanCls] = cleanSubjects;
          return acc;
        }, {}),
    };
    if (canManageSystem) {
      base.rolePermissions = overridePermissions?.rolePermissions ?? form.rolePermissions ?? {};
      base.userPermissionOverrides =
        overridePermissions?.userPermissionOverrides ?? form.userPermissionOverrides ?? {};
    } else {
      if (settings.rolePermissions) base.rolePermissions = settings.rolePermissions;
      if (settings.userPermissionOverrides) {
        base.userPermissionOverrides = settings.userPermissionOverrides;
      }
    }
    return base;
  };

  const persistPermissionsMatrix = async (
    nextRolePermissions: Partial<Record<UserRole, string[]>>,
    nextUserOverrides: Record<string, { allow?: string[]; deny?: string[] }>,
    successMsg?: string
  ) => {
    if (!canManageSystem) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const payload = buildSettingsPayload({
        rolePermissions: nextRolePermissions,
        userPermissionOverrides: nextUserOverrides,
      });

      if (portalToken) {
        const resp = await fetch('/api/portal/settings', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({
            payload: {
              ...payload,
              updatedBy: user.uid,
              updatedAt: new Date().toISOString(),
            },
          }),
        });
        const rJson = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!resp.ok || !rJson.ok) {
          throw new Error(rJson.error || 'Failed to update permissions.');
        }
        await onPortalSyncSuccess?.();
      } else {
        const batch = writeBatch(db);
        const now = serverTimestamp();
        batch.set(doc(db, 'school_settings', 'main'), {
          ...payload,
          updatedBy: user.uid,
          updatedAt: now,
        });
        batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
          action: 'UPDATE_PERMISSIONS',
          module: 'school_settings',
          targetId: 'main',
          summary: 'Updated role or user-level permission matrix',
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.role,
          createdAt: now,
        });
        await batch.commit();
      }
      setStatusMessage({
        ok: true,
        text:
          successMsg ||
          (lang === 'bn'
            ? 'অনুমতি (Permissions) সফলভাবে সংরক্ষিত হয়েছে।'
            : 'Permissions saved successfully.'),
      });
    } catch (err) {
      if (portalToken) {
        setStatusMessage({
          ok: false,
          text: err instanceof Error ? err.message : 'Failed to save permissions.',
        });
      } else {
        handleFirestoreError(err, OperationType.WRITE, 'school_settings/main');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMessage(null);
    try {
      const payload = buildSettingsPayload();
      if (portalToken) {
        const resp = await fetch('/api/portal/settings', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({
            payload: {
              ...payload,
              updatedBy: user.uid,
              updatedAt: new Date().toISOString(),
            },
          }),
        });
        const rJson = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!resp.ok || !rJson.ok) {
          throw new Error(rJson.error || 'Failed to save school settings.');
        }
        await onPortalSyncSuccess?.();
        setStatusMessage({
          ok: true,
          text: lang === 'bn' ? 'স্কুল সেটিংস সংরক্ষিত হয়েছে।' : 'School settings saved.',
        });
        return;
      }

      const batch = writeBatch(db);
      const now = serverTimestamp();
      batch.set(doc(db, 'school_settings', 'main'), {
        ...payload,
        updatedBy: user.uid,
        updatedAt: now,
      });
      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'UPDATE_SCHOOL_SETTINGS',
        module: 'school_settings',
        targetId: 'main',
        summary: 'Updated school profile and academic settings',
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });
      await batch.commit();
      setStatusMessage({
        ok: true,
        text: lang === 'bn' ? 'স্কুল সেটিংস সংরক্ষিত হয়েছে।' : 'School settings saved.',
      });
    } catch (err) {
      if (portalToken) {
        setStatusMessage({
          ok: false,
          text: err instanceof Error ? err.message : 'Failed to save school settings.',
        });
      } else {
        handleFirestoreError(err, OperationType.WRITE, 'school_settings/main');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSaveIntegrations = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageSystem) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const idToken = await getActorToken();
      if (!idToken) throw new Error('Authentication token unavailable.');

      const resp = await fetch('/api/admin/integrations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          cloudinaryCloudName: integForm.cloudinaryCloudName,
          cloudinaryApiKey: integForm.cloudinaryApiKey,
          cloudinaryApiSecret: integForm.cloudinaryApiSecret,
          viteCloudinaryCloudName: integForm.viteCloudinaryCloudName,
          cloudinaryUploadPreset: integForm.cloudinaryUploadPreset,
          whatsappCloudToken: integForm.whatsappCloudToken,
          whatsappPhoneNumberId: integForm.whatsappPhoneNumberId,
          messengerPageAccessToken: integForm.messengerPageAccessToken,
          messengerVerifyToken: integForm.messengerVerifyToken,
          vapidPublicKey: integForm.vapidPublicKey,
          vapidPrivateKey: integForm.vapidPrivateKey,
          fcmServerKey: integForm.fcmServerKey,
        }),
      });

      const result = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        cloudinarySignedReady?: boolean;
        whatsappReady?: boolean;
        messengerReady?: boolean;
        pushReady?: boolean;
        vapidPublicKey?: string;
        hasCloudinaryApiSecret?: boolean;
        cloudinaryApiSecretMasked?: string;
        hasWhatsappCloudToken?: boolean;
        whatsappCloudTokenMasked?: string;
        hasMessengerPageAccessToken?: boolean;
        messengerPageAccessTokenMasked?: string;
        messengerVerifyToken?: string;
        hasVapidPrivateKey?: boolean;
        vapidPrivateKeyMasked?: string;
        hasFcmServerKey?: boolean;
        fcmServerKeyMasked?: string;
      };

      if (!resp.ok || !result.ok) {
        throw new Error(result.error || 'Failed to save integration credentials.');
      }

      // Sync non-secret public Cloudinary settings & immutable audit log
      const publicCloudName =
        integForm.viteCloudinaryCloudName.trim() || integForm.cloudinaryCloudName.trim();
      const baseSettings = buildSettingsPayload();
      baseSettings.cloudinaryCloudName = publicCloudName;
      baseSettings.cloudinaryUploadPreset = integForm.cloudinaryUploadPreset.trim();

      if (portalToken) {
        await fetch('/api/portal/settings', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({
            payload: {
              ...baseSettings,
              updatedBy: user.uid,
              updatedAt: new Date().toISOString(),
            },
          }),
        });
        await onPortalSyncSuccess?.();
      } else {
        const batch = writeBatch(db);
        const now = serverTimestamp();
        batch.set(doc(db, 'school_settings', 'main'), {
          ...baseSettings,
          updatedBy: user.uid,
          updatedAt: now,
        });
        batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
          action: 'UPDATE_INTEGRATION_SECRETS',
          module: 'integrations',
          targetId: 'cloudinary_whatsapp_messenger_push',
          summary: `Updated Cloudinary (${publicCloudName || 'unset'}), WhatsApp, Messenger and Push configuration`,
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.role,
          createdAt: now,
        });
        await batch.commit();
      }

      setIntegForm((prev) => ({
        ...prev,
        cloudinaryApiSecret: '',
        whatsappCloudToken: '',
        messengerPageAccessToken: '',
        vapidPrivateKey: '',
        fcmServerKey: '',
        hasCloudinaryApiSecret: Boolean(result.hasCloudinaryApiSecret),
        cloudinaryApiSecretMasked: result.cloudinaryApiSecretMasked || '',
        hasWhatsappCloudToken: Boolean(result.hasWhatsappCloudToken),
        whatsappCloudTokenMasked: result.whatsappCloudTokenMasked || '',
        hasMessengerPageAccessToken: Boolean(result.hasMessengerPageAccessToken),
        messengerPageAccessTokenMasked: result.messengerPageAccessTokenMasked || '',
        messengerVerifyToken: result.messengerVerifyToken || prev.messengerVerifyToken,
        vapidPublicKey: result.vapidPublicKey || prev.vapidPublicKey,
        hasVapidPrivateKey: Boolean(result.hasVapidPrivateKey),
        vapidPrivateKeyMasked: result.vapidPrivateKeyMasked || '',
        hasFcmServerKey: Boolean(result.hasFcmServerKey),
        fcmServerKeyMasked: result.fcmServerKeyMasked || '',
      }));

      onCapabilitiesChange?.({
        cloudinarySignedReady: Boolean(result.cloudinarySignedReady),
        whatsappReady: Boolean(result.whatsappReady),
        messengerReady: Boolean(result.messengerReady),
        pushReady: Boolean(result.pushReady),
        vapidPublicKey: result.vapidPublicKey,
      });

      setStatusMessage({
        ok: true,
        text:
          lang === 'bn'
            ? 'Cloudinary, WhatsApp, Messenger ও Push কনফিগারেশন নিরাপদভাবে সার্ভারে সংরক্ষিত হয়েছে।'
            : 'Cloudinary, WhatsApp, Messenger & Push credentials securely saved on server.',
      });
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to save integrations.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleParseSnippet = () => {
    const extract = (key: string): string => {
      const regex = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`);
      return fbSnippet.match(regex)?.[1]?.trim() || '';
    };
    const apiKey = extract('apiKey');
    const authDomain = extract('authDomain');
    const projectId = extract('projectId');
    const storageBucket = extract('storageBucket');
    const messagingSenderId = extract('messagingSenderId');
    const appId = extract('appId');
    const measurementId = extract('measurementId');
    const firestoreDatabaseId = extract('firestoreDatabaseId') || '(default)';

    if (!apiKey || !projectId || !appId) {
      setFbTestResult({
        ok: false,
        message:
          lang === 'bn'
            ? 'সঠিক Firebase config JSON বা JS object পেস্ট করুন।'
            : 'Could not detect apiKey, projectId, and appId in the pasted snippet.',
      });
      return;
    }

    setFbForm({
      apiKey,
      authDomain: authDomain || `${projectId}.firebaseapp.com`,
      projectId,
      storageBucket,
      messagingSenderId,
      appId,
      measurementId,
      firestoreDatabaseId,
    });
    setFbTestResult({
      ok: true,
      message:
        lang === 'bn'
          ? 'Firebase কনফিগারেশন ফিল্ডগুলো স্বয়ংক্রিয়ভাবে পূরণ হয়েছে।'
          : 'Parsed Firebase fields successfully. Run Test Connection before saving.',
    });
  };

  const handleTestFirebase = async () => {
    setFbTesting(true);
    setFbTestResult(null);
    const res = await testFirebaseConfigConnection(fbForm);
    setFbTestResult(res);
    setFbTesting(false);
  };

  const handleSaveFirebase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageSystem) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const idToken = await getActorToken();
      if (!idToken) throw new Error('Authentication token unavailable.');

      if (!portalToken) {
        // Write audit log in current project before switching
        const batch = writeBatch(db);
        batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
          action: 'SWITCH_FIREBASE_CONFIG',
          module: 'firebase_config',
          targetId: fbForm.projectId,
          summary: `Switched active Firebase project to ${fbForm.projectId} (DB: ${fbForm.firestoreDatabaseId || '(default)'})`,
          actorUid: user.uid,
          actorEmail: user.email,
          actorRole: user.role,
          createdAt: serverTimestamp(),
        });
        await batch.commit().catch(() => {});
      }

      const resp = await fetch('/api/admin/firebase-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(fbForm),
      });
      const result = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !result.ok) {
        throw new Error(result.error || 'Failed to save Firebase configuration.');
      }

      window.location.reload();
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update Firebase config.',
      });
      setSaving(false);
    }
  };

  const handleResetFirebase = async () => {
    if (!canManageSystem) return;
    setSaving(true);
    try {
      const idToken = await getActorToken();
      if (!idToken) throw new Error('Authentication token unavailable.');
      const resp = await fetch('/api/admin/firebase-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ reset: true }),
      });
      if (!resp.ok) throw new Error('Reset failed.');
      window.location.reload();
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to reset Firebase config.',
      });
      setSaving(false);
    }
  };

  const handleRoleUpdate = async (targetUser: UserAccount, newRole: UserRole) => {
    if (targetUser.email === BOOTSTRAP_ADMIN_EMAIL && newRole !== 'super_admin') {
      setStatusMessage({
        ok: false,
        text:
          lang === 'bn'
            ? 'মূল Super Admin অ্যাকাউন্টের ভূমিকা পরিবর্তন করা যাবে না।'
            : 'Bootstrap Super Admin role cannot be downgraded.',
      });
      return;
    }
    if (newRole === 'super_admin' && !isSuperAdmin) {
      setStatusMessage({
        ok: false,
        text:
          lang === 'bn'
            ? 'শুধুমাত্র Super Admin নতুন Super Admin নিয়োগ করতে পারেন।'
            : 'Only Super Admin can assign the super_admin role.',
      });
      return;
    }
    try {
      const batch = writeBatch(db);
      const now = serverTimestamp();
      batch.update(doc(db, 'users', targetUser.uid), {
        role: newRole,
        updatedAt: now,
      });

      const willBeAdmin = newRole === 'super_admin' || newRole === 'school_admin';
      const adminRef = doc(db, 'admins', targetUser.uid);
      const adminSnap = await getDoc(adminRef).catch(() => null);
      if (willBeAdmin && (!adminSnap || !adminSnap.exists())) {
        batch.set(adminRef, {
          uid: targetUser.uid,
          email: targetUser.email,
          createdAt: now,
        });
      } else if (!willBeAdmin && isSuperAdmin && adminSnap?.exists()) {
        batch.delete(adminRef);
      }

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'UPDATE_USER_ROLE',
        module: 'users',
        targetId: targetUser.uid,
        summary: `Changed role of ${targetUser.email} to ${newRole}`,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });
      await batch.commit();
      setStatusMessage({
        ok: true,
        text:
          lang === 'bn'
            ? `${targetUser.displayName}-এর রোল আপডেট হয়েছে।`
            : `Updated role for ${targetUser.displayName}.`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${targetUser.uid}`);
    }
  };

  const handleLinkProfile = async (targetUser: UserAccount, selection: string) => {
    try {
      const batch = writeBatch(db);
      const now = serverTimestamp();

      // Clear previous student link if any
      if (targetUser.linkedStudentId) {
        const prevStu = students.find((s) => s.id === targetUser.linkedStudentId);
        if (prevStu) {
          const patch: Record<string, unknown> = { updatedAt: now };
          if (prevStu.ownerUid === targetUser.uid) patch.ownerUid = '';
          if (prevStu.parentUid === targetUser.uid) patch.parentUid = '';
          batch.update(doc(db, 'students', prevStu.id), patch);
        }
      }

      // Clear previous teacher/staff link if any
      if (targetUser.linkedTeacherId) {
        const prevTch = teachers.find((tch) => tch.id === targetUser.linkedTeacherId);
        if (prevTch && prevTch.ownerUid === targetUser.uid) {
          batch.update(doc(db, 'teachers', prevTch.id), { ownerUid: '', updatedAt: now });
        }
      }

      let nextStudentId = '';
      let nextTeacherId = '';
      let targetLabel = 'Unlinked';

      if (selection.startsWith('stu:')) {
        nextStudentId = selection.slice(4);
        const stu = students.find((s) => s.id === nextStudentId);
        if (stu) {
          targetLabel = `Student ${stu.nameEn} (${stu.studentCode})`;
          if (targetUser.role === 'parent') {
            batch.update(doc(db, 'students', stu.id), {
              parentUid: targetUser.uid,
              updatedAt: now,
            });
          } else {
            batch.update(doc(db, 'students', stu.id), {
              ownerUid: targetUser.uid,
              updatedAt: now,
            });
            qrTokens
              .filter((q) => q.studentId === stu.id && q.active)
              .forEach((q) => {
                batch.update(doc(db, 'qr_tokens', q.id), {
                  ownerUid: targetUser.uid,
                  updatedAt: now,
                });
              });
          }
        }
      } else if (selection.startsWith('tch:')) {
        nextTeacherId = selection.slice(4);
        const tch = teachers.find((item) => item.id === nextTeacherId);
        if (tch) {
          targetLabel = `${tch.roleType === 'staff' ? 'Staff' : 'Teacher'} ${tch.nameEn} (${tch.teacherCode})`;
          batch.update(doc(db, 'teachers', tch.id), {
            ownerUid: targetUser.uid,
            updatedAt: now,
          });
          qrTokens
            .filter((q) => q.studentId === tch.id && q.active)
            .forEach((q) => {
              batch.update(doc(db, 'qr_tokens', q.id), {
                ownerUid: targetUser.uid,
                updatedAt: now,
              });
            });
        }
      }

      batch.update(doc(db, 'users', targetUser.uid), {
        linkedStudentId: nextStudentId,
        linkedTeacherId: nextTeacherId,
        updatedAt: now,
      });

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'LINK_USER_PROFILE',
        module: 'users',
        targetId: targetUser.uid,
        summary: `Connected ${targetUser.email} to ${targetLabel}`,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();
      setStatusMessage({
        ok: true,
        text:
          lang === 'bn'
            ? `${targetUser.displayName}-এর প্রোফাইল কানেকশন সংরক্ষিত হয়েছে।`
            : `Updated profile link for ${targetUser.displayName}.`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${targetUser.uid}`);
    }
  };

  const handleDeleteUser = async (targetUser: UserAccount) => {
    if (!isAdmin) return;
    if (targetUser.email === BOOTSTRAP_ADMIN_EMAIL || targetUser.uid === user.uid) return;
    if (targetUser.role === 'super_admin' && !isSuperAdmin) return;

    setSaving(true);
    try {
      const batch = writeBatch(db);
      const now = serverTimestamp();

      students.forEach((stu) => {
        if (
          stu.id === targetUser.linkedStudentId ||
          stu.ownerUid === targetUser.uid ||
          stu.parentUid === targetUser.uid
        ) {
          const patch: Record<string, unknown> = { updatedAt: now };
          if (stu.ownerUid === targetUser.uid) patch.ownerUid = '';
          if (stu.parentUid === targetUser.uid) patch.parentUid = '';
          batch.update(doc(db, 'students', stu.id), patch);
        }
      });

      teachers.forEach((tch) => {
        if (tch.id === targetUser.linkedTeacherId || tch.ownerUid === targetUser.uid) {
          batch.update(doc(db, 'teachers', tch.id), { ownerUid: '', updatedAt: now });
        }
      });

      if (isSuperAdmin) {
        const adminSnap = await getDoc(doc(db, 'admins', targetUser.uid)).catch(() => null);
        if (adminSnap?.exists()) {
          batch.delete(doc(db, 'admins', targetUser.uid));
        }
      }

      batch.delete(doc(db, 'users', targetUser.uid));

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'DELETE_USER',
        module: 'users',
        targetId: targetUser.uid,
        summary: `Deleted user ${targetUser.email} (${targetUser.role})`.slice(0, 500),
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();
      setConfirmDeleteUserUid(null);
      setStatusMessage({
        ok: true,
        text:
          lang === 'bn'
            ? `${targetUser.displayName} (${targetUser.email}) ব্যবহারকারী মুছে ফেলা হয়েছে।`
            : `Deleted user ${targetUser.displayName} (${targetUser.email}).`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${targetUser.uid}`);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateFirebaseUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || portalToken || !auth.currentUser) return;

    const cleanId = fbNewIdentifier.trim();
    const cleanName = fbNewName.trim().slice(0, 160);
    if (!cleanId || fbNewPassword.length < 6) {
      setFbUserFeedback({
        ok: false,
        text:
          lang === 'bn'
            ? 'সঠিক User ID/Email এবং কমপক্ষে ৬ অক্ষরের পাসওয়ার্ড দিন।'
            : 'Enter a valid User ID/Email and a password of at least 6 characters.',
      });
      return;
    }

    if (fbNewRole === 'super_admin' && !isSuperAdmin) {
      setFbUserFeedback({
        ok: false,
        text:
          lang === 'bn'
            ? 'শুধুমাত্র Super Admin নতুন Super Admin তৈরি করতে পারেন।'
            : 'Only Super Admin can create a super_admin user.',
      });
      return;
    }

    setFbCreatingUser(true);
    setFbUserFeedback(null);
    try {
      const displayName = cleanName || cleanId.split('@')[0] || 'School User';
      const created = await createSecondaryFirebaseUser(cleanId, fbNewPassword, displayName);

      const batch = writeBatch(db);
      const now = serverTimestamp();

      let linkedStudentId = '';
      let linkedTeacherId = '';
      if (fbNewLink.startsWith('stu:')) {
        linkedStudentId = fbNewLink.slice(4);
        const stu = students.find((s) => s.id === linkedStudentId);
        if (stu) {
          if (fbNewRole === 'parent') {
            batch.update(doc(db, 'students', stu.id), { parentUid: created.uid, updatedAt: now });
          } else {
            batch.update(doc(db, 'students', stu.id), { ownerUid: created.uid, updatedAt: now });
            qrTokens
              .filter((q) => q.studentId === stu.id && q.active)
              .forEach((q) => {
                batch.update(doc(db, 'qr_tokens', q.id), { ownerUid: created.uid, updatedAt: now });
              });
          }
        }
      } else if (fbNewLink.startsWith('tch:')) {
        linkedTeacherId = fbNewLink.slice(4);
        const tch = teachers.find((item) => item.id === linkedTeacherId);
        if (tch) {
          batch.update(doc(db, 'teachers', tch.id), { ownerUid: created.uid, updatedAt: now });
          qrTokens
            .filter((q) => q.studentId === tch.id && q.active)
            .forEach((q) => {
              batch.update(doc(db, 'qr_tokens', q.id), { ownerUid: created.uid, updatedAt: now });
            });
        }
      }

      batch.set(doc(db, 'users', created.uid), {
        uid: created.uid,
        userId: (created.userId || cleanId).slice(0, 80),
        displayName,
        email: created.email.slice(0, 200),
        role: fbNewRole,
        linkedStudentId,
        linkedTeacherId,
        createdAt: now,
        updatedAt: now,
      });

      if (fbNewRole === 'school_admin' || fbNewRole === 'super_admin') {
        batch.set(doc(db, 'admins', created.uid), {
          uid: created.uid,
          email: created.email.slice(0, 200),
          createdAt: now,
        });
      }

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'CREATE_FIREBASE_USER',
        module: 'users',
        targetId: created.uid,
        summary: `Created Firebase user ${created.email} (${fbNewRole})`.slice(0, 500),
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();
      setFbNewIdentifier('');
      setFbNewPassword('');
      setFbNewName('');
      setFbNewRole('teacher');
      setFbNewLink('none');
      setFbShowPassword(false);
      setFbUserFeedback({
        ok: true,
        text:
          lang === 'bn'
            ? `নতুন Firebase ব্যবহারকারী "${displayName}" (${created.email}) সফলভাবে যোগ হয়েছে।`
            : `Firebase user "${displayName}" (${created.email}) created successfully.`,
      });
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      let msg = err instanceof Error ? err.message : 'Failed to create Firebase user.';
      if (code === 'auth/email-already-in-use') {
        msg =
          lang === 'bn'
            ? 'এই User ID বা Email দিয়ে ইতিমধ্যে Firebase User তৈরি করা আছে।'
            : 'A Firebase user with this Email/User ID already exists.';
      } else if (code === 'auth/weak-password') {
        msg =
          lang === 'bn'
            ? 'পাসওয়ার্ড দুর্বল; কমপক্ষে ৬ অক্ষরের পাসওয়ার্ড দিন।'
            : 'Password is too weak (minimum 6 characters required).';
      } else if (code === 'auth/invalid-email') {
        msg =
          lang === 'bn'
            ? 'User ID বা Email ফরম্যাট সঠিক নয়।'
            : 'Invalid Email/User ID format.';
      } else if (code === 'auth/operation-not-allowed') {
        msg =
          lang === 'bn'
            ? 'Firebase Console-এ Email/Password Sign-in চালু নেই।'
            : 'Email/Password sign-in is not enabled in Firebase Authentication.';
      }
      setFbUserFeedback({ ok: false, text: msg });
    } finally {
      setFbCreatingUser(false);
    }
  };

  const getQueueChannels = (n: NotificationQueueItem) => {
    const msActive =
      n.channel === 'Messenger' ||
      Boolean(n.messengerStatus && n.messengerStatus !== 'None') ||
      (n.channel === 'All' && !n.messengerStatus);
    const puActive =
      n.channel === 'Push' ||
      Boolean(n.pushStatus && n.pushStatus !== 'None') ||
      (n.channel === 'All' && !n.pushStatus);
    const waActive =
      n.channel === 'WhatsApp' ||
      n.channel === 'All' ||
      (n.channel === 'Both' &&
        !(n.messengerStatus && n.messengerStatus !== 'None' && n.pushStatus && n.pushStatus !== 'None'));
    return { waActive, msActive, puActive };
  };

  const getQueueTimestampMs = (val: unknown): number => {
    if (!val) return 0;
    if (typeof val === 'string') return new Date(val).getTime() || 0;
    if (typeof val === 'object' && val !== null) {
      if ('toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
        return (val as { toMillis: () => number }).toMillis();
      }
      if ('seconds' in val) {
        return Number((val as { seconds: number }).seconds) * 1000;
      }
    }
    return 0;
  };

  const handleDeleteNotification = async (item: NotificationQueueItem) => {
    if (!isAdmin) return;
    if (portalToken) {
      try {
        const resp = await fetch('/api/portal/notifications', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({ action: 'delete', docId: item.id }),
        });
        if (resp.ok) {
          await onPortalSyncSuccess?.();
        }
      } catch {
        // Ignore transient error
      }
      return;
    }
    try {
      await deleteDoc(doc(db, 'notification_queue', item.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `notification_queue/${item.id}`);
    }
  };

  const handleClearAllNotifications = async () => {
    if (!isAdmin || notifications.length === 0) return;
    setSaving(true);
    try {
      if (portalToken) {
        const resp = await fetch('/api/portal/notifications', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({ action: 'clear' }),
        });
        if (!resp.ok) throw new Error('Failed to clear queue');
        await onPortalSyncSuccess?.();
      } else {
        for (let i = 0; i < notifications.length; i += 400) {
          const batch = writeBatch(db);
          notifications.slice(i, i + 400).forEach((n) => {
            batch.delete(doc(db, 'notification_queue', n.id));
          });
          await batch.commit();
        }
      }
      setConfirmClearWhatsapp(false);
      setStatusMessage({
        ok: true,
        text: lang === 'bn' ? 'MASSEGE QUEUE খালি করা হয়েছে।' : 'MASSEGE QUEUE cleared.',
      });
    } catch (err) {
      if (portalToken) {
        setStatusMessage({
          ok: false,
          text: err instanceof Error ? err.message : 'Failed to clear MASSEGE QUEUE.',
        });
      } else {
        handleFirestoreError(err, OperationType.DELETE, 'notification_queue');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAuditLog = async (logItem: AuditLog) => {
    if (!isSuperAdmin) return;
    try {
      await deleteDoc(doc(db, 'audit_logs', logItem.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `audit_logs/${logItem.id}`);
    }
  };

  const handleClearAllAuditLogs = async () => {
    if (!isSuperAdmin || auditLogs.length === 0) return;
    setSaving(true);
    try {
      for (let i = 0; i < auditLogs.length; i += 400) {
        const batch = writeBatch(db);
        auditLogs.slice(i, i + 400).forEach((l) => {
          batch.delete(doc(db, 'audit_logs', l.id));
        });
        await batch.commit();
      }
      setConfirmClearAudit(false);
      setStatusMessage({
        ok: true,
        text: lang === 'bn' ? 'সকল অডিট লগ মুছে ফেলা হয়েছে।' : 'All audit logs deleted.',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'audit_logs');
    } finally {
      setSaving(false);
    }
  };

  const openWaCompose = (item: NotificationQueueItem) => {
    setWaComposeItem(item);
    setWaComposePhone(formatWhatsappNumber(item.recipientPhone) || item.recipientPhone || '');
    setWaComposeMsg(lang === 'bn' ? item.messageBn : item.messageEn);
    setWaFeedback(null);
  };

  const handleSendWaModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!waComposeItem) return;
    if (!isValidWhatsappPhone(waComposePhone)) {
      setWaFeedback({
        ok: false,
        text:
          lang === 'bn'
            ? 'সঠিক পূর্ণাঙ্গ মোবাইল নম্বর দিন (যেমন: +88017XXXXXXXX বা 017XXXXXXXX)।'
            : 'Please enter a valid full phone number (e.g. +88017XXXXXXXX or 017XXXXXXXX).',
      });
      return;
    }

    const formattedPhone = formatWhatsappNumber(waComposePhone);
    const cleanMsg = waComposeMsg.trim().slice(0, 1000);
    if (!cleanMsg) return;

    setWaSending(true);
    setWaFeedback(null);
    try {
      const idToken = portalToken || (await auth.currentUser?.getIdToken().catch(() => null));
      let nextStatus: NotificationQueueItem['status'] = 'Pending';
      let errorReason = '';

      if (idToken) {
        const resp = await fetch('/api/whatsapp/dispatch', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            to: formattedPhone,
            message: cleanMsg,
          }),
        });
        const result = (await resp.json().catch(() => ({}))) as {
          status?: NotificationQueueItem['status'];
          errorReason?: string;
        };
        nextStatus = result.status || 'Pending';
        errorReason = result.errorReason || '';
      }

      if (portalToken) {
        await fetch('/api/portal/notifications', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({
            action: 'update',
            docId: waComposeItem.id,
            recipientPhone: formattedPhone.slice(0, 40),
            status: nextStatus,
            errorReason: errorReason.slice(0, 300),
            ...(lang === 'bn' ? { messageBn: cleanMsg } : { messageEn: cleanMsg }),
          }),
        });
        await onPortalSyncSuccess?.();
      } else if (auth.currentUser) {
        const batch = writeBatch(db);
        const patch: Record<string, unknown> = {
          recipientPhone: formattedPhone.slice(0, 40),
          status: nextStatus,
          errorReason: errorReason.slice(0, 300),
          updatedAt: serverTimestamp(),
        };
        if (lang === 'bn') {
          patch.messageBn = cleanMsg;
        } else {
          patch.messageEn = cleanMsg;
        }
        batch.update(doc(db, 'notification_queue', waComposeItem.id), patch);
        await batch.commit();
      }

      setWaFeedback({
        ok: nextStatus === 'Sent',
        text:
          nextStatus === 'Sent'
            ? lang === 'bn'
              ? 'WhatsApp Cloud API দিয়ে মেসেজ পাঠানো হয়েছে।'
              : 'Message dispatched via WhatsApp Cloud API.'
            : errorReason ||
              (lang === 'bn'
                ? 'নম্বর সংরক্ষণ হয়েছে; নিচের "WhatsApp অ্যাপে পাঠান" বাটন দিয়েও সরাসরি পাঠাতে পারবেন।'
                : 'Number updated; you can also send directly using the Open WhatsApp link below.'),
      });
    } catch (err) {
      setWaFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to send WhatsApp message.',
      });
    } finally {
      setWaSending(false);
    }
  };

  const handleRetryNotification = async (item: NotificationQueueItem) => {
    const { waActive, msActive, puActive } = getQueueChannels(item);
    const tryWa = waActive && Boolean(form.whatsappEnabled);
    const tryMs = (msActive || Boolean(form.messengerEnabled)) && Boolean(form.messengerEnabled);
    const tryPu = (puActive || Boolean(form.pushEnabled)) && Boolean(form.pushEnabled);

    if (tryWa && !isValidWhatsappPhone(item.recipientPhone) && !tryMs && !tryPu) {
      openWaCompose(item);
      return;
    }

    setRetryingQueueId(item.id);
    try {
      const idToken = portalToken || (await auth.currentUser?.getIdToken().catch(() => null));
      if (!idToken) return;

      let nextStatus: NotificationQueueItem['status'] = item.status;
      let nextError = item.errorReason || '';
      let formattedPhone = formatWhatsappNumber(item.recipientPhone) || item.recipientPhone || '';
      let nextMessengerStatus: DeliveryChannelStatus = (item.messengerStatus as DeliveryChannelStatus) || 'None';
      let nextPushStatus: DeliveryChannelStatus = (item.pushStatus as DeliveryChannelStatus) || 'None';

      if (tryWa && isValidWhatsappPhone(item.recipientPhone)) {
        formattedPhone = formatWhatsappNumber(item.recipientPhone);
        const resp = await fetch('/api/whatsapp/dispatch', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            to: formattedPhone,
            message: lang === 'bn' ? item.messageBn : item.messageEn,
          }),
        });
        const result = (await resp.json()) as {
          status: NotificationQueueItem['status'];
          errorReason?: string;
        };
        nextStatus = result.status || 'Pending';
        nextError = result.errorReason || '';
      }

      if (tryMs || tryPu) {
        const dispatchSettings: SchoolSettings = {
          ...settings,
          whatsappEnabled: Boolean(form.whatsappEnabled),
          messengerEnabled: tryMs,
          pushEnabled: tryPu,
        };
        const targetType =
          item.templateType === 'Notice'
            ? 'broadcast'
            : item.studentId
              ? 'student'
              : item.recipientName.toLowerCase().includes('head')
                ? 'head_teacher'
                : 'teacher';
        const multiRes = await dispatchMultiChannelNotification({
          settings: dispatchSettings,
          portalToken,
          targetType,
          studentId: item.studentId || undefined,
          recipientName: item.recipientName,
          recipientPhone: formattedPhone || undefined,
          titleBn: item.templateType === 'Notice' ? 'নতুন নোটিশ' : form.nameBn || 'স্কুল অ্যালার্ট',
          messageBn: item.messageBn,
          skipWhatsapp: true,
        });
        if (tryMs && multiRes.messengerStatus) {
          nextMessengerStatus = multiRes.messengerStatus;
        }
        if (tryPu && multiRes.pushStatus) {
          nextPushStatus = multiRes.pushStatus;
        }
        if (!tryWa) {
          if (nextMessengerStatus === 'Sent' || nextPushStatus === 'Sent') nextStatus = 'Sent';
          else if (nextMessengerStatus === 'Pending' || nextPushStatus === 'Pending') nextStatus = 'Pending';
          else if (nextMessengerStatus === 'Failed' || nextPushStatus === 'Failed') nextStatus = 'Failed';
        }
      }

      if (portalToken) {
        await fetch('/api/portal/notifications', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({
            action: 'update',
            docId: item.id,
            recipientPhone: formattedPhone.slice(0, 40),
            status: nextStatus,
            messengerStatus: nextMessengerStatus,
            pushStatus: nextPushStatus,
            errorReason: nextError.slice(0, 300),
          }),
        });
        await onPortalSyncSuccess?.();
      } else if (auth.currentUser) {
        const batch = writeBatch(db);
        batch.update(doc(db, 'notification_queue', item.id), {
          recipientPhone: formattedPhone.slice(0, 40),
          status: nextStatus,
          messengerStatus: nextMessengerStatus,
          pushStatus: nextPushStatus,
          errorReason: nextError.slice(0, 300),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      }
    } catch (err) {
      if (!portalToken) {
        handleFirestoreError(err, OperationType.UPDATE, `notification_queue/${item.id}`);
      }
    } finally {
      setRetryingQueueId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
          {t('settings')}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {lang === 'bn'
            ? 'স্কুল প্রোফাইল, Cloudinary ও WhatsApp কী (Super Admin), Firebase ব্যবস্থা, রোল ও অডিট লগ'
            : 'School profile, Super Admin Cloudinary & WhatsApp keys, Firebase system setup, RBAC roles, and audit logs.'}
        </p>
      </div>

      <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 w-full sm:w-fit">
        {(
          [
            ['general', lang === 'bn' ? 'স্কুল প্রোফাইল' : 'School Profile', canManageSettings],
            [
              'integrations',
              lang === 'bn' ? 'Cloudinary ও WhatsApp' : 'Cloudinary & WhatsApp',
              canManageSystem,
            ],
            [
              'firebase',
              lang === 'bn' ? 'Firebase ব্যবস্থা' : 'Firebase Config',
              canManageSystem,
            ],
            ['whatsapp', 'MASSEGE QUEUE', canManageSettings],
            ['roles', lang === 'bn' ? 'ব্যবহারকারী ও অনুমতি' : 'User Roles & Permissions', canManageSettings || canManageSystem],
            ['audit', 'Audit Logs', canManageSettings],
          ] as const
        )
          .filter(([, , allowed]) => allowed)
          .map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setSubTab(k);
                setStatusMessage(null);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                subTab === k
                  ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
      </div>

      {statusMessage && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center gap-2 ${
            statusMessage.ok
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          }`}
        >
          {statusMessage.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {subTab === 'general' && (
        <form
          onSubmit={handleSaveSettings}
          className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-6 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block mb-1 font-medium">স্কুলের নাম (বাংলা)</label>
              <input
                required
                value={form.nameBn}
                onChange={(e) => setForm({ ...form, nameBn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">School Name (English)</label>
              <input
                required
                value={form.nameEn}
                onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">EIIN</label>
              <input
                required
                value={form.eiin}
                onChange={(e) => setForm({ ...form, eiin: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'প্রতিষ্ঠার সাল (Established)' : 'Established Year'}
              </label>
              <input
                value={form.established || ''}
                onChange={(e) => setForm({ ...form, established: e.target.value })}
                placeholder="1986"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'শিক্ষাবর্ষ (Academic Year)' : 'Academic Year'}
              </label>
              <input
                required
                value={form.academicYear}
                onChange={(e) => setForm({ ...form, academicYear: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'ফোন নম্বর (Phone)' : 'Phone Number'}
              </label>
              <input
                value={form.phone || ''}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+880 1711-000111"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'ইমেইল (Email)' : 'School Email'}
              </label>
              <input
                type="email"
                value={form.email || ''}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="info@school.edu.bd"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'ওয়েবসাইট (Website)' : 'Website'}
              </label>
              <input
                value={form.website || ''}
                onChange={(e) => setForm({ ...form, website: e.target.value })}
                placeholder="https://school.edu.bd"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'ডুপ্লিকেট স্ক্যান বিরতি (সেকেন্ড)' : 'Duplicate Scan Window (sec)'}
              </label>
              <input
                type="number"
                min={5}
                max={3600}
                value={form.duplicateScanWindowSec}
                onChange={(e) =>
                  setForm({ ...form, duplicateScanWindowSec: Number(e.target.value) })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'বিলম্ব প্রবেশ সীমা (Late Entry Cutoff)' : 'Late Entry Cutoff'}
              </label>
              <input
                type="time"
                value={form.lateEntryTime || '08:15'}
                onChange={(e) => setForm({ ...form, lateEntryTime: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'ছুটির নির্ধারিত সময় (Early Exit Cutoff)' : 'Early Exit / Dismissal Time'}
              </label>
              <input
                type="time"
                value={form.earlyExitTime || '13:30'}
                onChange={(e) => setForm({ ...form, earlyExitTime: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'প্রধান শিক্ষকের নাম (বাংলা)' : 'Head Teacher Name (BN)'}
              </label>
              <input
                value={form.headTeacherNameBn || ''}
                onChange={(e) => setForm({ ...form, headTeacherNameBn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'প্রধান শিক্ষকের নাম (ইংরেজি)' : 'Head Teacher Name (EN)'}
              </label>
              <input
                value={form.headTeacherNameEn || ''}
                onChange={(e) => setForm({ ...form, headTeacherNameEn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn'
                  ? 'প্রধান শিক্ষকের মোবাইল / WhatsApp (QR স্ক্যান এলার্ট)'
                  : 'Head Teacher Phone / WhatsApp (QR Scan Alerts)'}
              </label>
              <input
                type="tel"
                value={form.headTeacherPhone || ''}
                onChange={(e) => setForm({ ...form, headTeacherPhone: e.target.value })}
                placeholder="+88017XXXXXXXX"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn'
                  ? 'শিক্ষক ও কর্মচারী QR এলার্টের নির্ধারিত নম্বরসমূহ (কমা দিয়ে)'
                  : 'Designated Staff QR Alert Numbers (comma-separated)'}
              </label>
              <input
                value={form.staffAlertPhones || ''}
                onChange={(e) => setForm({ ...form, staffAlertPhones: e.target.value })}
                placeholder="+88017XXXXXXXX, +88018XXXXXXXX"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'প্রধান শিক্ষকের বার্তা / লক্ষ্য (বাংলা)' : "Principal's Message / Mission (BN)"}
              </label>
              <textarea
                rows={3}
                value={form.missionBn || ''}
                onChange={(e) => setForm({ ...form, missionBn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'প্রধান শিক্ষকের বার্তা / লক্ষ্য (ইংরেজি)' : "Principal's Message / Mission (EN)"}
              </label>
              <textarea
                rows={3}
                value={form.missionEn || ''}
                onChange={(e) => setForm({ ...form, missionEn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'স্কুল পরিচিতি (বাংলা)' : 'School About / Overview (BN)'}
              </label>
              <textarea
                rows={3}
                value={form.aboutBn || ''}
                onChange={(e) => setForm({ ...form, aboutBn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'স্কুল পরিচিতি (ইংরেজি)' : 'School About / Overview (EN)'}
              </label>
              <textarea
                rows={3}
                value={form.aboutEn || ''}
                onChange={(e) => setForm({ ...form, aboutEn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'ঠিকানা (বাংলা)' : 'Address (BN)'}
              </label>
              <input
                value={form.addressBn || ''}
                onChange={(e) => setForm({ ...form, addressBn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'ঠিকানা (ইংরেজি)' : 'Address (EN)'}
              </label>
              <input
                value={form.addressEn || ''}
                onChange={(e) => setForm({ ...form, addressEn: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <CloudinaryImageUpload
              lang={lang}
              folder="school/branding"
              currentUrl={form.logoUrl}
              cloudName={form.cloudinaryCloudName}
              uploadPreset={form.cloudinaryUploadPreset}
              label={lang === 'bn' ? 'স্কুলের লোগো (Cloudinary)' : 'School Crest / Logo (Cloudinary)'}
              onUploaded={(res) => setForm((prev) => ({ ...prev, logoUrl: res.secureUrl }))}
            />
            <CloudinaryImageUpload
              lang={lang}
              folder="school/branding"
              currentUrl={form.headTeacherPhotoUrl}
              cloudName={form.cloudinaryCloudName}
              uploadPreset={form.cloudinaryUploadPreset}
              label={
                lang === 'bn'
                  ? 'প্রধান শিক্ষকের ছবি (Cloudinary)'
                  : 'Head Teacher Photo (Cloudinary)'
              }
              onUploaded={(res) =>
                setForm((prev) => ({ ...prev, headTeacherPhotoUrl: res.secureUrl }))
              }
            />
          </div>

          {/* বন্ধের দিন নির্বাচন (Weekly Off-days & Manual Calendar Holidays) */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-4">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {lang === 'bn' ? 'বন্ধের দিন নির্বাচন' : 'Holidays & Weekly Off-Days'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {lang === 'bn'
                    ? 'সাপ্তাহিক বন্ধের দিন (বার অনুযায়ী) এবং ক্যালেন্ডার থেকে নির্দিষ্ট বন্ধের তারিখ নির্বাচন করুন।'
                    : 'Select weekly recurring off-days by weekday and add manual holiday dates from the calendar.'}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="font-medium text-slate-700 dark:text-slate-300">
                {lang === 'bn' ? 'সাপ্তাহিক বন্ধের দিন (বার অনুযায়ী)' : 'Weekly Off-Days (By Weekday)'}
              </p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    [0, 'রবিবার', 'Sunday'],
                    [1, 'সোমবার', 'Monday'],
                    [2, 'মঙ্গলবার', 'Tuesday'],
                    [3, 'বুধবার', 'Wednesday'],
                    [4, 'বৃহস্পতিবার', 'Thursday'],
                    [5, 'শুক্রবার', 'Friday'],
                    [6, 'শনিবার', 'Saturday'],
                  ] as const
                ).map(([dayIdx, bnLabel, enLabel]) => {
                  const selected = (form.weeklyHolidays ?? [5]).includes(dayIdx);
                  return (
                    <button
                      key={dayIdx}
                      type="button"
                      onClick={() => {
                        const current = form.weeklyHolidays ?? [5];
                        const next = selected
                          ? current.filter((d) => d !== dayIdx)
                          : [...current, dayIdx].sort((a, b) => a - b);
                        setForm((prev) => ({ ...prev, weeklyHolidays: next }));
                      }}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                        selected
                          ? 'bg-emerald-900 text-white border-emerald-900'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {lang === 'bn' ? bnLabel : enLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
              <p className="font-medium text-slate-700 dark:text-slate-300">
                {lang === 'bn'
                  ? 'ক্যালেন্ডার থেকে ম্যানুয়াল বন্ধের দিন নির্বাচন'
                  : 'Manual Holiday Dates (Calendar Picker)'}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={newHolidayDate}
                  onChange={(e) => setNewHolidayDate(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(newHolidayDate)) return;
                    const current = form.holidayDates ?? [];
                    if (!current.includes(newHolidayDate)) {
                      setForm((prev) => ({
                        ...prev,
                        holidayDates: [...(prev.holidayDates ?? []), newHolidayDate].sort(),
                      }));
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-emerald-900 text-white font-medium hover:opacity-90"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{lang === 'bn' ? 'বন্ধের দিন যোগ করুন' : 'Add Holiday Date'}</span>
                </button>
              </div>

              {(form.holidayDates ?? []).length > 0 ? (
                <div className="flex flex-wrap gap-2 pt-1">
                  {(form.holidayDates ?? []).map((dt) => (
                    <span
                      key={dt}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[11px]"
                    >
                      <span>{dt}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            holidayDates: (prev.holidayDates ?? []).filter((d) => d !== dt),
                          }))
                        }
                        aria-label={`Remove ${dt}`}
                        className="text-rose-600 hover:text-rose-800"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400">
                  {lang === 'bn'
                    ? 'কোনো ম্যানুয়াল বন্ধের তারিখ যোগ করা হয়নি।'
                    : 'No manual holiday dates added yet.'}
                </p>
              )}
            </div>
          </div>

          {/* শ্রেণিভিত্তিক বিষয় ব্যবস্থাপনা (Class-Wise Subjects CRUD) */}
          {(() => {
            const classTabs = getSchoolClassOptions(form, students, [selectedSubjectClass]);
            const activeClassKey = classTabs.includes(selectedSubjectClass)
              ? selectedSubjectClass
              : classTabs[0] || DEFAULT_SCHOOL_CLASSES[0];
            const configuredList = getConfiguredSubjectsEntry(form, activeClassKey);
            const isCustomized = configuredList !== null;
            const displayedSubjects = isCustomized ? configuredList : STANDARD_SCHOOL_SUBJECTS;

            const setSubjectsForActiveClass = (nextList: string[]) => {
              const uniqueClean = Array.from(
                new Set(nextList.map((s) => s.trim()).filter(Boolean))
              );
              setForm((prev) => ({
                ...prev,
                classSubjects: {
                  ...(prev.classSubjects || {}),
                  [activeClassKey]: uniqueClean,
                },
              }));
            };

            return (
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        {lang === 'bn'
                          ? 'শ্রেণিভিত্তিক বিষয় ব্যবস্থাপনা (Class-Wise Subjects)'
                          : 'Class-Wise Subjects Management'}
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {lang === 'bn'
                          ? 'প্রতিটি শ্রেণির জন্য বিষয় যোগ, সম্পাদনা (Edit) ও মুছুন। এখানে সংরক্ষিত বিষয়গুলো দৈনিক মূল্যায়ন, পরীক্ষা ও প্রোফাইলের ড্রপডাউনে দেখাবে।'
                          : 'Add, edit, or delete subjects per class. Changes sync across Daily Evaluation, Exams, and Portal subject dropdowns.'}
                      </p>
                    </div>
                  </div>
                  {isCustomized && (
                    <button
                      type="button"
                      onClick={() => {
                        setForm((prev) => {
                          const next = { ...(prev.classSubjects || {}) };
                          delete next[activeClassKey];
                          return { ...prev, classSubjects: next };
                        });
                        setEditingSubjectIdx(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{lang === 'bn' ? 'ডিফল্ট বিষয় তালিকা' : 'Reset to Default List'}</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {classTabs.map((cls) => {
                    const active = cls === activeClassKey;
                    const customCount = getConfiguredSubjectsEntry(form, cls)?.length;
                    return (
                      <button
                        key={cls}
                        type="button"
                        onClick={() => {
                          setSelectedSubjectClass(cls);
                          setEditingSubjectIdx(null);
                          setEditingSubjectVal('');
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                          active
                            ? 'bg-emerald-900 text-white border-emerald-900'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {cls}
                        {customCount !== undefined && (
                          <span className={`ml-1.5 text-[10px] font-mono ${active ? 'text-emerald-200' : 'text-emerald-700 dark:text-emerald-400'}`}>
                            ({customCount})
                          </span>
                        )}
                      </button>
                    );
                  })}

                  <div className="flex items-center gap-1.5 ml-auto">
                    <input
                      value={newClassName}
                      onChange={(e) => setNewClassName(e.target.value)}
                      placeholder={lang === 'bn' ? 'নতুন শ্রেণি (যেমন: Class 5)' : 'New class name...'}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs w-40"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const cleanCls = newClassName.trim().slice(0, 40);
                        if (!cleanCls) return;
                        setForm((prev) => ({
                          ...prev,
                          classSubjects: {
                            ...(prev.classSubjects || {}),
                            [cleanCls]: getConfiguredSubjectsEntry(prev, cleanCls) ?? [...STANDARD_SCHOOL_SUBJECTS],
                          },
                        }));
                        setSelectedSubjectClass(cleanCls);
                        setNewClassName('');
                        setEditingSubjectIdx(null);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-emerald-900 text-white text-xs font-medium hover:opacity-90"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{lang === 'bn' ? 'শ্রেণি যোগ' : 'Add Class'}</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <input
                    value={newSubjectName}
                    onChange={(e) => setNewSubjectName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const cleanSub = newSubjectName.trim().slice(0, 100);
                        if (!cleanSub) return;
                        setSubjectsForActiveClass([...displayedSubjects, cleanSub]);
                        setNewSubjectName('');
                      }
                    }}
                    placeholder={
                      lang === 'bn'
                        ? `${activeClassKey}-এ নতুন বিষয় যোগ করুন...`
                        : `Add new subject to ${activeClassKey}...`
                    }
                    className="flex-1 min-w-[200px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const cleanSub = newSubjectName.trim().slice(0, 100);
                      if (!cleanSub) return;
                      setSubjectsForActiveClass([...displayedSubjects, cleanSub]);
                      setNewSubjectName('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'বিষয় যোগ করুন' : 'Add Subject'}</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      {lang === 'bn'
                        ? `${activeClassKey}: মোট ${displayedSubjects.length}টি বিষয় ${isCustomized ? '(কাস্টমাইজড)' : '(স্ট্যান্ডার্ড ডিফল্ট)'}`
                        : `${activeClassKey}: ${displayedSubjects.length} subjects ${isCustomized ? '(Customized)' : '(Standard Default)'}`}
                    </span>
                    <span>
                      {lang === 'bn' ? 'পরিবর্তন স্থায়ী করতে নিচে সেটিংস সংরক্ষণ করুন।' : 'Click Save Settings below to persist.'}
                    </span>
                  </div>

                  {displayedSubjects.length === 0 ? (
                    <p className="p-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-center text-slate-400">
                      {lang === 'bn'
                        ? 'এই শ্রেণিতে কোনো বিষয় নেই। উপরে থেকে নতুন বিষয় যোগ করুন অথবা ডিফল্ট ফিরিয়ে আনুন।'
                        : 'No subjects configured for this class. Add a subject above or reset to default.'}
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {displayedSubjects.map((subj, idx) => (
                        <div
                          key={`${activeClassKey}-${idx}-${subj}`}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                        >
                          {editingSubjectIdx === idx ? (
                            <div className="flex items-center gap-1.5 w-full">
                              <input
                                autoFocus
                                value={editingSubjectVal}
                                onChange={(e) => setEditingSubjectVal(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    const updated = editingSubjectVal.trim().slice(0, 100);
                                    if (updated) {
                                      const next = [...displayedSubjects];
                                      next[idx] = updated;
                                      setSubjectsForActiveClass(next);
                                    }
                                    setEditingSubjectIdx(null);
                                    setEditingSubjectVal('');
                                  } else if (e.key === 'Escape') {
                                    setEditingSubjectIdx(null);
                                    setEditingSubjectVal('');
                                  }
                                }}
                                className="flex-1 min-w-0 px-2 py-1 rounded border border-emerald-500 bg-transparent text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const updated = editingSubjectVal.trim().slice(0, 100);
                                  if (updated) {
                                    const next = [...displayedSubjects];
                                    next[idx] = updated;
                                    setSubjectsForActiveClass(next);
                                  }
                                  setEditingSubjectIdx(null);
                                  setEditingSubjectVal('');
                                }}
                                aria-label="Save subject"
                                className="p-1 text-emerald-700 hover:text-emerald-900"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingSubjectIdx(null);
                                  setEditingSubjectVal('');
                                }}
                                aria-label="Cancel edit"
                                className="p-1 text-slate-400 hover:text-slate-600"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                                {subj}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSubjectIdx(idx);
                                    setEditingSubjectVal(subj);
                                  }}
                                  aria-label={`Edit ${subj}`}
                                  title={lang === 'bn' ? 'সম্পাদনা' : 'Edit'}
                                  className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-emerald-700"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = displayedSubjects.filter((_, i) => i !== idx);
                                    setSubjectsForActiveClass(next);
                                  }}
                                  aria-label={`Delete ${subj}`}
                                  title={lang === 'bn' ? 'মুছুন' : 'Delete'}
                                  className="p-1 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-500 hover:text-rose-700"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Notification Settings (WhatsApp + Facebook Messenger + Push Notification + Shared Message Templates) */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {lang === 'bn'
                      ? 'Notification Settings ও সকল মেসেজের নমুনা (WhatsApp, Messenger ও Push)'
                      : 'Notification Settings & Message Templates (WhatsApp, Messenger & Push)'}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'bn'
                      ? 'যে সকল চ্যানেল চালু (ON) থাকবে, নিচের তৈরি করা একই ফরম্যাটের মেসেজ একসাথে সবগুলোতে যাবে।'
                      : 'Whichever channels are ON below will simultaneously receive the exact same formatted template alert.'}
                  </p>
                </div>
              </div>
            </div>

            {/* 3 Channel ON/OFF Toggles */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">WhatsApp</p>
                  <p className="text-[11px] text-slate-500">
                    {lang === 'bn' ? 'অভিভাবক ও শিক্ষক WhatsApp বার্তা' : 'Meta WhatsApp alerts'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, whatsappEnabled: !prev.whatsappEnabled }))}
                  className={`px-3 py-1 rounded-md text-xs font-bold border transition-colors ${
                    form.whatsappEnabled
                      ? 'bg-emerald-900 text-white border-emerald-900'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  {form.whatsappEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">Facebook Messenger</p>
                  <p className="text-[11px] text-slate-500">
                    {lang === 'bn' ? 'কানেক্টেড Messenger-এ অটো মেসেজ' : 'Auto-send via Messenger Page'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({ ...prev, messengerEnabled: !prev.messengerEnabled }))
                  }
                  className={`px-3 py-1 rounded-md text-xs font-bold border transition-colors ${
                    form.messengerEnabled
                      ? 'bg-blue-700 text-white border-blue-700'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  {form.messengerEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">Push Notification</p>
                  <p className="text-[11px] text-slate-500">
                    {lang === 'bn' ? 'ব্রাউজার বন্ধ থাকলেও অ্যালার্ট' : 'Browser & background push'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, pushEnabled: !prev.pushEnabled }))}
                  className={`px-3 py-1 rounded-md text-xs font-bold border transition-colors ${
                    form.pushEnabled
                      ? 'bg-violet-700 text-white border-violet-700'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  {form.pushEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            {/* Channel Inputs: Messenger Page Username + Firebase Push Settings */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {lang === 'bn'
                      ? 'Facebook Messenger Page কনফিগারেশন'
                      : 'Facebook Messenger Page Setup'}
                  </p>
                  {canManageSystem && (
                    <button
                      type="button"
                      onClick={() => setSubTab('integrations')}
                      className="text-[11px] text-blue-700 dark:text-blue-400 hover:underline font-medium"
                    >
                      {lang === 'bn' ? 'Page Token সেট করুন →' : 'Set Page Token →'}
                    </button>
                  )}
                </div>
                <div>
                  <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                    {lang === 'bn'
                      ? 'Facebook Page Username / m.me Link'
                      : 'Facebook Page Username / m.me Link'}
                  </label>
                  <input
                    value={form.messengerPageUsername || ''}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, messengerPageUsername: e.target.value }))
                    }
                    placeholder="e.g. ProvatiSchoolOfficial (or https://m.me/ProvatiSchoolOfficial)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-xs"
                  />
                  {cleanMessengerPageUsername(form.messengerPageUsername) && (
                    <p className="mt-1 text-[11px] text-blue-700 dark:text-blue-400 font-mono">
                      m.me/{cleanMessengerPageUsername(form.messengerPageUsername)}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
                  <span className="truncate font-mono">
                    Webhook: {typeof window !== 'undefined' ? `${window.location.origin}/api/webhooks/messenger` : '/api/webhooks/messenger'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof window !== 'undefined' && navigator.clipboard) {
                        void navigator.clipboard.writeText(`${window.location.origin}/api/webhooks/messenger`);
                        setWebhookCopied(true);
                        setTimeout(() => setWebhookCopied(false), 2000);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{webhookCopied ? 'Copied' : 'Copy Webhook'}</span>
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {lang === 'bn'
                      ? 'Push Notification (Firebase / VAPID সেটিংস)'
                      : 'Push Notification (Firebase / VAPID Config)'}
                  </p>
                  {serverCapabilities.vapidPublicKey && (
                    <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
                      Server Web Push Ready
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block mb-1 text-[11px] font-medium">Firebase apiKey</label>
                    <input
                      value={form.pushConfig?.apiKey || ''}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          pushConfig: { ...(prev.pushConfig || {}), apiKey: e.target.value },
                        }))
                      }
                      placeholder="AIzaSy..."
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 text-[11px] font-medium">Firebase projectId</label>
                    <input
                      value={form.pushConfig?.projectId || ''}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          pushConfig: { ...(prev.pushConfig || {}), projectId: e.target.value },
                        }))
                      }
                      placeholder="my-school-project"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-[11px]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block mb-1 text-[11px] font-medium">
                      VAPID Public Key (vapidKey)
                    </label>
                    <input
                      value={form.pushConfig?.vapidKey || ''}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          pushConfig: { ...(prev.pushConfig || {}), vapidKey: e.target.value },
                        }))
                      }
                      placeholder={
                        serverCapabilities.vapidPublicKey
                          ? `Optional (Server Key Ready: ${serverCapabilities.vapidPublicKey.slice(0, 18)}...)`
                          : 'BEl62i...'
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 text-[11px] font-medium">
                      messagingSenderId <span className="text-slate-400">(Optional)</span>
                    </label>
                    <input
                      value={form.pushConfig?.messagingSenderId || ''}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          pushConfig: {
                            ...(prev.pushConfig || {}),
                            messagingSenderId: e.target.value,
                          },
                        }))
                      }
                      placeholder="1234567890"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-[11px]"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 text-[11px] font-medium">
                      appId <span className="text-slate-400">(Optional)</span>
                    </label>
                    <input
                      value={form.pushConfig?.appId || ''}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          pushConfig: { ...(prev.pushConfig || {}), appId: e.target.value },
                        }))
                      }
                      placeholder="1:123:web:abc..."
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono text-[11px]"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                    {lang === 'bn'
                      ? 'সকল প্রকার মেসেজের নমুনা (WhatsApp / Messenger / Push)'
                      : 'Shared Message Templates (All Channels)'}
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'bn'
                      ? 'নমুনা সংশোধন করুন এবং চাইলে যেকোনো বা সকল মেসেজ ব্যবস্থা চালু (ON) বা বন্ধ (OFF) করে রাখুন।'
                      : 'Customize each template and turn individual alerts ON or OFF across all active channels.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(() => {
                  const allDisabled = WHATSAPP_TEMPLATE_META.every(
                    (m) => Boolean(form.whatsappTemplatesDisabled?.[m.key])
                  );
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        const nextDisabled: Partial<Record<keyof WhatsAppTemplates, boolean>> = {};
                        if (!allDisabled) {
                          WHATSAPP_TEMPLATE_META.forEach((m) => {
                            nextDisabled[m.key] = true;
                          });
                        }
                        setForm((prev) => ({
                          ...prev,
                          whatsappEnabled: allDisabled ? true : prev.whatsappEnabled,
                          whatsappTemplatesDisabled: nextDisabled,
                        }));
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                        allDisabled
                          ? 'bg-emerald-900 text-white border-emerald-900 hover:bg-emerald-800'
                          : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 hover:bg-rose-100 dark:hover:bg-rose-950'
                      }`}
                    >
                      <span>
                        {allDisabled
                          ? lang === 'bn'
                            ? 'সব মেসেজ চালু করুন (Turn All ON)'
                            : 'Enable All Templates'
                          : lang === 'bn'
                            ? 'সব মেসেজ বন্ধ করুন (Turn All OFF)'
                            : 'Pause All Templates'}
                      </span>
                    </button>
                  );
                })()}
                <button
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      whatsappTemplates: { ...DEFAULT_WHATSAPP_TEMPLATES },
                    }))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{lang === 'bn' ? 'সব ডিফল্ট ফিরিয়ে আনুন' : 'Reset All Defaults'}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {WHATSAPP_TEMPLATE_META.map((meta) => {
                const currentVal =
                  form.whatsappTemplates?.[meta.key] ?? DEFAULT_WHATSAPP_TEMPLATES[meta.key];
                const isDisabled = Boolean(form.whatsappTemplatesDisabled?.[meta.key]);
                return (
                  <div
                    key={meta.key}
                    className={`p-3 rounded-lg border space-y-2 transition-colors ${
                      isDisabled
                        ? 'border-rose-200 dark:border-rose-900/60 bg-slate-100/70 dark:bg-slate-900/40 opacity-80'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="font-semibold text-slate-800 dark:text-slate-200">
                        {lang === 'bn' ? meta.labelBn : meta.labelEn}
                      </label>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setForm((prev) => {
                              const nextDisabled = { ...(prev.whatsappTemplatesDisabled || {}) };
                              if (isDisabled) delete nextDisabled[meta.key];
                              else nextDisabled[meta.key] = true;
                              return { ...prev, whatsappTemplatesDisabled: nextDisabled };
                            })
                          }
                          className={`px-2.5 py-0.5 rounded-md border text-[11px] font-semibold transition-colors ${
                            isDisabled
                              ? 'bg-rose-600 text-white border-rose-600 hover:bg-rose-700'
                              : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700 hover:bg-emerald-100'
                          }`}
                        >
                          {isDisabled
                            ? lang === 'bn'
                              ? 'বন্ধ (OFF)'
                              : 'Paused (OFF)'
                            : lang === 'bn'
                              ? 'চালু (ON)'
                              : 'Active (ON)'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              whatsappTemplates: {
                                ...(prev.whatsappTemplates || {}),
                                [meta.key]: DEFAULT_WHATSAPP_TEMPLATES[meta.key],
                              },
                            }))
                          }
                          className="text-[11px] text-slate-500 hover:text-emerald-700 dark:hover:text-emerald-400"
                        >
                          {lang === 'bn' ? 'ডিফল্ট' : 'Reset'}
                        </button>
                      </div>
                    </div>
                    {isDisabled && (
                      <p className="text-[11px] font-medium text-rose-700 dark:text-rose-400">
                        {lang === 'bn'
                          ? 'এই মেসেজ ব্যবস্থাটি বর্তমানে বন্ধ রাখা হয়েছে — স্বয়ংক্রিয়ভাবে কোনো WhatsApp বার্তা যাবে না।'
                          : 'This template alert is currently paused and will not dispatch WhatsApp messages.'}
                      </p>
                    )}
                    <textarea
                      rows={2}
                      maxLength={600}
                      value={currentVal}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          whatsappTemplates: {
                            ...(prev.whatsappTemplates || {}),
                            [meta.key]: e.target.value,
                          },
                        }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs"
                    />
                    <div className="flex flex-wrap gap-1">
                      {meta.placeholders.map((ph) => (
                        <button
                          key={ph}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              whatsappTemplates: {
                                ...(prev.whatsappTemplates || {}),
                                [meta.key]: `${
                                  prev.whatsappTemplates?.[meta.key] ??
                                  DEFAULT_WHATSAPP_TEMPLATES[meta.key]
                                } ${ph}`.trim(),
                              },
                            }))
                          }
                          className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-600 dark:text-slate-300 hover:bg-emerald-100 dark:hover:bg-emerald-950"
                          title={lang === 'bn' ? 'নমুনায় যোগ করুন' : 'Append placeholder'}
                        >
                          {ph}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={Boolean(form.whatsappEnabled)}
                onChange={(e) => setForm({ ...form, whatsappEnabled: e.target.checked })}
              />
              <span>
                {lang === 'bn'
                  ? 'উপস্থিতি ও মূল্যায়নের জন্য MASSEGE QUEUE সক্রিয় রাখুন'
                  : 'Enable MASSEGE QUEUE Notifications'}
              </span>
            </label>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? '...' : t('saveSettings')}
            </button>
          </div>
        </form>
      )}

      {subTab === 'integrations' && canManageSystem && (
        <form
          onSubmit={handleSaveIntegrations}
          className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-6 text-xs"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <span>
                  {lang === 'bn'
                    ? 'Cloudinary ও WhatsApp Cloud API কনফিগারেশন (শুধুমাত্র Super Admin)'
                    : 'Cloudinary & WhatsApp Cloud API Configuration (Super Admin Only)'}
                </span>
              </h2>
              <p className="text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? 'সকল গোপন Secret ও Token সার্ভারে এনক্রিপ্টেড অবস্থায় সংরক্ষিত হয়; ব্রাউজারে বা পাবলিক ডেটাবেসে সংরক্ষণ করা হয় না।'
                  : 'Secrets and tokens are stored AES-256-GCM encrypted on the server and never exposed to browsers or Firestore.'}
              </p>
            </div>
            {integrationsLoading && <span className="text-slate-500">Loading...</span>}
          </div>

          {/* Cloudinary Fields */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Cloudinary Credentials
              </h3>
              <span className="font-mono text-[11px] text-emerald-800 dark:text-emerald-400">
                Signed Upload:{' '}
                {serverCapabilities.cloudinarySignedReady ? 'Ready' : 'Not Configured'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block mb-1 font-medium font-mono">CLOUDINARY_CLOUD_NAME</label>
                <input
                  value={integForm.cloudinaryCloudName}
                  onChange={(e) =>
                    setIntegForm({ ...integForm, cloudinaryCloudName: e.target.value })
                  }
                  placeholder="e.g. dxyz123abc"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>

              <div>
                <label className="block mb-1 font-medium font-mono">VITE_CLOUDINARY_CLOUD_NAME</label>
                <input
                  value={integForm.viteCloudinaryCloudName}
                  onChange={(e) =>
                    setIntegForm({ ...integForm, viteCloudinaryCloudName: e.target.value })
                  }
                  placeholder="e.g. dxyz123abc"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>

              <div>
                <label className="block mb-1 font-medium font-mono">CLOUDINARY_API_KEY</label>
                <input
                  value={integForm.cloudinaryApiKey}
                  onChange={(e) =>
                    setIntegForm({ ...integForm, cloudinaryApiKey: e.target.value })
                  }
                  placeholder="e.g. 928374651234567"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>

              <div>
                <label className="block mb-1 font-medium font-mono">
                  CLOUDINARY_API_SECRET{' '}
                  {integForm.hasCloudinaryApiSecret && (
                    <span className="text-emerald-700 dark:text-emerald-400">
                      (Saved: {integForm.cloudinaryApiSecretMasked})
                    </span>
                  )}
                </label>
                <div className="relative">
                  <input
                    type={showCloudinarySecret ? 'text' : 'password'}
                    value={integForm.cloudinaryApiSecret}
                    onChange={(e) =>
                      setIntegForm({ ...integForm, cloudinaryApiSecret: e.target.value })
                    }
                    placeholder={
                      integForm.hasCloudinaryApiSecret
                        ? 'Leave blank to keep existing secret'
                        : 'Enter Cloudinary API Secret'
                    }
                    className="w-full pl-3 pr-9 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCloudinarySecret((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showCloudinarySecret ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block mb-1 font-medium font-mono">
                  VITE_CLOUDINARY_UPLOAD_PRESET (Optional Unsigned Preset Fallback)
                </label>
                <input
                  value={integForm.cloudinaryUploadPreset}
                  onChange={(e) =>
                    setIntegForm({ ...integForm, cloudinaryUploadPreset: e.target.value })
                  }
                  placeholder="e.g. school_portal_unsigned"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
            </div>
          </div>

          {/* WhatsApp Fields */}
          <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Meta WhatsApp Business Cloud API
              </h3>
              <span className="font-mono text-[11px] text-emerald-800 dark:text-emerald-400">
                Dispatch Status: {serverCapabilities.whatsappReady ? 'Connected' : 'Pending'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block mb-1 font-medium font-mono">WHATSAPP_PHONE_NUMBER_ID</label>
                <input
                  value={integForm.whatsappPhoneNumberId}
                  onChange={(e) =>
                    setIntegForm({ ...integForm, whatsappPhoneNumberId: e.target.value })
                  }
                  placeholder="e.g. 109283746512345"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>

              <div>
                <label className="block mb-1 font-medium font-mono">
                  WHATSAPP_CLOUD_TOKEN{' '}
                  {integForm.hasWhatsappCloudToken && (
                    <span className="text-emerald-700 dark:text-emerald-400">
                      (Saved: {integForm.whatsappCloudTokenMasked})
                    </span>
                  )}
                </label>
                <div className="relative">
                  <input
                    type={showWhatsappToken ? 'text' : 'password'}
                    value={integForm.whatsappCloudToken}
                    onChange={(e) =>
                      setIntegForm({ ...integForm, whatsappCloudToken: e.target.value })
                    }
                    placeholder={
                      integForm.hasWhatsappCloudToken
                        ? 'Leave blank to keep existing token'
                        : 'EAAG...'
                    }
                    className="w-full pl-3 pr-9 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowWhatsappToken((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showWhatsappToken ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Messenger & Push Server Secrets */}
          <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Facebook Messenger &amp; Push Notification Server Keys
              </h3>
              <span className="font-mono text-[11px] text-emerald-800 dark:text-emerald-400">
                Messenger: {serverCapabilities.messengerReady ? 'Token Saved' : 'Pending'} | Push:{' '}
                {serverCapabilities.pushReady ? 'Ready' : 'Auto-Generating'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block mb-1 font-medium font-mono">
                  MESSENGER_PAGE_ACCESS_TOKEN{' '}
                  {integForm.hasMessengerPageAccessToken && (
                    <span className="text-emerald-700 dark:text-emerald-400">
                      (Saved: {integForm.messengerPageAccessTokenMasked})
                    </span>
                  )}
                </label>
                <div className="relative">
                  <input
                    type={showMessengerToken ? 'text' : 'password'}
                    value={integForm.messengerPageAccessToken}
                    onChange={(e) =>
                      setIntegForm({ ...integForm, messengerPageAccessToken: e.target.value })
                    }
                    placeholder={
                      integForm.hasMessengerPageAccessToken
                        ? 'Leave blank to keep existing Page Token'
                        : 'EAA...'
                    }
                    className="w-full pl-3 pr-9 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowMessengerToken((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showMessengerToken ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="block mb-1 font-medium font-mono">MESSENGER_VERIFY_TOKEN</label>
                <input
                  value={integForm.messengerVerifyToken}
                  onChange={(e) =>
                    setIntegForm({ ...integForm, messengerVerifyToken: e.target.value })
                  }
                  placeholder="provati_messenger_verify"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>

              <div>
                <label className="block mb-1 font-medium font-mono">
                  VAPID_PUBLIC_KEY (Web Push)
                </label>
                <input
                  value={integForm.vapidPublicKey}
                  onChange={(e) => setIntegForm({ ...integForm, vapidPublicKey: e.target.value })}
                  placeholder="Auto-generated by server if blank"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>

              <div>
                <label className="block mb-1 font-medium font-mono">
                  VAPID_PRIVATE_KEY{' '}
                  {integForm.hasVapidPrivateKey && (
                    <span className="text-emerald-700 dark:text-emerald-400">
                      (Saved: {integForm.vapidPrivateKeyMasked})
                    </span>
                  )}
                </label>
                <div className="relative">
                  <input
                    type={showVapidPrivate ? 'text' : 'password'}
                    value={integForm.vapidPrivateKey}
                    onChange={(e) =>
                      setIntegForm({ ...integForm, vapidPrivateKey: e.target.value })
                    }
                    placeholder={
                      integForm.hasVapidPrivateKey
                        ? 'Leave blank to keep existing key'
                        : 'Optional custom VAPID private key'
                    }
                    className="w-full pl-3 pr-9 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowVapidPrivate((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showVapidPrivate ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block mb-1 font-medium font-mono">
                  FCM_SERVER_KEY (Optional Firebase Legacy Push Key){' '}
                  {integForm.hasFcmServerKey && (
                    <span className="text-emerald-700 dark:text-emerald-400">
                      (Saved: {integForm.fcmServerKeyMasked})
                    </span>
                  )}
                </label>
                <div className="relative">
                  <input
                    type={showFcmKey ? 'text' : 'password'}
                    value={integForm.fcmServerKey}
                    onChange={(e) =>
                      setIntegForm({ ...integForm, fcmServerKey: e.target.value })
                    }
                    placeholder={
                      integForm.hasFcmServerKey
                        ? 'Leave blank to keep existing FCM server key'
                        : 'Optional (Standard Web Push works automatically without this)'
                    }
                    className="w-full pl-3 pr-9 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowFcmKey((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showFcmKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {saving
              ? '...'
              : lang === 'bn'
                ? 'সকল কী ও সেটিংস সংরক্ষণ করুন'
                : 'Save All Integration Keys'}
          </button>
        </form>
      )}

      {subTab === 'firebase' && canManageSystem && (
        <form
          onSubmit={handleSaveFirebase}
          className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-6 text-xs"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
                <Database className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <span>
                  {lang === 'bn'
                    ? 'Firebase প্রজেক্ট ও ডেটাবেস পরিবর্তন (Super Admin)'
                    : 'Firebase Project & Database Configuration (Super Admin)'}
                </span>
              </h2>
              <p className="text-slate-500 dark:text-slate-400">
                {lang === 'bn'
                  ? 'নতুন Firebase প্রজেক্টে যুক্ত হতে আগে Test Connection দিয়ে যাচাই করুন, তারপর সংরক্ষণ করে রিলোড করুন।'
                  : 'Test Firestore connectivity before saving and switching the active Firebase project.'}
              </p>
            </div>
            <span className="font-mono text-[11px] text-emerald-800 dark:text-emerald-400">
              Mode: {isCustomFirebaseConfig ? 'Custom Firebase' : 'Default Provisioned'}
            </span>
          </div>

          {/* Paste Firebase Console Snippet */}
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <label className="block font-medium text-slate-700 dark:text-slate-300">
              {lang === 'bn'
                ? 'দ্রুত সেটআপ: Firebase Console থেকে পাওয়া Config কোড বা JSON পেস্ট করুন'
                : 'Quick Import: Paste Firebase Web Config JSON / JS Snippet'}
            </label>
            <textarea
              rows={3}
              value={fbSnippet}
              onChange={(e) => setFbSnippet(e.target.value)}
              placeholder={'{\n  "apiKey": "...",\n  "authDomain": "...",\n  "projectId": "...",\n  "appId": "..."\n}'}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono text-[11px]"
            />
            <button
              type="button"
              onClick={handleParseSnippet}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-medium hover:bg-white dark:hover:bg-slate-800"
            >
              {lang === 'bn' ? 'ফিল্ডগুলোতে বসান' : 'Parse Into Fields'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block mb-1 font-medium font-mono">projectId</label>
              <input
                required
                value={fbForm.projectId}
                onChange={(e) => setFbForm({ ...fbForm, projectId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium font-mono">firestoreDatabaseId</label>
              <input
                value={fbForm.firestoreDatabaseId}
                onChange={(e) => setFbForm({ ...fbForm, firestoreDatabaseId: e.target.value })}
                placeholder="(default)"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium font-mono">apiKey</label>
              <input
                required
                value={fbForm.apiKey}
                onChange={(e) => setFbForm({ ...fbForm, apiKey: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium font-mono">authDomain</label>
              <input
                required
                value={fbForm.authDomain}
                onChange={(e) => setFbForm({ ...fbForm, authDomain: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium font-mono">appId</label>
              <input
                required
                value={fbForm.appId}
                onChange={(e) => setFbForm({ ...fbForm, appId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium font-mono">storageBucket</label>
              <input
                value={fbForm.storageBucket || ''}
                onChange={(e) => setFbForm({ ...fbForm, storageBucket: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium font-mono">messagingSenderId</label>
              <input
                value={fbForm.messagingSenderId || ''}
                onChange={(e) => setFbForm({ ...fbForm, messagingSenderId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium font-mono">measurementId</label>
              <input
                value={fbForm.measurementId || ''}
                onChange={(e) => setFbForm({ ...fbForm, measurementId: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
          </div>

          {fbTestResult && (
            <div
              className={`p-3 rounded-lg border flex items-center gap-2 ${
                fbTestResult.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              }`}
            >
              {fbTestResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{fbTestResult.message}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={fbTesting}
              onClick={handleTestFirebase}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${fbTesting ? 'animate-spin' : ''}`} />
              {lang === 'bn' ? 'সংযোগ পরীক্ষা করুন' : 'Test Connection'}
            </button>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving
                ? '...'
                : lang === 'bn'
                  ? 'Firebase সংরক্ষণ ও পরিবর্তন করুন'
                  : 'Save & Switch Firebase'}
            </button>

            {isCustomFirebaseConfig && (
              <button
                type="button"
                disabled={saving}
                onClick={handleResetFirebase}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-rose-300 text-rose-700 dark:text-rose-400 font-medium hover:bg-rose-50 dark:hover:bg-rose-950/40"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {lang === 'bn' ? 'ডিফল্ট Firebase ফিরিয়ে আনুন' : 'Reset to Default Firebase'}
              </button>
            )}
          </div>
        </form>
      )}

      {subTab === 'whatsapp' && (() => {
        const sortedQueue = [...notifications].sort(
          (a, b) => getQueueTimestampMs(b.createdAt) - getQueueTimestampMs(a.createdAt)
        );
        const waCount = sortedQueue.filter((n) => getQueueChannels(n).waActive).length;
        const msCount = sortedQueue.filter((n) => getQueueChannels(n).msActive).length;
        const puCount = sortedQueue.filter((n) => getQueueChannels(n).puActive).length;

        const filteredQueue = sortedQueue.filter((n) => {
          const ch = getQueueChannels(n);
          if (queueChannelFilter === 'whatsapp' && !ch.waActive) return false;
          if (queueChannelFilter === 'messenger' && !ch.msActive) return false;
          if (queueChannelFilter === 'push' && !ch.puActive) return false;

          if (queueStatusFilter !== 'all') {
            if (queueStatusFilter === 'Sent') {
              const anySent =
                n.status === 'Sent' ||
                n.status === 'Delivered' ||
                n.messengerStatus === 'Sent' ||
                n.pushStatus === 'Sent';
              if (!anySent) return false;
            } else if (queueStatusFilter === 'Pending') {
              const anyPending =
                n.status === 'Pending' ||
                n.messengerStatus === 'Pending' ||
                n.pushStatus === 'Pending';
              if (!anyPending) return false;
            } else if (queueStatusFilter === 'Failed') {
              const anyFailed =
                n.status === 'Failed' ||
                n.messengerStatus === 'Failed' ||
                n.pushStatus === 'Failed';
              if (!anyFailed) return false;
            }
          }
          return true;
        });

        const badgeColor = (st: string) =>
          st === 'Sent' || st === 'Delivered'
            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
            : st === 'Failed'
              ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
              : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800';

        return (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto text-xs">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-950 dark:text-white tracking-wide">
                    MASSEGE QUEUE
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'bn'
                      ? 'সক্রিয় (ON) WhatsApp, Facebook Messenger এবং Push Notification-এর সকল মেসেজ এখানে Queue হিসেবে সংরক্ষিত থাকে।'
                      : 'All messages dispatched across enabled (ON) WhatsApp, Facebook Messenger, and Push Notification channels.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSubTab('general')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-medium"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    {lang === 'bn' ? 'মেসেজ নমুনা সম্পাদনা করুন' : 'Edit Message Templates'}
                  </button>

                  {isAdmin && notifications.length > 0 && (
                    <div className="flex items-center gap-2">
                      {!confirmClearWhatsapp ? (
                        <button
                          type="button"
                          onClick={() => setConfirmClearWhatsapp(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-medium"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {lang === 'bn' ? 'সকল Queue মুছুন' : 'Clear All Queue'}
                        </button>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="text-rose-600 font-medium">
                            {lang === 'bn' ? 'নিশ্চিত করুন?' : 'Confirm clear?'}
                          </span>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleClearAllNotifications()}
                            className="px-2.5 py-1 rounded-md bg-rose-700 text-white font-medium"
                          >
                            {lang === 'bn' ? 'হ্যাঁ, মুছুন' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClearWhatsapp(false)}
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700"
                          >
                            {t('cancel')}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', lang === 'bn' ? `সকল (${sortedQueue.length})` : `All (${sortedQueue.length})`],
                      [
                        'whatsapp',
                        `WhatsApp: ${form.whatsappEnabled ? 'ON' : 'OFF'} (${waCount})`,
                      ],
                      [
                        'messenger',
                        `Facebook Messenger: ${form.messengerEnabled ? 'ON' : 'OFF'} (${msCount})`,
                      ],
                      [
                        'push',
                        `Push Notification: ${form.pushEnabled ? 'ON' : 'OFF'} (${puCount})`,
                      ],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setQueueChannelFilter(k)}
                      className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition ${
                        queueChannelFilter === k
                          ? 'bg-emerald-900 text-white border-emerald-900'
                          : 'bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-500">
                    WA API: <strong>{serverCapabilities.whatsappReady ? 'Connected' : 'Pending'}</strong>
                    {' · '}Messenger: <strong>{serverCapabilities.messengerReady ? 'Connected' : 'Pending'}</strong>
                    {' · '}Push: <strong>{serverCapabilities.pushReady ? 'Ready' : 'Active'}</strong>
                  </span>
                  <select
                    value={queueStatusFilter}
                    onChange={(e) =>
                      setQueueStatusFilter(e.target.value as 'all' | 'Sent' | 'Pending' | 'Failed')
                    }
                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px]"
                  >
                    <option value="all">{lang === 'bn' ? 'সব স্ট্যাটাস' : 'All Status'}</option>
                    <option value="Sent">Sent / Delivered</option>
                    <option value="Pending">Pending</option>
                    <option value="Failed">Failed</option>
                  </select>
                </div>
              </div>
            </div>

            <table className="w-full min-w-[820px] text-left">
              <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-3 px-4 font-medium">Recipient</th>
                  <th className="py-3 px-4 font-medium">Channels</th>
                  <th className="py-3 px-4 font-medium">Template &amp; Message</th>
                  <th className="py-3 px-4 font-medium">Channel Delivery Status</th>
                  <th className="py-3 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredQueue.map((n) => {
                  const phoneValid = isValidWhatsappPhone(n.recipientPhone);
                  const { waActive, msActive, puActive } = getQueueChannels(n);
                  const msStat = n.messengerStatus && n.messengerStatus !== 'None' ? n.messengerStatus : msActive ? 'Pending' : 'None';
                  const puStat = n.pushStatus && n.pushStatus !== 'None' ? n.pushStatus : puActive ? 'Pending' : 'None';
                  const createdMs = getQueueTimestampMs(n.createdAt);
                  const timeStr = createdMs
                    ? new Date(createdMs).toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : '';

                  return (
                    <tr key={n.id}>
                      <td className="py-3 px-4 align-top">
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{n.recipientName}</p>
                        {n.recipientPhone || waActive ? (
                          <p
                            className={`font-mono ${
                              phoneValid
                                ? 'text-slate-500'
                                : waActive
                                  ? 'text-rose-600 dark:text-rose-400 font-semibold'
                                  : 'text-slate-400'
                            }`}
                          >
                            {n.recipientPhone || '-'}
                            {!phoneValid && waActive && (
                              <span className="ml-1.5 text-[10px]">
                                ({lang === 'bn' ? 'অসম্পূর্ণ নম্বর' : 'Incomplete'})
                              </span>
                            )}
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-400">
                            {msActive && puActive
                              ? 'Messenger + Push'
                              : msActive
                                ? 'Facebook Messenger'
                                : 'Push Notification'}
                          </p>
                        )}
                        {timeStr && <p className="text-[10px] text-slate-400 mt-0.5">{timeStr}</p>}
                      </td>

                      <td className="py-3 px-4 align-top">
                        <div className="flex flex-col gap-1 items-start">
                          {waActive && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10px] font-semibold">
                              <MessageCircle className="w-3 h-3" />
                              WhatsApp
                            </span>
                          )}
                          {msActive && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-[10px] font-semibold">
                              <MessageSquare className="w-3 h-3" />
                              Messenger
                            </span>
                          )}
                          {puActive && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-950/60 text-violet-800 dark:text-violet-300 border border-violet-200 dark:border-violet-800 text-[10px] font-semibold">
                              <Bell className="w-3 h-3" />
                              Push
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 max-w-md align-top">
                        <span className="inline-block mb-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10px] text-slate-600 dark:text-slate-300">
                          {n.templateType}
                        </span>
                        <p className="text-slate-800 dark:text-slate-200">
                          {lang === 'bn' ? n.messageBn : n.messageEn}
                        </p>
                        {n.errorReason && (
                          <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                            {n.errorReason}
                          </p>
                        )}
                      </td>

                      <td className="py-3 px-4 align-top">
                        <div className="flex flex-col gap-1.5 items-start">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {waActive && (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-semibold ${badgeColor(n.status)}`}
                              >
                                WA: {n.status}
                              </span>
                            )}
                            {msActive && (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-semibold ${badgeColor(msStat)}`}
                              >
                                Messenger: {msStat}
                              </span>
                            )}
                            {puActive && (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-semibold ${badgeColor(puStat)}`}
                              >
                                Push: {puStat}
                              </span>
                            )}
                          </div>
                          {(waActive || phoneValid) && (
                            <button
                              type="button"
                              onClick={() => openWaCompose(n)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-700 text-white hover:bg-emerald-600 text-[11px] font-medium whitespace-nowrap"
                            >
                              <MessageCircle className="w-3 h-3" />
                              <span>WhatsApp</span>
                            </button>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right align-top">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={retryingQueueId === n.id}
                            onClick={() => void handleRetryNotification(n)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3 h-3 ${retryingQueueId === n.id ? 'animate-spin' : ''}`} />
                            Retry
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteNotification(n)}
                              title={t('delete')}
                              className="p-1.5 rounded-md hover:bg-rose-50 text-rose-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredQueue.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-500">
                      {lang === 'bn'
                        ? 'MASSEGE QUEUE-তে কোনো মেসেজ নেই।'
                        : 'No messages in MASSEGE QUEUE yet.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        );
      })()}

      {subTab === 'roles' && (
        <div className="space-y-6">
          {/* Dynamic Role-Permission Matrix (Super/System Admin) */}
          {canManageSystem && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden text-xs">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <Shield className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                      {lang === 'bn'
                        ? 'ভূমিকা ভিত্তিক অনুমতি নিয়ন্ত্রণ (Role Permissions Matrix)'
                        : 'Dynamic Role Permissions Control (Super/System Admin)'}
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {lang === 'bn'
                        ? 'যেকোনো ভূমিকা (School Admin, Head Teacher, Teacher, Accountant, Receptionist, Student, Parent, Scanner Device)-এর জন্য নতুন কাজ যোগ বা বাতিল করুন।'
                        : 'Add or revoke module permissions dynamically for any school role.'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setForm((prev) => ({ ...prev, rolePermissions: {} }));
                      void persistPermissionsMatrix(
                        {},
                        form.userPermissionOverrides || {},
                        lang === 'bn'
                          ? 'সব ভূমিকার অনুমতি ডিফল্টে ফিরিয়ে আনা হয়েছে।'
                          : 'Reset all roles to default permissions.'
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'ডিফল্ট ফিরিয়ে আনুন' : 'Reset Defaults'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      void persistPermissionsMatrix(
                        form.rolePermissions || {},
                        form.userPermissionOverrides || {}
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 font-medium disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{saving ? '...' : lang === 'bn' ? 'অনুমতি সংরক্ষণ করুন' : 'Save Permissions'}</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[920px] text-left">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold sticky left-0 bg-slate-50 dark:bg-slate-950/90 z-10 min-w-[210px]">
                        {lang === 'bn' ? 'কাজ / মডিউল অনুমতি' : 'Permission / Capability'}
                      </th>
                      {MANAGEABLE_ROLES.map((rm) => (
                        <th key={rm.role} className="py-2.5 px-2 text-center font-semibold min-w-[90px]" title={lang === 'bn' ? rm.summaryBn : rm.summaryEn}>
                          <span className="block text-[11px]">{lang === 'bn' ? rm.labelBn.split(' (')[0] : rm.labelEn}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {PERMISSION_CATALOG.map((perm) => (
                      <tr key={perm.key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2 px-3 sticky left-0 bg-white dark:bg-slate-900 z-10 border-r border-slate-100 dark:border-slate-800">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">
                            {lang === 'bn' ? perm.labelBn : perm.labelEn}
                          </p>
                          <p className="text-[10px] text-slate-500">{lang === 'bn' ? perm.descBn : perm.descEn}</p>
                        </td>
                        {MANAGEABLE_ROLES.map((rm) => {
                          const effectiveList = getRoleEffectivePermissions(rm.role, form);
                          const checked = effectiveList.includes(perm.key);
                          return (
                            <td key={rm.role} className="py-2 px-2 text-center">
                              <input
                                type="checkbox"
                                checked={checked}
                                aria-label={`${rm.role} - ${perm.key}`}
                                onChange={(e) => {
                                  const current = new Set(getRoleEffectivePermissions(rm.role, form));
                                  if (e.target.checked) current.add(perm.key);
                                  else current.delete(perm.key);
                                  const updatedArr = Array.from(current);
                                  const defaultArr = getRoleDefaultPermissions(rm.role);
                                  const isSameAsDefault =
                                    updatedArr.length === defaultArr.length &&
                                    updatedArr.every((k) => defaultArr.includes(k));
                                  setForm((prev) => {
                                    const nextMap = { ...(prev.rolePermissions || {}) };
                                    if (isSameAsDefault) {
                                      delete nextMap[rm.role];
                                    } else {
                                      nextMap[rm.role] = updatedArr;
                                    }
                                    return { ...prev, rolePermissions: nextMap };
                                  });
                                }}
                                className="w-4 h-4 accent-emerald-800 cursor-pointer"
                              />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Portal User ID & Direct Firebase User Provisioning */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto text-xs">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-slate-700 dark:text-slate-200">
              <div className="flex items-center gap-2 font-semibold">
                <KeyRound className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
                <span>
                  {lang === 'bn'
                    ? 'পোর্টাল User ID ব্যবহারকারী (Firebase User যোগ করোন)'
                    : 'Portal User ID Accounts (Add Firebase User)'}
                </span>
              </div>
              {portalCredsLoading && <span className="text-[11px] text-slate-400">Loading...</span>}
            </div>

            {isAdmin && (
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-3">
                <div className="flex items-center gap-2 text-slate-800 dark:text-slate-200 font-semibold">
                  <UserPlus className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
                  <span>
                    {lang === 'bn'
                      ? 'সরাসরি নতুন Firebase User যোগ করুন (User ID / Email ও Password)'
                      : 'Add New Firebase User Directly (User ID / Email & Password)'}
                  </span>
                </div>

                {portalToken ? (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    {lang === 'bn'
                      ? 'Firebase User সরাসরি যোগ করতে Admin Email অ্যাকাউন্ট দিয়ে লগইন করুন।'
                      : 'Sign in with an Admin Firebase Email session to provision new Firebase Auth users.'}
                  </p>
                ) : (
                  <form onSubmit={handleCreateFirebaseUser} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                      <div>
                        <label className="block mb-1 font-medium text-slate-600 dark:text-slate-400">
                          {lang === 'bn' ? 'User ID / Email' : 'User ID / Email'}
                        </label>
                        <input
                          required
                          value={fbNewIdentifier}
                          onChange={(e) => setFbNewIdentifier(e.target.value)}
                          placeholder="TCH-105 / name@school.edu"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                        />
                        {fbNewIdentifier.trim() && !fbNewIdentifier.includes('@') && (
                          <p className="mt-1 text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
                            Firebase Login: {normalizePortalIdentifierToEmail(fbNewIdentifier).email}
                          </p>
                        )}
                      </div>

                      <div>
                        <label className="block mb-1 font-medium text-slate-600 dark:text-slate-400">
                          {lang === 'bn' ? 'Password (কমপক্ষে ৬ অক্ষর)' : 'Password (min 6 chars)'}
                        </label>
                        <div className="relative">
                          <input
                            required
                            minLength={6}
                            type={fbShowPassword ? 'text' : 'password'}
                            value={fbNewPassword}
                            onChange={(e) => setFbNewPassword(e.target.value)}
                            placeholder="••••••"
                            className="w-full px-3 py-2 pr-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => setFbShowPassword((v) => !v)}
                            aria-label={fbShowPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          >
                            {fbShowPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block mb-1 font-medium text-slate-600 dark:text-slate-400">
                          {lang === 'bn' ? 'নাম (Display Name)' : 'Display Name'}
                        </label>
                        <input
                          required
                          value={fbNewName}
                          onChange={(e) => setFbNewName(e.target.value)}
                          placeholder={lang === 'bn' ? 'পূর্ণ নাম' : 'Full name'}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                      </div>

                      <div>
                        <label className="block mb-1 font-medium text-slate-600 dark:text-slate-400">
                          {lang === 'bn' ? 'ভূমিকা (Role)' : 'Role'}
                        </label>
                        <select
                          value={fbNewRole}
                          onChange={(e) => setFbNewRole(e.target.value as UserRole)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="teacher">{getCategoryLabel('teacher', lang)}</option>
                          <option value="accountant">{getCategoryLabel('accountant', lang)}</option>
                          <option value="receptionist">{getCategoryLabel('receptionist', lang)}</option>
                          <option value="head_teacher">{getCategoryLabel('head_teacher', lang)}</option>
                          <option value="school_admin">{getCategoryLabel('school_admin', lang)}</option>
                          {isSuperAdmin && (
                            <option value="super_admin">{getCategoryLabel('super_admin', lang)}</option>
                          )}
                          <option value="student">{getCategoryLabel('student', lang)}</option>
                          <option value="parent">{getCategoryLabel('parent', lang)}</option>
                          <option value="scanner">{getCategoryLabel('scanner', lang)}</option>
                        </select>
                      </div>

                      <div>
                        <label className="block mb-1 font-medium text-slate-600 dark:text-slate-400">
                          {lang === 'bn' ? 'প্রোফাইল কানেক্ট (ঐচ্ছিক)' : 'Link Profile (Optional)'}
                        </label>
                        <select
                          value={fbNewLink}
                          onChange={(e) => setFbNewLink(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          <option value="none">{lang === 'bn' ? 'সংযুক্ত নয়' : 'Not linked'}</option>
                          <optgroup label={lang === 'bn' ? 'শিক্ষক ও কর্মচারী' : 'Teachers & Staff'}>
                            {teachers.map((tch) => (
                              <option key={tch.id} value={`tch:${tch.id}`}>
                                {tch.teacherCode} · {lang === 'bn' ? tch.nameBn : tch.nameEn}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label={lang === 'bn' ? 'শিক্ষার্থী' : 'Students'}>
                            {students.map((stu) => (
                              <option key={stu.id} value={`stu:${stu.id}`}>
                                {stu.studentCode} · {lang === 'bn' ? stu.nameBn : stu.nameEn}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {fbUserFeedback ? (
                        <span
                          className={`text-[11px] font-medium ${
                            fbUserFeedback.ok
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {fbUserFeedback.text}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          {lang === 'bn'
                            ? 'এখান থেকে যোগকৃত User ID/Email ও পাসওয়ার্ড দিয়ে সরাসরি Firebase User হিসেবে লগইন করা যাবে।'
                            : 'Users added here are created in Firebase Auth and can log in immediately with their Email/User ID and password.'}
                        </span>
                      )}

                      <button
                        type="submit"
                        disabled={fbCreatingUser}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>
                          {fbCreatingUser
                            ? '...'
                            : lang === 'bn'
                              ? 'Firebase User যোগ করুন'
                              : 'Create Firebase User'}
                        </span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
            <table className="w-full min-w-[680px] text-left">
              <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-2.5 px-4 font-medium">User ID</th>
                  <th className="py-2.5 px-4 font-medium">{lang === 'bn' ? 'নাম' : 'Name'}</th>
                  <th className="py-2.5 px-4 font-medium">{lang === 'bn' ? 'ভূমিকা / ক্যাটাগরি' : 'Role'}</th>
                  <th className="py-2.5 px-4 font-medium">{lang === 'bn' ? 'বিশেষ অনুমতি' : 'Custom Overrides'}</th>
                  {canManageSystem && (
                    <th className="py-2.5 px-4 font-medium text-right">{lang === 'bn' ? 'নিয়ন্ত্রণ' : 'Configure'}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {portalCreds.map((pc) => {
                  const ov = form.userPermissionOverrides?.[pc.userId];
                  const allowCount = ov?.allow?.length || 0;
                  const denyCount = ov?.deny?.length || 0;
                  return (
                    <tr key={pc.key}>
                      <td className="py-2.5 px-4 font-mono font-semibold text-emerald-800 dark:text-emerald-400">
                        {pc.userId}
                      </td>
                      <td className="py-2.5 px-4">{pc.displayName || '-'}</td>
                      <td className="py-2.5 px-4">{getCategoryLabel(pc.role, lang)}</td>
                      <td className="py-2.5 px-4 font-mono text-[11px]">
                        {allowCount || denyCount ? (
                          <span>
                            +{allowCount} allow / -{denyCount} deny
                          </span>
                        ) : (
                          <span className="text-slate-400">Role Default</span>
                        )}
                      </td>
                      {canManageSystem && (
                        <td className="py-2.5 px-4 text-right">
                          {pc.role !== 'super_admin' ? (
                            <button
                              type="button"
                              onClick={() =>
                                setOverrideTarget({
                                  key: pc.userId,
                                  label: `${pc.displayName || pc.userId} (${pc.userId})`,
                                  role: pc.role,
                                })
                              }
                              className="px-2.5 py-1 rounded-md border border-emerald-700 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-medium"
                            >
                              {lang === 'bn' ? 'অনুমতি সম্পাদনা' : 'Edit Permissions'}
                            </button>
                          ) : (
                            <span className="text-slate-400">Full Access</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
                {portalCreds.length === 0 && (
                  <tr>
                    <td colSpan={canManageSystem ? 5 : 4} className="py-6 text-center text-slate-500">
                      {lang === 'bn'
                        ? 'এখনও কোনো পোর্টাল User ID তালিকা পাওয়া যায়নি।'
                        : 'No portal User ID credentials configured yet.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Firebase Auth Users Directory & Role Assignment */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto text-xs">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 text-slate-600 dark:text-slate-400">
              <Link2 className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
              <span>
                {lang === 'bn'
                  ? 'Firebase ইমেইল ব্যবহারকারী: Assigned Role নির্ধারণ করুন এবং শিক্ষক, কর্মচারী বা শিক্ষার্থীর প্রোফাইলের সাথে কানেক্ট করুন।'
                  : 'Firebase Email Users: Assign roles, custom permissions, and connect accounts to Teacher, Staff, or Student profiles.'}
              </span>
            </div>
            <table className="w-full min-w-[780px] text-left">
              <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-3 px-4 font-medium">User</th>
                  <th className="py-3 px-4 font-medium">Email</th>
                  <th className="py-3 px-4 font-medium">Assigned Role</th>
                  <th className="py-3 px-4 font-medium">
                    {lang === 'bn' ? 'প্রোফাইল কানেক্ট (শিক্ষক/কর্মচারী/শিক্ষার্থী)' : 'Connect Profile'}
                  </th>
                  <th className="py-3 px-4 font-medium text-right">
                    {lang === 'bn' ? 'মুছুন / অনুমতি' : 'Actions'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {usersList.map((u) => {
                  const isBootstrap = u.email === BOOTSTRAP_ADMIN_EMAIL;
                  const canDeleteUser =
                    !portalToken &&
                    isAdmin &&
                    !isBootstrap &&
                    u.uid !== user.uid &&
                    (u.role !== 'super_admin' || isSuperAdmin);
                  const currentLink = u.linkedTeacherId
                    ? `tch:${u.linkedTeacherId}`
                    : u.linkedStudentId
                      ? `stu:${u.linkedStudentId}`
                      : 'none';
                  return (
                    <tr key={u.uid}>
                      <td className="py-3 px-4 font-medium">
                        <p>{u.displayName}</p>
                        {isBootstrap && (
                          <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
                            Primary Super Admin
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 font-mono">{u.email}</td>
                      <td className="py-3 px-4">
                        <select
                          disabled={isBootstrap || Boolean(portalToken)}
                          value={u.role}
                          onChange={(e) => handleRoleUpdate(u, e.target.value as UserRole)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-60"
                        >
                          <option value="super_admin" disabled={!canManageSystem}>
                            super_admin
                          </option>
                          <option value="school_admin">school_admin</option>
                          <option value="head_teacher">head_teacher</option>
                          <option value="teacher">teacher</option>
                          <option value="accountant">accountant</option>
                          <option value="receptionist">receptionist</option>
                          <option value="student">student</option>
                          <option value="parent">parent</option>
                          <option value="scanner">scanner</option>
                        </select>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          disabled={Boolean(portalToken)}
                          value={currentLink}
                          onChange={(e) => void handleLinkProfile(u, e.target.value)}
                          className="w-full min-w-[220px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-60"
                        >
                          <option value="none">
                            {lang === 'bn' ? '-- প্রোফাইল সংযুক্ত নয় --' : '-- Not Connected --'}
                          </option>
                          {teachers.length > 0 && (
                            <optgroup label={lang === 'bn' ? 'শিক্ষক ও কর্মচারী (Teachers & Staff)' : 'Teachers & Staff'}>
                              {teachers.map((tch) => (
                                <option key={tch.id} value={`tch:${tch.id}`}>
                                  [{getCategoryLabel(tch.roleType, 'en')}]{' '}
                                  {lang === 'bn' ? tch.nameBn : tch.nameEn} ({tch.teacherCode})
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {students.length > 0 && (
                            <optgroup label={lang === 'bn' ? 'শিক্ষার্থী (Students)' : 'Students'}>
                              {students.map((stu) => (
                                <option key={stu.id} value={`stu:${stu.id}`}>
                                  [Student] {lang === 'bn' ? stu.nameBn : stu.nameEn} ({stu.className}-{stu.section}, {stu.studentCode})
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        {canManageSystem && u.role !== 'super_admin' && (
                          <button
                            type="button"
                            onClick={() =>
                              setOverrideTarget({
                                key: u.uid,
                                label: `${u.displayName} (${u.email})`,
                                role: u.role,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-700 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                          >
                            {lang === 'bn' ? 'অনুমতি' : 'Perms'}
                          </button>
                        )}
                        {canDeleteUser ? (
                          confirmDeleteUserUid === u.uid ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => void handleDeleteUser(u)}
                                className="px-2.5 py-1 rounded-md bg-rose-700 text-white font-medium hover:bg-rose-600 disabled:opacity-50"
                              >
                                {lang === 'bn' ? 'নিশ্চিত' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteUserUid(null)}
                                className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700"
                              >
                                {t('cancel')}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteUserUid(u.uid)}
                              title={t('delete')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{t('delete')}</span>
                            </button>
                          )
                        ) : (
                          !canManageSystem && <span className="text-slate-400">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'audit' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto text-xs">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {lang === 'bn' ? `মোট অডিট লগ: ${auditLogs.length}` : `Audit Logs (${auditLogs.length})`}
            </span>
            {isSuperAdmin && auditLogs.length > 0 && (
              <div className="flex items-center gap-2">
                {!confirmClearAudit ? (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAudit(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-medium"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {lang === 'bn' ? 'সকল লগ মুছুন' : 'Clear All Logs'}
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-rose-600 font-medium">
                      {lang === 'bn' ? 'নিশ্চিত করুন?' : 'Confirm delete all?'}
                    </span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleClearAllAuditLogs()}
                      className="px-2.5 py-1 rounded-md bg-rose-700 text-white font-medium"
                    >
                      {lang === 'bn' ? 'হ্যাঁ, মুছুন' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAudit(false)}
                      className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700"
                    >
                      {t('cancel')}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
          <table className="w-full min-w-[680px] text-left">
            <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-3 px-4 font-medium">Action</th>
                <th className="py-3 px-4 font-medium">Module</th>
                <th className="py-3 px-4 font-medium">Summary</th>
                <th className="py-3 px-4 font-medium">Actor</th>
                {isSuperAdmin && <th className="py-3 px-4 font-medium text-right">Delete</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="py-3 px-4 font-mono font-semibold">{log.action}</td>
                  <td className="py-3 px-4 font-mono">{log.module}</td>
                  <td className="py-3 px-4">{log.summary}</td>
                  <td className="py-3 px-4 font-mono text-slate-500">
                    {log.actorEmail || log.actorUid} ({log.actorRole})
                  </td>
                  {isSuperAdmin && (
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteAuditLog(log)}
                        title={t('delete')}
                        className="p-1.5 rounded-md hover:bg-rose-50 text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {auditLogs.length === 0 && (
                <tr>
                  <td colSpan={isSuperAdmin ? 5 : 4} className="py-10 text-center text-slate-500">
                    {lang === 'bn' ? 'কোনো অডিট লগ নেই।' : 'No audit logs found.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* WhatsApp Direct Send & Number Correction Modal */}
      {waComposeItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSendWaModal}
            className="max-w-lg w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h3 className="text-sm font-bold text-slate-950 dark:text-white">
                  {lang === 'bn'
                    ? `WhatsApp মেসেজ পাঠান — ${waComposeItem.recipientName}`
                    : `Send WhatsApp — ${waComposeItem.recipientName}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setWaComposeItem(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn'
                  ? 'প্রাপকের WhatsApp / মোবাইল নম্বর (যেমন: +88017XXXXXXXX)'
                  : 'Recipient WhatsApp / Phone (e.g. +88017XXXXXXXX)'}
              </label>
              <input
                required
                type="tel"
                value={waComposePhone}
                onChange={(e) => setWaComposePhone(e.target.value)}
                placeholder="+88017XXXXXXXX"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>

            <div>
              <label className="block mb-1 font-medium">
                {lang === 'bn' ? 'বার্তা (Message)' : 'Message'}
              </label>
              <textarea
                required
                rows={4}
                value={waComposeMsg}
                onChange={(e) => setWaComposeMsg(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>

            {waFeedback && (
              <div
                className={`p-3 rounded-lg border ${
                  waFeedback.ok
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                }`}
              >
                {waFeedback.text}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {normalizeWhatsappDigits(waComposePhone) ? (
                <a
                  href={`https://wa.me/${normalizeWhatsappDigits(waComposePhone)}?text=${encodeURIComponent(waComposeMsg)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-600 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-medium"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{lang === 'bn' ? 'WhatsApp অ্যাপে পাঠান' : 'Open in WhatsApp'}</span>
                </a>
              ) : (
                <span className="text-slate-400">
                  {lang === 'bn' ? 'বৈধ নম্বর দিলে সরাসরি লিংক চালু হবে' : 'Enter valid digits for direct link'}
                </span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setWaComposeItem(null)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-medium"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={waSending}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {waSending
                      ? '...'
                      : lang === 'bn'
                        ? 'সংরক্ষণ ও API দিয়ে পাঠান'
                        : 'Save & Dispatch'}
                  </span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Individual User Permission Override Modal (Super/System Admin) */}
      {overrideTarget && canManageSystem && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-2xl w-full max-h-[88vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 text-xs">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-950 dark:text-white">
                  {lang === 'bn' ? 'ব্যক্তিগত অনুমতি নিয়ন্ত্রণ' : 'Individual User Permission Overrides'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {overrideTarget.label} · Role: {getCategoryLabel(overrideTarget.role, lang)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              {PERMISSION_CATALOG.map((perm) => {
                const roleHas = getRoleEffectivePermissions(overrideTarget.role, form).includes(perm.key);
                const ov = form.userPermissionOverrides?.[overrideTarget.key] || {};
                const mode: 'default' | 'allow' | 'deny' = ov.allow?.includes(perm.key)
                  ? 'allow'
                  : ov.deny?.includes(perm.key)
                    ? 'deny'
                    : 'default';

                const setMode = (nextMode: 'default' | 'allow' | 'deny') => {
                  setForm((prev) => {
                    const allOverrides = { ...(prev.userPermissionOverrides || {}) };
                    const cur = allOverrides[overrideTarget.key] || {};
                    const nextAllow = (cur.allow || []).filter((k) => k !== perm.key);
                    const nextDeny = (cur.deny || []).filter((k) => k !== perm.key);
                    if (nextMode === 'allow') nextAllow.push(perm.key);
                    if (nextMode === 'deny') nextDeny.push(perm.key);
                    if (nextAllow.length === 0 && nextDeny.length === 0) {
                      delete allOverrides[overrideTarget.key];
                    } else {
                      allOverrides[overrideTarget.key] = { allow: nextAllow, deny: nextDeny };
                    }
                    return { ...prev, userPermissionOverrides: allOverrides };
                  });
                };

                return (
                  <div
                    key={perm.key}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {lang === 'bn' ? perm.labelBn : perm.labelEn}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        {lang === 'bn' ? 'ডিফল্ট রোল:' : 'Role default:'}{' '}
                        <strong className={roleHas ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}>
                          {roleHas ? (lang === 'bn' ? 'অনুমোদিত' : 'Allowed') : lang === 'bn' ? 'সীমাবদ্ধ' : 'Denied'}
                        </strong>
                      </p>
                    </div>
                    <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
                      {(['default', 'allow', 'deny'] as const).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => setMode(opt)}
                          className={`px-2.5 py-1 font-medium ${
                            mode === opt
                              ? opt === 'allow'
                                ? 'bg-emerald-800 text-white'
                                : opt === 'deny'
                                  ? 'bg-rose-700 text-white'
                                  : 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {opt === 'default'
                            ? lang === 'bn'
                              ? 'ডিফল্ট'
                              : 'Default'
                            : opt === 'allow'
                              ? lang === 'bn'
                                ? 'যোগ (+)'
                                : 'Allow (+)'
                              : lang === 'bn'
                                ? 'বাতিল (-)'
                                : 'Deny (-)'}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 font-medium"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  void persistPermissionsMatrix(
                    form.rolePermissions || {},
                    form.userPermissionOverrides || {},
                    lang === 'bn'
                      ? `${overrideTarget.label}-এর ব্যক্তিগত অনুমতি সংরক্ষিত হয়েছে।`
                      : `Saved custom permissions for ${overrideTarget.label}.`
                  );
                  setOverrideTarget(null);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? '...' : lang === 'bn' ? 'সংরক্ষণ করুন' : 'Save User Permissions'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
