import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Plus,
  Search,
  Edit3,
  Trash2,
  X,
  QrCode,
  Eye,
  EyeOff,
  Send,
  ClipboardCheck,
  CheckCircle2,
} from 'lucide-react';
import { deleteDoc, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useT } from '../../i18n/translations';
import { formatWhatsappTemplate } from '../../lib/whatsappTemplates';
import { CloudinaryImageUpload } from '../CloudinaryImageUpload';
import { StandardIdCard } from '../StandardIdCard';
import { downloadIdCardA4SheetPdf } from '../../lib/idCardPdf';
import { isValidWhatsappPhone, pickValidPhone } from '../../lib/phone';
import {
  TEACHER_STAFF_CATEGORIES,
  formatRoleLabel,
  hasPermission,
  resolveUserPermissions,
} from '../../lib/permissions';
import type {
  Language,
  PermissionKey,
  QrToken,
  SchoolMessage,
  SchoolSettings,
  StudentPrivateRecord,
  TeacherPrivateRecord,
  TeacherStaffCategory,
  UserAccount,
} from '../../types/school';

interface TeachersViewProps {
  lang: Language;
  user: UserAccount;
  permissions?: Set<PermissionKey>;
  settings: SchoolSettings;
  teachers: TeacherPrivateRecord[];
  students?: StudentPrivateRecord[];
  qrTokens: QrToken[];
  messages: SchoolMessage[];
  portalToken?: string | null;
  onPortalRefresh?: () => Promise<void>;
  onOpenSettings: () => void;
  onStartDailyEval?: (subject?: string, classSection?: string) => void;
}

