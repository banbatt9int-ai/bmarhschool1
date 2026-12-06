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
  Image as ImageIcon,
} from 'lucide-react';
import { deleteDoc, doc, getDoc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import {
  activeFirebaseConfig,
  auth,
  db,
  handleFirestoreError,
  isCustomFirebaseConfig,
  OperationType,
  saveStaticFirebaseConfig,
  testFirebaseConfigConnection,
  type FirebaseRuntimeConfig,
} from '../../lib/firebase';
import { readJsonResponse } from '../../lib/apiClient';
import { toWhatsAppDigits } from '../../lib/phoneUtils';
import { useT } from '../../i18n/translations';
import { CloudinaryImageUpload } from '../CloudinaryImageUpload';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  type AuditLog,
  type HomeBanner,
  type Language,
  type LibraryBook,
  type Notice,
  type NotificationQueueItem,
  type QrToken,
  type SchoolSettings,
  type StudentPrivateRecord,
  type TeacherPrivateRecord,
  type UserAccount,
  type UserRole,
} from '../../types/school';

interface SettingsAndLogsViewProps {
  lang: Language;
  user: UserAccount;
  settings: SchoolSettings;
  usersList: UserAccount[];
  students: StudentPrivateRecord[];
  teachers: TeacherPrivateRecord[];
  qrTokens?: QrToken[];
  banners?: HomeBanner[];
  notices?: Notice[];
  libraryBooks?: LibraryBook[];
  notifications: NotificationQueueItem[];
  auditLogs: AuditLog[];
  apiAvailable?: boolean;
  kvAvailable?: boolean;
  serverCapabilities: { cloudinarySignedReady: boolean; whatsappReady: boolean };
  onCapabilitiesChange?: (caps: {
    cloudinarySignedReady: boolean;
    whatsappReady: boolean;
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
  banners = [],
  notices = [],
  libraryBooks = [],
  notifications,
  auditLogs,
  apiAvailable = false,
  kvAvailable = false,
  serverCapabilities,
  onCapabilitiesChange,
}) => {
  const t = useT(lang);
  const isSuperAdmin = user.role === 'super_admin';
  const isAdmin = isSuperAdmin || user.role === 'school_admin';
  const [confirmClearWhatsapp, setConfirmClearWhatsapp] = useState(false);
  const [confirmClearAudit, setConfirmClearAudit] = useState(false);

  const [subTab, setSubTab] = useState<
    'general' | 'integrations' | 'firebase' | 'media' | 'whatsapp' | 'roles' | 'audit'
  >('general');
  const [form, setForm] = useState<SchoolSettings>({ ...settings });
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [cloudAssets, setCloudAssets] = useState<
    { publicId: string; url: string; format?: string; bytes?: number; createdAt?: string }[]
  >([]);
  const [loadingCloudAssets, setLoadingCloudAssets] = useState(false);
  const [cloudAssetsAvailable, setCloudAssetsAvailable] = useState(true);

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
    setForm({ ...settings });
  }, [settings]);

  useEffect(() => {
    if (!apiAvailable || !isSuperAdmin || subTab !== 'integrations') return;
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
        const data = await readJsonResponse<{
          cloudinaryCloudName: string;
          cloudinaryApiKey: string;
          hasCloudinaryApiSecret: boolean;
          cloudinaryApiSecretMasked: string;
          viteCloudinaryCloudName: string;
          cloudinaryUploadPreset: string;
          hasWhatsappCloudToken: boolean;
          whatsappCloudTokenMasked: string;
          whatsappPhoneNumberId: string;
        }>(resp);
        if (cancelled || !data) return;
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
  }, [apiAvailable, isSuperAdmin, subTab]);

  const loadCloudinaryAssets = async () => {
    if (!apiAvailable || !isAdmin) return;
    setLoadingCloudAssets(true);
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) return;
      const resp = await fetch('/api/cloudinary/assets', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!resp.ok) return;
      const data = await readJsonResponse<{
        available?: boolean;
        assets?: { publicId: string; url: string; format?: string; bytes?: number; createdAt?: string }[];
      }>(resp);
      if (data) {
        setCloudAssetsAvailable(data.available !== false);
        setCloudAssets(Array.isArray(data.assets) ? data.assets : []);
      }
    } catch {
      // ignore
    } finally {
      setLoadingCloudAssets(false);
    }
  };

  useEffect(() => {
    if (subTab === 'media' && isAdmin && apiAvailable) {
      void loadCloudinaryAssets();
    }
  }, [subTab, isAdmin, apiAvailable]);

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
        cloudinaryCloudName: (form.cloudinaryCloudName || '').trim(),
        cloudinaryUploadPreset: (form.cloudinaryUploadPreset || '').trim(),
        classTeacherSignatureUrl: (form.classTeacherSignatureUrl || '').trim(),
        headTeacherSignatureUrl: (form.headTeacherSignatureUrl || '').trim(),
        examControllerNameBn: (form.examControllerNameBn || '').trim(),
        examControllerNameEn: (form.examControllerNameEn || '').trim(),
        examControllerSignatureUrl: (form.examControllerSignatureUrl || '').trim(),
        whatsappEnabled: Boolean(form.whatsappEnabled),
        updatedBy: user.uid,
        updatedAt: now,
      });
      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'UPDATE_SCHOOL_SETTINGS',
        module: 'school_settings',
        targetId: 'main',
        summary: 'Updated school profile, signatures, and academic settings',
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
      const publicCloudName =
        integForm.viteCloudinaryCloudName.trim() || integForm.cloudinaryCloudName.trim();
      const publicPreset = integForm.cloudinaryUploadPreset.trim();

      let signedSaved = false;
      let latestCaps = { ...serverCapabilities };

      if (apiAvailable && kvAvailable) {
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

        const result = await readJsonResponse<{
          ok?: boolean;
          error?: string;
          cloudinarySignedReady?: boolean;
          whatsappReady?: boolean;
          hasCloudinaryApiSecret?: boolean;
          cloudinaryApiSecretMasked?: string;
          hasWhatsappCloudToken?: boolean;
          whatsappCloudTokenMasked?: string;
        }>(resp);

        if (!resp.ok || !result?.ok) {
          throw new Error(
            result?.error ||
              'Server API or Cloudflare SCHOOL_KV binding is not configured yet.'
          );
        }

        signedSaved = true;
        latestCaps = {
          cloudinarySignedReady: Boolean(result.cloudinarySignedReady),
          whatsappReady: Boolean(result.whatsappReady),
        };
        setIntegForm((prev) => ({
          ...prev,
          cloudinaryApiSecret: '',
          whatsappCloudToken: '',
          hasCloudinaryApiSecret: Boolean(result.hasCloudinaryApiSecret),
          cloudinaryApiSecretMasked: result.cloudinaryApiSecretMasked || '',
          hasWhatsappCloudToken: Boolean(result.hasWhatsappCloudToken),
          whatsappCloudTokenMasked: result.whatsappCloudTokenMasked || '',
        }));
      }

      // Sync non-secret public Cloudinary settings & immutable audit log to Firestore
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
        cloudinaryCloudName: publicCloudName,
        cloudinaryUploadPreset: publicPreset,
        classTeacherSignatureUrl: (form.classTeacherSignatureUrl || '').trim(),
        headTeacherSignatureUrl: (form.headTeacherSignatureUrl || '').trim(),
        examControllerNameBn: (form.examControllerNameBn || '').trim(),
        examControllerNameEn: (form.examControllerNameEn || '').trim(),
        examControllerSignatureUrl: (form.examControllerSignatureUrl || '').trim(),
        whatsappEnabled: Boolean(form.whatsappEnabled),
        updatedBy: user.uid,
        updatedAt: now,
      });
      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: signedSaved ? 'UPDATE_INTEGRATION_SECRETS' : 'UPDATE_CLOUDINARY_PUBLIC',
        module: 'integrations',
        targetId: 'cloudinary_whatsapp',
        summary: `Updated Cloudinary (${publicCloudName || 'unset'}) integration settings`,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });
      await batch.commit();

      if (signedSaved) {
        onCapabilitiesChange?.(latestCaps);
      }

      setStatusMessage({
        ok: true,
        text: signedSaved
          ? lang === 'bn'
            ? 'Cloudinary ও WhatsApp কনফিগারেশন নিরাপদভাবে সার্ভারে সংরক্ষিত হয়েছে।'
            : 'Cloudinary & WhatsApp configuration securely saved on server.'
          : lang === 'bn'
            ? 'Cloudinary Public Cloud Name ও Unsigned Preset Firestore-এ সংরক্ষিত হয়েছে (গোপন Token/Secret সংরক্ষণের জন্য Cloudflare SCHOOL_KV প্রয়োজন)।'
            : 'Saved public Cloudinary Cloud Name & Unsigned Preset to Firestore (server secrets require SCHOOL_KV).',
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
      if (!apiAvailable || !kvAvailable) {
        if (
          !fbForm.projectId.trim() ||
          !fbForm.appId.trim() ||
          !fbForm.apiKey.trim() ||
          !fbForm.authDomain.trim()
        ) {
          throw new Error('projectId, appId, apiKey, and authDomain are required.');
        }
        saveStaticFirebaseConfig({
          ...fbForm,
          firestoreDatabaseId: fbForm.firestoreDatabaseId.trim() || '(default)',
        });
        window.location.reload();
        return;
      }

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
      const result = await readJsonResponse<{ ok?: boolean; error?: string }>(resp);
      if (!resp.ok || !result?.ok) {
        throw new Error(
          result?.error ||
            'Firebase config API or Cloudflare SCHOOL_KV binding is not configured.'
        );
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
      if (!apiAvailable || !kvAvailable) {
        saveStaticFirebaseConfig(null);
        window.location.reload();
        return;
      }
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

  const handleRetryNotification = async (item: NotificationQueueItem) => {
    if (!item.recipientPhone) return;
    try {
      const idToken = await auth.currentUser?.getIdToken().catch(() => null);
      if (!idToken) return;
      const resp = await fetch('/api/whatsapp/dispatch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          to: item.recipientPhone,
          message: lang === 'bn' ? item.messageBn : item.messageEn,
        }),
      });
      const result = await readJsonResponse<{
        status: NotificationQueueItem['status'];
        errorReason?: string;
      }>(resp);
      if (!result) return;
      const batch = writeBatch(db);
      batch.update(doc(db, 'notification_queue', item.id), {
        status: result.status || 'Pending',
        errorReason: result.errorReason || '',
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notification_queue/${item.id}`);
    }
  };

  interface MediaItem {
    key: string;
    label: string;
    sourceLabel: string;
    url: string;
    publicId?: string;
    collection?: 'home_banners' | 'notices' | 'students' | 'teachers' | 'library_books' | 'school_settings';
    docId?: string;
    field?: string;
  }

  const mediaItems: MediaItem[] = [];
  if (settings.logoUrl) {
    mediaItems.push({
      key: 'settings_logo',
      label: lang === 'bn' ? 'স্কুলের লোগো' : 'School Crest',
      sourceLabel: 'Settings',
      url: settings.logoUrl,
      collection: 'school_settings',
      docId: 'main',
      field: 'logoUrl',
    });
  }
  if (settings.headTeacherPhotoUrl) {
    mediaItems.push({
      key: 'settings_head',
      label: lang === 'bn' ? 'প্রধান শিক্ষকের ছবি' : 'Head Teacher Photo',
      sourceLabel: 'Settings',
      url: settings.headTeacherPhotoUrl,
      collection: 'school_settings',
      docId: 'main',
      field: 'headTeacherPhotoUrl',
    });
  }
  if (settings.classTeacherSignatureUrl) {
    mediaItems.push({
      key: 'settings_ct_sig',
      label: lang === 'bn' ? 'শ্রেণি শিক্ষকের স্বাক্ষর' : 'Class Teacher Signature',
      sourceLabel: 'Marksheet',
      url: settings.classTeacherSignatureUrl,
      collection: 'school_settings',
      docId: 'main',
      field: 'classTeacherSignatureUrl',
    });
  }
  if (settings.examControllerSignatureUrl) {
    mediaItems.push({
      key: 'settings_ec_sig',
      label: lang === 'bn' ? 'পরীক্ষা নিয়ন্ত্রকের স্বাক্ষর' : 'Exam Controller Signature',
      sourceLabel: 'Marksheet',
      url: settings.examControllerSignatureUrl,
      collection: 'school_settings',
      docId: 'main',
      field: 'examControllerSignatureUrl',
    });
  }
  if (settings.headTeacherSignatureUrl) {
    mediaItems.push({
      key: 'settings_ht_sig',
      label: lang === 'bn' ? 'প্রধান শিক্ষকের স্বাক্ষর' : 'Head Teacher Signature',
      sourceLabel: 'Marksheet',
      url: settings.headTeacherSignatureUrl,
      collection: 'school_settings',
      docId: 'main',
      field: 'headTeacherSignatureUrl',
    });
  }
  banners.forEach((b) => {
    if (b.imageUrl) {
      mediaItems.push({
        key: `banner_${b.id}`,
        label: lang === 'bn' ? b.titleBn : b.titleEn,
        sourceLabel: 'Banner',
        url: b.imageUrl,
        publicId: b.cloudinaryPublicId,
        collection: 'home_banners',
        docId: b.id,
        field: 'imageUrl',
      });
    }
  });
  notices.forEach((n) => {
    if (n.imageUrl) {
      mediaItems.push({
        key: `notice_${n.id}`,
        label: lang === 'bn' ? n.titleBn : n.titleEn,
        sourceLabel: 'Notice',
        url: n.imageUrl,
        publicId: n.cloudinaryPublicId,
        collection: 'notices',
        docId: n.id,
        field: 'imageUrl',
      });
    }
  });
  students.forEach((s) => {
    if (s.photoUrl) {
      mediaItems.push({
        key: `stu_${s.id}`,
        label: `${lang === 'bn' ? s.nameBn : s.nameEn} (${s.studentCode})`,
        sourceLabel: 'Student',
        url: s.photoUrl,
        publicId: s.cloudinaryPublicId,
        collection: 'students',
        docId: s.id,
        field: 'photoUrl',
      });
    }
  });
  teachers.forEach((tch) => {
    if (tch.photoUrl) {
      mediaItems.push({
        key: `tch_${tch.id}`,
        label: `${lang === 'bn' ? tch.nameBn : tch.nameEn} (${tch.teacherCode})`,
        sourceLabel: tch.roleType === 'staff' ? 'Staff' : 'Teacher',
        url: tch.photoUrl,
        publicId: tch.cloudinaryPublicId,
        collection: 'teachers',
        docId: tch.id,
        field: 'photoUrl',
      });
    }
  });
  libraryBooks.forEach((bk) => {
    if (bk.coverUrl) {
      mediaItems.push({
        key: `book_${bk.id}`,
        label: `${lang === 'bn' ? bk.titleBn : bk.titleEn} (${bk.bookCode})`,
        sourceLabel: 'Library',
        url: bk.coverUrl,
        publicId: bk.cloudinaryPublicId,
        collection: 'library_books',
        docId: bk.id,
        field: 'coverUrl',
      });
    }
  });
  cloudAssets.forEach((asset) => {
    if (!mediaItems.some((m) => m.publicId === asset.publicId || m.url === asset.url)) {
      mediaItems.push({
        key: `cloud_${asset.publicId}`,
        label: asset.publicId,
        sourceLabel: 'Cloudinary',
        url: asset.url,
        publicId: asset.publicId,
      });
    }
  });

  const handleDeleteMediaItem = async (item: MediaItem) => {
    if (!isAdmin) return;
    setSaving(true);
    setStatusMessage(null);
    try {
      if (item.publicId && apiAvailable && serverCapabilities.cloudinarySignedReady) {
        const idToken = await auth.currentUser?.getIdToken().catch(() => null);
        if (idToken) {
          await fetch('/api/cloudinary/delete', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({ publicId: item.publicId }),
          }).catch(() => {});
        }
      }

      const now = serverTimestamp();
      if (item.collection === 'home_banners' && item.docId) {
        await updateDoc(doc(db, 'home_banners', item.docId), {
          imageUrl: '',
          cloudinaryPublicId: '',
          active: false,
          updatedAt: now,
        });
      } else if (item.collection === 'notices' && item.docId) {
        await updateDoc(doc(db, 'notices', item.docId), {
          imageUrl: '',
          cloudinaryPublicId: '',
          updatedAt: now,
        });
      } else if (item.collection === 'students' && item.docId) {
        const batch = writeBatch(db);
        batch.update(doc(db, 'students', item.docId), {
          photoUrl: '',
          cloudinaryPublicId: '',
          updatedAt: now,
        });
        batch.update(doc(db, 'student_public_profiles', item.docId), {
          photoUrl: '',
          cloudinaryPublicId: '',
          updatedBy: user.uid,
          updatedAt: now,
        });
        await batch.commit();
      } else if (item.collection === 'teachers' && item.docId) {
        const batch = writeBatch(db);
        batch.update(doc(db, 'teachers', item.docId), {
          photoUrl: '',
          cloudinaryPublicId: '',
          updatedAt: now,
        });
        batch.update(doc(db, 'teacher_public_profiles', item.docId), {
          photoUrl: '',
          cloudinaryPublicId: '',
          updatedBy: user.uid,
          updatedAt: now,
        });
        await batch.commit();
      } else if (item.collection === 'library_books' && item.docId) {
        await updateDoc(doc(db, 'library_books', item.docId), {
          coverUrl: '',
          cloudinaryPublicId: '',
          updatedAt: now,
        });
      } else if (item.collection === 'school_settings' && item.field) {
        await updateDoc(doc(db, 'school_settings', 'main'), {
          [item.field]: '',
          updatedBy: user.uid,
          updatedAt: now,
        });
      }

      if (item.publicId) {
        setCloudAssets((prev) => prev.filter((a) => a.publicId !== item.publicId));
      }

      setStatusMessage({
        ok: true,
        text: lang === 'bn' ? 'ছবিটি সফলভাবে মুছে ফেলা হয়েছে।' : 'Image removed successfully.',
      });
    } catch (err) {
      setStatusMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to delete media asset.',
      });
    } finally {
      setSaving(false);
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
            ? 'স্কুল প্রোফাইল, স্বাক্ষর, Cloudinary ও WhatsApp কী (Super Admin), Firebase ব্যবস্থা, মিডিয়া, রোল ও অডিট লগ'
            : 'School profile, marksheet signatures, Super Admin keys, Firebase setup, media gallery, RBAC roles, and audit logs.'}
        </p>
      </div>

      <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 w-fit">
        {(
          [
            ['general', lang === 'bn' ? 'স্কুল প্রোফাইল' : 'School Profile', true],
            [
              'integrations',
              lang === 'bn' ? 'Cloudinary ও WhatsApp' : 'Cloudinary & WhatsApp',
              isSuperAdmin,
            ],
            [
              'firebase',
              lang === 'bn' ? 'Firebase ব্যবস্থা' : 'Firebase Config',
              isSuperAdmin,
            ],
            [
              'media',
              lang === 'bn' ? 'আপলোডকৃত ছবি' : 'Media',
              isAdmin,
            ],
            ['whatsapp', 'WhatsApp Queue', true],
            ['roles', lang === 'bn' ? 'ব্যবহারকারী ও অনুমতি' : 'User Roles', true],
            ['audit', 'Audit Logs', true],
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <label className="block mb-1 font-medium font-mono">
                Cloudinary Cloud Name ({lang === 'bn' ? 'স্ট্যাটিক আপলোড' : 'Browser Upload'})
              </label>
              <input
                value={form.cloudinaryCloudName || ''}
                onChange={(e) => setForm({ ...form, cloudinaryCloudName: e.target.value })}
                placeholder="e.g. dxyz123abc"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium font-mono">
                Cloudinary Unsigned Upload Preset
              </label>
              <input
                value={form.cloudinaryUploadPreset || ''}
                onChange={(e) => setForm({ ...form, cloudinaryUploadPreset: e.target.value })}
                placeholder="e.g. school_portal_unsigned"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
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

          <div className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              {lang === 'bn'
                ? 'মার্কশিট ও অফিসিয়াল স্বাক্ষর (Marksheet Signatures)'
                : 'Marksheet & Official Signatures'}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'পরীক্ষা নিয়ন্ত্রকের নাম (বাংলা)' : 'Exam Controller Name (BN)'}
                </label>
                <input
                  value={form.examControllerNameBn || ''}
                  onChange={(e) =>
                    setForm({ ...form, examControllerNameBn: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'পরীক্ষা নিয়ন্ত্রকের নাম (ইংরেজি)' : 'Exam Controller Name (EN)'}
                </label>
                <input
                  value={form.examControllerNameEn || ''}
                  onChange={(e) =>
                    setForm({ ...form, examControllerNameEn: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <CloudinaryImageUpload
                lang={lang}
                folder="school/marksheet"
                currentUrl={form.classTeacherSignatureUrl}
                cloudName={form.cloudinaryCloudName}
                uploadPreset={form.cloudinaryUploadPreset}
                label={lang === 'bn' ? 'শ্রেণি শিক্ষকের স্বাক্ষর' : 'Class Teacher Signature'}
                onUploaded={(res) =>
                  setForm((prev) => ({ ...prev, classTeacherSignatureUrl: res.secureUrl }))
                }
              />
              <CloudinaryImageUpload
                lang={lang}
                folder="school/marksheet"
                currentUrl={form.examControllerSignatureUrl}
                cloudName={form.cloudinaryCloudName}
                uploadPreset={form.cloudinaryUploadPreset}
                label={lang === 'bn' ? 'পরীক্ষা নিয়ন্ত্রকের স্বাক্ষর' : 'Exam Controller Signature'}
                onUploaded={(res) =>
                  setForm((prev) => ({ ...prev, examControllerSignatureUrl: res.secureUrl }))
                }
              />
              <CloudinaryImageUpload
                lang={lang}
                folder="school/marksheet"
                currentUrl={form.headTeacherSignatureUrl}
                cloudName={form.cloudinaryCloudName}
                uploadPreset={form.cloudinaryUploadPreset}
                label={lang === 'bn' ? 'প্রধান শিক্ষকের স্বাক্ষর' : 'Head Teacher Signature'}
                onUploaded={(res) =>
                  setForm((prev) => ({ ...prev, headTeacherSignatureUrl: res.secureUrl }))
                }
              />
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

          {(!apiAvailable || !kvAvailable) && (
            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold">
                  {lang === 'bn'
                    ? 'Static হোস্টিং মোড সক্রিয় (SCHOOL_KV সার্ভার যুক্ত নয়)'
                    : 'Static Hosting Mode Active (Server SCHOOL_KV Not Bound)'}
                </p>
                <p className="opacity-90 leading-relaxed">
                  {lang === 'bn'
                    ? 'আপনি এখান থেকে Cloudinary Public Cloud Name ও Unsigned Preset সরাসরি সংরক্ষণ করতে পারবেন। তবে CLOUDINARY_API_SECRET ও WHATSAPP_CLOUD_TOKEN নিরাপদে সংরক্ষণের জন্য Cloudflare Pages Functions + SCHOOL_KV প্রয়োজন।'
                    : 'You can save your Cloudinary Public Cloud Name & Unsigned Upload Preset directly here. Server secrets (CLOUDINARY_API_SECRET, WHATSAPP_CLOUD_TOKEN) require Cloudflare Pages Functions + SCHOOL_KV.'}
                </p>
              </div>
            </div>
          )}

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
          </div>
        </form>
      )}

      {subTab === 'media' && isAdmin && (
        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <h2 className="text-sm font-bold text-slate-950 dark:text-white flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <span>
                  {lang === 'bn'
                    ? `আপলোডকৃত ছবি ও মিডিয়া গ্যালারি (${mediaItems.length})`
                    : `Uploaded Media & Image Manager (${mediaItems.length})`}
                </span>
              </h2>
              <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                {lang === 'bn'
                  ? 'ব্যানার, নোটিশ, শিক্ষার্থী, শিক্ষক, লাইব্রেরী ও স্বাক্ষরের ছবি পরিচালনা ও মুছুন।'
                  : 'Inspect and remove uploaded images across banners, notices, students, teachers, library, and marksheet signatures.'}
              </p>
            </div>
            {apiAvailable && (
              <button
                type="button"
                disabled={loadingCloudAssets}
                onClick={() => void loadCloudinaryAssets()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingCloudAssets ? 'animate-spin' : ''}`} />
                {lang === 'bn' ? 'Cloudinary সিঙ্ক' : 'Sync Cloudinary'}
              </button>
            )}
          </div>

          {!cloudAssetsAvailable && apiAvailable && (
            <p className="text-[11px] text-amber-700 dark:text-amber-400">
              {lang === 'bn'
                ? 'নোট: সম্পূর্ণ Cloudinary ফোল্ডার তালিকা ও রিমোট ডিলিটের জন্য Super Admin Integrations-এ CLOUDINARY_API_KEY ও CLOUDINARY_API_SECRET যুক্ত করুন।'
                : 'Note: Add CLOUDINARY_API_KEY & CLOUDINARY_API_SECRET in Integrations to list and delete remote Cloudinary assets directly.'}
            </p>
          )}

          {mediaItems.length === 0 ? (
            <div className="py-12 text-center text-slate-500">
              {lang === 'bn' ? 'কোনো আপলোডকৃত ছবি পাওয়া যায়নি।' : 'No uploaded images found yet.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
              {mediaItems.map((item) => (
                <div
                  key={item.key}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50 dark:bg-slate-950/60 flex flex-col justify-between"
                >
                  <div className="aspect-[16/10] bg-slate-100 dark:bg-slate-900 overflow-hidden">
                    <img
                      src={item.url}
                      alt={item.label}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-3 space-y-2">
                    <div>
                      <span className="inline-block px-1.5 py-0.5 rounded bg-emerald-900/10 text-emerald-900 dark:text-emerald-300 text-[10px] font-semibold">
                        {item.sourceLabel}
                      </span>
                      <p className="font-semibold text-slate-900 dark:text-white truncate mt-1">
                        {item.label}
                      </p>
                      {item.publicId && (
                        <p className="font-mono text-[10px] text-slate-500 truncate">
                          {item.publicId}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleDeleteMediaItem(item)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-medium"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {t('delete')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'whatsapp' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto text-xs">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <span>
              Meta WhatsApp Cloud API:{' '}
              <strong>
                {serverCapabilities.whatsappReady ? 'Connected' : 'Pending Configuration'}
              </strong>
            </span>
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
          <table className="w-full text-left">
            <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-3 px-4 font-medium">Recipient</th>
                <th className="py-3 px-4 font-medium">Template</th>
                <th className="py-3 px-4 font-medium">Message</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {notifications.map((n) => {
                const waDigits = toWhatsAppDigits(n.recipientPhone);
                return (
                <tr key={n.id}>
                  <td className="py-3 px-4">
                    <p className="font-semibold">{n.recipientName}</p>
                    <p className="font-mono text-slate-500">
                      {waDigits ? `+${waDigits}` : n.recipientPhone || '-'}
                    </p>
                  </td>
                  <td className="py-3 px-4 font-mono">{n.templateType}</td>
                  <td className="py-3 px-4 max-w-md">
                    {lang === 'bn' ? n.messageBn : n.messageEn}
                  </td>
                  <td className="py-3 px-4 font-semibold">{n.status}</td>
                  <td className="py-3 px-4 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {waDigits ? (
                        <a
                          href={`https://wa.me/${waDigits}?text=${encodeURIComponent(lang === 'bn' ? n.messageBn : n.messageEn)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                        >
                          WhatsApp
                        </a>
                      ) : (
                        <span className="text-[10px] text-amber-600 dark:text-amber-400">
                          {lang === 'bn' ? 'অসম্পূর্ণ নম্বর' : 'Invalid Phone'}
                        </span>
                      )}
                      {apiAvailable && waDigits && n.status !== 'Delivered' && (
                        <button
                          type="button"
                          onClick={() => handleRetryNotification(n)}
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

      {subTab === 'roles' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto text-xs">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 text-slate-600 dark:text-slate-400">
            <Link2 className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            <span>
              {lang === 'bn'
                ? 'Assigned Role নির্ধারণ করুন এবং শিক্ষক, কর্মচারী বা শিক্ষার্থীর প্রোফাইলের সাথে কানেক্ট করুন।'
                : 'Assign user roles and connect accounts directly to Teacher, Staff, or Student profiles.'}
            </span>
          </div>
          <table className="w-full text-left">
            <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-3 px-4 font-medium">User</th>
                <th className="py-3 px-4 font-medium">Email</th>
                <th className="py-3 px-4 font-medium">Assigned Role</th>
                <th className="py-3 px-4 font-medium">
                  {lang === 'bn' ? 'প্রোফাইল কানেক্ট (শিক্ষক/কর্মচারী/শিক্ষার্থী)' : 'Connect Profile'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {usersList.map((u) => {
                const isBootstrap = u.email === BOOTSTRAP_ADMIN_EMAIL;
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
                        disabled={isBootstrap}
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
                      </select>
                    </td>
                    <td className="py-3 px-4">
                      <select
                        value={currentLink}
                        onChange={(e) => void handleLinkProfile(u, e.target.value)}
                        className="w-full min-w-[220px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                      >
                        <option value="none">
                          {lang === 'bn' ? '-- প্রোফাইল সংযুক্ত নয় --' : '-- Not Connected --'}
                        </option>
                        {teachers.length > 0 && (
                          <optgroup label={lang === 'bn' ? 'শিক্ষক ও কর্মচারী (Teachers & Staff)' : 'Teachers & Staff'}>
                            {teachers.map((tch) => (
                              <option key={tch.id} value={`tch:${tch.id}`}>
                                {tch.roleType === 'staff' ? '[Staff] ' : '[Teacher] '}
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
                  </tr>
                );
              })}
            </tbody>
          </table>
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
          <table className="w-full text-left">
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
    </div>
  );
};
