import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Printer,
  ClipboardCheck,
  Send,
  Mail,
  CheckCircle2,
  UserCheck,
  QrCode,
} from 'lucide-react';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getApiAvailable, readJsonResponse } from '../../lib/apiClient';
import { useT } from '../../i18n/translations';
import { ExamMarksheetSection } from '../ExamMarksheetSection';
import type {
  AttendanceEvent,
  DailyEvaluation,
  ExamMark,
  Language,
  Notice,
  QrToken,
  SchoolMessage,
  SchoolSettings,
  StudentFee,
  StudentPrivateRecord,
  TeacherPrivateRecord,
  UserAccount,
} from '../../types/school';

interface PersonalPortalViewProps {
  lang: Language;
  user: UserAccount;
  settings: SchoolSettings;
  myStudents: StudentPrivateRecord[];
  myTeachers: TeacherPrivateRecord[];
  peerTeachers?: TeacherPrivateRecord[];
  qrTokens: QrToken[];
  attendance: AttendanceEvent[];
  evaluations: DailyEvaluation[];
  examMarks: ExamMark[];
  fees: StudentFee[];
  notices: Notice[];
  messages: SchoolMessage[];
  portalToken?: string | null;
  onStartDailyEval?: (subject?: string, classSection?: string) => void;
  onPortalMessageSent?: () => void;
}