export const TeachersView: React.FC<TeachersViewProps> = ({
  lang,
  user,
  permissions,
  settings,
  teachers,
  students = [],
  qrTokens,
  messages,
  portalToken,
  onPortalRefresh,
  onOpenSettings,
  onStartDailyEval,
}) => {
  const t = useT(lang);
  const perms = permissions || resolveUserPermissions(user, settings);
  const isAdmin = user.role === 'super_admin' || user.role === 'school_admin';
  const canManageTeachers = hasPermission(perms, 'manage_teachers');
  const canSeeSalary = canManageTeachers || hasPermission(perms, 'manage_cashbook') || isAdmin;
  const canMessage = hasPermission(perms, 'guardian_communication') || canManageTeachers || isAdmin;
  const canEvaluate = hasPermission(perms, 'daily_evaluation');
  const usePortalProxy = Boolean(portalToken && !auth.currentUser);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | TeacherStaffCategory>('all');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<TeacherPrivateRecord | null>(null);
  const [selectedTeacher, setSelectedTeacher] = useState<TeacherPrivateRecord | null>(null);
  const [profileTab, setProfileTab] = useState<'biodata' | 'idcard' | 'message'>('biodata');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [exportingBatchCards, setExportingBatchCards] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [showPortalPassword, setShowPortalPassword] = useState(false);

  // Message compose state
  const [msgSubject, setMsgSubject] = useState('');
  const [msgBody, setMsgBody] = useState('');
  const [msgSendWa, setMsgSendWa] = useState(false);
  const [msgStatus, setMsgStatus] = useState<string | null>(null);

  const [form, setForm] = useState({
    teacherCode: '',
    roleType: 'teacher' as TeacherStaffCategory,
    linkedStudentId: '',
    nameBn: '',
    nameEn: '',
    designationBn: '',
    designationEn: '',
    subject: '',
    qualification: '',
    experience: '',
    joiningDate: '',
    bloodGroup: '',
    dob: '',
    nidNumber: '',
    address: '',
    bioBn: '',
    bioEn: '',
    phone: '',
    email: '',
    salaryAmount: 30000,
    assignedClassesText: 'Class 9 - A, Class 10 - A',
    portalUserId: '',
    portalPassword: '',
    photoUrl: '',
    cloudinaryPublicId: '',
    status: 'Active' as 'Active' | 'OnLeave' | 'Inactive',
  });

  const activeToken = selectedTeacher
    ? qrTokens.find((q) => q.studentId === selectedTeacher.id && q.active)
    : undefined;

  useEffect(() => {
    if (!activeToken) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(activeToken.token, { width: 380, margin: 2 })
      .then((u) => setQrDataUrl(u))
      .catch(() => setQrDataUrl(''));
  }, [activeToken]);

  const filtered = teachers.filter((item) => {
    if (roleFilter !== 'all' && item.roleType !== roleFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      item.nameBn.toLowerCase().includes(q) ||
      item.nameEn.toLowerCase().includes(q) ||
      item.teacherCode.toLowerCase().includes(q) ||
      item.subject.toLowerCase().includes(q) ||
      (item.qualification || '').toLowerCase().includes(q)
    );
  });

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    setShowPortalPassword(false);
    const nextNum = String(teachers.length + 101);
    const code = `TCH-${nextNum}`;
    setForm({
      teacherCode: code,
      roleType: 'teacher',
      linkedStudentId: '',
      nameBn: '',
      nameEn: '',
      designationBn: 'সহকারী শিক্ষক',
      designationEn: 'Assistant Teacher',
      subject: 'গণিত',
      qualification: '',
      experience: '',
      joiningDate: new Date().toISOString().slice(0, 10),
      bloodGroup: 'O+',
      dob: '',
      nidNumber: '',
      address: '',
      bioBn: '',
      bioEn: '',
      phone: '',
      email: '',
      salaryAmount: 30000,
      assignedClassesText: 'Class 9 - A',
      portalUserId: code,
      portalPassword: '',
      photoUrl: '',
      cloudinaryPublicId: '',
      status: 'Active',
    });
    setShowModal(true);
  };

  const openEdit = (item: TeacherPrivateRecord) => {
    setEditing(item);
    setFormError(null);
    setShowPortalPassword(false);
    setForm({
      teacherCode: item.teacherCode,
      roleType: item.roleType,
      linkedStudentId: item.linkedStudentId || '',
      nameBn: item.nameBn,
      nameEn: item.nameEn,
      designationBn: item.designationBn,
      designationEn: item.designationEn,
      subject: item.subject,
      qualification: item.qualification || '',
      experience: item.experience || '',
      joiningDate: item.joiningDate || '',
      bloodGroup: item.bloodGroup || '',
      dob: item.dob || '',
      nidNumber: item.nidNumber || '',
      address: item.address || '',
      bioBn: item.bioBn || '',
      bioEn: item.bioEn || '',
      phone: item.phone === '+8801' || item.phone === '01700000000' ? '' : item.phone,
      email: item.email || '',
      salaryAmount: item.salaryAmount ?? 0,
      assignedClassesText: (item.assignedClasses || []).join(', '),
      portalUserId: item.portalUserId || item.teacherCode,
      portalPassword: '',
      photoUrl: item.photoUrl || '',
      cloudinaryPublicId: item.cloudinaryPublicId || '',
      status: item.status,
    });
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageTeachers) return;
    setFormError(null);

    const trimmedPortalId = form.portalUserId.trim().slice(0, 80);
    const trimmedPassword = form.portalPassword.trim();
    const isScannerDevice = form.roleType === 'scanner_device';
    if ((!isScannerDevice || form.phone.trim()) && !isValidWhatsappPhone(form.phone)) {
      setFormError(
        lang === 'bn'
          ? 'সঠিক মোবাইল / WhatsApp নম্বর দিন (যেমন: 017XXXXXXXX বা +88017XXXXXXXX)।'
          : 'Please enter a valid full phone / WhatsApp number (e.g. 017XXXXXXXX).'
      );
      return;
    }
    if (trimmedPassword.length > 0 && trimmedPassword.length < 6) {
      setFormError(
        lang === 'bn'
          ? 'পোর্টাল পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।'
          : 'Portal password must be at least 6 characters.'
      );
      return;
    }

    setSaving(true);
    try {
      const id = editing ? editing.id : `tch_${Date.now()}`;
      const authToken = portalToken || (await auth.currentUser?.getIdToken().catch(() => null));

      if (trimmedPortalId && (trimmedPassword.length >= 6 || trimmedPortalId !== editing?.portalUserId)) {
        if (!authToken) {
          setFormError(
            lang === 'bn'
              ? 'লগইন সেশন পাওয়া যায়নি; পুনরায় সাইন-ইন করুন।'
              : 'Authentication session unavailable.'
          );
          setSaving(false);
          return;
        }
        const credResp = await fetch('/api/admin/portal-credentials', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({
            userId: trimmedPortalId,
            email: form.email.trim().toLowerCase() || undefined,
            password: trimmedPassword || undefined,
            role: form.roleType,
            recordId: id,
            linkedStudentId:
              form.roleType === 'parent' ? form.linkedStudentId.trim() || undefined : undefined,
            displayName: form.nameBn.trim() || form.nameEn.trim(),
            subject: form.subject.trim(),
          }),
        });
        if (!credResp.ok) {
          const errJson = (await credResp.json().catch(() => ({}))) as { error?: string };
          setFormError(errJson.error || 'Failed to save portal credentials.');
          setSaving(false);
          return;
        }
      }

      const assignedClasses = form.assignedClassesText
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean)
        .slice(0, 10);

      const safePhone =
        (pickValidPhone(form.phone) || form.phone.trim() || (isScannerDevice ? '01700000000' : '')).slice(
          0,
          40
        );

      const hasExistingQr = qrTokens.some((q) => q.studentId === id && q.active);
      const newTokenId =
        !editing || !hasExistingQr
          ? `QR_${form.teacherCode.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now().toString(36)}`
          : undefined;

      if (usePortalProxy && portalToken) {
        const resp = await fetch('/api/portal/teachers', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({
            action: 'save',
            docId: id,
            newQrToken: newTokenId,
            teacher: {
              teacherCode: form.teacherCode.trim().slice(0, 40),
              roleType: form.roleType,
              nameBn: form.nameBn.trim().slice(0, 160),
              nameEn: form.nameEn.trim().slice(0, 160),
              designationBn:
                form.designationBn.trim().slice(0, 120) || formatRoleLabel(form.roleType, 'bn'),
              designationEn:
                form.designationEn.trim().slice(0, 120) || formatRoleLabel(form.roleType, 'en'),
              subject: form.subject.trim().slice(0, 120) || 'General',
              qualification: form.qualification.trim().slice(0, 200),
              experience: form.experience.trim().slice(0, 200),
              joiningDate: form.joiningDate.trim().slice(0, 20),
              bloodGroup: form.bloodGroup.trim().slice(0, 10),
              dob: form.dob.trim().slice(0, 20),
              nidNumber: form.nidNumber.trim().slice(0, 60),
              address: form.address.trim().slice(0, 300),
              bioBn: form.bioBn.trim().slice(0, 400),
              bioEn: form.bioEn.trim().slice(0, 400),
              portalUserId: trimmedPortalId,
              linkedStudentId: form.roleType === 'parent' ? form.linkedStudentId.trim() : '',
              phone: safePhone,
              email: form.email.trim().slice(0, 160),
              salaryAmount: Number(form.salaryAmount) || 0,
              assignedClasses,
              photoUrl: form.photoUrl.trim(),
              cloudinaryPublicId: form.cloudinaryPublicId.trim(),
              status: form.status,
            },
          }),
        });
        if (!resp.ok) {
          const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
          setFormError(errJson.error || 'Failed to save staff profile.');
          setSaving(false);
          return;
        }
        await onPortalRefresh?.();
        setShowModal(false);
        return;
      }

      const batch = writeBatch(db);
      const now = serverTimestamp();

      const privatePayload: Record<string, unknown> = {
        teacherCode: form.teacherCode.trim().slice(0, 40),
        roleType: form.roleType,
        nameBn: form.nameBn.trim().slice(0, 160),
        nameEn: form.nameEn.trim().slice(0, 160),
        designationBn:
          form.designationBn.trim().slice(0, 120) || formatRoleLabel(form.roleType, 'bn'),
        designationEn:
          form.designationEn.trim().slice(0, 120) || formatRoleLabel(form.roleType, 'en'),
        subject: form.subject.trim().slice(0, 120) || 'General',
        qualification: form.qualification.trim().slice(0, 200),
        experience: form.experience.trim().slice(0, 200),
        joiningDate: form.joiningDate.trim().slice(0, 20),
        bloodGroup: form.bloodGroup.trim().slice(0, 10),
        dob: form.dob.trim().slice(0, 20),
        nidNumber: form.nidNumber.trim().slice(0, 60),
        address: form.address.trim().slice(0, 300),
        bioBn: form.bioBn.trim().slice(0, 400),
        bioEn: form.bioEn.trim().slice(0, 400),
        portalUserId: trimmedPortalId,
        linkedStudentId: form.roleType === 'parent' ? form.linkedStudentId.trim() : '',
        phone: safePhone,
        email: form.email.trim().slice(0, 160),
        salaryAmount: Number(form.salaryAmount) || 0,
        assignedClasses,
        photoUrl: form.photoUrl.trim(),
        cloudinaryPublicId: form.cloudinaryPublicId.trim(),
        status: form.status,
        updatedAt: now,
      };

      if (editing) {
        privatePayload.createdBy = editing.createdBy || user.uid;
        privatePayload.createdAt = editing.createdAt || now;
      } else {
        privatePayload.createdBy = user.uid;
        privatePayload.createdAt = now;
      }

      batch.set(doc(db, 'teachers', id), privatePayload);

      // Sync non-PII public biodata to directory
      batch.set(doc(db, 'teacher_public_profiles', id), {
        teacherCode: privatePayload.teacherCode,
        roleType: form.roleType,
        nameBn: privatePayload.nameBn,
        nameEn: privatePayload.nameEn,
        designationBn: privatePayload.designationBn,
        designationEn: privatePayload.designationEn,
        subject: privatePayload.subject,
        qualification: privatePayload.qualification,
        experience: privatePayload.experience,
        joiningDate: privatePayload.joiningDate,
        bioBn: privatePayload.bioBn,
        bioEn: privatePayload.bioEn,
        photoUrl: privatePayload.photoUrl,
        cloudinaryPublicId: privatePayload.cloudinaryPublicId,
        assignedClasses,
        status: privatePayload.status,
        updatedBy: user.uid,
        updatedAt: now,
      });

      // Ensure active QR Code ID token is provisioned for new entries
      if (newTokenId) {
        batch.set(doc(db, 'qr_tokens', newTokenId), {
          token: newTokenId,
          holderType: form.roleType,
          studentId: id,
          studentCode: privatePayload.teacherCode,
          nameBn: privatePayload.nameBn,
          nameEn: privatePayload.nameEn,
          className: form.roleType === 'teacher' ? 'Faculty' : 'Staff',
          section: String(privatePayload.subject).slice(0, 35) || 'General',
          roll: String(privatePayload.teacherCode).slice(0, 20),
          designationBn: privatePayload.designationBn,
          designationEn: privatePayload.designationEn,
          subject: privatePayload.subject,
          ownerUid: editing?.ownerUid || '',
          photoUrl: privatePayload.photoUrl,
          active: true,
          createdBy: user.uid,
          createdAt: now,
          updatedAt: now,
        });
      }

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: editing ? 'UPDATE_TEACHER' : 'CREATE_TEACHER',
        module: 'teachers',
        targetId: id,
        summary: `${editing ? 'Updated' : 'Created'} ${form.roleType} ${form.nameEn} (${form.teacherCode})`,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();
      setShowModal(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'teachers');
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerateTeacherQr = async (item: TeacherPrivateRecord) => {
    if (!canManageTeachers) return;
    try {
      const newToken = `QR_${item.teacherCode.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now().toString(36)}`;
      if (usePortalProxy && portalToken) {
        await fetch('/api/portal/teachers', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({
            action: 'regen_qr',
            docId: item.id,
            token: newToken,
            holderType: item.roleType,
            teacherCode: item.teacherCode,
            nameBn: item.nameBn,
            nameEn: item.nameEn,
            designationBn: item.designationBn,
            designationEn: item.designationEn,
            subject: item.subject,
            photoUrl: item.photoUrl || '',
          }),
        });
        await onPortalRefresh?.();
        return;
      }

      const batch = writeBatch(db);
      const now = serverTimestamp();

      qrTokens
        .filter((q) => q.studentId === item.id && q.active)
        .forEach((oldToken) => {
          batch.update(doc(db, 'qr_tokens', oldToken.id), {
            active: false,
            updatedAt: now,
          });
        });

      batch.set(doc(db, 'qr_tokens', newToken), {
        token: newToken,
        holderType: item.roleType,
        studentId: item.id,
        studentCode: item.teacherCode,
        nameBn: item.nameBn,
        nameEn: item.nameEn,
        className: item.roleType === 'teacher' ? 'Faculty' : 'Staff',
        section: item.subject.slice(0, 35) || 'General',
        roll: item.teacherCode.slice(0, 20),
        designationBn: item.designationBn,
        designationEn: item.designationEn,
        subject: item.subject,
        ownerUid: item.ownerUid || '',
        photoUrl: item.photoUrl || '',
        active: true,
        createdBy: user.uid,
        createdAt: now,
        updatedAt: now,
      });

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'REGENERATE_STAFF_QR_TOKEN',
        module: 'qr_tokens',
        targetId: item.id,
        summary: `Issued new QR ID token ${newToken} for ${item.teacherCode}`,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'qr_tokens');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMessage || !selectedTeacher || !msgSubject.trim() || !msgBody.trim()) return;
    setSaving(true);
    setMsgStatus(null);
    try {
      if (usePortalProxy && portalToken) {
        const resp = await fetch('/api/portal/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({
            recipientType: selectedTeacher.roleType,
            recipientId: selectedTeacher.id,
            recipientUid: selectedTeacher.ownerUid || '',
            recipientName: lang === 'bn' ? selectedTeacher.nameBn : selectedTeacher.nameEn,
            recipientPhone: selectedTeacher.phone || '',
            subject: msgSubject.trim().slice(0, 160),
            body: msgBody.trim().slice(0, 1500),
            sendWhatsapp: msgSendWa,
          }),
        });
        if (!resp.ok) {
          setMsgStatus(lang === 'bn' ? 'বার্তা পাঠানো ব্যর্থ হয়েছে।' : 'Failed to send message.');
          return;
        }
        await onPortalRefresh?.();
        setMsgSubject('');
        setMsgBody('');
        setMsgStatus(
          lang === 'bn' ? 'বার্তা সফলভাবে পাঠানো হয়েছে।' : 'Message delivered successfully.'
        );
        return;
      }

      let waStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = msgSendWa ? 'Pending' : 'None';
      if (msgSendWa && selectedTeacher.phone && settings.whatsappEnabled) {
        const idToken = await auth.currentUser?.getIdToken().catch(() => null);
        if (idToken) {
          const waResp = await fetch('/api/whatsapp/dispatch', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              to: selectedTeacher.phone,
              message: formatWhatsappTemplate('directMessageBn', settings, {
                subject: msgSubject.trim(),
                body: msgBody.trim(),
                sender: user.displayName,
                recipient: selectedTeacher.nameBn || selectedTeacher.nameEn,
                school: settings.nameBn,
              }),
            }),
          });
          if (waResp.ok) {
            const waJson = (await waResp.json()) as { status?: 'Pending' | 'Sent' | 'Failed' };
            waStatus = waJson.status || 'Pending';
          }
        }
      }

      const msgId = `msg_${Date.now()}`;
      const batch = writeBatch(db);
      const now = serverTimestamp();

      batch.set(doc(db, 'messages', msgId), {
        senderUid: user.uid,
        senderName: user.displayName,
        senderRole: user.role,
        recipientType: selectedTeacher.roleType,
        recipientId: selectedTeacher.id,
        recipientUid: selectedTeacher.ownerUid || '',
        recipientName: lang === 'bn' ? selectedTeacher.nameBn : selectedTeacher.nameEn,
        recipientPhone: selectedTeacher.phone || '',
        subject: msgSubject.trim().slice(0, 160),
        body: msgBody.trim().slice(0, 1500),
        sendWhatsapp: msgSendWa,
        whatsappStatus: waStatus,
        read: false,
        createdAt: now,
      });

      await batch.commit();
      setMsgSubject('');
      setMsgBody('');
      setMsgStatus(
        lang === 'bn'
          ? 'বার্তা সফলভাবে পাঠানো হয়েছে।'
          : 'Message delivered successfully.'
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'messages');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (item: TeacherPrivateRecord) => {
    try {
      await deleteDoc(doc(db, 'teachers', item.id));
      await deleteDoc(doc(db, 'teacher_public_profiles', item.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `teachers/${item.id}`);
    }
  };

  const handleBatchIdCardsPdf = async () => {
    if (filtered.length === 0) return;
    setExportingBatchCards(true);
    try {
      const list = filtered.map((item) => {
        const tok = qrTokens.find((q) => q.studentId === item.id && q.active);
        return {
          category: item.roleType as TeacherStaffCategory,
          code: item.teacherCode,
          nameBn: item.nameBn,
          nameEn: item.nameEn,
          photoUrl: item.photoUrl,
          subtitleBn: item.designationBn || item.designationEn,
          subtitleEn: item.designationEn || item.designationBn,
          detailLine: item.subject,
          bloodGroup: item.bloodGroup,
          dob: item.dob,
          joiningOrAdmissionDate: item.joiningDate,
          phone: item.phone,
          address: item.address,
          qrToken: tok?.token,
        };
      });
      await downloadIdCardA4SheetPdf(
        list,
        settings,
        lang,
        'portrait',
        `Teacher_Staff_ID_Cards_CR80_${roleFilter}`
      );
    } finally {
      setExportingBatchCards(false);
    }
  };

  const hasLegacyStaff = teachers.some((tch) => tch.roleType === 'staff');
  const filterOptions: Array<[ 'all' | TeacherStaffCategory, string ]> = [
    ['all', lang === 'bn' ? 'সকল' : 'All'],
    ...TEACHER_STAFF_CATEGORIES.map((c): [TeacherStaffCategory, string] => [
      c.value,
      formatRoleLabel(c.value, lang),
    ]),
    ...(hasLegacyStaff ? [['staff', formatRoleLabel('staff', lang)] as [TeacherStaffCategory, string]] : []),
  ];

  return (
    <div className="space-y-6">
      <div className={selectedTeacher ? 'no-print space-y-6' : 'space-y-6'}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            {t('teachers')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {lang === 'bn'
              ? 'শিক্ষক, কর্মী, অভিভাবক ও স্ক্যানার ডিভাইসের বায়োডাটা, পোর্টাল আইডি, QR আইডি কার্ড ও বার্তা'
              : 'Faculty, staff, guardian & scanner profiles, portal login IDs, QR ID cards, and messaging.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleBatchIdCardsPdf}
            disabled={exportingBatchCards || filtered.length === 0}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 text-xs font-medium hover:bg-emerald-100 dark:hover:bg-emerald-900/50 disabled:opacity-50 whitespace-nowrap"
          >
            <QrCode className="w-3.5 h-3.5" />
            {exportingBatchCards
              ? '...'
              : lang === 'bn'
                ? 'আইডি কার্ড PDF শিট (CR80)'
                : 'ID Card Sheet PDF (CR80)'}
          </button>
          {canManageTeachers && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-900 text-white text-xs font-medium hover:bg-emerald-800 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              {t('addTeacher')}
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('searchPlaceholder')}
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
          />
        </div>
        <div className="inline-flex flex-wrap p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 text-xs">
          {filterOptions.map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setRoleFilter(k)}
              className={`px-3 py-1 rounded-md font-medium whitespace-nowrap ${
                roleFilter === k
                  ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
            <tr>
              <th className="py-3 px-4 font-medium">ID</th>
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'নাম ও পদবি' : 'Name & Role'}</th>
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'বিষয় ও যোগ্যতা' : 'Subject & Qual.'}</th>
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'যোগাযোগ' : 'Contact'}</th>
              {canSeeSalary && (
                <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'বেতন' : 'Salary'}</th>
              )}
              <th className="py-3 px-4 font-medium text-right">{lang === 'bn' ? 'কার্যক্রম' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-3 px-4 font-mono">
                  <p>{item.teacherCode}</p>
                  <p className="text-[11px] text-slate-400">{formatRoleLabel(item.roleType, lang)}</p>
                </td>
                <td className="py-3 px-4">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0 flex items-center justify-center font-bold text-emerald-900 dark:text-emerald-400">
                      {item.photoUrl ? (
                        <img
                          src={item.photoUrl}
                          alt={item.nameEn}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        item.nameEn.slice(0, 2)
                      )}
                    </div>
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">{item.nameBn}</p>
                      <p className="text-slate-500">
                        {lang === 'bn' ? item.designationBn : item.designationEn}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="py-3 px-4">
                  <p className="font-medium text-slate-900 dark:text-slate-200">{item.subject}</p>
                  <p className="text-slate-500 truncate max-w-[200px]">
                    {item.qualification || '-'}
                  </p>
                </td>
                <td className="py-3 px-4 font-mono">{item.phone === '01700000000' ? '-' : item.phone}</td>
                {canSeeSalary && (
                  <td className="py-3 px-4 font-mono tabular-nums">
                    ৳{(item.salaryAmount ?? 0).toLocaleString()}
                  </td>
                )}
                <td className="py-3 px-4 text-right">
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTeacher(item);
                        setProfileTab('idcard');
                        setMsgStatus(null);
                      }}
                      title={t('teacherQrCard')}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-emerald-800 dark:text-emerald-400"
                    >
                      <QrCode className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTeacher(item);
                        setProfileTab('biodata');
                        setMsgStatus(null);
                      }}
                      title={lang === 'bn' ? 'প্রোফাইল ও বায়োডাটা' : 'Profile & Biodata'}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    {canManageTeachers && (
                      <button
                        type="button"
                        onClick={() => openEdit(item)}
                        title={t('edit')}
                        className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                    )}
                    {isAdmin && !usePortalProxy && (
                      <button
                        type="button"
                        onClick={() => handleDelete(item)}
                        title={t('delete')}
                        className="p-1.5 rounded-lg hover:bg-rose-50 text-rose-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={canSeeSalary ? 6 : 5} className="py-10 text-center text-slate-500">
                  {lang === 'bn' ? 'কোনো তথ্য পাওয়া যায়নি।' : 'No teacher or staff records found.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      </div>

      {/* Add / Edit Detailed Biodata Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="max-w-3xl w-full max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-950 dark:text-white">
                {editing ? t('edit') : t('addTeacher')}
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <CloudinaryImageUpload
              lang={lang}
              folder="school/teachers"
              currentUrl={form.photoUrl}
              cloudName={settings.cloudinaryCloudName}
              uploadPreset={settings.cloudinaryUploadPreset}
              label={lang === 'bn' ? 'ছবি (Cloudinary)' : 'Portrait Photo (Cloudinary)'}
              onUploaded={(res) =>
                setForm((prev) => ({
                  ...prev,
                  photoUrl: res.secureUrl,
                  cloudinaryPublicId: res.publicId,
                }))
              }
              onOpenSettings={() => {
                setShowModal(false);
                onOpenSettings();
              }}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block mb-1 font-medium">Teacher / Staff ID</label>
                <input
                  required
                  value={form.teacherCode}
                  onChange={(e) => setForm({ ...form, teacherCode: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Category (Role)</label>
                <select
                  value={form.roleType}
                  onChange={(e) => {
                    const nextRole = e.target.value as TeacherStaffCategory;
                    const meta = TEACHER_STAFF_CATEGORIES.find((c) => c.value === nextRole);
                    if (!editing && meta) {
                      const nextNum = String(teachers.length + 101);
                      const code = `${meta.codePrefix}-${nextNum}`;
                      setForm((prev) => ({
                        ...prev,
                        roleType: nextRole,
                        teacherCode: code,
                        portalUserId: code,
                        designationBn: meta.defaultDesignationBn,
                        designationEn: meta.defaultDesignationEn,
                        subject: meta.defaultSubject,
                        assignedClassesText: nextRole === 'teacher' ? 'Class 9 - A' : '',
                        salaryAmount:
                          nextRole === 'parent' || nextRole === 'scanner_device'
                            ? 0
                            : prev.salaryAmount || 25000,
                      }));
                    } else {
                      setForm((prev) => ({ ...prev, roleType: nextRole }));
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {TEACHER_STAFF_CATEGORIES.map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {lang === 'bn' ? cat.labelBn : cat.labelEn}
                    </option>
                  ))}
                  {editing?.roleType === 'staff' && (
                    <option value="staff">{lang === 'bn' ? 'কর্মচারী (Legacy Staff)' : 'Staff (Legacy)'}</option>
                  )}
                </select>
              </div>
              {form.roleType === 'parent' && (
                <div className="sm:col-span-2 p-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800">
                  <label className="block mb-1 font-medium text-sky-900 dark:text-sky-200">
                    {lang === 'bn'
                      ? 'সংযুক্ত সন্তান / শিক্ষার্থী নির্বাচন করুন (Parent Linked Student)'
                      : 'Linked Student for Parent Portal Access'}
                  </label>
                  <select
                    value={form.linkedStudentId}
                    onChange={(e) => setForm({ ...form, linkedStudentId: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-sky-200 dark:border-sky-700 bg-white dark:bg-slate-900"
                  >
                    <option value="">
                      {lang === 'bn' ? '-- শিক্ষার্থী নির্বাচন করুন --' : '-- Select Student --'}
                    </option>
                    {students.map((stu) => (
                      <option key={stu.id} value={stu.id}>
                        {stu.studentCode} · {lang === 'bn' ? stu.nameBn : stu.nameEn} ({stu.className} -{' '}
                        {stu.section}, Roll {stu.roll})
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block mb-1 font-medium">নাম (বাংলা)</label>
                <input
                  required
                  value={form.nameBn}
                  onChange={(e) => setForm({ ...form, nameBn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Name (English)</label>
                <input
                  required
                  value={form.nameEn}
                  onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">পদবি (বাংলা)</label>
                <input
                  required
                  value={form.designationBn}
                  onChange={(e) => setForm({ ...form, designationBn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Designation (English)</label>
                <input
                  required
                  value={form.designationEn}
                  onChange={(e) => setForm({ ...form, designationEn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'কি বিষয়ে ক্লাস নেন / বিভাগ' : 'Teaching Subject / Department'}
                </label>
                <input
                  required
                  value={form.subject}
                  onChange={(e) => setForm({ ...form, subject: e.target.value })}
                  placeholder="যেমন: গণিত ও পদার্থবিজ্ঞান"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'শিক্ষাগত যোগ্যতা (Qualification)' : 'Educational Qualification'}
                </label>
                <input
                  required={form.roleType === 'teacher'}
                  value={form.qualification}
                  onChange={(e) => setForm({ ...form, qualification: e.target.value })}
                  placeholder="M.Sc in Mathematics, B.Ed"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'অভিজ্ঞতা (Experience)' : 'Teaching / Work Experience'}
                </label>
                <input
                  value={form.experience}
                  onChange={(e) => setForm({ ...form, experience: e.target.value })}
                  placeholder="৮ বছর / 8 Years"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'যোগদানের তারিখ' : 'Joining Date'}
                </label>
                <input
                  type="date"
                  value={form.joiningDate}
                  onChange={(e) => setForm({ ...form, joiningDate: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'নির্ধারিত শ্রেণি ও শাখা' : 'Assigned Classes (comma separated)'}
                </label>
                <input
                  value={form.assignedClassesText}
                  onChange={(e) => setForm({ ...form, assignedClassesText: e.target.value })}
                  placeholder="Class 9 - A, Class 10 - A"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {form.roleType === 'scanner_device'
                    ? lang === 'bn'
                      ? 'ডিভাইস ফোন (ঐচ্ছিক)'
                      : 'Device Contact Phone (Optional)'
                    : 'Phone / WhatsApp'}
                </label>
                <input
                  required={form.roleType !== 'scanner_device'}
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="+88017XXXXXXXX"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Email</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block mb-1 font-medium">Blood Group</label>
                  <input
                    value={form.bloodGroup}
                    onChange={(e) => setForm({ ...form, bloodGroup: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Date of Birth</label>
                  <input
                    type="date"
                    value={form.dob}
                    onChange={(e) => setForm({ ...form, dob: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block mb-1 font-medium">NID / Registration No</label>
                <input
                  value={form.nidNumber}
                  onChange={(e) => setForm({ ...form, nidNumber: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Monthly Salary (BDT)</label>
                <input
                  type="number"
                  min={0}
                  value={form.salaryAmount}
                  onChange={(e) => setForm({ ...form, salaryAmount: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'বর্তমান ঠিকানা' : 'Address'}
                </label>
                <input
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'সংক্ষিপ্ত পরিচিতি ও বায়োডাটা (বাংলা)' : 'Public Bio & Details (BN)'}
                </label>
                <textarea
                  rows={2}
                  value={form.bioBn}
                  onChange={(e) => setForm({ ...form, bioBn: e.target.value })}
                  placeholder="শিক্ষকতা ও বিশেষ দায়িত্বের বিবরণ..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'সংক্ষিপ্ত পরিচিতি (ইংরেজি)' : 'Public Bio & Details (EN)'}
                </label>
                <textarea
                  rows={2}
                  value={form.bioEn}
                  onChange={(e) => setForm({ ...form, bioEn: e.target.value })}
                  placeholder="Teaching specialization & responsibilities..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div className="sm:col-span-2 pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block mb-1 font-medium">
                    {lang === 'bn' ? 'পোর্টাল ইউজার আইডি (User ID)' : 'Portal Login User ID'}
                  </label>
                  <input
                    value={form.portalUserId}
                    onChange={(e) => setForm({ ...form, portalUserId: e.target.value })}
                    placeholder="TCH-101"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">
                    {lang === 'bn'
                      ? editing
                        ? 'নতুন পোর্টাল পাসওয়ার্ড (ঐচ্ছিক)'
                        : 'পোর্টাল পাসওয়ার্ড (ঐচ্ছিক, কমপক্ষে ৬ অক্ষর)'
                      : 'Portal Password (optional, min 6 chars)'}
                  </label>
                  <div className="relative">
                    <input
                      type={showPortalPassword ? 'text' : 'password'}
                      value={form.portalPassword}
                      onChange={(e) => setForm({ ...form, portalPassword: e.target.value })}
                      placeholder={editing ? 'Leave blank to keep unchanged' : '••••••'}
                      className="w-full pl-3 pr-10 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPortalPassword((prev) => !prev)}
                      aria-label={
                        showPortalPassword
                          ? lang === 'bn'
                            ? 'পাসওয়ার্ড লুকান'
                            : 'Hide password'
                          : lang === 'bn'
                            ? 'পাসওয়ার্ড দেখুন'
                            : 'Show password'
                      }
                      title={
                        showPortalPassword
                          ? lang === 'bn'
                            ? 'পাসওয়ার্ড লুকান'
                            : 'Hide password'
                          : lang === 'bn'
                            ? 'পাসওয়ার্ড দেখুন'
                            : 'Show password'
                      }
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {showPortalPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {formError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                {formError}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
              >
                {t('cancel')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-emerald-900 text-white text-xs font-medium hover:bg-emerald-800 disabled:opacity-50"
              >
                {saving ? '...' : t('save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Teacher / Staff Detailed Profile, QR ID Card & Messaging Modal */}
      {selectedTeacher && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 print:static print:bg-transparent print:p-0 print:block">
          <div className="max-w-3xl w-full max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5 print:max-w-none print:max-h-none print:overflow-visible print:border-0 print:p-0 print:bg-white">
            <div className="flex items-start justify-between gap-4 no-print">
              <div>
                <h2 className="text-lg font-bold text-slate-950 dark:text-white">
                  {lang === 'bn' ? selectedTeacher.nameBn : selectedTeacher.nameEn}
                </h2>
                <p className="text-xs font-mono text-slate-500">
                  {selectedTeacher.teacherCode} · {formatRoleLabel(selectedTeacher.roleType, lang)} ·{' '}
                  {lang === 'bn' ? selectedTeacher.designationBn : selectedTeacher.designationEn}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTeacher(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 no-print">
              <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(
                  [
                    ['biodata', lang === 'bn' ? 'বায়োডাটা ও প্রোফাইল' : 'Biodata'],
                    ['idcard', t('teacherQrCard')],
                    ...(canMessage ? ([['message', t('messages')]] as const) : []),
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setProfileTab(key)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                      profileTab === key
                        ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {canEvaluate && onStartDailyEval && selectedTeacher.roleType === 'teacher' && (
                <button
                  type="button"
                  onClick={() => {
                    onStartDailyEval(
                      selectedTeacher.subject,
                      selectedTeacher.assignedClasses?.[0]
                    );
                    setSelectedTeacher(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-900 text-white text-xs font-medium hover:bg-emerald-800"
                >
                  <ClipboardCheck className="w-4 h-4" />
                  {lang === 'bn' ? 'প্রোফাইল থেকে দৈনিক মূল্যায়ন' : 'Open Daily Evaluation'}
                </button>
              )}
            </div>

            {profileTab === 'biodata' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <p className="text-slate-500">{lang === 'bn' ? 'শিক্ষাগত যোগ্যতা' : 'Qualification'}</p>
                  <p className="font-semibold">{selectedTeacher.qualification || '-'}</p>
                  <p className="text-slate-500 pt-1">{lang === 'bn' ? 'পাঠদানের বিষয় / বিভাগ' : 'Subject / Dept.'}</p>
                  <p className="font-semibold">{selectedTeacher.subject}</p>
                  <p className="text-slate-500 pt-1">{lang === 'bn' ? 'নির্ধারিত শ্রেণি' : 'Assigned Classes'}</p>
                  <p>{(selectedTeacher.assignedClasses || []).join(', ') || '-'}</p>
                  <p className="text-slate-500 pt-1">{lang === 'bn' ? 'অভিজ্ঞতা ও যোগদান' : 'Experience & Joining'}</p>
                  <p>
                    {selectedTeacher.experience || '-'} · {selectedTeacher.joiningDate || '-'}
                  </p>
                </div>
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                  <p className="text-slate-500">{lang === 'bn' ? 'ফোন ও ইমেইল' : 'Contact'}</p>
                  <p className="font-mono">
                    {selectedTeacher.phone === '01700000000' ? '-' : selectedTeacher.phone}
                  </p>
                  <p className="font-mono text-slate-600 dark:text-slate-400">
                    {selectedTeacher.email || '-'}
                  </p>
                  <p className="text-slate-500 pt-1">{lang === 'bn' ? 'রক্তের গ্রুপ / ঠিকানা' : 'Blood Group / Address'}</p>
                  <p>
                    {selectedTeacher.bloodGroup || '-'} · {selectedTeacher.address || '-'}
                  </p>
                  <p className="text-slate-500 pt-1">{lang === 'bn' ? 'পোর্টাল আইডি' : 'Portal User ID'}</p>
                  <p className="font-mono font-semibold text-emerald-800 dark:text-emerald-400">
                    {selectedTeacher.portalUserId || selectedTeacher.teacherCode}
                  </p>
                  {selectedTeacher.linkedStudentId && (
                    <p className="text-[11px] text-sky-700 dark:text-sky-300">
                      {lang === 'bn' ? 'সংযুক্ত শিক্ষার্থী আইডি:' : 'Linked Student:'}{' '}
                      <span className="font-mono">{selectedTeacher.linkedStudentId}</span>
                    </p>
                  )}
                </div>
                {(selectedTeacher.bioBn || selectedTeacher.bioEn) && (
                  <div className="sm:col-span-2 p-4 rounded-xl border border-slate-200 dark:border-slate-800">
                    <p className="text-slate-500 mb-1">{lang === 'bn' ? 'সংক্ষিপ্ত বায়োডাটা' : 'Bio Summary'}</p>
                    <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                      {lang === 'bn'
                        ? selectedTeacher.bioBn || selectedTeacher.bioEn
                        : selectedTeacher.bioEn || selectedTeacher.bioBn}
                    </p>
                  </div>
                )}
              </div>
            )}

            {profileTab === 'idcard' && (
              <StandardIdCard
                lang={lang}
                settings={settings}
                person={{
                  category: selectedTeacher.roleType,
                  code: selectedTeacher.teacherCode,
                  nameBn: selectedTeacher.nameBn,
                  nameEn: selectedTeacher.nameEn,
                  photoUrl: selectedTeacher.photoUrl,
                  subtitleBn: selectedTeacher.designationBn || selectedTeacher.designationEn,
                  subtitleEn: selectedTeacher.designationEn || selectedTeacher.designationBn,
                  detailLine: selectedTeacher.subject,
                  bloodGroup: selectedTeacher.bloodGroup,
                  dob: selectedTeacher.dob,
                  joiningOrAdmissionDate: selectedTeacher.joiningDate,
                  phone: selectedTeacher.phone === '01700000000' ? '' : selectedTeacher.phone,
                  address: selectedTeacher.address,
                  qrToken: activeToken?.token,
                }}
                qrDataUrl={qrDataUrl}
                onRegenerateQr={
                  canManageTeachers ? () => handleRegenerateTeacherQr(selectedTeacher) : undefined
                }
                qrActionLabel={
                  activeToken ? t('regenerateQr') : lang === 'bn' ? 'QR তৈরি করুন' : 'Issue QR Token'
                }
              />
            )}

            {profileTab === 'message' && canMessage && (
              <div className="space-y-4 text-xs">
                <form
                  onSubmit={handleSendMessage}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3"
                >
                  <h3 className="font-semibold text-sm">
                    {lang === 'bn'
                      ? `${selectedTeacher.nameBn}-কে বার্তা পাঠান`
                      : `Send Message to ${selectedTeacher.nameEn}`}
                  </h3>
                  <input
                    required
                    value={msgSubject}
                    onChange={(e) => setMsgSubject(e.target.value)}
                    placeholder={lang === 'bn' ? 'বার্তার বিষয়...' : 'Message subject...'}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                  />
                  <textarea
                    required
                    rows={3}
                    value={msgBody}
                    onChange={(e) => setMsgBody(e.target.value)}
                    placeholder={lang === 'bn' ? 'বিস্তারিত বার্তা লিখুন...' : 'Write your message...'}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={msgSendWa}
                        onChange={(e) => setMsgSendWa(e.target.checked)}
                      />
                      <span>
                        {lang === 'bn' ? 'WhatsApp-এও পাঠান' : 'Also dispatch via WhatsApp'}
                      </span>
                    </label>
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {lang === 'bn' ? 'পাঠান' : 'Send'}
                    </button>
                  </div>
                  {msgStatus && (
                    <p className="text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{msgStatus}</span>
                    </p>
                  )}
                </form>

                <div className="space-y-2">
                  <p className="font-semibold text-slate-600 dark:text-slate-400">
                    {lang === 'bn' ? 'সাম্প্রতিক বার্তা' : 'Recent Messages'}
                  </p>
                  {messages
                    .filter(
                      (m) =>
                        m.recipientId === selectedTeacher.id ||
                        m.recipientType === 'all_staff'
                    )
                    .slice(0, 6)
                    .map((m) => (
                      <div
                        key={m.id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1"
                      >
                        <div className="flex justify-between font-semibold">
                          <span>{m.subject}</span>
                          <span className="font-mono text-slate-500">{m.senderName}</span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">{m.body}</p>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
