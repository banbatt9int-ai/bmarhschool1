import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  ClipboardCheck,
  CheckSquare,
  Send,
  Mail,
  CheckCircle2,
  UserCheck,
  QrCode,
  Users,
  User,
  AlertTriangle,
  ShieldCheck,
} from 'lucide-react';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { pickValidPhone } from '../../lib/phone';
import {
  ALL_PERMISSION_META,
  formatRoleLabel,
  hasPermission,
  resolveUserPermissions,
} from '../../lib/permissions';
import { formatWhatsappTemplate } from '../../lib/whatsappTemplates';
import { useT } from '../../i18n/translations';
import { ClassAttendanceConfirmationPanel } from '../ClassAttendanceConfirmationPanel';
import { ExamMarksheetSection } from '../ExamMarksheetSection';
import { StandardIdCard } from '../StandardIdCard';
import type {
  AttendanceEvent,
  DailyEvaluation,
  ExamMark,
  Language,
  Notice,
  PermissionKey,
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
  permissions?: Set<PermissionKey>;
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
  isOffline?: boolean;
  onPendingChanged?: () => void;
  onStartDailyEval?: (subject?: string, classSection?: string, date?: string) => void;
  onPortalMessageSent?: () => void | Promise<void>;
}

const DEFAULT_CLASSES = ['Class 6', 'Class 7', 'Class 8', 'Class 9', 'Class 10'];

