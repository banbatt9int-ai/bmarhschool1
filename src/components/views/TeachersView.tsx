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
  Printer,
  RefreshCw,
  Send,
  ClipboardCheck,
  CheckCircle2,
} from 'lucide-react';
import { deleteDoc, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getApiAvailable, readJsonResponse } from '../../lib/apiClient';
import { isValidPhoneNumber, normalizePhoneForStorage, toWhatsAppDigits } from '../../lib/phoneUtils';
import { useT } from '../../i18n/translations';
import { CloudinaryImageUpload } from '../CloudinaryImageUpload';
import type {
  Language,
  QrToken,
  SchoolMessage,
  SchoolSettings,
  TeacherPrivateRecord,
  UserAccount,
} from '../../types/school';

interface TeachersViewProps {
  lang: Language;
  user: UserAccount;
  settings: SchoolSettings;
  teachers: TeacherPrivateRecord[];
  qrTokens: QrToken[];
  messages: SchoolMessage[];
  apiAvailable?: boolean;
  onOpenSettings: () => void;
  onStartDailyEval?: (subject?: string, classSection?: string) => void;
}

export const TeachersView: React.FC<TeachersViewProps> = ({
  lang,
  user,
  settings,
  teachers,
  qrTokens,
  messages,
  apiAvailable = false,
  onOpenSettings,
  onStartDailyEval,
}) => {
  const t = useT(lang);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'teacher' | 'staff'>('all');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<TeacherPrivateRecord | null>(null);
  const [selectedTeacher, setSelectedTeacher] = useState<TeacherPrivateRecord | null>(null);
  const [profileTab, setProfileTab] = useState<'biodata' | 'idcard' | 'message'>('biodata');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Message compose state
  const [msgSubject, setMsgSubject] = useState('');
  const [msgBody, setMsgBody] = useState('');
  const [msgSendWa, setMsgSendWa] = useState(false);
  const [msgStatus, setMsgStatus] = useState<string | null>(null);

  const [form, setForm] = useState({
    teacherCode: '',
    roleType: 'teacher' as 'teacher' | 'staff',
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
    QRCode.toDataURL(activeToken.token, { width: 220, margin: 1 })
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
    const nextNum = String(teachers.length + 101);
    const code = `TCH-${nextNum}`;
    setForm({
      teacherCode: code,
      roleType: 'teacher',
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
    setForm({
      teacherCode: item.teacherCode,
      roleType: item.roleType,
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
      phone: normalizePhoneForStorage(item.phone),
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
    setFormError(null);

    if (!isValidPhoneNumber(form.phone)) {
      setFormError(
        lang === 'bn'
          ? 'সঠিক ১০–১৫ অঙ্কের মোবাইল নম্বর দিন (যেমন: 01712345678 বা +8801712345678)।'
          : 'Please enter a valid 10–15 digit phone number (e.g. +8801712345678).'
      );
      return;
    }

    const trimmedPortalId = form.portalUserId.trim().slice(0, 80);
    const trimmedPassword = form.portalPassword.trim();
    if (apiAvailable && trimmedPassword.length > 0 && trimmedPassword.length < 6) {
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

      if (apiAvailable && trimmedPortalId && (trimmedPassword.length >= 6 || editing?.portalUserId)) {
        const idToken = await auth.currentUser?.getIdToken();
        if (idToken && (trimmedPassword.length >= 6 || trimmedPortalId !== editing?.portalUserId)) {
          const credResp = await fetch('/api/admin/portal-credentials', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              userId: trimmedPortalId,
              password: trimmedPassword || undefined,
              role: form.roleType,
              recordId: id,
              displayName: form.nameBn.trim() || form.nameEn.trim(),
              subject: form.subject.trim(),
            }),
          });
          const credJson = await readJsonResponse<{ ok?: boolean; error?: string }>(credResp);
          if (!credResp.ok || !credJson?.ok) {
            setFormError(
              credJson?.error ||
                (lang === 'bn'
                  ? 'পোর্টাল পাসওয়ার্ড সংরক্ষণ API সক্রিয় নয় (Cloudflare Pages Functions + SCHOOL_KV প্রয়োজন)।'
                  : 'Portal credentials API unavailable (requires Cloudflare Pages Functions + SCHOOL_KV binding).')
            );
            setSaving(false);
            return;
          }
        }
      }

      const batch = writeBatch(db);
      const now = serverTimestamp();

      const assignedClasses = form.assignedClassesText
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean)
        .slice(0, 10);

      const privatePayload: Record<string, unknown> = {
        teacherCode: form.teacherCode.trim().slice(0, 40),
        roleType: form.roleType,
        nameBn: form.nameBn.trim().slice(0, 160),
        nameEn: form.nameEn.trim().slice(0, 160),
        designationBn: form.designationBn.trim().slice(0, 120),
        designationEn: form.designationEn.trim().slice(0, 120),
        subject: form.subject.trim().slice(0, 120),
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
        phone: normalizePhoneForStorage(form.phone).slice(0, 40),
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

      // Sync non-PII public biodata to directory for BOTH Teacher and Staff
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

      // Ensure active QR Code ID token is provisioned for new Teachers & Staff
      const hasExistingQr = qrTokens.some((q) => q.studentId === id && q.active);
      if (!editing || !hasExistingQr) {
        const tokenId = `QR_${form.teacherCode.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now().toString(36)}`;
        batch.set(doc(db, 'qr_tokens', tokenId), {
          token: tokenId,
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
    try {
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

      const newToken = `QR_${item.teacherCode.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now().toString(36)}`;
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
    if (!selectedTeacher || !msgSubject.trim() || !msgBody.trim()) return;
    setSaving(true);
    setMsgStatus(null);
    try {
      let waStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = msgSendWa ? 'Pending' : 'None';
      const cleanWaDigits = toWhatsAppDigits(selectedTeacher.phone);
      const cleanRecipientPhone = normalizePhoneForStorage(selectedTeacher.phone);
      if (getApiAvailable() && msgSendWa && cleanWaDigits && settings.whatsappEnabled) {
        const idToken = await auth.currentUser?.getIdToken().catch(() => null);
        if (idToken) {
          const waResp = await fetch('/api/whatsapp/dispatch', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              to: cleanWaDigits,
              message: `[${msgSubject.trim()}] ${msgBody.trim()} — ${user.displayName}`,
            }),
          });
          if (waResp.ok) {
            const waJson = await readJsonResponse<{ status?: 'Pending' | 'Sent' | 'Failed' }>(waResp);
            if (waJson?.status) waStatus = waJson.status;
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
        recipientPhone: cleanRecipientPhone,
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

  const isAdmin = user.role === 'super_admin' || user.role === 'school_admin';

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
              ? 'শিক্ষক-কর্মচারীর বিস্তারিত বায়োডাটা, পোর্টাল আইডি, QR আইডি কার্ড, বার্তা ও দৈনিক মূল্যায়ন'
              : 'Detailed faculty & staff biodata, portal login IDs, QR ID cards, messaging, and evaluations.'}
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-900 text-white text-xs font-medium hover:bg-emerald-800 whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          {t('addTeacher')}
        </button>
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
        <div className="inline-flex p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 text-xs">
          {(
            [
              ['all', lang === 'bn' ? 'সকল' : 'All'],
              ['teacher', lang === 'bn' ? 'শিক্ষক' : 'Teachers'],
              ['staff', lang === 'bn' ? 'কর্মচারী' : 'Staff'],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setRoleFilter(k)}
              className={`px-3 py-1 rounded-md font-medium ${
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
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'বেতন' : 'Salary'}</th>
              <th className="py-3 px-4 font-medium text-right">{lang === 'bn' ? 'কার্যক্রম' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-3 px-4 font-mono">
                  <p>{item.teacherCode}</p>
                  <p className="text-[11px] text-slate-400">{item.roleType}</p>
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
                <td className="py-3 px-4 font-mono">{item.phone}</td>
                <td className="py-3 px-4 font-mono tabular-nums">
                  ৳{(item.salaryAmount ?? 0).toLocaleString()}
                </td>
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
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      title={t('edit')}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    {isAdmin && (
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
                <td colSpan={6} className="py-10 text-center text-slate-500">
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
                <label className="block mb-1 font-medium">Category</label>
                <select
                  value={form.roleType}
                  onChange={(e) => setForm({ ...form, roleType: e.target.value as 'teacher' | 'staff' })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="teacher">{lang === 'bn' ? 'শিক্ষক (Teacher)' : 'Teacher'}</option>
                  <option value="staff">{lang === 'bn' ? 'কর্মচারী (Staff)' : 'Staff'}</option>
                </select>
              </div>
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
                  required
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
                <label className="block mb-1 font-medium">Phone / WhatsApp</label>
                <input
                  required
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="+8801712345678"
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
                {apiAvailable ? (
                  <div>
                    <label className="block mb-1 font-medium">
                      {lang === 'bn'
                        ? editing
                          ? 'নতুন পোর্টাল পাসওয়ার্ড (ঐচ্ছিক)'
                          : 'পোর্টাল পাসওয়ার্ড (ঐচ্ছিক, কমপক্ষে ৬ অক্ষর)'
                        : 'Portal Password (optional, min 6 chars)'}
                    </label>
                    <input
                      type="password"
                      value={form.portalPassword}
                      onChange={(e) => setForm({ ...form, portalPassword: e.target.value })}
                      placeholder={editing ? 'Leave blank to keep unchanged' : '••••••'}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                    />
                  </div>
                ) : (
                  <div className="flex items-end pb-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'bn'
                      ? 'Static হোস্টিং মোড: শিক্ষক Google লগইন করে Settings → User Roles থেকে প্রোফাইল কানেক্ট করতে পারবেন।'
                      : 'Static hosting mode: Link teacher Google accounts from Settings → User Roles.'}
                  </div>
                )}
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
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-3xl w-full max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 no-print">
              <div>
                <h2 className="text-lg font-bold text-slate-950 dark:text-white">
                  {lang === 'bn' ? selectedTeacher.nameBn : selectedTeacher.nameEn}
                </h2>
                <p className="text-xs font-mono text-slate-500">
                  {selectedTeacher.teacherCode} · {selectedTeacher.roleType} ·{' '}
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
                    ['message', t('messages')],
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

              {onStartDailyEval && selectedTeacher.roleType === 'teacher' && (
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
                  <p className="text-slate-500 pt-1">{lang === 'bn' ? 'পাঠদানের বিষয়' : 'Subject'}</p>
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
                  <p className="font-mono">{selectedTeacher.phone}</p>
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
              <div className="space-y-4">
                <div className="w-[270px] aspect-[2/3] mx-auto rounded-2xl border-2 border-emerald-900/20 bg-white text-slate-900 p-4 flex flex-col justify-between shadow-xs print-card">
                  {/* Top Bar */}
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      {settings.logoUrl && (
                        <img
                          src={settings.logoUrl}
                          alt={settings.nameEn}
                          referrerPolicy="no-referrer"
                          className="w-8 h-8 rounded-lg object-cover shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold text-emerald-950 truncate">
                          {settings.nameBn}
                        </p>
                        <p className="text-[9px] text-slate-500 truncate">{settings.nameEn}</p>
                      </div>
                    </div>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-900 text-white text-[9px] font-bold tracking-wider shrink-0">
                      {selectedTeacher.roleType === 'teacher' ? 'FACULTY ID' : 'STAFF ID'}
                    </span>
                  </div>

                  {/* Center Portrait & Details */}
                  <div className="flex flex-col items-center text-center space-y-1.5 my-auto py-1">
                    <div className="w-20 h-24 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0 flex items-center justify-center font-bold text-emerald-900">
                      {selectedTeacher.photoUrl ? (
                        <img
                          src={selectedTeacher.photoUrl}
                          alt={selectedTeacher.nameEn}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        selectedTeacher.nameEn.slice(0, 2)
                      )}
                    </div>
                    <div className="space-y-0.5 w-full px-1">
                      <p className="text-sm font-bold text-slate-950 leading-tight truncate">
                        {selectedTeacher.nameBn}
                      </p>
                      <p className="text-[11px] text-slate-700 font-medium truncate">
                        {selectedTeacher.nameEn}
                      </p>
                      <p className="font-mono text-[11px] font-semibold text-emerald-900">
                        {selectedTeacher.teacherCode}
                      </p>
                      <p className="text-[11px] text-emerald-800 font-semibold truncate">
                        {lang === 'bn' ? selectedTeacher.designationBn : selectedTeacher.designationEn}
                      </p>
                      <p className="text-[10px] text-slate-600 truncate">
                        {selectedTeacher.subject}
                        {selectedTeacher.bloodGroup ? ` · Blood: ${selectedTeacher.bloodGroup}` : ''}
                      </p>
                    </div>
                  </div>

                  {/* Bottom Bar */}
                  <div className="pt-2.5 border-t border-slate-200 flex items-center justify-between gap-2">
                    <div className="text-[9px] text-slate-500 space-y-0.5 min-w-0">
                      <p className="font-semibold text-slate-700">
                        {selectedTeacher.roleType === 'teacher' ? 'Faculty' : 'Staff'} · {settings.academicYear}
                      </p>
                      <p className="font-mono truncate">
                        {activeToken?.token || 'Pending'}
                      </p>
                      <p>Verified Campus ID</p>
                    </div>
                    {qrDataUrl && (
                      <img src={qrDataUrl} alt="Staff QR Code" className="w-20 h-20 shrink-0" />
                    )}
                  </div>
                </div>

                <div className="flex justify-center gap-3 no-print">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-900 text-white text-xs font-medium hover:bg-emerald-800"
                  >
                    <Printer className="w-4 h-4" />
                    {t('print')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRegenerateTeacherQr(selectedTeacher)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                  >
                    <RefreshCw className="w-4 h-4" />
                    {activeToken ? t('regenerateQr') : lang === 'bn' ? 'QR তৈরি করুন' : 'Issue QR Token'}
                  </button>
                </div>
              </div>
            )}

            {profileTab === 'message' && (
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