export const PersonalPortalView: React.FC<PersonalPortalViewProps> = ({
  lang,
  user,
  settings,
  myStudents,
  myTeachers,
  peerTeachers = [],
  qrTokens,
  attendance,
  evaluations,
  examMarks,
  fees,
  notices,
  messages,
  portalToken,
  onStartDailyEval,
  onPortalMessageSent,
}) => {
  const t = useT(lang);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [msgRecipientId, setMsgRecipientId] = useState('');
  const [msgSubject, setMsgSubject] = useState('');
  const [msgBody, setMsgBody] = useState('');
  const [msgSendWa, setMsgSendWa] = useState(false);
  const [msgSending, setMsgSending] = useState(false);
  const [msgFeedback, setMsgFeedback] = useState<string | null>(null);

  const isStaffOrTeacher = ![
    'student',
    'parent',
  ].includes(user.role);

  const primaryStudent = !isStaffOrTeacher
    ? myStudents.find((s) => s.id === user.linkedStudentId) || myStudents[0]
    : undefined;

  const primaryTeacher = isStaffOrTeacher
    ? myTeachers.find(
        (tch) =>
          tch.id === user.linkedTeacherId ||
          tch.ownerUid === user.uid ||
          (tch.portalUserId && tch.portalUserId === user.userId)
      ) || myTeachers[0]
    : undefined;

  const activeHolderId = isStaffOrTeacher ? primaryTeacher?.id : primaryStudent?.id;
  const token = activeHolderId
    ? qrTokens.find((q) => q.studentId === activeHolderId && q.active)
    : undefined;

  useEffect(() => {
    if (!token) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(token.token, { width: 180, margin: 1 })
      .then((u) => setQrDataUrl(u))
      .catch(() => setQrDataUrl(''));
  }, [token]);

  const recipientCandidates = peerTeachers.length > 0 ? peerTeachers : myTeachers;

  const handleSendPortalMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msgSubject.trim() || !msgBody.trim()) return;
    setMsgSending(true);
    setMsgFeedback(null);

    const targetTeacher =
      msgRecipientId === 'all_staff'
        ? null
        : recipientCandidates.find((c) => c.id === msgRecipientId);

    const recipientType = msgRecipientId === 'all_staff' ? 'all_staff' : targetTeacher?.roleType || 'teacher';
    const recipientId = msgRecipientId === 'all_staff' ? 'all_staff' : targetTeacher?.id || 'admin';
    const recipientName =
      msgRecipientId === 'all_staff'
        ? lang === 'bn'
          ? 'সকল শিক্ষক ও কর্মচারী'
          : 'All Teachers & Staff'
        : targetTeacher
          ? lang === 'bn'
            ? targetTeacher.nameBn
            : targetTeacher.nameEn
          : 'School Administration';

    try {
      if (portalToken) {
        const resp = await fetch('/api/portal/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({
            recipientType,
            recipientId,
            recipientUid: targetTeacher?.ownerUid || '',
            recipientName,
            recipientPhone: targetTeacher?.phone || '',
            subject: msgSubject.trim(),
            body: msgBody.trim(),
            sendWhatsapp: msgSendWa,
          }),
        });
        if (!resp.ok) throw new Error('Failed to send message');
        onPortalMessageSent?.();
      } else {
        let waStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = msgSendWa ? 'Pending' : 'None';
        if (getApiAvailable() && msgSendWa && targetTeacher?.phone && settings.whatsappEnabled) {
          const idToken = await auth.currentUser?.getIdToken().catch(() => null);
          if (idToken) {
            const waResp = await fetch('/api/whatsapp/dispatch', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({
                to: targetTeacher.phone,
                message: `[${msgSubject.trim()}] ${msgBody.trim()} — ${user.displayName}`,
              }),
            });
            if (waResp.ok) {
              const waJson = await readJsonResponse<{ status?: 'Pending' | 'Sent' | 'Failed' }>(waResp);
              if (waJson?.status) waStatus = waJson.status;
            }
          }
        }
        const batch = writeBatch(db);
        batch.set(doc(db, 'messages', `msg_${Date.now()}`), {
          senderUid: user.uid,
          senderName: user.displayName,
          senderRole: user.role,
          recipientType,
          recipientId,
          recipientUid: targetTeacher?.ownerUid || '',
          recipientName,
          recipientPhone: targetTeacher?.phone || '',
          subject: msgSubject.trim().slice(0, 160),
          body: msgBody.trim().slice(0, 1500),
          sendWhatsapp: msgSendWa,
          whatsappStatus: waStatus,
          read: false,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      }

      setMsgSubject('');
      setMsgBody('');
      setMsgFeedback(lang === 'bn' ? 'বার্তা পাঠানো হয়েছে।' : 'Message sent.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'messages');
    } finally {
      setMsgSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            {isStaffOrTeacher
              ? lang === 'bn'
                ? 'শিক্ষক ও কর্মচারী প্রোফাইল'
                : 'Faculty & Staff Profile'
              : lang === 'bn'
                ? 'ব্যক্তিগত শিক্ষার্থী পোর্টাল'
                : 'Personal Academic Portal'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {user.displayName} ({user.role})
          </p>
        </div>

        {isStaffOrTeacher && onStartDailyEval && (user.role === 'teacher' || user.role === 'head_teacher' || user.role === 'super_admin' || user.role === 'school_admin') && (
          <button
            type="button"
            onClick={() =>
              onStartDailyEval(
                primaryTeacher?.subject,
                primaryTeacher?.assignedClasses?.[0]
              )
            }
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 whitespace-nowrap"
          >
            <ClipboardCheck className="w-4 h-4" />
            {lang === 'bn' ? 'প্রোফাইল থেকে দৈনিক মূল্যায়ন শুরু করুন' : 'Start Daily Evaluation from Profile'}
          </button>
        )}
      </div>

      {isStaffOrTeacher ? (
        !primaryTeacher ? (
          <div className="p-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 text-sm">
            <p className="font-semibold text-slate-900 dark:text-white">
              {lang === 'bn'
                ? 'আপনার অ্যাকাউন্টের সাথে এখনও কোনো শিক্ষক বা কর্মচারী প্রোফাইল যুক্ত করা হয়নি।'
                : 'No teacher or staff profile is linked to this account yet.'}
            </p>
            <p className="text-xs text-slate-500">
              {lang === 'bn'
                ? 'সেটিংস -> ব্যবহারকারী ও অনুমতি থেকে আপনার অ্যাকাউন্টকে শিক্ষক/কর্মচারী প্রোফাইলের সাথে কানেক্ট করলে এখানে QR আইডি কার্ড, বায়োডাটা ও মেসেজিং দেখা যাবে।'
                : 'Once an admin links your account in Settings -> User Roles, your QR ID Card, biodata, and direct evaluation shortcuts will appear here.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left Column: Teacher/Staff QR ID Card */}
            <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 print-card">
              <div className="flex items-center justify-between no-print">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-400">
                  <QrCode className="w-4 h-4" />
                  {t('teacherQrCard')}
                </span>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  <Printer className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-950 dark:text-white">
                  {lang === 'bn' ? primaryTeacher.nameBn : primaryTeacher.nameEn}
                </h2>
                <p className="text-xs text-emerald-800 dark:text-emerald-400 font-medium">
                  {lang === 'bn' ? primaryTeacher.designationBn : primaryTeacher.designationEn}
                </p>
                <p className="text-xs font-mono text-slate-500">
                  {primaryTeacher.teacherCode} · {primaryTeacher.subject}
                </p>
              </div>

              {qrDataUrl ? (
                <div className="pt-2 flex flex-col items-center">
                  <img src={qrDataUrl} alt="Staff QR ID" className="w-44 h-44 rounded-lg border border-slate-200 p-2 bg-white" />
                  <p className="text-[11px] font-mono text-slate-500 mt-2">{token?.token}</p>
                  <p className="text-[11px] text-slate-500">{settings.nameEn}</p>
                </div>
              ) : (
                <p className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-lg">
                  {lang === 'bn'
                    ? 'QR কার্ড এখনও ইস্যু হয়নি।'
                    : 'QR ID token pending issuance.'}
                </p>
              )}
            </div>

            {/* Right 2 Columns: Biodata + Daily Eval History + Messaging */}
            <div className="lg:col-span-2 space-y-6">
              <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                  <span>{lang === 'bn' ? 'প্রোফাইল বায়োডাটা ও পাঠদান তথ্য' : 'Biodata & Teaching Assignments'}</span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <p className="text-slate-500">{lang === 'bn' ? 'শিক্ষাগত যোগ্যতা' : 'Qualification'}</p>
                    <p className="font-semibold">{primaryTeacher.qualification || '-'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">{lang === 'bn' ? 'অভিজ্ঞতা ও যোগদান' : 'Experience & Joining'}</p>
                    <p className="font-medium">
                      {primaryTeacher.experience || '-'} · {primaryTeacher.joiningDate || '-'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">{lang === 'bn' ? 'নির্ধারিত শ্রেণিসমূহ' : 'Assigned Classes'}</p>
                    <p className="font-medium">{(primaryTeacher.assignedClasses || []).join(', ') || '-'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">{lang === 'bn' ? 'ফোন / ইমেইল' : 'Phone / Email'}</p>
                    <p className="font-mono">{primaryTeacher.phone}</p>
                  </div>
                </div>
                {(primaryTeacher.bioBn || primaryTeacher.bioEn) && (
                  <p className="pt-2 border-t border-slate-100 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                    {lang === 'bn' ? primaryTeacher.bioBn || primaryTeacher.bioEn : primaryTeacher.bioEn || primaryTeacher.bioBn}
                  </p>
                )}
              </div>

              {/* Teacher/Staff Gate Attendance Log */}
              <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                <h3 className="text-sm font-semibold">
                  {lang === 'bn' ? 'আমার উপস্থিতি স্ক্যান লগ' : 'My QR Attendance Log'}
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {attendance
                    .filter((a) => a.studentId === primaryTeacher.id)
                    .slice(0, 6)
                    .map((a) => (
                      <div key={a.id} className="py-2 flex justify-between">
                        <span className="font-mono">{a.date} {a.timeLabel}</span>
                        <span className="font-semibold">{a.eventType}</span>
                      </div>
                    ))}
                  {attendance.filter((a) => a.studentId === primaryTeacher.id).length === 0 && (
                    <p className="py-2 text-slate-500">
                      {lang === 'bn' ? 'এখনও কোনো স্ক্যান রেকর্ড নেই।' : 'No QR scan events recorded yet.'}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        )
      ) : !primaryStudent ? (
        <div className="p-8 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 text-sm">
          <p className="font-semibold text-slate-900 dark:text-white">
            {lang === 'bn'
              ? 'আপনার অ্যাকাউন্টের সাথে এখনও কোনো শিক্ষার্থী প্রোফাইল যুক্ত করা হয়নি।'
              : 'No student profile is linked to this account yet.'}
          </p>
          <p className="text-xs text-slate-500">
            {lang === 'bn'
              ? 'স্কুল অ্যাডমিন আপনার অ্যাকাউন্টের সাথে শিক্ষার্থী আইডি যুক্ত করলে এখানে উপস্থিতি, দৈনিক মূল্যায়ন, ফলাফল ও ফি দেখা যাবে।'
              : 'Once a School Admin links your Student ID or assigns your role, attendance, daily evaluations, results, and fees will appear here.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 print-card">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold">{lang === 'bn' ? primaryStudent.nameBn : primaryStudent.nameEn}</h2>
              <button
                type="button"
                onClick={() => window.print()}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 no-print"
              >
                <Printer className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs font-mono text-slate-500">
              {primaryStudent.studentCode} · {primaryStudent.className}-{primaryStudent.section} · Roll {primaryStudent.roll}
            </p>
            {qrDataUrl && (
              <div className="pt-2 flex flex-col items-center">
                <img src={qrDataUrl} alt="QR ID" className="w-40 h-40" />
                <p className="text-[11px] text-slate-500 mt-1">{settings.nameEn}</p>
              </div>
            )}
          </div>

          <div className="lg:col-span-2 space-y-6">
            <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <h3 className="text-sm font-semibold">
                {lang === 'bn' ? 'দৈনিক বিষয়ভিত্তিক মূল্যায়ন' : 'Daily Subject Evaluations'}
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {evaluations.slice(0, 8).map((ev) => (
                  <div key={ev.id} className="py-2.5 flex justify-between gap-4">
                    <div>
                      <p className="font-semibold">{ev.subject}</p>
                      <p className="text-slate-500">
                        HW: {ev.homeworkStatus} · CW: {ev.classworkStatus} · Behavior: {ev.behavior}
                      </p>
                    </div>
                    <span className="font-mono text-slate-500">{ev.date}</span>
                  </div>
                ))}
                {evaluations.length === 0 && (
                  <p className="py-4 text-slate-500">No evaluations recorded yet.</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                <h3 className="text-sm font-semibold">{lang === 'bn' ? 'উপস্থিতি' : 'Attendance'}</h3>
                {attendance.slice(0, 6).map((a) => (
                  <div key={a.id} className="flex justify-between">
                    <span className="font-mono">{a.date} {a.timeLabel}</span>
                    <span className="font-semibold">{a.eventType}</span>
                  </div>
                ))}
              </div>
              <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                <h3 className="text-sm font-semibold">{lang === 'bn' ? 'ফি ও লেনদেন' : 'Fee Ledger'}</h3>
                {fees.slice(0, 6).map((f) => (
                  <div key={f.id} className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>{f.monthLabel}{f.subject ? ` (${f.subject})` : ''}</span>
                    <span className="font-mono">৳{f.amountPaid} ({f.status})</span>
                  </div>
                ))}
                {fees.length === 0 && (
                  <p className="text-slate-500">
                    {lang === 'bn' ? 'কোনো ফি রেকর্ড নেই।' : 'No fee records yet.'}
                  </p>
                )}
              </div>
            </div>

            <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <h3 className="text-sm font-semibold">
                {lang === 'bn' ? 'পরীক্ষাভিত্তিক ফলাফল ও মার্কশিট' : 'Exam-Wise Results & Marksheet'}
              </h3>
              <ExamMarksheetSection
                lang={lang}
                settings={settings}
                student={primaryStudent}
                examMarks={examMarks}
              />
            </div>
          </div>
        </div>
      )}

      {/* Messaging Section (Inbox + Send Message for Staff/Teachers) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 no-print">
        <div className={`${isStaffOrTeacher ? 'lg:col-span-6' : 'lg:col-span-12'} p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs`}>
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Mail className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            <span>{t('messages')}</span>
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
            {messages.slice(0, 12).map((m) => (
              <div key={m.id} className="py-2.5 space-y-1">
                <div className="flex justify-between font-semibold text-slate-900 dark:text-white">
                  <span>{m.subject}</span>
                  <span className="font-mono text-slate-500">
                    {m.senderName} → {m.recipientName}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-300">{m.body}</p>
              </div>
            ))}
            {messages.length === 0 && (
              <p className="py-4 text-slate-500">
                {lang === 'bn' ? 'কোনো বার্তা পাওয়া যায়নি।' : 'No messages yet.'}
              </p>
            )}
          </div>
        </div>

        {isStaffOrTeacher && (
          <form
            onSubmit={handleSendPortalMessage}
            className="lg:col-span-6 p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs"
          >
            <h3 className="text-sm font-semibold">
              {lang === 'bn' ? 'নতুন বার্তা পাঠান (শিক্ষক ও কর্মচারী)' : 'Send Message'}
            </h3>
            <select
              required
              value={msgRecipientId}
              onChange={(e) => setMsgRecipientId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="">
                {lang === 'bn' ? '-- প্রাপক নির্বাচন করুন --' : '-- Select Recipient --'}
              </option>
              <option value="all_staff">
                {lang === 'bn' ? 'সকল শিক্ষক ও কর্মচারী' : 'All Teachers & Staff'}
              </option>
              {recipientCandidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {lang === 'bn' ? c.nameBn : c.nameEn} ({c.teacherCode})
                </option>
              ))}
            </select>
            <input
              required
              value={msgSubject}
              onChange={(e) => setMsgSubject(e.target.value)}
              placeholder={lang === 'bn' ? 'বিষয়...' : 'Subject...'}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
            />
            <textarea
              required
              rows={2}
              value={msgBody}
              onChange={(e) => setMsgBody(e.target.value)}
              placeholder={lang === 'bn' ? 'বার্তা লিখুন...' : 'Write your message...'}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={msgSendWa}
                  onChange={(e) => setMsgSendWa(e.target.checked)}
                />
                <span>{lang === 'bn' ? 'WhatsApp-এ পাঠান' : 'Also send via WhatsApp'}</span>
              </label>
              <button
                type="submit"
                disabled={msgSending || !msgRecipientId}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {msgSending ? '...' : lang === 'bn' ? 'পাঠান' : 'Send'}
              </button>
            </div>
            {msgFeedback && (
              <p className="text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>{msgFeedback}</span>
              </p>
            )}
          </form>
        )}
      </div>

      {/* Notices */}
      <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
        <h3 className="text-sm font-semibold">{lang === 'bn' ? 'সর্বশেষ নোটিশ' : 'Notices'}</h3>
        {notices.slice(0, 5).map((n) => (
          <div key={n.id} className="py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
            <p className="font-semibold text-sm">{lang === 'bn' ? n.titleBn : n.titleEn}</p>
            <p className="text-slate-500 mt-0.5">{lang === 'bn' ? n.bodyBn : n.bodyEn}</p>
          </div>
        ))}
      </div>
    </div>
  );
};