export const PersonalPortalView: React.FC<PersonalPortalViewProps> = ({
  lang,
  user,
  permissions,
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
  isOffline = false,
  onPendingChanged,
  onStartDailyEval,
  onPortalMessageSent,
}) => {
  const t = useT(lang);
  const perms = permissions || resolveUserPermissions(user, settings);
  const [qrDataUrl, setQrDataUrl] = useState('');

  // Messaging state
  const [msgTargetMode, setMsgTargetMode] = useState<'staff' | 'student' | 'class_students'>('staff');
  const [msgRecipientId, setMsgRecipientId] = useState('');
  const [msgStudentClass, setMsgStudentClass] = useState('Class 9');
  const [msgStudentId, setMsgStudentId] = useState('');
  const [msgSubject, setMsgSubject] = useState('');
  const [msgBody, setMsgBody] = useState('');
  const [msgSendWa, setMsgSendWa] = useState(false);
  const [msgSending, setMsgSending] = useState(false);
  const [msgFeedback, setMsgFeedback] = useState<string | null>(null);
  const [msgError, setMsgError] = useState<string | null>(null);

  const isStaffOrTeacher = !['student', 'parent', 'scanner_device'].includes(user.role);
  const canConfirmAttendance = hasPermission(perms, 'confirm_attendance');
  const canDailyEval = hasPermission(perms, 'daily_evaluation');
  const canMessageGuardians =
    hasPermission(perms, 'guardian_communication') || hasPermission(perms, 'manage_students');
  const canMessageStaff =
    canMessageGuardians ||
    hasPermission(perms, 'manage_teachers') ||
    canConfirmAttendance;

  useEffect(() => {
    if (!canMessageGuardians && msgTargetMode !== 'staff') {
      setMsgTargetMode('staff');
    }
  }, [canMessageGuardians, msgTargetMode]);

  const grantedPermissions = useMemo(
    () => ALL_PERMISSION_META.filter((m) => perms.has(m.key)),
    [perms]
  );
  const restrictedPermissions = useMemo(
    () => ALL_PERMISSION_META.filter((m) => !perms.has(m.key)),
    [perms]
  );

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

  const allClassOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_CLASSES);
    myStudents.forEach((s) => {
      if (s.className) set.add(s.className);
    });
    return Array.from(set);
  }, [myStudents]);

  // Class Attendance Confirmation toggle state
  const [attOpen, setAttOpen] = useState(false);

  const activeHolderId = isStaffOrTeacher ? primaryTeacher?.id : primaryStudent?.id;
  const token = activeHolderId
    ? qrTokens.find((q) => q.studentId === activeHolderId && q.active)
    : undefined;

  useEffect(() => {
    if (!token) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(token.token, { width: 380, margin: 2 })
      .then((u) => setQrDataUrl(u))
      .catch(() => setQrDataUrl(''));
  }, [token]);

  const recipientCandidates = peerTeachers.length > 0 ? peerTeachers : myTeachers;

  const msgClassStudents = useMemo(() => {
    const targetNorm = msgStudentClass.trim().toLowerCase();
    return myStudents
      .filter((s) => s.status === 'Active' && s.className.trim().toLowerCase() === targetNorm)
      .sort((a, b) => {
        const na = Number(a.roll);
        const nb = Number(b.roll);
        if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
        return String(a.roll).localeCompare(String(b.roll));
      });
  }, [myStudents, msgStudentClass]);

  useEffect(() => {
    const firstActiveClass = allClassOptions.find((c) =>
      myStudents.some(
        (s) => s.status === 'Active' && s.className.trim().toLowerCase() === c.trim().toLowerCase()
      )
    );
    const hasStudentsInCurrent = myStudents.some(
      (s) => s.status === 'Active' && s.className.trim().toLowerCase() === msgStudentClass.trim().toLowerCase()
    );
    if (!hasStudentsInCurrent && firstActiveClass) {
      setMsgStudentClass(firstActiveClass);
      return;
    }
    if (allClassOptions.length > 0 && !allClassOptions.some((c) => c.toLowerCase() === msgStudentClass.toLowerCase())) {
      setMsgStudentClass(firstActiveClass || allClassOptions[0]);
    }
  }, [allClassOptions, msgStudentClass, myStudents]);

  const sortedMessages = useMemo(() => {
    const getTimeMs = (m: SchoolMessage): number => {
      const raw = (m as unknown as { createdAt?: unknown }).createdAt;
      if (raw && typeof raw === 'object') {
        const tsObj = raw as { seconds?: number; toMillis?: () => number };
        if (typeof tsObj.toMillis === 'function') return tsObj.toMillis();
        if (typeof tsObj.seconds === 'number') return tsObj.seconds * 1000;
      }
      if (typeof raw === 'string') {
        const parsed = Date.parse(raw);
        if (!Number.isNaN(parsed)) return parsed;
      }
      const idMatch = String(m.id || '').match(/(\d{12,15})/);
      return idMatch ? Number(idMatch[1]) : 0;
    };
    return [...messages].sort((a, b) => getTimeMs(b) - getTimeMs(a));
  }, [messages]);


  const handleSendPortalMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msgSubject.trim() || !msgBody.trim()) return;
    setMsgSending(true);
    setMsgFeedback(null);
    setMsgError(null);

    const subjectText = msgSubject.trim().slice(0, 160);
    const bodyText = msgBody.trim().slice(0, 1500);
    const safeSenderName = (user.displayName || 'Teacher').trim().slice(0, 160) || 'Teacher';
    const safeSenderRole = (user.role || 'teacher').trim().slice(0, 60) || 'teacher';

    const getStudentDisplayName = (stu: StudentPrivateRecord) =>
      ((lang === 'bn' ? stu.nameBn || stu.nameEn : stu.nameEn || stu.nameBn) || stu.studentCode || 'Student')
        .trim()
        .slice(0, 160) || 'Student';

    try {
      if (msgTargetMode === 'class_students') {
        if (msgClassStudents.length === 0) {
          setMsgError(
            lang === 'bn'
              ? `${msgStudentClass} শ্রেণিতে কোনো সক্রিয় শিক্ষার্থী নেই।`
              : `No active students found in ${msgStudentClass}.`
          );
          setMsgSending(false);
          return;
        }

        if (portalToken) {
          if (isOffline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
            throw new Error(
              lang === 'bn'
                ? 'ইন্টারনেট সংযোগ নেই। অনলাইন হয়ে আবার চেষ্টা করুন।'
                : 'You are offline. Please reconnect and try again.'
            );
          }
          const recipients = msgClassStudents.slice(0, 400).map((stu) => ({
            recipientType: 'student' as const,
            recipientId: stu.id.slice(0, 128),
            recipientUid: (stu.ownerUid || stu.parentUid || '').slice(0, 128),
            recipientName: getStudentDisplayName(stu),
            recipientPhone: (pickValidPhone(stu.guardianWhatsapp, stu.guardianPhone) || '').slice(0, 40),
          }));
          const resp = await fetch('/api/portal/messages', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${portalToken}`,
            },
            body: JSON.stringify({
              recipients,
              subject: subjectText,
              body: bodyText,
              sendWhatsapp: msgSendWa,
            }),
          });
          if (!resp.ok) {
            const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
            throw new Error(errJson.error || `Server error (${resp.status})`);
          }
          const respJson = (await resp.json().catch(() => ({}))) as {
            count?: number;
            waSentCount?: number;
          };
          await onPortalMessageSent?.();
          setMsgSubject('');
          setMsgBody('');
          setMsgFeedback(
            lang === 'bn'
              ? `${msgStudentClass} শ্রেণির সকল শিক্ষার্থীকে (${respJson.count || recipients.length} জন) বার্তা পাঠানো হয়েছে${
                  msgSendWa && respJson.waSentCount
                    ? ` (WhatsApp পাঠানো হয়েছে ${respJson.waSentCount}টি)`
                    : '।'
                }`
              : `Message sent to all ${respJson.count || recipients.length} students of ${msgStudentClass}.`
          );
          return;
        } else {
          if (isOffline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
            throw new Error(
              lang === 'bn'
                ? 'ইন্টারনেট সংযোগ নেই। অনলাইন হয়ে আবার চেষ্টা করুন।'
                : 'You are offline. Please reconnect and try again.'
            );
          }
          if (!auth.currentUser) {
            throw new Error(
              lang === 'bn'
                ? 'অনুগ্রহ করে পুনরায় সাইন ইন করে আবার চেষ্টা করুন।'
                : 'Please sign in again to send messages.'
            );
          }

          const actorUid = auth.currentUser.uid;
          const waStatuses = new Map<string, 'None' | 'Pending' | 'Sent' | 'Failed'>();
          let waSentCount = 0;

          if (msgSendWa && settings.whatsappEnabled) {
            const idToken = await auth.currentUser.getIdToken().catch(() => null);
            const studentsWithPhone = msgClassStudents.filter((stu) =>
              Boolean(pickValidPhone(stu.guardianWhatsapp, stu.guardianPhone))
            );
            if (idToken && studentsWithPhone.length > 0) {
              const WA_CONCURRENCY = 10;
              for (let i = 0; i < studentsWithPhone.length; i += WA_CONCURRENCY) {
                const slice = studentsWithPhone.slice(i, i + WA_CONCURRENCY);
                await Promise.allSettled(
                  slice.map(async (stu) => {
                    const phone = pickValidPhone(stu.guardianWhatsapp, stu.guardianPhone);
                    if (!phone) return;
                    const recName = getStudentDisplayName(stu);
                    const controller = new AbortController();
                    const timer = window.setTimeout(() => controller.abort(), 6000);
                    try {
                      const waResp = await fetch('/api/whatsapp/dispatch', {
                        method: 'POST',
                        signal: controller.signal,
                        headers: {
                          'Content-Type': 'application/json',
                          Authorization: `Bearer ${idToken}`,
                        },
                        body: JSON.stringify({
                          to: phone,
                          message:
                            formatWhatsappTemplate('directMessageBn', settings, {
                              subject: subjectText,
                              body: bodyText,
                              sender: safeSenderName,
                              recipient: recName,
                              school: settings.nameBn,
                            }) || `[${subjectText}] ${bodyText} — ${safeSenderName}`,
                        }),
                      });
                      if (waResp.ok) {
                        const waJson = (await waResp.json()) as { status?: 'Pending' | 'Sent' | 'Failed' };
                        const st = waJson.status || 'Pending';
                        waStatuses.set(stu.id, st);
                        if (st === 'Sent') waSentCount += 1;
                      } else {
                        waStatuses.set(stu.id, 'Failed');
                      }
                    } catch {
                      waStatuses.set(stu.id, 'Pending');
                    } finally {
                      window.clearTimeout(timer);
                    }
                  })
                );
              }
            }
          }

          const now = serverTimestamp();
          const batchTs = Date.now();
          const CHUNK_SIZE = 350;
          for (let start = 0; start < msgClassStudents.length; start += CHUNK_SIZE) {
            const batch = writeBatch(db);
            const slice = msgClassStudents.slice(start, start + CHUNK_SIZE);
            slice.forEach((stu, offset) => {
              const idx = start + offset;
              const phone = (pickValidPhone(stu.guardianWhatsapp, stu.guardianPhone) || '').slice(0, 40);
              const msgDocId = `msg_${batchTs}_${idx}_${stu.id}`
                .replace(/[^a-zA-Z0-9_-]/g, '_')
                .slice(0, 120);
              const whatsappStatus: 'None' | 'Pending' | 'Sent' | 'Failed' =
                waStatuses.get(stu.id) || (msgSendWa && phone ? 'Pending' : 'None');

              batch.set(doc(db, 'messages', msgDocId), {
                senderUid: actorUid,
                senderName: safeSenderName,
                senderRole: safeSenderRole,
                recipientType: 'student',
                recipientId: stu.id.slice(0, 128),
                recipientUid: (stu.ownerUid || stu.parentUid || '').slice(0, 128),
                recipientName: getStudentDisplayName(stu),
                recipientPhone: phone,
                subject: subjectText,
                body: bodyText,
                sendWhatsapp: msgSendWa,
                whatsappStatus,
                read: false,
                createdAt: now,
              });
            });
            await batch.commit();
          }

          setMsgSubject('');
          setMsgBody('');
          setMsgFeedback(
            lang === 'bn'
              ? `${msgStudentClass} শ্রেণির সকল শিক্ষার্থীকে (${msgClassStudents.length} জন) বার্তা পাঠানো হয়েছে${
                  msgSendWa && settings.whatsappEnabled && waSentCount > 0
                    ? ` (WhatsApp পাঠানো হয়েছে ${waSentCount}টি)`
                    : '।'
                }`
              : `Message sent to all ${msgClassStudents.length} students of ${msgStudentClass}.`
          );
          return;
        }

        setMsgSubject('');
        setMsgBody('');
        setMsgFeedback(
          lang === 'bn'
            ? `${msgStudentClass} শ্রেণির সকল শিক্ষার্থীকে (${msgClassStudents.length} জন) বার্তা পাঠানো হয়েছে।`
            : `Message sent to all ${msgClassStudents.length} students of ${msgStudentClass}.`
        );
        return;
      }

      // Single student or staff/all_staff message
      let recipientType: SchoolMessage['recipientType'] = 'teacher';
      let recipientId = '';
      let recipientUid = '';
      let recipientName = '';
      let recipientPhone = '';

      if (msgTargetMode === 'student') {
        const targetStudent = msgClassStudents.find((s) => s.id === msgStudentId);
        if (!targetStudent) {
          setMsgSending(false);
          return;
        }
        recipientType = 'student';
        recipientId = targetStudent.id.slice(0, 128);
        recipientUid = (targetStudent.ownerUid || targetStudent.parentUid || '').slice(0, 128);
        recipientName = getStudentDisplayName(targetStudent);
        recipientPhone = (pickValidPhone(targetStudent.guardianWhatsapp, targetStudent.guardianPhone) || '').slice(0, 40);
      } else {
        const targetTeacher =
          msgRecipientId === 'all_staff'
            ? null
            : recipientCandidates.find((c) => c.id === msgRecipientId);
        if (msgRecipientId !== 'all_staff' && !targetTeacher) {
          setMsgSending(false);
          return;
        }
        recipientType = msgRecipientId === 'all_staff' ? 'all_staff' : targetTeacher?.roleType || 'teacher';
        recipientId = (msgRecipientId === 'all_staff' ? 'all_staff' : targetTeacher?.id || 'admin').slice(0, 128);
        recipientUid = (targetTeacher?.ownerUid || '').slice(0, 128);
        recipientName = (
          msgRecipientId === 'all_staff'
            ? lang === 'bn'
              ? 'সকল শিক্ষক ও কর্মচারী'
              : 'All Teachers & Staff'
            : targetTeacher
              ? ((lang === 'bn' ? targetTeacher.nameBn || targetTeacher.nameEn : targetTeacher.nameEn || targetTeacher.nameBn) || targetTeacher.teacherCode || 'Staff')
              : 'School Administration'
        )
          .trim()
          .slice(0, 160) || 'School Administration';
        recipientPhone = (targetTeacher?.phone || '').slice(0, 40);
      }

      if (portalToken) {
        if (isOffline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          throw new Error(
            lang === 'bn'
              ? 'ইন্টারনেট সংযোগ নেই। অনলাইন হয়ে আবার চেষ্টা করুন।'
              : 'You are offline. Please reconnect and try again.'
          );
        }
        const resp = await fetch('/api/portal/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({
            recipientType,
            recipientId,
            recipientUid,
            recipientName,
            recipientPhone,
            subject: subjectText,
            body: bodyText,
            sendWhatsapp: msgSendWa,
          }),
        });
        if (!resp.ok) {
          const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `Server error (${resp.status})`);
        }
        await onPortalMessageSent?.();
      } else {
        if (isOffline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          throw new Error(
            lang === 'bn'
              ? 'ইন্টারনেট সংযোগ নেই। অনলাইন হয়ে আবার চেষ্টা করুন।'
              : 'You are offline. Please reconnect and try again.'
          );
        }
        if (!auth.currentUser) {
          throw new Error(
            lang === 'bn'
              ? 'অনুগ্রহ করে পুনরায় সাইন ইন করে আবার চেষ্টা করুন।'
              : 'Please sign in again to send messages.'
          );
        }
        let waStatus: 'None' | 'Pending' | 'Sent' | 'Failed' = msgSendWa && recipientPhone ? 'Pending' : 'None';
        if (msgSendWa && recipientPhone && settings.whatsappEnabled) {
          const idToken = await auth.currentUser.getIdToken().catch(() => null);
          if (idToken) {
            try {
              const waResp = await fetch('/api/whatsapp/dispatch', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${idToken}`,
                },
                body: JSON.stringify({
                  to: recipientPhone,
                  message: formatWhatsappTemplate('directMessageBn', settings, {
                    subject: subjectText,
                    body: bodyText,
                    sender: safeSenderName,
                    recipient: recipientName,
                    school: settings.nameBn,
                  }),
                }),
              });
              if (waResp.ok) {
                const waJson = (await waResp.json()) as { status?: 'Pending' | 'Sent' | 'Failed' };
                waStatus = waJson.status || 'Pending';
              }
            } catch {
              waStatus = 'Pending';
            }
          }
        }
        const batch = writeBatch(db);
        const singleDocId = `msg_${Date.now()}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        batch.set(doc(db, 'messages', singleDocId), {
          senderUid: auth.currentUser.uid,
          senderName: safeSenderName,
          senderRole: safeSenderRole,
          recipientType,
          recipientId,
          recipientUid,
          recipientName,
          recipientPhone,
          subject: subjectText,
          body: bodyText,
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
      console.error('Failed to send portal message:', err);
      const detail = err instanceof Error ? err.message : String(err);
      setMsgError(
        lang === 'bn' ? `বার্তা পাঠানো ব্যর্থ হয়েছে: ${detail}` : `Failed to send message: ${detail}`
      );
    } finally {
      setMsgSending(false);
    }
  };

  const canSubmitMsg =
    Boolean(msgSubject.trim() && msgBody.trim()) &&
    (msgTargetMode === 'staff'
      ? Boolean(msgRecipientId)
      : msgTargetMode === 'student'
        ? Boolean(msgStudentId)
        : msgClassStudents.length > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            {isStaffOrTeacher
              ? lang === 'bn'
                ? `${formatRoleLabel(user.role, 'bn')} প্রোফাইল ও কর্মক্ষেত্র`
                : `${formatRoleLabel(user.role, 'en')} Profile`
              : user.role === 'parent'
                ? lang === 'bn'
                  ? 'অভিভাবক ও শিক্ষার্থীর পোর্টাল'
                  : 'Parent & Student Portal'
                : lang === 'bn'
                  ? 'ব্যক্তিগত শিক্ষার্থী পোর্টাল'
                  : 'Personal Academic Portal'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {user.displayName} ({formatRoleLabel(user.role, lang)})
          </p>
        </div>

        {(canConfirmAttendance || (canDailyEval && onStartDailyEval)) && (
          <div className="flex flex-wrap items-center gap-2.5">
            {canDailyEval && onStartDailyEval && (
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
            {canConfirmAttendance && (
              <button
                type="button"
                onClick={() => setAttOpen((prev) => !prev)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold whitespace-nowrap border ${
                  attOpen
                    ? 'bg-amber-700 text-white border-amber-700 hover:bg-amber-800'
                    : 'bg-white dark:bg-slate-900 text-emerald-900 dark:text-emerald-300 border-emerald-700 hover:bg-emerald-50 dark:hover:bg-slate-800'
                }`}
              >
                <CheckSquare className="w-4 h-4" />
                {lang === 'bn' ? 'উপস্থিতি নিশ্চিত করোন' : 'Confirm Attendance'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Attendance Confirmation Panel */}
      {canConfirmAttendance && attOpen && (
        <ClassAttendanceConfirmationPanel
          lang={lang}
          user={user}
          settings={settings}
          students={myStudents}
          teachers={[...myTeachers, ...peerTeachers]}
          primaryTeacher={primaryTeacher}
          attendance={attendance}
          evaluations={evaluations}
          examMarks={examMarks}
          portalToken={portalToken}
          isOffline={isOffline}
          onPendingChanged={onPendingChanged}
          onSaved={onPortalMessageSent}
          onClose={() => setAttOpen(false)}
          onStartDailyEval={onStartDailyEval}
        />
      )}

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
            {/* Left Column: Teacher/Staff CR80 QR ID Card */}
            <div className="lg:col-span-1 p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 print:border-0 print:p-0 print:col-span-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-400 no-print">
                <QrCode className="w-4 h-4" />
                <span>{t('teacherQrCard')}</span>
              </div>
              <StandardIdCard
                lang={lang}
                settings={settings}
                compact
                person={{
                  category: primaryTeacher.roleType === 'staff' ? 'staff' : 'teacher',
                  code: primaryTeacher.teacherCode,
                  nameBn: primaryTeacher.nameBn,
                  nameEn: primaryTeacher.nameEn,
                  photoUrl: primaryTeacher.photoUrl,
                  subtitleBn: primaryTeacher.designationBn || primaryTeacher.designationEn,
                  subtitleEn: primaryTeacher.designationEn || primaryTeacher.designationBn,
                  detailLine: primaryTeacher.subject,
                  bloodGroup: primaryTeacher.bloodGroup,
                  dob: primaryTeacher.dob,
                  joiningOrAdmissionDate: primaryTeacher.joiningDate,
                  phone: primaryTeacher.phone,
                  address: primaryTeacher.address,
                  qrToken: token?.token,
                }}
                qrDataUrl={qrDataUrl}
              />
            </div>

            {/* Right 2 Columns: Biodata + Daily Eval History */}
            <div className="lg:col-span-2 space-y-6 no-print-during-cr80">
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
          <div className="p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 print:border-0 print:p-0 print:col-span-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-400 no-print">
              <QrCode className="w-4 h-4" />
              <span>{t('idCard')}</span>
            </div>
            <StandardIdCard
              lang={lang}
              settings={settings}
              compact
              person={{
                category: 'student',
                code: primaryStudent.studentCode,
                nameBn: primaryStudent.nameBn,
                nameEn: primaryStudent.nameEn,
                photoUrl: primaryStudent.photoUrl,
                subtitleBn: `${primaryStudent.className}-${primaryStudent.section} · রোল ${primaryStudent.roll}`,
                subtitleEn: `${primaryStudent.className}-${primaryStudent.section} · Roll ${primaryStudent.roll}`,
                bloodGroup: primaryStudent.bloodGroup,
                dob: primaryStudent.dob,
                joiningOrAdmissionDate: primaryStudent.admissionDate,
                phone: primaryStudent.guardianPhone || primaryStudent.guardianWhatsapp,
                guardianName: primaryStudent.guardianName,
                guardianPhone: primaryStudent.guardianPhone || primaryStudent.guardianWhatsapp,
                address: primaryStudent.address,
                academicYear: primaryStudent.academicYear,
                qrToken: token?.token,
              }}
              qrDataUrl={qrDataUrl}
            />
          </div>

          <div className="lg:col-span-2 space-y-6 no-print-during-cr80">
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

      {/* Messaging Section (Inbox + Send Message for Permitted Roles) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 no-print">
        <div className={`${canMessageStaff ? 'lg:col-span-6' : 'lg:col-span-12'} p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs`}>
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Mail className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            <span>{t('messages')}</span>
          </h3>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
            {sortedMessages.slice(0, 25).map((m) => (
              <div key={m.id} className="py-2.5 space-y-1">
                <div className="flex justify-between gap-2 font-semibold text-slate-900 dark:text-white">
                  <span>{m.subject}</span>
                  <span className="font-mono text-slate-500 text-right">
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

        {canMessageStaff && (
          <form
            onSubmit={handleSendPortalMessage}
            className="lg:col-span-6 p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs"
          >
            <h3 className="text-sm font-semibold">
              {lang === 'bn' ? 'নতুন বার্তা পাঠান' : 'Send Message'}
            </h3>

            {/* Recipient Category Toggle */}
            <div className={`grid ${canMessageGuardians ? 'grid-cols-3' : 'grid-cols-1'} gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800`}>
              <button
                type="button"
                onClick={() => {
                  setMsgTargetMode('staff');
                  setMsgFeedback(null);
                  setMsgError(null);
                }}
                className={`py-1.5 px-2 rounded-md font-medium flex items-center justify-center gap-1 ${
                  msgTargetMode === 'staff'
                    ? 'bg-emerald-900 text-white'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{lang === 'bn' ? 'শিক্ষক/কর্মচারী' : 'Staff'}</span>
              </button>
              {canMessageGuardians && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setMsgTargetMode('student');
                      setMsgStudentId('');
                      setMsgFeedback(null);
                      setMsgError(null);
                    }}
                    className={`py-1.5 px-2 rounded-md font-medium flex items-center justify-center gap-1 ${
                      msgTargetMode === 'student'
                        ? 'bg-emerald-900 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <User className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{lang === 'bn' ? 'নির্দিষ্ট শিক্ষার্থী' : 'Student'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMsgTargetMode('class_students');
                      setMsgFeedback(null);
                      setMsgError(null);
                    }}
                    className={`py-1.5 px-2 rounded-md font-medium flex items-center justify-center gap-1 ${
                      msgTargetMode === 'class_students'
                        ? 'bg-emerald-900 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{lang === 'bn' ? 'শ্রেণির সকল' : 'Whole Class'}</span>
                  </button>
                </>
              )}
            </div>

            {msgTargetMode === 'staff' && (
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
            )}

            {msgTargetMode === 'student' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <select
                  value={msgStudentClass}
                  onChange={(e) => {
                    setMsgStudentClass(e.target.value);
                    setMsgStudentId('');
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {allClassOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <select
                  required
                  value={msgStudentId}
                  onChange={(e) => setMsgStudentId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="">
                    {lang === 'bn' ? '-- শিক্ষার্থী নির্বাচন করুন --' : '-- Select Student --'}
                  </option>
                  {msgClassStudents.map((stu) => (
                    <option key={stu.id} value={stu.id}>
                      #{stu.roll} · {lang === 'bn' ? stu.nameBn : stu.nameEn} ({stu.section})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {msgTargetMode === 'class_students' && (
              <div className="space-y-1.5">
                <select
                  value={msgStudentClass}
                  onChange={(e) => setMsgStudentClass(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {allClassOptions.map((c) => {
                    const count = myStudents.filter(
                      (s) => s.status === 'Active' && s.className.trim().toLowerCase() === c.trim().toLowerCase()
                    ).length;
                    return (
                      <option key={c} value={c}>
                        {c} ({lang === 'bn' ? `${count} জন শিক্ষার্থী` : `${count} students`})
                      </option>
                    );
                  })}
                </select>
                <p className="text-[11px] text-slate-500">
                  {lang === 'bn'
                    ? `${msgStudentClass} শ্রেণির সকল সক্রিয় শিক্ষার্থীর (${msgClassStudents.length} জন) কাছে একসাথে বার্তা যাবে।`
                    : `Will send to all ${msgClassStudents.length} active students in ${msgStudentClass}.`}
                </p>
              </div>
            )}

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
                disabled={msgSending || !canSubmitMsg}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                {msgSending ? '...' : lang === 'bn' ? 'পাঠান' : 'Send'}
              </button>
            </div>
            {msgFeedback && (
              <p className="text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{msgFeedback}</span>
              </p>
            )}
            {msgError && (
              <p className="text-rose-700 dark:text-rose-400 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{msgError}</span>
              </p>
            )}
          </form>
        )}
      </div>

      {/* Active Permissions & Restrictions Summary */}
      <div className="p-5 sm:p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs no-print-during-cr80">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold flex items-center gap-2 text-slate-900 dark:text-white">
            <ShieldCheck className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            <span>
              {lang === 'bn'
                ? 'সক্রিয় অনুমতি ও সীমাবদ্ধতা (Permissions & Restrictions)'
                : 'Active Permissions & Restrictions'}
            </span>
          </h3>
          <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-slate-600 dark:text-slate-300">
            {formatRoleLabel(user.role, lang)} · {grantedPermissions.length}/{ALL_PERMISSION_META.length}
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <p className="font-semibold text-emerald-800 dark:text-emerald-300">
              {lang === 'bn' ? 'অনুমোদিত কাজ (Allowed):' : 'Allowed Actions:'}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {grantedPermissions.map((p) => (
                <span
                  key={p.key}
                  className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300"
                >
                  {lang === 'bn' ? p.labelBn : p.labelEn}
                </span>
              ))}
            </div>
          </div>
          {restrictedPermissions.length > 0 && (
            <div className="space-y-1.5">
              <p className="font-semibold text-rose-700 dark:text-rose-400">
                {lang === 'bn' ? 'সীমাবদ্ধ কাজ (Restricted):' : 'Restricted:'}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {restrictedPermissions.slice(0, 10).map((p) => (
                  <span
                    key={p.key}
                    className="px-2 py-0.5 rounded-md bg-rose-50/70 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300"
                  >
                    {lang === 'bn' ? p.labelBn : p.labelEn}
                  </span>
                ))}
                {restrictedPermissions.length > 10 && (
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500">
                    +{restrictedPermissions.length - 10} {lang === 'bn' ? 'আরও' : 'more'}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Notices */}
      <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs no-print-during-cr80">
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
