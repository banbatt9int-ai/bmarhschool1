import React, { useEffect, useState } from 'react';
import {
  Plus,
  Search,
  Download,
  QrCode,
  Printer,
  Edit3,
  Trash2,
  RefreshCw,
  X,
  Eye,
} from 'lucide-react';
import QRCode from 'qrcode';
import { doc, serverTimestamp, writeBatch, deleteDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { readJsonResponse } from '../../lib/apiClient';
import { isValidPhoneNumber, normalizePhoneForStorage } from '../../lib/phoneUtils';
import { useT } from '../../i18n/translations';
import { CloudinaryImageUpload } from '../CloudinaryImageUpload';
import { ExamMarksheetSection } from '../ExamMarksheetSection';
import type {
  AttendanceEvent,
  DailyEvaluation,
  ExamMark,
  Language,
  QrToken,
  SchoolSettings,
  StudentFee,
  StudentPrivateRecord,
  UserAccount,
} from '../../types/school';

interface StudentsViewProps {
  lang: Language;
  user: UserAccount;
  settings: SchoolSettings;
  students: StudentPrivateRecord[];
  qrTokens: QrToken[];
  attendance: AttendanceEvent[];
  evaluations: DailyEvaluation[];
  examMarks: ExamMark[];
  fees: StudentFee[];
  apiAvailable?: boolean;
  onOpenSettings: () => void;
}

export const StudentsView: React.FC<StudentsViewProps> = ({
  lang,
  user,
  settings,
  students,
  qrTokens,
  attendance,
  evaluations,
  examMarks,
  fees,
  apiAvailable = false,
  onOpenSettings,
}) => {
  const t = useT(lang);
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('All');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<StudentPrivateRecord | null>(null);
  const [selectedStudent, setSelectedStudent] = useState<StudentPrivateRecord | null>(null);
  const [profileTab, setProfileTab] = useState<'info' | 'attendance' | 'eval' | 'marks' | 'fees' | 'idcard'>('info');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [form, setForm] = useState({
    studentCode: '',
    admissionNo: '',
    nameBn: '',
    nameEn: '',
    className: 'Class 9',
    section: 'A',
    roll: '01',
    academicYear: settings.academicYear || '2026',
    gender: 'Male' as 'Male' | 'Female' | 'Other',
    bloodGroup: 'O+',
    dob: '2011-01-01',
    address: '',
    guardianName: '',
    guardianRelation: 'Father',
    guardianPhone: '',
    guardianWhatsapp: '',
    guardianOptIn: true,
    birthRegNo: '',
    portalUserId: '',
    portalPassword: '',
    photoUrl: '',
    cloudinaryPublicId: '',
    status: 'Active' as 'Active' | 'Leave' | 'Transferred',
  });

  const activeToken = selectedStudent
    ? qrTokens.find((q) => q.studentId === selectedStudent.id && q.active)
    : undefined;

  useEffect(() => {
    if (!activeToken) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(activeToken.token, { width: 220, margin: 1 })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(''));
  }, [activeToken]);

  const classes = ['All', ...Array.from(new Set(students.map((s) => s.className)))];

  const filtered = students.filter((s) => {
    if (classFilter !== 'All' && s.className !== classFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      s.nameBn.toLowerCase().includes(q) ||
      s.nameEn.toLowerCase().includes(q) ||
      s.studentCode.toLowerCase().includes(q) ||
      s.roll.toLowerCase().includes(q)
    );
  });

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    const nextNum = String(students.length + 1).padStart(3, '0');
    const code = `STD-${settings.academicYear}-${nextNum}`;
    setForm({
      studentCode: code,
      admissionNo: `ADM-${settings.academicYear}-${nextNum}`,
      nameBn: '',
      nameEn: '',
      className: 'Class 9',
      section: 'A',
      roll: nextNum,
      academicYear: settings.academicYear || '2026',
      gender: 'Male',
      bloodGroup: 'O+',
      dob: '2011-01-01',
      address: '',
      guardianName: '',
      guardianRelation: 'Father',
      guardianPhone: '',
      guardianWhatsapp: '',
      guardianOptIn: true,
      birthRegNo: '',
      portalUserId: code,
      portalPassword: '',
      photoUrl: '',
      cloudinaryPublicId: '',
      status: 'Active',
    });
    setShowModal(true);
  };

  const openEdit = (stu: StudentPrivateRecord) => {
    setEditing(stu);
    setFormError(null);
    setForm({
      studentCode: stu.studentCode,
      admissionNo: stu.admissionNo,
      nameBn: stu.nameBn,
      nameEn: stu.nameEn,
      className: stu.className,
      section: stu.section,
      roll: stu.roll,
      academicYear: stu.academicYear,
      gender: stu.gender || 'Male',
      bloodGroup: stu.bloodGroup || '',
      dob: stu.dob || '',
      address: stu.address || '',
      guardianName: stu.guardianName,
      guardianRelation: stu.guardianRelation || 'Father',
      guardianPhone: normalizePhoneForStorage(stu.guardianPhone),
      guardianWhatsapp: normalizePhoneForStorage(stu.guardianWhatsapp, stu.guardianPhone),
      guardianOptIn: stu.guardianOptIn,
      birthRegNo: stu.birthRegNo || '',
      portalUserId: stu.portalUserId || stu.studentCode,
      portalPassword: '',
      photoUrl: stu.photoUrl || '',
      cloudinaryPublicId: stu.cloudinaryPublicId || '',
      status: stu.status,
    });
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!isValidPhoneNumber(form.guardianPhone)) {
      setFormError(
        lang === 'bn'
          ? 'অভিভাবকের সঠিক ১০–১৫ অঙ্কের মোবাইল নম্বর দিন (যেমন: 01712345678 বা +8801712345678)।'
          : 'Please enter a valid 10–15 digit guardian phone number (e.g. +8801712345678).'
      );
      return;
    }

    const trimmedPortalUserId = form.portalUserId.trim().slice(0, 80);
    const trimmedPassword = form.portalPassword.trim();
    if (apiAvailable && !editing && trimmedPortalUserId && trimmedPassword.length > 0 && trimmedPassword.length < 6) {
      setFormError(
        lang === 'bn'
          ? 'পোর্টাল পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।'
          : 'Portal password must be at least 6 characters.'
      );
      return;
    }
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
      const id = editing ? editing.id : `stu_${Date.now()}`;

      // Save hashed credential on server first if backend API is available
      if (apiAvailable && trimmedPortalUserId && (trimmedPassword.length >= 6 || editing?.portalUserId)) {
        const idToken = await auth.currentUser?.getIdToken();
        if (idToken && (trimmedPassword.length >= 6 || trimmedPortalUserId !== editing?.portalUserId)) {
          const credResp = await fetch('/api/admin/portal-credentials', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              userId: trimmedPortalUserId,
              password: trimmedPassword || undefined,
              role: 'student',
              recordId: id,
              displayName: form.nameBn.trim() || form.nameEn.trim(),
              className: form.className.trim(),
              section: form.section.trim(),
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

      const privatePayload: Record<string, unknown> = {
        studentCode: form.studentCode.trim().slice(0, 40),
        admissionNo: form.admissionNo.trim().slice(0, 40),
        nameBn: form.nameBn.trim().slice(0, 160),
        nameEn: form.nameEn.trim().slice(0, 160),
        photoUrl: form.photoUrl.trim(),
        cloudinaryPublicId: form.cloudinaryPublicId.trim(),
        dob: form.dob,
        gender: form.gender,
        bloodGroup: form.bloodGroup,
        address: form.address.trim().slice(0, 300),
        className: form.className.trim().slice(0, 40),
        section: form.section.trim().slice(0, 40),
        roll: form.roll.trim().slice(0, 20),
        academicYear: form.academicYear.trim().slice(0, 20),
        guardianName: form.guardianName.trim().slice(0, 160),
        guardianRelation: form.guardianRelation.trim().slice(0, 60),
        guardianPhone: normalizePhoneForStorage(form.guardianPhone).slice(0, 40),
        guardianWhatsapp: normalizePhoneForStorage(form.guardianWhatsapp, form.guardianPhone).slice(0, 40),
        guardianOptIn: form.guardianOptIn,
        birthRegNo: form.birthRegNo.trim().slice(0, 80),
        portalUserId: trimmedPortalUserId,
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

      batch.set(doc(db, 'students', id), privatePayload);

      // Zero-PII Public Directory Sync
      batch.set(doc(db, 'student_public_profiles', id), {
        studentCode: privatePayload.studentCode,
        nameBn: privatePayload.nameBn,
        nameEn: privatePayload.nameEn,
        className: privatePayload.className,
        section: privatePayload.section,
        roll: privatePayload.roll,
        academicYear: privatePayload.academicYear,
        photoUrl: privatePayload.photoUrl,
        cloudinaryPublicId: privatePayload.cloudinaryPublicId,
        status: privatePayload.status,
        updatedBy: user.uid,
        updatedAt: now,
      });

      // Ensure active QR token exists for new student
      if (!editing) {
        const tokenId = `QR_${form.studentCode.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now().toString(36)}`;
        batch.set(doc(db, 'qr_tokens', tokenId), {
          token: tokenId,
          holderType: 'student',
          studentId: id,
          studentCode: privatePayload.studentCode,
          nameBn: privatePayload.nameBn,
          nameEn: privatePayload.nameEn,
          className: privatePayload.className,
          section: privatePayload.section,
          roll: privatePayload.roll,
          photoUrl: privatePayload.photoUrl,
          active: true,
          createdBy: user.uid,
          createdAt: now,
          updatedAt: now,
        });
      }

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: editing ? 'UPDATE_STUDENT' : 'CREATE_STUDENT',
        module: 'students',
        targetId: id,
        summary: `${editing ? 'Updated' : 'Created'} student ${form.nameEn} (${form.studentCode})`,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();
      setShowModal(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'students');
    } finally {
      setSaving(false);
    }
  };

  const handleRegenerateQr = async (stu: StudentPrivateRecord) => {
    try {
      const batch = writeBatch(db);
      const now = serverTimestamp();

      qrTokens
        .filter((q) => q.studentId === stu.id && q.active)
        .forEach((oldToken) => {
          batch.update(doc(db, 'qr_tokens', oldToken.id), {
            active: false,
            updatedAt: now,
          });
        });

      const newToken = `QR_${stu.studentCode.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now().toString(36)}`;
      batch.set(doc(db, 'qr_tokens', newToken), {
        token: newToken,
        studentId: stu.id,
        studentCode: stu.studentCode,
        nameBn: stu.nameBn,
        nameEn: stu.nameEn,
        className: stu.className,
        section: stu.section,
        roll: stu.roll,
        photoUrl: stu.photoUrl || '',
        active: true,
        createdBy: user.uid,
        createdAt: now,
        updatedAt: now,
      });

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'REGENERATE_QR_TOKEN',
        module: 'qr_tokens',
        targetId: stu.id,
        summary: `Revoked previous QR token and issued ${newToken} for ${stu.studentCode}`,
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

  const handleDelete = async (stu: StudentPrivateRecord) => {
    try {
      await deleteDoc(doc(db, 'students', stu.id));
      await deleteDoc(doc(db, 'student_public_profiles', stu.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `students/${stu.id}`);
    }
  };

  const exportCsv = () => {
    const header = ['Student Code', 'Name (EN)', 'Name (BN)', 'Class', 'Section', 'Roll', 'Guardian', 'Phone', 'Status'];
    const rows = filtered.map((s) => [
      s.studentCode,
      s.nameEn,
      s.nameBn,
      s.className,
      s.section,
      s.roll,
      s.guardianName,
      s.guardianPhone,
      s.status,
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `students_${settings.academicYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const isAdmin = user.role === 'super_admin' || user.role === 'school_admin';

  return (
    <div className="space-y-6">
      <div className={selectedStudent ? 'no-print space-y-6' : 'space-y-6'}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            {t('students')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {lang === 'bn'
              ? 'শিক্ষার্থীর ব্যক্তিগত ও অভিভাবকের তথ্য, Cloudinary ছবি ও QR আইডি কার্ড ব্যবস্থাপনা'
              : 'Manage private student records, Cloudinary portraits, and QR ID cards.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {t('exportCsv')}
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-900 text-white text-xs font-medium hover:bg-emerald-800 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {t('addStudent')}
          </button>
        </div>
      </div>

      {/* Filters */}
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
        <select
          value={classFilter}
          onChange={(e) => setClassFilter(e.target.value)}
          className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
        >
          {classes.map((cls) => (
            <option key={cls} value={cls}>
              {cls === 'All' ? t('allClasses') : cls}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
            <tr>
              <th className="py-3 px-4 font-medium">ID</th>
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'শিক্ষার্থী' : 'Student'}</th>
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'শ্রেণি ও রোল' : 'Class & Roll'}</th>
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'অভিভাবক' : 'Guardian'}</th>
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'স্ট্যাটাস' : 'Status'}</th>
              <th className="py-3 px-4 font-medium text-right">{lang === 'bn' ? 'কার্যক্রম' : 'Actions'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((stu) => (
              <tr key={stu.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {stu.studentCode}
                </td>
                <td className="py-3 px-4">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0 flex items-center justify-center font-bold text-emerald-900 dark:text-emerald-400">
                      {stu.photoUrl ? (
                        <img
                          src={stu.photoUrl}
                          alt={stu.nameEn}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        stu.nameEn.slice(0, 2)
                      )}
                    </div>
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">{stu.nameBn}</p>
                      <p className="text-slate-500">{stu.nameEn}</p>
                    </div>
                  </div>
                </td>
                <td className="py-3 px-4 font-mono tabular-nums">
                  {stu.className}-{stu.section} · Roll {stu.roll}
                </td>
                <td className="py-3 px-4">
                  <p className="font-medium text-slate-900 dark:text-slate-200">{stu.guardianName}</p>
                  <p className="font-mono text-slate-500">{stu.guardianPhone}</p>
                </td>
                <td className="py-3 px-4 font-medium text-emerald-700 dark:text-emerald-400">
                  {stu.status}
                </td>
                <td className="py-3 px-4 text-right">
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedStudent(stu);
                        setProfileTab('idcard');
                      }}
                      title={t('idCard')}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-emerald-800 dark:text-emerald-400"
                    >
                      <QrCode className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedStudent(stu);
                        setProfileTab('info');
                      }}
                      title="Profile"
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(stu)}
                      title={t('edit')}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleDelete(stu)}
                        title={t('delete')}
                        className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/50 text-rose-600"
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
                  {lang === 'bn' ? 'কোনো শিক্ষার্থী পাওয়া যায়নি।' : 'No student records found.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      </div>

      {/* Add / Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="max-w-2xl w-full max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-950 dark:text-white">
                {editing ? t('edit') : t('addStudent')}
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
              folder="school/students"
              currentUrl={form.photoUrl}
              cloudName={settings.cloudinaryCloudName}
              uploadPreset={settings.cloudinaryUploadPreset}
              label={lang === 'bn' ? 'শিক্ষার্থীর ছবি (Cloudinary)' : 'Student Portrait (Cloudinary)'}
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
                <label className="block mb-1 font-medium">Student ID</label>
                <input
                  required
                  value={form.studentCode}
                  onChange={(e) => setForm({ ...form, studentCode: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Admission No</label>
                <input
                  required
                  value={form.admissionNo}
                  onChange={(e) => setForm({ ...form, admissionNo: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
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
                <label className="block mb-1 font-medium">Class</label>
                <input
                  required
                  value={form.className}
                  onChange={(e) => setForm({ ...form, className: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block mb-1 font-medium">Section</label>
                  <input
                    required
                    value={form.section}
                    onChange={(e) => setForm({ ...form, section: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Roll</label>
                  <input
                    required
                    value={form.roll}
                    onChange={(e) => setForm({ ...form, roll: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block mb-1 font-medium">Guardian Name</label>
                <input
                  required
                  value={form.guardianName}
                  onChange={(e) => setForm({ ...form, guardianName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Guardian Phone / WhatsApp</label>
                <input
                  required
                  value={form.guardianPhone}
                  onChange={(e) => setForm({ ...form, guardianPhone: e.target.value })}
                  placeholder="+8801712345678"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Blood Group</label>
                <input
                  value={form.bloodGroup}
                  onChange={(e) => setForm({ ...form, bloodGroup: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Status</label>
                <select
                  value={form.status}
                  onChange={(e) =>
                    setForm({ ...form, status: e.target.value as 'Active' | 'Leave' | 'Transferred' })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="Active">Active</option>
                  <option value="Leave">Leave</option>
                  <option value="Transferred">Transferred</option>
                </select>
              </div>
              <div className="sm:col-span-2 pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block mb-1 font-medium">
                    {lang === 'bn' ? 'পোর্টাল ইউজার আইডি (User ID)' : 'Portal Login User ID'}
                  </label>
                  <input
                    value={form.portalUserId}
                    onChange={(e) => setForm({ ...form, portalUserId: e.target.value })}
                    placeholder="STD-2026-001"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                  />
                </div>
                {apiAvailable ? (
                  <div>
                    <label className="block mb-1 font-medium">
                      {lang === 'bn'
                        ? editing
                          ? 'নতুন পোর্টাল পাসওয়ার্ড (ঐচ্ছিক)'
                          : 'পোর্টাল পাসওয়ার্ড (কমপক্ষে ৬ অক্ষর)'
                        : editing
                          ? 'New Portal Password (Optional)'
                          : 'Portal Password (min 6 chars)'}
                    </label>
                    <input
                      type="password"
                      required={!editing}
                      minLength={editing ? undefined : 6}
                      value={form.portalPassword}
                      onChange={(e) => setForm({ ...form, portalPassword: e.target.value })}
                      placeholder={editing ? 'Leave blank to keep existing password' : '••••••'}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                    />
                  </div>
                ) : (
                  <div className="flex items-end pb-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {lang === 'bn'
                      ? 'Static হোস্টিং মোড: শিক্ষার্থী Google লগইন করে Settings → User Roles থেকে প্রোফাইল কানেক্ট করতে পারবে।'
                      : 'Static hosting mode: Link student Google accounts from Settings → User Roles.'}
                  </div>
                )}
              </div>
            </div>

            {formError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                {formError}
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={form.guardianOptIn}
                onChange={(e) => setForm({ ...form, guardianOptIn: e.target.checked })}
              />
              <span>
                {lang === 'bn'
                  ? 'অভিভাবক WhatsApp বার্তা পেতে সম্মতি দিয়েছেন (Opt-in)'
                  : 'Guardian opted in for WhatsApp notifications'}
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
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

      {/* Detailed Student Profile & Printable QR ID Card / Exam Marksheet Modal */}
      {selectedStudent && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-4xl w-full max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5">
            <div className="flex items-start justify-between gap-4 no-print">
              <div>
                <h2 className="text-lg font-bold text-slate-950 dark:text-white">
                  {lang === 'bn' ? selectedStudent.nameBn : selectedStudent.nameEn}
                </h2>
                <p className="text-xs font-mono text-slate-500">
                  {selectedStudent.studentCode} · {selectedStudent.className}-{selectedStudent.section} · Roll{' '}
                  {selectedStudent.roll}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudent(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 no-print">
              {(
                [
                  ['info', lang === 'bn' ? 'ব্যক্তিগত ও অভিভাবক' : 'Personal & Guardian'],
                  ['idcard', t('idCard')],
                  ['attendance', lang === 'bn' ? 'উপস্থিতি' : 'Attendance'],
                  ['eval', lang === 'bn' ? 'মূল্যায়ন' : 'Evaluations'],
                  ['marks', lang === 'bn' ? 'ফলাফল' : 'Results'],
                  ['fees', lang === 'bn' ? 'ফি' : 'Fees'],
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
                      STUDENT ID
                    </span>
                  </div>

                  {/* Center Portrait & Details */}
                  <div className="flex flex-col items-center text-center space-y-1.5 my-auto py-1">
                    <div className="w-20 h-24 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0 flex items-center justify-center font-bold text-emerald-900">
                      {selectedStudent.photoUrl ? (
                        <img
                          src={selectedStudent.photoUrl}
                          alt={selectedStudent.nameEn}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        selectedStudent.nameEn.slice(0, 2)
                      )}
                    </div>
                    <div className="space-y-0.5 w-full px-1">
                      <p className="text-sm font-bold text-slate-950 leading-tight truncate">
                        {selectedStudent.nameBn}
                      </p>
                      <p className="text-[11px] text-slate-700 font-medium truncate">
                        {selectedStudent.nameEn}
                      </p>
                      <p className="font-mono text-[11px] font-semibold text-emerald-900">
                        {selectedStudent.studentCode}
                      </p>
                      <p className="text-[11px] text-slate-700">
                        {selectedStudent.className}-{selectedStudent.section} · Roll {selectedStudent.roll}
                      </p>
                      {selectedStudent.bloodGroup && (
                        <p className="text-[10px] text-rose-700 font-semibold">
                          Blood Group: {selectedStudent.bloodGroup}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Bottom Bar */}
                  <div className="pt-2.5 border-t border-slate-200 flex items-center justify-between gap-2">
                    <div className="text-[9px] text-slate-500 space-y-0.5 min-w-0">
                      <p className="font-semibold text-slate-700">
                        Year: {selectedStudent.academicYear}
                      </p>
                      <p className="font-mono truncate">
                        {activeToken?.token || 'Pending'}
                      </p>
                      <p>Verified Campus ID</p>
                    </div>
                    {qrDataUrl && (
                      <img src={qrDataUrl} alt="Student QR Code" className="w-20 h-20 shrink-0" />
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
                    onClick={() => handleRegenerateQr(selectedStudent)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                  >
                    <RefreshCw className="w-4 h-4" />
                    {t('regenerateQr')}
                  </button>
                </div>
              </div>
            )}

            {profileTab === 'info' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5">
                  <p className="text-slate-500">Admission No</p>
                  <p className="font-mono font-semibold">{selectedStudent.admissionNo}</p>
                  <p className="text-slate-500 pt-2">Address</p>
                  <p>{selectedStudent.address || '-'}</p>
                  <p className="text-slate-500 pt-2">Birth Reg No</p>
                  <p className="font-mono">{selectedStudent.birthRegNo || '-'}</p>
                  <p className="text-slate-500 pt-2">
                    {lang === 'bn' ? 'পোর্টাল ইউজার আইডি' : 'Portal Login User ID'}
                  </p>
                  <p className="font-mono font-semibold text-emerald-800 dark:text-emerald-400">
                    {selectedStudent.portalUserId || selectedStudent.studentCode}
                  </p>
                </div>
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5">
                  <p className="text-slate-500">Guardian</p>
                  <p className="font-semibold">
                    {selectedStudent.guardianName} ({selectedStudent.guardianRelation})
                  </p>
                  <p className="text-slate-500 pt-2">Phone / WhatsApp</p>
                  <p className="font-mono">{selectedStudent.guardianPhone}</p>
                  <p className="text-slate-500 pt-2">WhatsApp Consent</p>
                  <p>{selectedStudent.guardianOptIn ? 'Opted-in' : 'Opted-out'}</p>
                </div>
              </div>
            )}

            {profileTab === 'attendance' && (
              <div className="space-y-2 text-xs">
                {attendance
                  .filter((a) => a.studentId === selectedStudent.id)
                  .slice(0, 15)
                  .map((ev) => (
                    <div
                      key={ev.id}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex justify-between"
                    >
                      <span className="font-mono">
                        {ev.date} · {ev.timeLabel}
                      </span>
                      <span className="font-semibold">{ev.eventType}</span>
                    </div>
                  ))}
              </div>
            )}

            {profileTab === 'eval' && (
              <div className="space-y-2 text-xs">
                {evaluations
                  .filter((ev) => ev.studentId === selectedStudent.id)
                  .slice(0, 15)
                  .map((ev) => (
                    <div
                      key={ev.id}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1"
                    >
                      <div className="flex justify-between font-semibold">
                        <span>{ev.subject}</span>
                        <span className="font-mono">{ev.date}</span>
                      </div>
                      <p className="text-slate-500">
                        HW: {ev.homeworkStatus} · CW: {ev.classworkStatus} · Behavior: {ev.behavior}
                      </p>
                      {ev.comment && <p className="text-slate-700 dark:text-slate-300">{ev.comment}</p>}
                    </div>
                  ))}
              </div>
            )}

            {profileTab === 'marks' && (
              <ExamMarksheetSection
                lang={lang}
                settings={settings}
                student={selectedStudent}
                examMarks={examMarks}
              />
            )}

            {profileTab === 'fees' && (
              <div className="space-y-2 text-xs">
                {fees
                  .filter((f) => f.studentId === selectedStudent.id)
                  .map((f) => (
                    <div
                      key={f.id}
                      className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex justify-between"
                    >
                      <span>
                        {f.feeType} · {f.monthLabel}
                      </span>
                      <span className="font-mono font-semibold">
                        ৳{f.amountPaid} / ৳{f.amountDue} ({f.status})
                      </span>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
