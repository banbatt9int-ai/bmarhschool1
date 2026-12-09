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
  Copy,
} from 'lucide-react';
import { deleteDoc, doc, getDoc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import {
  activeFirebaseConfig,
  auth,
  createFirebaseEmailUser,
  db,
  handleFirestoreError,
  isCustomFirebaseConfig,
  OperationType,
  testFirebaseConfigConnection,
  type FirebaseRuntimeConfig,
} from '../../lib/firebase';
import {
  ALL_PERMISSION_META,
  CONFIGURABLE_PORTAL_ROLES,
  DEFAULT_ROLE_PERMISSIONS,
  formatRoleLabel,
  hasPermission,
  normalizePortalRole,
  resolveUserPermissions,
  sanitizePermissionList,
} from '../../lib/permissions';
import { useT } from '../../i18n/translations';
import { CloudinaryImageUpload } from '../CloudinaryImageUpload';
import {
  formatWhatsappNumber,
  isValidWhatsappPhone,
  normalizeWhatsappDigits,
} from '../../lib/phone';
import {
  DEFAULT_WHATSAPP_TEMPLATES,
  WHATSAPP_TEMPLATE_META,
} from '../../lib/whatsappTemplates';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  type AuditLog,
  type Language,
  type NotificationQueueItem,
  type PermissionKey,
  type QrToken,
  type SchoolSettings,
  type StudentPrivateRecord,
  type TeacherPrivateRecord,
  type UserAccount,
  type UserRole,
} from '../../types/school';

interface PortalCredentialItem {
  userId: string;
  role: string;
  recordId: string;
  linkedStudentId?: string;
  displayName: string;
  className?: string;
  section?: string;
  subject?: string;
  customPermissions?: PermissionKey[];
  customRestrictions?: PermissionKey[];
}

interface SettingsAndLogsViewProps {
  lang: Language;
  user: UserAccount;
  permissions?: Set<PermissionKey>;
  settings: SchoolSettings;
  usersList: UserAccount[];
  students: StudentPrivateRecord[];
  teachers: TeacherPrivateRecord[];
  qrTokens?: QrToken[];
  notifications: NotificationQueueItem[];
  auditLogs: AuditLog[];
  serverCapabilities: { cloudinarySignedReady: boolean; whatsappReady: boolean };
  portalToken?: string | null;
  onPortalRefresh?: () => Promise<void>;
  onCapabilitiesChange?: (caps: {
    cloudinarySignedReady: boolean;
    whatsappReady: boolean;
  }) => void;
}

function buildRolePermDraft(
  configured?: Partial<Record<UserRole, PermissionKey[]>>
): Record<UserRole, PermissionKey[]> {
  const draft = {} as Record<UserRole, PermissionKey[]>;
  for (const r of CONFIGURABLE_PORTAL_ROLES) {
    const raw = configured?.[r];
    draft[r] = Array.isArray(raw)
      ? sanitizePermissionList(raw)
      : [...(DEFAULT_ROLE_PERMISSIONS[r] || [])];
  }
  return draft;
}

export const SettingsAndLogsView: React.FC<SettingsAndLogsViewProps> = ({
  lang,
  user,
  permissions,
  settings,
  usersList,
  students,
  teachers,
  qrTokens = [],
  notifications,
  auditLogs,
  serverCapabilities,
  portalToken,
  onPortalRefresh,
  onCapabilitiesChange,
}) => {
  const t = useT(lang);
  const perms = permissions || resolveUserPermissions(user, settings);
  const usePortalProxy = Boolean(portalToken && !auth.currentUser);
  const isSuperAdmin = user.role === 'super_admin';
  const isAdmin = isSuperAdmin || user.role === 'school_admin';
  const isHeadOrAdmin = isAdmin || user.role === 'head_teacher';
  const canManageSettings = hasPermission(perms, 'manage_settings') && !usePortalProxy;
  const canManagePermissions = hasPermission(perms, 'manage_permissions') || isHeadOrAdmin;

  const [confirmClearWhatsapp, setConfirmClearWhatsapp] = useState(false);
  const [confirmClearAudit, setConfirmClearAudit] = useState(false);
  const [confirmDeleteUserUid, setConfirmDeleteUserUid] = useState<string | null>(null);
  const [waComposeItem, setWaComposeItem] = useState<NotificationQueueItem | null>(null);
  const [waComposePhone, setWaComposePhone] = useState('');
  const [waComposeMsg, setWaComposeMsg] = useState('');
  const [waSending, setWaSending] = useState(false);
  const [waFeedback, setWaFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [subTab, setSubTab] = useState<
    'general' | 'integrations' | 'firebase' | 'whatsapp' | 'roles' | 'audit'
  >(!canManageSettings && canManagePermissions ? 'roles' : 'general');

  // Dynamic RBAC Matrix & Per-User Overrides state
  const [selectedMatrixRole, setSelectedMatrixRole] = useState<UserRole>('teacher');
  const [rolePermDraft, setRolePermDraft] = useState<Record<UserRole, PermissionKey[]>>(() =>
    buildRolePermDraft(settings.rolePermissions)
  );
  const [portalCredentials, setPortalCredentials] = useState<PortalCredentialItem[]>([]);
  const [portalCredsLoading, setPortalCredsLoading] = useState(false);
  const [selectedOverrideKey, setSelectedOverrideKey] = useState<string>('');
  const [overrideAllow, setOverrideAllow] = useState<PermissionKey[]>([]);
  const [overrideDeny, setOverrideDeny] = useState<PermissionKey[]>([]);
  const [savingPerms, setSavingPerms] = useState(false);
  const [showCreateFbUser, setShowCreateFbUser] = useState(false);
  const [creatingFbUser, setCreatingFbUser] = useState(false);
  const [showNewFbPassword, setShowNewFbPassword] = useState(false);
  const [createFbUserError, setCreateFbUserError] = useState<string | null>(null);
  const [fbUserForm, setFbUserForm] = useState({
    displayName: '',
    email: '',
    password: '',
    role: 'teacher' as UserRole,
    linkSelection: 'none',
  });
  const [form, setForm] = useState<SchoolSettings>({
    ...settings,
    weeklyHolidays: settings.weeklyHolidays ?? [5],
    holidayDates: settings.holidayDates ?? [],
    whatsappTemplates: {
      ...DEFAULT_WHATSAPP_TEMPLATES,
      ...(settings.whatsappTemplates || {}),
    },
  });
  const [newHolidayDate, setNewHolidayDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Super Admin Server Integrations State
  const [integrationsLoading, setIntegrationsLoading] = useState(false);
  const [showCloudinarySecret, setShowCloudinarySecret] = useState(false);
  const [showWhatsappToken, setShowWhatsappToken] = useState(false);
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
    });
    setRolePermDraft(buildRolePermDraft(settings.rolePermissions));
  }, [settings]);

  useEffect(() => {
    if (!canManageSettings && canManagePermissions && subTab !== 'roles') {
      setSubTab('roles');
    } else if (!canManagePermissions && subTab === 'roles' && canManageSettings) {
      setSubTab('general');
    }
  }, [canManageSettings, canManagePermissions, subTab]);

  const loadPortalCredentials = async () => {
    if (!canManagePermissions) return;
    setPortalCredsLoading(true);
    try {
      const authToken = portalToken || (await auth.currentUser?.getIdToken().catch(() => null));
      if (!authToken) return;
      const resp = await fetch('/api/admin/portal-credentials', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as { credentials?: PortalCredentialItem[] };
      if (Array.isArray(data.credentials)) {
        setPortalCredentials(data.credentials);
      }
    } catch {
      // ignore fetch errors
    } finally {
      setPortalCredsLoading(false);
    }
  };

  useEffect(() => {
    if (subTab === 'roles' && canManagePermissions) {
      void loadPortalCredentials();
    }
  }, [subTab, canManagePermissions, portalToken]);

  // Synchronize selectedOverrideKey and its allow/deny arrays when user selection changes
  useEffect(() => {
    if (!selectedOverrideKey) {
      setOverrideAllow([]);
      setOverrideDeny([]);
      return;
    }
    const overrides = settings.userPermissionOverrides || {};
    if (selectedOverrideKey.startsWith('fb:')) {
      const uid = selectedOverrideKey.slice(3);
      const target = usersList.find((u) => u.uid === uid);
      const ov = overrides[uid];
      setOverrideAllow(
        sanitizePermissionList([...(ov?.allow || []), ...(target?.customPermissions || [])])
      );
      setOverrideDeny(
        sanitizePermissionList([...(ov?.deny || []), ...(target?.customRestrictions || [])])
      );
    } else if (selectedOverrideKey.startsWith('cred:')) {
      const credId = selectedOverrideKey.slice(5);
      const cred = portalCredentials.find((c) => c.userId === credId);
      const ov = overrides[credId] || overrides[credId.toLowerCase()];
      setOverrideAllow(
        sanitizePermissionList([...(ov?.allow || []), ...(cred?.customPermissions || [])])
      );
      setOverrideDeny(
        sanitizePermissionList([...(ov?.deny || []), ...(cred?.customRestrictions || [])])
      );
    }
  }, [selectedOverrideKey, settings.userPermissionOverrides, usersList, portalCredentials]);

  useEffect(() => {
    if (!isSuperAdmin || subTab !== 'integrations') return;
    let cancelled = false;

    const loadIntegrations = async () => {
      setIntegrationsLoading(true);
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (!idToken) return;
        const resp = await fetch('/api/admin/integrations', {
          headers: { Authorization: `Bearer ${idToken}` },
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
  }, [isSuperAdmin, subTab]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMessage(null);
    try {
      const batch = writeBatch(db);
      const now = serverTimestamp();
      batch.set(doc(db, 'school_settings', 'main'), {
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
        ...(settings.rolePermissions ? { rolePermissions: settings.rolePermissions } : {}),
        ...(settings.userPermissionOverrides
          ? { userPermissionOverrides: settings.userPermissionOverrides }
          : {}),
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
      handleFirestoreError(err, OperationType.WRITE, 'school_settings/main');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveIntegrations = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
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
        }),
      });

      const result = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        cloudinarySignedReady?: boolean;
        whatsappReady?: boolean;
        hasCloudinaryApiSecret?: boolean;
        cloudinaryApiSecretMasked?: string;
        hasWhatsappCloudToken?: boolean;
        whatsappCloudTokenMasked?: string;
      };

      if (!resp.ok || !result.ok) {
        throw new Error(result.error || 'Failed to save integration credentials.');
      }

      // Sync non-secret public Cloudinary settings & immutable audit log to Firestore
      const batch = writeBatch(db);
      const now = serverTimestamp();
      const publicCloudName =
        integForm.viteCloudinaryCloudName.trim() || integForm.cloudinaryCloudName.trim();
      batch.set(doc(db, 'school_settings', 'main'), {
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
        cloudinaryCloudName: publicCloudName,
        cloudinaryUploadPreset: integForm.cloudinaryUploadPreset.trim(),
        whatsappEnabled: Boolean(form.whatsappEnabled),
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
        updatedBy: user.uid,
        updatedAt: now,
      });
      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'UPDATE_INTEGRATION_SECRETS',
        module: 'integrations',
        targetId: 'cloudinary_whatsapp',
        summary: `Updated Cloudinary (${publicCloudName || 'unset'}) and WhatsApp Cloud configuration`,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });
      await batch.commit();

      setIntegForm((prev) => ({
        ...prev,
        cloudinaryApiSecret: '',
        whatsappCloudToken: '',
        hasCloudinaryApiSecret: Boolean(result.hasCloudinaryApiSecret),
        cloudinaryApiSecretMasked: result.cloudinaryApiSecretMasked || '',
        hasWhatsappCloudToken: Boolean(result.hasWhatsappCloudToken),
        whatsappCloudTokenMasked: result.whatsappCloudTokenMasked || '',
      }));

      onCapabilitiesChange?.({
        cloudinarySignedReady: Boolean(result.cloudinarySignedReady),
        whatsappReady: Boolean(result.whatsappReady),
      });

      setStatusMessage({
        ok: true,
        text:
          lang === 'bn'
            ? 'Cloudinary ও WhatsApp কনফিগারেশন নিরাপদভাবে সার্ভারে সংরক্ষিত হয়েছে।'
            : 'Cloudinary & WhatsApp configuration securely saved on server.',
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
    if (!isSuperAdmin) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error('Authentication token unavailable.');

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
    if (!isSuperAdmin) return;
    setSaving(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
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

  const handleCopyRulesFile = async () => {
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) return;
      const resp = await fetch('/api/firebase-rules', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!resp.ok) throw new Error('Unable to load firestore.rules');
      const data = (await resp.json()) as { rules?: string };
      if (!data.rules || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(data.rules);
      setStatusMessage({
        ok: true,
        text:
          lang === 'bn'
            ? 'firestore.rules ক্লিপবোর্ডে কপি হয়েছে! Firebase Console -> Firestore Database -> Rules-এ পেস্ট করে Publish করুন।'
            : 'Copied firestore.rules! Paste and Publish it in Firebase Console -> Firestore Database -> Rules.',
      });
    } catch {
      setStatusMessage({
        ok: false,
        text:
          lang === 'bn'
            ? 'ক্লিপবোর্ডে কপি করা যায়নি। প্রজেক্টের firestore.rules ফাইলটি ব্যবহার করুন।'
            : 'Could not copy automatically. Copy directly from firestore.rules in the project.',
      });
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

  const handleCreateFirebaseUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || usePortalProxy) return;
    setCreateFbUserError(null);
    const emailTrim = fbUserForm.email.trim();
    const displayNameTrim = fbUserForm.displayName.trim();
    const passwordTrim = fbUserForm.password;
    if (!emailTrim || !emailTrim.includes('@')) {
      setCreateFbUserError(
        lang === 'bn' ? 'সঠিক ইমেইল ঠিকানা দিন।' : 'Please enter a valid email address.'
      );
      return;
    }
    if (passwordTrim.length < 6) {
      setCreateFbUserError(
        lang === 'bn'
          ? 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।'
          : 'Password must be at least 6 characters.'
      );
      return;
    }
    if (fbUserForm.role === 'super_admin' && !isSuperAdmin) {
      setCreateFbUserError(
        lang === 'bn'
          ? 'শুধুমাত্র Super Admin নতুন Super Admin তৈরি করতে পারেন।'
          : 'Only Super Admin can create a super_admin user.'
      );
      return;
    }

    setCreatingFbUser(true);
    try {
      const created = await createFirebaseEmailUser(emailTrim, passwordTrim);
      const batch = writeBatch(db);
      const now = serverTimestamp();

      let linkedStudentId = '';
      let linkedTeacherId = '';
      if (fbUserForm.linkSelection.startsWith('stu:')) {
        linkedStudentId = fbUserForm.linkSelection.slice(4);
        const stu = students.find((s) => s.id === linkedStudentId);
        if (stu) {
          if (fbUserForm.role === 'parent') {
            batch.update(doc(db, 'students', stu.id), {
              parentUid: created.uid,
              updatedAt: now,
            });
          } else {
            batch.update(doc(db, 'students', stu.id), {
              ownerUid: created.uid,
              updatedAt: now,
            });
            qrTokens
              .filter((q) => q.studentId === stu.id && q.active)
              .forEach((q) => {
                batch.update(doc(db, 'qr_tokens', q.id), {
                  ownerUid: created.uid,
                  updatedAt: now,
                });
              });
          }
        }
      } else if (fbUserForm.linkSelection.startsWith('tch:')) {
        linkedTeacherId = fbUserForm.linkSelection.slice(4);
        const tch = teachers.find((item) => item.id === linkedTeacherId);
        if (tch) {
          batch.update(doc(db, 'teachers', tch.id), {
            ownerUid: created.uid,
            updatedAt: now,
          });
          qrTokens
            .filter((q) => q.studentId === tch.id && q.active)
            .forEach((q) => {
              batch.update(doc(db, 'qr_tokens', q.id), {
                ownerUid: created.uid,
                updatedAt: now,
              });
            });
        }
      }

      const finalDisplayName = (displayNameTrim || emailTrim.split('@')[0] || 'User').slice(0, 160);
      batch.set(doc(db, 'users', created.uid), {
        uid: created.uid,
        displayName: finalDisplayName,
        email: created.email,
        role: fbUserForm.role,
        linkedStudentId,
        linkedTeacherId,
        photoUrl: '',
        createdAt: now,
        updatedAt: now,
      });

      if (fbUserForm.role === 'school_admin' || fbUserForm.role === 'super_admin') {
        batch.set(doc(db, 'admins', created.uid), {
          uid: created.uid,
          email: created.email,
          createdAt: now,
        });
      }

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'CREATE_FIREBASE_USER',
        module: 'users',
        targetId: created.uid,
        summary: `Created Firebase Email/Password account ${created.email} (${fbUserForm.role})`.slice(0, 500),
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();
      setFbUserForm({
        displayName: '',
        email: '',
        password: '',
        role: 'teacher',
        linkSelection: 'none',
      });
      setShowCreateFbUser(false);
      setShowNewFbPassword(false);
      setStatusMessage({
        ok: true,
        text:
          lang === 'bn'
            ? `${created.email} (${formatRoleLabel(fbUserForm.role, lang)}) অ্যাকাউন্ট তৈরি হয়েছে।`
            : `Created Firebase account ${created.email} (${formatRoleLabel(fbUserForm.role, lang)}).`,
      });
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code || '')
          : '';
      if (code === 'auth/operation-not-allowed') {
        setCreateFbUserError(
          lang === 'bn'
            ? 'Firebase Console -> Authentication -> Sign-in method থেকে Email/Password প্রোভাইডার চালু করুন।'
            : 'Enable Email/Password provider in Firebase Console -> Authentication -> Sign-in method.'
        );
      } else if (code === 'auth/email-already-in-use') {
        setCreateFbUserError(
          lang === 'bn'
            ? 'এই ইমেইলটি আগে থেকেই Firebase Auth-এ নিবন্ধিত।'
            : 'This email is already registered in Firebase Auth.'
        );
      } else {
        setCreateFbUserError(err instanceof Error ? err.message : 'Failed to create Firebase user.');
      }
    } finally {
      setCreatingFbUser(false);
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

  const toggleRolePermission = (role: UserRole, key: PermissionKey) => {
    setRolePermDraft((prev) => {
      const current = prev[role] || [];
      const exists = current.includes(key);
      const nextList = exists ? current.filter((k) => k !== key) : [...current, key];
      return { ...prev, [role]: sanitizePermissionList(nextList) };
    });
  };

  const handleSaveRolePermissions = async (overrideDraft?: Record<UserRole, PermissionKey[]>) => {
    if (!canManagePermissions) return;
    setSavingPerms(true);
    setStatusMessage(null);
    const source = overrideDraft || rolePermDraft;
    const cleanedMap: Record<string, PermissionKey[]> = {};
    for (const r of CONFIGURABLE_PORTAL_ROLES) {
      cleanedMap[r] = sanitizePermissionList(source[r] || []);
    }

    try {
      const authToken = portalToken || (await auth.currentUser?.getIdToken().catch(() => null));
      if (authToken) {
        const resp = await fetch('/api/admin/portal-permissions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ rolePermissions: cleanedMap }),
        });
        if (!resp.ok) {
          const data = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || 'Failed to update role permissions.');
        }
      }

      if (auth.currentUser) {
        await updateDoc(doc(db, 'school_settings', 'main'), {
          rolePermissions: cleanedMap,
          updatedBy: auth.currentUser.uid,
          updatedAt: serverTimestamp(),
        });
      } else if (usePortalProxy) {
        await onPortalRefresh?.();
      }

      setStatusMessage({
        ok: true,
        text:
          lang === 'bn'
            ? 'সকল ভূমিকার (Role) অনুমতি ও সীমাবদ্ধতা সংরক্ষিত হয়েছে।'
            : 'Dynamic role permissions & restrictions saved.',
      });
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to update role permissions.',
      });
    } finally {
      setSavingPerms(false);
    }
  };

  const handleResetSelectedRoleDefault = async () => {
    const nextDraft = {
      ...rolePermDraft,
      [selectedMatrixRole]: [...(DEFAULT_ROLE_PERMISSIONS[selectedMatrixRole] || [])],
    };
    setRolePermDraft(nextDraft);
    await handleSaveRolePermissions(nextDraft);
  };

  const setUserOverrideMode = (key: PermissionKey, mode: 'default' | 'allow' | 'deny') => {
    setOverrideAllow((prev) => prev.filter((k) => k !== key));
    setOverrideDeny((prev) => prev.filter((k) => k !== key));
    if (mode === 'allow') {
      setOverrideAllow((prev) => [...prev, key]);
    } else if (mode === 'deny') {
      setOverrideDeny((prev) => [...prev, key]);
    }
  };

  const handleSaveUserOverrides = async () => {
    if (!canManagePermissions || !selectedOverrideKey) return;
    setSavingPerms(true);
    setStatusMessage(null);

    const cleanAllow = sanitizePermissionList(overrideAllow);
    const cleanDeny = sanitizePermissionList(overrideDeny);
    const nextOverrides: Record<string, { allow?: PermissionKey[]; deny?: PermissionKey[] }> = {
      ...(settings.userPermissionOverrides || {}),
    };

    const isFb = selectedOverrideKey.startsWith('fb:');
    const rawKey = isFb
      ? selectedOverrideKey.slice(3)
      : selectedOverrideKey.slice(5).trim().toLowerCase();

    if (cleanAllow.length === 0 && cleanDeny.length === 0) {
      delete nextOverrides[rawKey];
    } else {
      nextOverrides[rawKey] = {
        ...(cleanAllow.length > 0 ? { allow: cleanAllow } : {}),
        ...(cleanDeny.length > 0 ? { deny: cleanDeny } : {}),
      };
    }

    try {
      const authToken = portalToken || (await auth.currentUser?.getIdToken().catch(() => null));
      if (authToken) {
        const bodyPayload: Record<string, unknown> = {
          userPermissionOverrides: nextOverrides,
        };
        if (!isFb) {
          bodyPayload.portalCredentialUserId = selectedOverrideKey.slice(5);
          bodyPayload.customPermissions = cleanAllow;
          bodyPayload.customRestrictions = cleanDeny;
        }
        const resp = await fetch('/api/admin/portal-permissions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify(bodyPayload),
        });
        if (!resp.ok) {
          const data = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error || 'Failed to save individual permissions.');
        }
      }

      if (auth.currentUser) {
        await updateDoc(doc(db, 'school_settings', 'main'), {
          userPermissionOverrides: nextOverrides,
          updatedBy: auth.currentUser.uid,
          updatedAt: serverTimestamp(),
        });
        if (isFb && isAdmin) {
          await updateDoc(doc(db, 'users', rawKey), {
            customPermissions: cleanAllow,
            customRestrictions: cleanDeny,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }

      await loadPortalCredentials();
      if (usePortalProxy) {
        await onPortalRefresh?.();
      }

      setStatusMessage({
        ok: true,
        text:
          lang === 'bn'
            ? 'ব্যক্তিগত ব্যবহারকারীর বিশেষ অনুমতি ও সীমাবদ্ধতা সংরক্ষিত হয়েছে।'
            : 'Individual user capabilities and restrictions saved.',
      });
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to save user overrides.',
      });
    } finally {
      setSavingPerms(false);
    }
  };

  const handleDeleteNotification = async (item: NotificationQueueItem) => {
    if (!isAdmin) return;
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
      for (let i = 0; i < notifications.length; i += 400) {
        const batch = writeBatch(db);
        notifications.slice(i, i + 400).forEach((n) => {
          batch.delete(doc(db, 'notification_queue', n.id));
        });
        await batch.commit();
      }
      setConfirmClearWhatsapp(false);
      setStatusMessage({
        ok: true,
        text: lang === 'bn' ? 'WhatsApp Queue খালি করা হয়েছে।' : 'WhatsApp Queue cleared.',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'notification_queue');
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
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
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
    if (!isValidWhatsappPhone(item.recipientPhone)) {
      openWaCompose(item);
      return;
    }
    try {
      const formattedPhone = formatWhatsappNumber(item.recipientPhone);
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) return;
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
      const batch = writeBatch(db);
      batch.update(doc(db, 'notification_queue', item.id), {
        recipientPhone: formattedPhone.slice(0, 40),
        status: result.status || 'Pending',
        errorReason: (result.errorReason || '').slice(0, 300),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notification_queue/${item.id}`);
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
              isSuperAdmin && !usePortalProxy,
            ],
            [
              'firebase',
              lang === 'bn' ? 'Firebase ব্যবস্থা' : 'Firebase Config',
              isSuperAdmin && !usePortalProxy,
            ],
            ['whatsapp', 'WhatsApp Queue', canManageSettings],
            ['roles', lang === 'bn' ? 'ব্যবহারকারী ও অনুমতি' : 'User Roles & Permissions', canManagePermissions],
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

      {subTab === 'general' && canManageSettings && (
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

          {/* সকল প্রকার WhatsApp মেসেজ নমুনা (Editable WhatsApp Message Templates) */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {lang === 'bn'
                      ? 'সকল প্রকার WhatsApp মেসেজের নমুনা (Templates)'
                      : 'WhatsApp Message Templates (All Alerts)'}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'bn'
                      ? 'প্রয়োজন অনুযায়ী প্রতিটি WhatsApp মেসেজের নমুনা সংশোধন করুন। প্লেসহোল্ডার ({name}, {date} ইত্যাদি) অপরিবর্তিত রাখলে স্বয়ংক্রিয় তথ্য বসবে।'
                      : 'Customize every WhatsApp alert template below. Keep placeholders like {name}, {date} to auto-fill live data.'}
                  </p>
                </div>
              </div>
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

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {WHATSAPP_TEMPLATE_META.map((meta) => {
                const currentVal =
                  form.whatsappTemplates?.[meta.key] ?? DEFAULT_WHATSAPP_TEMPLATES[meta.key];
                return (
                  <div
                    key={meta.key}
                    className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="font-semibold text-slate-800 dark:text-slate-200">
                        {lang === 'bn' ? meta.labelBn : meta.labelEn}
                      </label>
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
                  ? 'উপস্থিতি ও মূল্যায়নের জন্য WhatsApp Queue সক্রিয় রাখুন'
                  : 'Enable WhatsApp Queue Notifications'}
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

      {subTab === 'integrations' && isSuperAdmin && (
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

      {subTab === 'firebase' && isSuperAdmin && (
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

            <button
              type="button"
              onClick={() => void handleCopyRulesFile()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Copy className="w-3.5 h-3.5" />
              {lang === 'bn' ? 'firestore.rules কপি করুন' : 'Copy firestore.rules'}
            </button>
          </div>
        </form>
      )}

      {subTab === 'whatsapp' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto text-xs">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                Meta WhatsApp Cloud API:{' '}
                <strong>
                  {serverCapabilities.whatsappReady ? 'Connected' : 'Pending Configuration'}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => setSubTab('general')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-medium"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                {lang === 'bn' ? 'মেসেজ নমুনা সম্পাদনা করুন' : 'Edit Message Templates'}
              </button>
            </div>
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
          <table className="w-full min-w-[740px] text-left">
            <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-3 px-4 font-medium">Recipient</th>
                <th className="py-3 px-4 font-medium">Template</th>
                <th className="py-3 px-4 font-medium">Message</th>
                <th className="py-3 px-4 font-medium">Status &amp; WhatsApp</th>
                <th className="py-3 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {notifications.map((n) => {
                const phoneValid = isValidWhatsappPhone(n.recipientPhone);
                return (
                  <tr key={n.id}>
                    <td className="py-3 px-4">
                      <p className="font-semibold">{n.recipientName}</p>
                      <p
                        className={`font-mono ${
                          phoneValid
                            ? 'text-slate-500'
                            : 'text-rose-600 dark:text-rose-400 font-semibold'
                        }`}
                      >
                        {n.recipientPhone || '-'}
                        {!phoneValid && (
                          <span className="ml-1.5 text-[10px]">
                            ({lang === 'bn' ? 'অসম্পূর্ণ নম্বর' : 'Incomplete'})
                          </span>
                        )}
                      </p>
                    </td>
                    <td className="py-3 px-4 font-mono">{n.templateType}</td>
                    <td className="py-3 px-4 max-w-md">
                      {lang === 'bn' ? n.messageBn : n.messageEn}
                      {n.errorReason && (
                        <p className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
                          {n.errorReason}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className="inline-flex flex-wrap items-center gap-2">
                        <span
                          className={`font-semibold ${
                            n.status === 'Sent' || n.status === 'Delivered'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : n.status === 'Failed'
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {n.status}
                        </span>
                        <button
                          type="button"
                          onClick={() => openWaCompose(n)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-700 text-white hover:bg-emerald-600 text-[11px] font-medium whitespace-nowrap"
                        >
                          <MessageCircle className="w-3 h-3" />
                          <span>WhatsApp</span>
                        </button>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {n.status !== 'Delivered' && (
                          <button
                            type="button"
                            onClick={() => void handleRetryNotification(n)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700"
                          >
                            <RefreshCw className="w-3 h-3" /> Retry
                          </button>
                        )}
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
              {notifications.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-500">
                    No notifications queued yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'roles' && canManagePermissions && (
        <div className="space-y-6 text-xs">
          {/* 1. Dynamic Role Permissions & Restrictions Matrix */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
                  <Shield className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                  <span>
                    {lang === 'bn'
                      ? 'ভূমিকাভিত্তিক কাজ ও সীমাবদ্ধতা (Dynamic Role Permissions)'
                      : 'Role-Based Capabilities & Restrictions'}
                  </span>
                </h2>
                <p className="text-slate-500 mt-0.5">
                  {lang === 'bn'
                    ? 'School Admin, Head Teacher ও Super Admin যেকোনো ভূমিকার জন্য যেকোনো কাজ যোগ বা বাতিল করতে পারবেন।'
                    : 'Add or revoke capabilities and restrictions for any portal role dynamically.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={savingPerms}
                  onClick={() => void handleResetSelectedRoleDefault()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{lang === 'bn' ? 'ডিফল্ট ফিরিয়ে আনুন' : 'Reset Role Default'}</span>
                </button>
                <button
                  type="button"
                  disabled={savingPerms}
                  onClick={() => void handleSaveRolePermissions()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 font-semibold disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {savingPerms
                      ? '...'
                      : lang === 'bn'
                        ? 'ভূমিকার অনুমতি সংরক্ষণ করুন'
                        : 'Save Role Permissions'}
                  </span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/80">
              {CONFIGURABLE_PORTAL_ROLES.map((r) => {
                const count = (rolePermDraft[r] || []).length;
                return (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setSelectedMatrixRole(r)}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                      selectedMatrixRole === r
                        ? 'bg-emerald-900 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-900/60'
                    }`}
                  >
                    {formatRoleLabel(r, lang)} ({count})
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {ALL_PERMISSION_META.map((permMeta) => {
                const currentList = rolePermDraft[selectedMatrixRole] || [];
                const checked = currentList.includes(permMeta.key);
                const isDefault = (DEFAULT_ROLE_PERMISSIONS[selectedMatrixRole] || []).includes(
                  permMeta.key
                );
                return (
                  <label
                    key={permMeta.key}
                    className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                      checked
                        ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleRolePermission(selectedMatrixRole, permMeta.key)}
                      className="mt-0.5 w-4 h-4 accent-emerald-800"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {lang === 'bn' ? permMeta.labelBn : permMeta.labelEn}
                      </p>
                      <p className="font-mono text-[10px] text-slate-500 mt-0.5">
                        {permMeta.key} · {permMeta.group}
                        {isDefault ? (lang === 'bn' ? ' · ডিফল্ট' : ' · default') : ''}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* 2. Per-User Custom Permissions & Restrictions */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-950 dark:text-white">
                  {lang === 'bn'
                    ? 'ব্যক্তিগত ব্যবহারকারীর বিশেষ অনুমতি বা সীমাবদ্ধতা (Per-User Override)'
                    : 'Individual User Capabilities & Restrictions'}
                </h2>
                <p className="text-slate-500 mt-0.5">
                  {lang === 'bn'
                    ? 'যেকোনো নির্দিষ্ট শিক্ষক, হিসাবরক্ষক, রিসেপশনিস্ট, শিক্ষার্থী, অভিভাবক বা স্ক্যানারের জন্য আলাদাভাবে অনুমতি যোগ বা বাতিল করুন।'
                    : 'Grant extra capabilities or restrict specific modules for any individual Portal ID or Firebase user.'}
                </p>
              </div>
              <button
                type="button"
                disabled={savingPerms || !selectedOverrideKey}
                onClick={() => void handleSaveUserOverrides()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 font-semibold disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {savingPerms
                    ? '...'
                    : lang === 'bn'
                      ? 'ব্যবহারকারীর অনুমতি সংরক্ষণ করুন'
                      : 'Save User Overrides'}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-center">
              <select
                value={selectedOverrideKey}
                onChange={(e) => setSelectedOverrideKey(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="">
                  {lang === 'bn'
                    ? '-- নির্দিষ্ট ব্যবহারকারী নির্বাচন করুন --'
                    : '-- Select User Account / Portal ID --'}
                </option>
                {portalCredentials.length > 0 && (
                  <optgroup
                    label={
                      lang === 'bn'
                        ? 'পোর্টাল ইউজার আইডি (ID + Password)'
                        : 'Portal Credential Users (ID + Password)'
                    }
                  >
                    {portalCredentials.map((c) => (
                      <option key={`cred:${c.userId}`} value={`cred:${c.userId}`}>
                        [{formatRoleLabel(c.role, lang)}] {c.displayName} (ID: {c.userId})
                      </option>
                    ))}
                  </optgroup>
                )}
                {usersList.length > 0 && (
                  <optgroup label={lang === 'bn' ? 'Firebase ব্যবহারকারী' : 'Firebase Accounts'}>
                    {usersList
                      .filter((u) => u.email !== BOOTSTRAP_ADMIN_EMAIL)
                      .map((u) => (
                        <option key={`fb:${u.uid}`} value={`fb:${u.uid}`}>
                          [{formatRoleLabel(u.role, lang)}] {u.displayName} ({u.email})
                        </option>
                      ))}
                  </optgroup>
                )}
              </select>

              <div className="flex items-center justify-between gap-2 text-slate-500">
                <span>
                  {portalCredsLoading
                    ? lang === 'bn'
                      ? 'পোর্টাল আইডি তালিকা লোড হচ্ছে...'
                      : 'Loading portal credentials...'
                    : lang === 'bn'
                      ? `মোট পোর্টাল আইডি: ${portalCredentials.length} · Firebase অ্যাকাউন্ট: ${usersList.length}`
                      : `Portal IDs: ${portalCredentials.length} · Firebase Users: ${usersList.length}`}
                </span>
                <button
                  type="button"
                  onClick={() => void loadPortalCredentials()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>{lang === 'bn' ? 'রিফ্রেশ' : 'Refresh'}</span>
                </button>
              </div>
            </div>

            {selectedOverrideKey && (() => {
              const targetRoleRaw = selectedOverrideKey.startsWith('fb:')
                ? usersList.find((u) => u.uid === selectedOverrideKey.slice(3))?.role
                : portalCredentials.find((c) => c.userId === selectedOverrideKey.slice(5))?.role;
              const targetRole = normalizePortalRole(targetRoleRaw);
              const roleDefaults = rolePermDraft[targetRole] || [];

              return (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-2">
                  {ALL_PERMISSION_META.map((permMeta) => {
                    const mode: 'allow' | 'deny' | 'default' = overrideAllow.includes(permMeta.key)
                      ? 'allow'
                      : overrideDeny.includes(permMeta.key)
                        ? 'deny'
                        : 'default';
                    const roleHas = roleDefaults.includes(permMeta.key);
                    return (
                      <div
                        key={permMeta.key}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 dark:text-white truncate">
                            {lang === 'bn' ? permMeta.labelBn : permMeta.labelEn}
                          </p>
                          <p className="font-mono text-[10px] text-slate-500">
                            {lang === 'bn' ? 'রোল ডিফল্ট:' : 'Role:'}{' '}
                            <span className={roleHas ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'}>
                              {roleHas ? 'Allow' : 'Denied'}
                            </span>
                          </p>
                        </div>
                        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden shrink-0">
                          <button
                            type="button"
                            onClick={() => setUserOverrideMode(permMeta.key, 'default')}
                            className={`px-2 py-1 text-[10px] font-medium ${
                              mode === 'default'
                                ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900'
                                : 'text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            {lang === 'bn' ? 'ডিফল্ট' : 'Default'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setUserOverrideMode(permMeta.key, 'allow')}
                            className={`px-2 py-1 text-[10px] font-medium ${
                              mode === 'allow'
                                ? 'bg-emerald-700 text-white'
                                : 'text-slate-500 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                            }`}
                          >
                            {lang === 'bn' ? 'অনুমতি (+)' : 'Allow'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setUserOverrideMode(permMeta.key, 'deny')}
                            className={`px-2 py-1 text-[10px] font-medium ${
                              mode === 'deny'
                                ? 'bg-rose-700 text-white'
                                : 'text-slate-500 hover:bg-rose-50 dark:hover:bg-rose-950/30'
                            }`}
                          >
                            {lang === 'bn' ? 'বাতিল (-)' : 'Restrict'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>

          {/* 3. Active Portal Credential Users (Non-Firebase Login IDs) */}
          {portalCredentials.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {lang === 'bn'
                    ? `পোর্টাল আইডি ও পাসওয়ার্ড ব্যবহারকারী (${portalCredentials.length} জন — Firebase ছাড়াই প্রবেশযোগ্য)`
                    : `Portal ID+Password Accounts (${portalCredentials.length})`}
                </span>
              </div>
              <table className="w-full min-w-[680px] text-left">
                <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Email / User ID</th>
                    <th className="py-2.5 px-4 font-medium">{lang === 'bn' ? 'নাম' : 'Display Name'}</th>
                    <th className="py-2.5 px-4 font-medium">{lang === 'bn' ? 'ধরন / ভূমিকা' : 'Role'}</th>
                    <th className="py-2.5 px-4 font-medium">{lang === 'bn' ? 'বিশেষ অনুমতি/সীমাবদ্ধতা' : 'Overrides'}</th>
                    <th className="py-2.5 px-4 font-medium text-right">{lang === 'bn' ? 'নিয়ন্ত্রণ' : 'Configure'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {portalCredentials.map((c) => {
                    const ov =
                      settings.userPermissionOverrides?.[c.userId] ||
                      settings.userPermissionOverrides?.[c.userId.toLowerCase()];
                    const allowCnt = new Set([
                      ...(ov?.allow || []),
                      ...(c.customPermissions || []),
                    ]).size;
                    const denyCnt = new Set([
                      ...(ov?.deny || []),
                      ...(c.customRestrictions || []),
                    ]).size;
                    return (
                      <tr key={c.userId}>
                        <td className="py-2.5 px-4 font-mono font-semibold">{c.userId}</td>
                        <td className="py-2.5 px-4">{c.displayName}</td>
                        <td className="py-2.5 px-4">{formatRoleLabel(c.role, lang)}</td>
                        <td className="py-2.5 px-4 font-mono">
                          {allowCnt > 0 && (
                            <span className="text-emerald-700 dark:text-emerald-400 mr-2">
                              +{allowCnt} Allow
                            </span>
                          )}
                          {denyCnt > 0 && (
                            <span className="text-rose-600 dark:text-rose-400">
                              -{denyCnt} Restrict
                            </span>
                          )}
                          {allowCnt === 0 && denyCnt === 0 && (
                            <span className="text-slate-400">
                              {lang === 'bn' ? 'রোল ডিফল্ট' : 'Role Default'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedOverrideKey(`cred:${c.userId}`)}
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium"
                          >
                            {lang === 'bn' ? 'অনুমতি সম্পাদনা' : 'Edit Overrides'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* 4. Firebase Email/Password Account Registry */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-slate-600 dark:text-slate-400">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
                <span>
                  {lang === 'bn'
                    ? 'Firebase Email/Password অ্যাকাউন্ট তৈরি করুন, ভূমিকা নির্ধারণ করুন এবং প্রোফাইলের সাথে কানেক্ট করুন।'
                    : 'Manage Firebase Email/Password user roles and connect accounts directly to Teacher, Staff, or Student profiles.'}
                </span>
              </div>
              {isAdmin && !usePortalProxy && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopyRulesFile()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{lang === 'bn' ? 'firestore.rules কপি' : 'Copy Rules'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateFbUserError(null);
                      setShowCreateFbUser((v) => !v);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-900 text-white text-xs font-medium hover:bg-emerald-800 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>
                      {lang === 'bn' ? 'নতুন Firebase ইউজার' : 'New Firebase User'}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {showCreateFbUser && isAdmin && !usePortalProxy && (
              <form
                onSubmit={handleCreateFirebaseUser}
                className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                      {lang === 'bn' ? 'নাম (Display Name)' : 'Display Name'}
                    </label>
                    <input
                      required
                      value={fbUserForm.displayName}
                      onChange={(e) => setFbUserForm({ ...fbUserForm, displayName: e.target.value })}
                      placeholder={lang === 'bn' ? 'যেমন: মো. করিম / Gate Scanner' : 'e.g. Karim / Gate Scanner'}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                      Email *
                    </label>
                    <input
                      type="email"
                      required
                      value={fbUserForm.email}
                      onChange={(e) => setFbUserForm({ ...fbUserForm, email: e.target.value })}
                      placeholder="user@school.edu"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                      {lang === 'bn' ? 'পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর) *' : 'Password (min 6 chars) *'}
                    </label>
                    <div className="relative">
                      <input
                        type={showNewFbPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={fbUserForm.password}
                        onChange={(e) => setFbUserForm({ ...fbUserForm, password: e.target.value })}
                        placeholder="••••••"
                        className="w-full pl-3 pr-10 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewFbPassword((prev) => !prev)}
                        aria-label={
                          showNewFbPassword
                            ? lang === 'bn'
                              ? 'পাসওয়ার্ড লুকান'
                              : 'Hide password'
                            : lang === 'bn'
                              ? 'পাসওয়ার্ড দেখুন'
                              : 'Show password'
                        }
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        {showNewFbPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                      {lang === 'bn' ? 'ভূমিকা (Role)' : 'Assigned Role'}
                    </label>
                    <select
                      value={fbUserForm.role}
                      onChange={(e) => setFbUserForm({ ...fbUserForm, role: e.target.value as UserRole })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="teacher">{formatRoleLabel('teacher', lang)} (teacher)</option>
                      <option value="accountant">{formatRoleLabel('accountant', lang)} (accountant)</option>
                      <option value="receptionist">{formatRoleLabel('receptionist', lang)} (receptionist)</option>
                      <option value="parent">{formatRoleLabel('parent', lang)} (parent)</option>
                      <option value="scanner_device">{formatRoleLabel('scanner_device', lang)} (scanner_device)</option>
                      <option value="student">{formatRoleLabel('student', lang)} (student)</option>
                      <option value="head_teacher">{formatRoleLabel('head_teacher', lang)} (head_teacher)</option>
                      <option value="school_admin">{formatRoleLabel('school_admin', lang)} (school_admin)</option>
                      {isSuperAdmin && (
                        <option value="super_admin">{formatRoleLabel('super_admin', lang)} (super_admin)</option>
                      )}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block mb-1 font-medium text-slate-700 dark:text-slate-300">
                      {lang === 'bn' ? 'প্রোফাইল সংযোগ (ঐচ্ছিক)' : 'Connect Profile (Optional)'}
                    </label>
                    <select
                      value={fbUserForm.linkSelection}
                      onChange={(e) => setFbUserForm({ ...fbUserForm, linkSelection: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="none">
                        {lang === 'bn' ? '-- প্রোফাইল সংযুক্ত নয় --' : '-- Not Connected --'}
                      </option>
                      {teachers.length > 0 && (
                        <optgroup label={lang === 'bn' ? 'শিক্ষক ও কর্মচারী (Teachers & Staff)' : 'Teachers & Staff'}>
                          {teachers.map((tch) => (
                            <option key={tch.id} value={`tch:${tch.id}`}>
                              [{formatRoleLabel(tch.roleType, lang)}] {lang === 'bn' ? tch.nameBn : tch.nameEn} ({tch.teacherCode})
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
                  </div>
                </div>

                {createFbUserError && (
                  <p className="text-rose-600 dark:text-rose-400 font-medium">{createFbUserError}</p>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreateFbUser(false);
                      setShowNewFbPassword(false);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-medium"
                  >
                    {t('cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={creatingFbUser}
                    className="px-4 py-1.5 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {creatingFbUser
                      ? '...'
                      : lang === 'bn'
                        ? 'Firebase অ্যাকাউন্ট তৈরি করুন'
                        : 'Create Account'}
                  </button>
                </div>
              </form>
            )}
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
                    {lang === 'bn' ? 'মুছুন' : 'Delete'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {usersList.map((u) => {
                  const isBootstrap = u.email === BOOTSTRAP_ADMIN_EMAIL;
                  const canDeleteUser =
                    isAdmin &&
                    !usePortalProxy &&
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
                          disabled={isBootstrap || !isAdmin || usePortalProxy}
                          value={u.role}
                          onChange={(e) => handleRoleUpdate(u, e.target.value as UserRole)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-60"
                        >
                          <option value="super_admin" disabled={!isSuperAdmin}>
                            super_admin
                          </option>
                          <option value="school_admin">school_admin</option>
                          <option value="head_teacher">head_teacher</option>
                          <option value="teacher">teacher</option>
                          <option value="accountant">accountant</option>
                          <option value="receptionist">receptionist</option>
                          <option value="student">student</option>
                          <option value="parent">parent</option>
                          <option value="scanner_device">scanner_device</option>
                        </select>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          disabled={!isAdmin || usePortalProxy}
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
                                  [{formatRoleLabel(tch.roleType, lang)}]{' '}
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
                      <td className="py-3 px-4 text-right whitespace-nowrap">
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
                          <span className="text-slate-400">-</span>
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
    </div>
  );
};
