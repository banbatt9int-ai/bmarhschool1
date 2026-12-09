import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  CheckSquare,
  ClipboardCheck,
  Clock,
  Save,
  X,
} from 'lucide-react';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db } from '../../lib/firebase';
import { enqueueOfflineOperation } from '../../lib/offlineSync';
import { pickValidPhone } from '../../lib/phone';
import { STANDARD_SCHOOL_SUBJECTS, formatWhatsappTemplate } from '../../lib/whatsappTemplates';
import { useT } from '../../i18n/translations';
import { hasPermission, resolveUserPermissions } from '../../lib/permissions';
import { ClassAttendanceConfirmationPanel } from '../ClassAttendanceConfirmationPanel';
import type {
  AttendanceEvent,
  DailyEvaluation,
  ExamMark,
  Language,
  PermissionKey,
  SchoolSettings,
  StudentPrivateRecord,
  TeacherPrivateRecord,
  UserAccount,
} from '../../types/school';

interface DailyEvaluationViewProps {
  lang: Language;
  user: UserAccount;
  permissions?: Set<PermissionKey>;
  settings: SchoolSettings;
  students: StudentPrivateRecord[];
  teachers?: TeacherPrivateRecord[];
  evaluations: DailyEvaluation[];
  examMarks?: ExamMark[];
  attendance: AttendanceEvent[];
  isOffline: boolean;
  onPendingChanged: () => void;
  initialClass?: string;
  initialSection?: string;
  initialSubject?: string;
  initialDate?: string;
  fromProfile?: boolean;
  portalToken?: string | null;
  onPortalEvalSuccess?: () => void | Promise<void>;
}

interface DraftRow {
  homeworkStatus: 'Done' | 'Incomplete' | 'NA';
  classworkStatus: 'Done' | 'Incomplete' | 'NA';
  participation: 'Good' | 'Satisfactory' | 'Needs_Improvement';
  behavior: 'Good' | 'Satisfactory' | 'Needs_Improvement';
  comment: string;
}

const DEFAULT_CLASSES = ['Class 6', 'Class 7', 'Class 8', 'Class 9', 'Class 10'];

function toSubjectKey(subject: string): string {
  const ascii = subject.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20);
  let hash = 2166136261;
  const normalized = subject.trim().toLowerCase();
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(36);
  return ascii ? `${ascii}_${suffix}` : `subj_${suffix}`;
}

export const DailyEvaluationView: React.FC<DailyEvaluationViewProps> = ({
  lang,
  user,
  permissions,
  settings,
  students,
  teachers = [],
  evaluations,
  examMarks = [],
  attendance,
  isOffline,
  onPendingChanged,
  initialClass,
  initialSection,
  initialSubject,
  initialDate,
  fromProfile,
  portalToken,
  onPortalEvalSuccess,
}) => {
  const t = useT(lang);
  const perms = permissions || resolveUserPermissions(user, settings);
  const canEvaluate = hasPermission(perms, 'daily_evaluation');
  const canConfirmAttendance = hasPermission(perms, 'confirm_attendance');
  const classOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_CLASSES);
    students.forEach((s) => {
      if (s.className) set.add(s.className);
    });
    return Array.from(set);
  }, [students]);

  const [selectedClass, setSelectedClass] = useState(initialClass || classOptions[0] || 'Class 9');
  const [selectedSection, setSelectedSection] = useState(initialSection || 'A');
  const [subject, setSubject] = useState(initialSubject || 'বাংলা');
  const [customSubjectMode, setCustomSubjectMode] = useState(false);
  const [date, setDate] = useState(initialDate || new Date().toISOString().slice(0, 10));
  const [attOpen, setAttOpen] = useState(false);
  const [evalOpen, setEvalOpen] = useState(false);
  const [sendImmediateAlert, setSendImmediateAlert] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, DraftRow>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!attOpen && !evalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAttOpen(false);
        setEvalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [attOpen, evalOpen]);

  const subjectOptions = useMemo(() => {
    const set = new Set<string>(STANDARD_SCHOOL_SUBJECTS);
    teachers.forEach((tch) => {
      if (tch.subject?.trim()) set.add(tch.subject.trim());
    });
    evaluations.forEach((ev) => {
      if (ev.subject?.trim()) set.add(ev.subject.trim());
    });
    examMarks.forEach((m) => {
      if (m.subject?.trim()) set.add(m.subject.trim());
    });
    attendance.forEach((a) => {
      if (a.subject?.trim()) set.add(a.subject.trim());
    });
    if (initialSubject?.trim()) set.add(initialSubject.trim());
    if (subject.trim()) set.add(subject.trim());
    return Array.from(set);
  }, [teachers, evaluations, examMarks, attendance, initialSubject, subject]);

  useEffect(() => {
    if (initialClass) setSelectedClass(initialClass);
    if (initialSection) setSelectedSection(initialSection);
    if (initialSubject) {
      setSubject(initialSubject);
      setCustomSubjectMode(false);
    }
    if (initialDate) setDate(initialDate);
  }, [initialClass, initialSection, initialSubject, initialDate]);

  const sectionOptions = useMemo(() => {
    const secs = Array.from(
      new Set(
        students
          .filter(
            (s) =>
              s.status === 'Active' && s.className.toLowerCase() === selectedClass.toLowerCase()
          )
          .map((s) => s.section)
          .filter(Boolean)
      )
    );
    return secs.length > 0 ? secs : ['A', 'B'];
  }, [students, selectedClass]);

  const handleClassChange = (nextClass: string) => {
    setSelectedClass(nextClass);
    const secs = Array.from(
      new Set(
        students
          .filter(
            (s) => s.status === 'Active' && s.className.toLowerCase() === nextClass.toLowerCase()
          )
          .map((s) => s.section)
          .filter(Boolean)
      )
    );
    if (secs.length > 0 && !secs.some((sec) => sec.toLowerCase() === selectedSection.toLowerCase())) {
      setSelectedSection(secs[0]);
    }
  };

  const classStudents = useMemo(
    () =>
      students
        .filter(
          (s) =>
            s.status === 'Active' &&
            s.className.toLowerCase() === selectedClass.toLowerCase() &&
            s.section.toLowerCase() === selectedSection.toLowerCase()
        )
        .sort((a, b) => {
          const na = Number(a.roll);
          const nb = Number(b.roll);
          if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
          return String(a.roll).localeCompare(String(b.roll));
        }),
    [students, selectedClass, selectedSection]
  );

  // Determine students marked absent for (date, subject) or overall on date
  const absentStudentIds = useMemo(() => {
    const absentSet = new Set<string>();
    const subjNorm = subject.trim();
    for (const stu of classStudents) {
      const dayEvents = attendance.filter((a) => a.studentId === stu.id && a.date === date);
      const subjEvents = dayEvents.filter((a) => a.subject && a.subject.trim() === subjNorm);
      if (subjEvents.length > 0) {
        const latestSubj = [...subjEvents].sort((a, b) =>
          String(a.operationId || '').localeCompare(String(b.operationId || ''))
        )[subjEvents.length - 1];
        if (latestSubj.eventType === 'Manual_Absent') {
          absentSet.add(stu.id);
        }
        continue;
      }
      const generalEvents = dayEvents.filter((a) => !a.subject);
      const hasPresent = generalEvents.some(
        (a) => a.eventType === 'Entry' || a.eventType === 'Manual_Present' || a.eventType === 'Manual_Late'
      );
      const hasAbsent = generalEvents.some((a) => a.eventType === 'Manual_Absent');
      if (hasAbsent && !hasPresent) {
        absentSet.add(stu.id);
      }
    }
    return absentSet;
  }, [classStudents, attendance, date, subject]);

  const presentStudents = useMemo(
    () => classStudents.filter((s) => !absentStudentIds.has(s.id)),
    [classStudents, absentStudentIds]
  );
  const absentStudents = useMemo(
    () => classStudents.filter((s) => absentStudentIds.has(s.id)),
    [classStudents, absentStudentIds]
  );

  const getRow = (stuId: string): DraftRow => {
    if (drafts[stuId]) return drafts[stuId];
    const existing = evaluations.find(
      (e) => e.studentId === stuId && e.date === date && e.subject === subject
    );
    if (existing) {
      return {
        homeworkStatus: existing.homeworkStatus,
        classworkStatus: existing.classworkStatus,
        participation: existing.participation,
        behavior: existing.behavior,
        comment: '',
      };
    }
    return {
      homeworkStatus: 'Done',
      classworkStatus: 'Done',
      participation: 'Good',
      behavior: 'Good',
      comment: '',
    };
  };

  const updateRow = (stuId: string, patch: Partial<DraftRow>) => {
    const current = getRow(stuId);
    setDrafts((prev) => ({
      ...prev,
      [stuId]: { ...current, ...patch },
    }));
  };

  const handleBulkSave = async () => {
    if (!canEvaluate) return;
    const cleanSubject = subject.trim() || 'বাংলা';
    const subjectSlug = toSubjectKey(cleanSubject);

    const headTeacher = teachers.find((tch) =>
      /head|principal|প্রধান/i.test(`${tch.designationEn || ''} ${tch.designationBn || ''}`)
    );
    const htPhone = pickValidPhone(settings.headTeacherPhone, headTeacher?.phone, settings.phone) || '';
    const htRecipientId = headTeacher?.id || 'head_teacher';
    const htRecipientUid = headTeacher?.ownerUid || '';
    const htRecipientName =
      settings.headTeacherNameBn ||
      (headTeacher ? (lang === 'bn' ? headTeacher.nameBn : headTeacher.nameEn) : '') ||
      (lang === 'bn' ? 'প্রধান শিক্ষক' : 'Head Teacher');

    const headAbsentAlertsToSend = absentStudents
      .filter((stu) => {
        const dayEvents = attendance.filter((a) => a.studentId === stu.id && a.date === date);
        const hasQrEntered = dayEvents.some(
          (a) => a.eventType === 'Entry' || Boolean(a.qrToken && a.eventType !== 'Exit')
        );
        const hasExited = dayEvents.some((a) => a.eventType === 'Exit');
        return hasQrEntered && !hasExited;
      })
      .map((stu) => ({
        stu,
        messageBn: formatWhatsappTemplate('classAbsentHeadBn', settings, {
          className: stu.className,
          section: stu.section,
          studentCode: stu.studentCode,
          roll: stu.roll,
          name: stu.nameBn || stu.nameEn,
          date,
          subject: cleanSubject,
          school: settings.nameBn,
        }),
      }));

    if (presentStudents.length === 0 && headAbsentAlertsToSend.length === 0) {
      setFeedback(
        lang === 'bn'
          ? 'এই শ্রেণিতে মূল্যায়নের জন্য কোনো উপস্থিত শিক্ষার্থী নেই।'
          : 'No present students to evaluate in this class.'
      );
      return;
    }
    setSaving(true);
    setFeedback(null);
    setError(null);

    const clearCommentDrafts = () => {
      setDrafts((prev) => {
        const next: Record<string, DraftRow> = { ...prev };
        for (const stu of presentStudents) {
          const cur = next[stu.id] || getRow(stu.id);
          next[stu.id] = { ...cur, comment: '' };
        }
        return next;
      });
    };

    try {
      if (portalToken && !isOffline) {
        const items = presentStudents.map((stu) => {
          const row = getRow(stu.id);
          const existingLocal = evaluations.find(
            (ev) => ev.studentId === stu.id && ev.date === date && ev.subject === cleanSubject
          );
          const typedComment = row.comment.trim().slice(0, 400);
          const docId = `${date}_${subjectSlug}_${stu.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
          const operationId = `eval_${docId}_${Date.now()}`;
          return {
            docId,
            payload: {
              date,
              className: stu.className,
              section: stu.section,
              subject: cleanSubject,
              studentId: stu.id,
              studentCode: stu.studentCode,
              studentNameBn: stu.nameBn,
              studentNameEn: stu.nameEn,
              homeworkStatus: row.homeworkStatus,
              classworkStatus: row.classworkStatus,
              participation: row.participation,
              behavior: row.behavior,
              comment: typedComment || existingLocal?.comment || '',
              teacherUid: user.uid,
              teacherName: user.displayName,
              operationId,
              ownerUid: stu.ownerUid || '',
              parentUid: stu.parentUid || '',
            },
          };
        });
        const headAlerts = headAbsentAlertsToSend.map(({ stu, messageBn }) => ({
          docId: `msg_htabs_${date}_${subjectSlug}_${stu.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120),
          studentId: stu.id,
          recipientId: htRecipientId,
          recipientUid: htRecipientUid,
          recipientName: htRecipientName,
          recipientPhone: htPhone,
          subject: `${cleanSubject} — ক্লাশে অনুপস্থিত (প্রধান শিক্ষক এলার্ট)`,
          messageBn,
          sendWhatsapp: Boolean(settings.whatsappEnabled && htPhone),
        }));
        const resp = await fetch('/api/portal/teacher-eval', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({ items, headAlerts }),
        });
        if (!resp.ok) {
          const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `Server error (${resp.status})`);
        }
        clearCommentDrafts();
        await onPortalEvalSuccess?.();
        setFeedback(
          lang === 'bn'
            ? `${presentStudents.length} জন উপস্থিত শিক্ষার্থীর দৈনিক মূল্যায়ন সংরক্ষিত হয়েছে${headAlerts.length > 0 ? ' এবং প্রধান শিক্ষককে এলার্ট পাঠানো হয়েছে।' : '।'}`
            : `Saved daily evaluations for ${presentStudents.length} present students.`
        );
        return;
      }

      if (isOffline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        for (const stu of presentStudents) {
          const row = getRow(stu.id);
          const existingLocal = evaluations.find(
            (ev) => ev.studentId === stu.id && ev.date === date && ev.subject === subject
          );
          const typedComment = row.comment.trim().slice(0, 400);
          const docId = `${date}_${subjectSlug}_${stu.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
          const operationId = `eval_${docId}_${Date.now()}`;
          await enqueueOfflineOperation({
            operationId,
            type: 'evaluation',
            docId,
            payload: {
              date,
              className: stu.className,
              section: stu.section,
              subject,
              studentId: stu.id,
              studentCode: stu.studentCode,
              studentNameBn: stu.nameBn,
              studentNameEn: stu.nameEn,
              homeworkStatus: row.homeworkStatus,
              classworkStatus: row.classworkStatus,
              participation: row.participation,
              behavior: row.behavior,
              comment: typedComment || existingLocal?.comment || '',
              teacherUid: user.uid,
              teacherName: user.displayName,
              operationId,
              ownerUid: stu.ownerUid || '',
              parentUid: stu.parentUid || '',
            },
          });
        }
        clearCommentDrafts();
        onPendingChanged();
        setFeedback(
          lang === 'bn'
            ? 'অফলাইন অবস্থায় মূল্যায়ন সংরক্ষিত হয়েছে। ইন্টারনেট ফিরলে স্বয়ংক্রিয়ভাবে সার্ভারে সিঙ্ক হবে।'
            : 'Saved to Offline Pending Queue. Will auto-sync when online.'
        );
        return;
      }

      if (!auth.currentUser) {
        throw new Error(
          lang === 'bn'
            ? 'অনুগ্রহ করে পুনরায় সাইন ইন করে আবার চেষ্টা করুন।'
            : 'Please sign in again to save evaluations.'
        );
      }

      const now = serverTimestamp();
      const actorUid = auth.currentUser.uid;
      const safeTeacherName = (user.displayName || 'Teacher').trim().slice(0, 160) || 'Teacher';

      const targetRows = presentStudents.map((stu) => {
        const computedDocId = `${date}_${subjectSlug}_${stu.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        const existingLocal = evaluations.find(
          (ev) => ev.id === computedDocId || (ev.studentId === stu.id && ev.date === date && ev.subject === cleanSubject)
        );
        const docId = existingLocal?.id || computedDocId;
        return { stu, docId, existingLocal };
      });

      const existingSnaps = await Promise.all(
        targetRows.map(({ docId }) => getDoc(doc(db, 'daily_evaluations', docId)).catch(() => null))
      );

      // Step 1: Primary daily_evaluations batch commit (chunked below 500-op Firestore limit)
      const CHUNK_SIZE = 350;
      for (let start = 0; start < targetRows.length; start += CHUNK_SIZE) {
        const evalBatch = writeBatch(db);
        const slice = targetRows.slice(start, start + CHUNK_SIZE);
        slice.forEach(({ stu, docId, existingLocal }, offset) => {
          const idx = start + offset;
          const row = getRow(stu.id);
          const evalRef = doc(db, 'daily_evaluations', docId);
          const existingSnap = existingSnaps[idx];
          const operationId = `eval_${docId}_${Date.now()}`.slice(0, 128);
          const existsAlready = Boolean(existingSnap?.exists() || existingLocal);

          if (existsAlready) {
            const existingComment = ((existingSnap?.data()?.comment as string) || existingLocal?.comment || '').slice(0, 400);
            const typedComment = row.comment.trim().slice(0, 400);
            evalBatch.update(evalRef, {
              homeworkStatus: row.homeworkStatus,
              classworkStatus: row.classworkStatus,
              participation: row.participation,
              behavior: row.behavior,
              comment: typedComment || existingComment,
              operationId,
              updatedAt: now,
            });
          } else {
            evalBatch.set(evalRef, {
              date,
              className: (stu.className || selectedClass || 'Class 9').slice(0, 40),
              section: (stu.section || selectedSection || 'A').slice(0, 40),
              subject: cleanSubject.slice(0, 100),
              studentId: stu.id,
              studentCode: (stu.studentCode || stu.id).slice(0, 40),
              studentNameBn: (stu.nameBn || stu.nameEn || 'Student').slice(0, 160),
              studentNameEn: (stu.nameEn || stu.nameBn || 'Student').slice(0, 160),
              homeworkStatus: row.homeworkStatus,
              classworkStatus: row.classworkStatus,
              participation: row.participation,
              behavior: row.behavior,
              comment: row.comment.trim().slice(0, 400),
              teacherUid: actorUid,
              teacherName: safeTeacherName,
              operationId,
              ownerUid: (stu.ownerUid || '').slice(0, 128),
              parentUid: (stu.parentUid || '').slice(0, 128),
              createdAt: now,
              updatedAt: now,
            });
          }
        });
        await evalBatch.commit();
      }

      // Step 2: Best-effort notifications, messages, and audit log (never rolls back saved evaluations)
      const htPendingWaDispatches: string[] = [];
      try {
        const metaBatch = writeBatch(db);
        let metaOps = 0;

        if (sendImmediateAlert && settings.whatsappEnabled) {
          for (const { stu, docId } of targetRows) {
            if (metaOps >= 350) break;
            const row = getRow(stu.id);
            if (!stu.guardianOptIn || row.homeworkStatus !== 'Incomplete') continue;
            const eventId = `notif_hw_${docId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
            const notifRef = doc(db, 'notification_queue', eventId);
            const notifSnap = await getDoc(notifRef).catch(() => null);
            if (!notifSnap || !notifSnap.exists()) {
              const targetPhone = (pickValidPhone(stu.guardianWhatsapp, stu.guardianPhone) || '').slice(0, 40);
              const messageBn = (
                formatWhatsappTemplate('homeworkIncompleteBn', settings, {
                  name: stu.nameBn || stu.nameEn,
                  date,
                  subject: cleanSubject,
                  teacher: safeTeacherName,
                  className: stu.className,
                  section: stu.section,
                  roll: stu.roll,
                  studentCode: stu.studentCode,
                  school: settings.nameBn,
                }) || `${stu.nameBn || stu.nameEn} (${date}) ${cleanSubject} বিষয়ের বাড়ির কাজ অসম্পন্ন।`
              ).slice(0, 1000);
              const messageEn = `Your child ${stu.nameEn || stu.nameBn || 'Student'} did not complete ${cleanSubject} homework on ${date}. Teacher: ${safeTeacherName}.`.slice(0, 1000);
              metaBatch.set(notifRef, {
                eventId,
                recipientName: (stu.guardianName || stu.nameBn || 'Guardian').trim().slice(0, 160) || 'Guardian',
                recipientPhone: targetPhone,
                studentId: stu.id,
                channel: 'WhatsApp',
                templateType: 'Daily_Evaluation',
                messageBn,
                messageEn,
                status: 'Pending',
                ownerUid: (stu.ownerUid || '').slice(0, 128),
                parentUid: (stu.parentUid || '').slice(0, 128),
                createdBy: actorUid,
                createdAt: now,
                updatedAt: now,
              });
              metaOps += 1;
            }
          }
        }

        for (let i = 0; i < headAbsentAlertsToSend.length; i += 1) {
          if (metaOps >= 380) break;
          const { stu, messageBn } = headAbsentAlertsToSend[i];
          const htNotifId = `notif_htabs_${date}_${subjectSlug}_${stu.id}`
            .replace(/[^a-zA-Z0-9_-]/g, '_')
            .slice(0, 120);
          const htNotifRef = doc(db, 'notification_queue', htNotifId);
          const htNotifSnap = await getDoc(htNotifRef).catch(() => null);
          if (!htNotifSnap || !htNotifSnap.exists()) {
            metaBatch.set(htNotifRef, {
              eventId: htNotifId,
              recipientName: htRecipientName.trim().slice(0, 160) || 'Head Teacher',
              recipientPhone: htPhone.slice(0, 40),
              studentId: stu.id,
              channel: 'WhatsApp',
              templateType: 'Daily_Evaluation',
              messageBn: messageBn.slice(0, 1000),
              messageEn: `${stu.className} ${stu.section} ${stu.studentCode} ${stu.roll} ${stu.nameEn || stu.nameBn} absent in class.`.slice(0, 1000),
              status: 'Pending',
              ownerUid: (stu.ownerUid || '').slice(0, 128),
              parentUid: (stu.parentUid || '').slice(0, 128),
              createdBy: actorUid,
              createdAt: now,
              updatedAt: now,
            });
            metaOps += 1;

            const htMsgId = `msg_htabs_${Date.now()}_${i}_${stu.id}`
              .replace(/[^a-zA-Z0-9_-]/g, '_')
              .slice(0, 120);
            metaBatch.set(doc(db, 'messages', htMsgId), {
              senderUid: actorUid,
              senderName: safeTeacherName,
              senderRole: user.role,
              recipientType: 'teacher',
              recipientId: htRecipientId,
              recipientUid: htRecipientUid,
              recipientName: htRecipientName.trim().slice(0, 160) || 'Head Teacher',
              recipientPhone: htPhone.slice(0, 40),
              subject: `${cleanSubject} — ক্লাশে অনুপস্থিত (প্রধান শিক্ষক এলার্ট)`.slice(0, 160),
              body: messageBn.slice(0, 1500),
              sendWhatsapp: Boolean(settings.whatsappEnabled && htPhone),
              whatsappStatus: settings.whatsappEnabled && htPhone ? 'Pending' : 'None',
              read: false,
              createdAt: now,
            });
            metaOps += 1;

            if (settings.whatsappEnabled && htPhone) {
              htPendingWaDispatches.push(messageBn);
            }
          }
        }

        metaBatch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
          action: 'SUBMIT_DAILY_EVALUATION',
          module: 'daily_evaluations',
          targetId: `${selectedClass}_${selectedSection}_${date}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128),
          summary: `Saved ${presentStudents.length} evaluations for ${selectedClass}-${selectedSection} (${cleanSubject})`.slice(0, 500),
          actorUid,
          actorEmail: (user.email || '').slice(0, 200),
          actorRole: user.role,
          createdAt: now,
        });

        await metaBatch.commit();
      } catch (metaErr) {
        console.warn('Secondary evaluation alert/log write skipped:', metaErr);
      }

      if (settings.whatsappEnabled) {
        const idToken = await auth.currentUser?.getIdToken().catch(() => null);
        if (idToken) {
          if (sendImmediateAlert) {
            for (const stu of presentStudents) {
              const row = getRow(stu.id);
              const targetPhone = pickValidPhone(stu.guardianWhatsapp, stu.guardianPhone);
              if (stu.guardianOptIn && row.homeworkStatus === 'Incomplete' && targetPhone) {
                const messageBn = formatWhatsappTemplate('homeworkIncompleteBn', settings, {
                  name: stu.nameBn || stu.nameEn,
                  date,
                  subject: cleanSubject,
                  teacher: safeTeacherName,
                  className: stu.className,
                  section: stu.section,
                  roll: stu.roll,
                  studentCode: stu.studentCode,
                  school: settings.nameBn,
                });
                void fetch('/api/whatsapp/dispatch', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${idToken}`,
                  },
                  body: JSON.stringify({
                    to: targetPhone,
                    message: messageBn,
                  }),
                });
              }
            }
          }
          for (const htMsg of htPendingWaDispatches) {
            void fetch('/api/whatsapp/dispatch', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${idToken}`,
              },
              body: JSON.stringify({
                to: htPhone,
                message: htMsg,
              }),
            });
          }
        }
      }

      clearCommentDrafts();
      setFeedback(
        lang === 'bn'
          ? `${presentStudents.length} জন উপস্থিত শিক্ষার্থীর দৈনিক মূল্যায়ন সংরক্ষিত হয়েছে${
              htPendingWaDispatches.length > 0 || headAbsentAlertsToSend.length > 0
                ? ' এবং স্কুলে প্রবেশ করেও ক্লাসে অনুপস্থিত শিক্ষার্থীদের বিষয়ে প্রধান শিক্ষককে বার্তা পাঠানো হয়েছে।'
                : '।'
            }`
          : `Saved daily evaluations for ${presentStudents.length} present students.`
      );
    } catch (err) {
      console.error('Failed to save daily evaluations:', err);
      const detail = err instanceof Error ? err.message : String(err);
      setError(
        lang === 'bn'
          ? `মূল্যায়ন সংরক্ষণ ব্যর্থ হয়েছে: ${detail}`
          : `Failed to save evaluations: ${detail}`
      );
    } finally {
      setSaving(false);
    }
  };

  const savedEvalCountForClass = useMemo(() => {
    const subjNorm = subject.trim().toLowerCase();
    return classStudents.filter((stu) =>
      evaluations.some(
        (ev) =>
          ev.studentId === stu.id &&
          ev.date === date &&
          ev.subject.trim().toLowerCase() === subjNorm
      )
    ).length;
  }, [classStudents, evaluations, date, subject]);

  const selectorGrid = (
    <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
      <div>
        <label className="block mb-1 font-medium text-slate-500">
          {lang === 'bn' ? 'শ্রেণি (সকল শ্রেণি)' : 'Class (All Classes)'}
        </label>
        <select
          value={selectedClass}
          onChange={(e) => handleClassChange(e.target.value)}
          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          {classOptions.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label className="block mb-1 font-medium text-slate-500">
          {lang === 'bn' ? 'শাখা' : 'Section'}
        </label>
        <input
          list="daily-eval-section-options"
          value={selectedSection}
          onChange={(e) => setSelectedSection(e.target.value)}
          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
        />
        <datalist id="daily-eval-section-options">
          {sectionOptions.map((sec) => (
            <option key={sec} value={sec} />
          ))}
        </datalist>
      </div>

      <div>
        <label className="block mb-1 font-medium text-slate-500">
          {lang === 'bn' ? 'বিষয়' : 'Subject'}
        </label>
        {!customSubjectMode ? (
          <select
            value={subject}
            onChange={(e) => {
              if (e.target.value === '__custom__') {
                setCustomSubjectMode(true);
                setSubject('');
              } else {
                setSubject(e.target.value);
              }
            }}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            {subjectOptions.map((subj) => (
              <option key={subj} value={subj}>
                {subj}
              </option>
            ))}
            <option value="__custom__">
              {lang === 'bn' ? '+ অন্যান্য বিষয় লিখুন...' : '+ Custom Subject...'}
            </option>
          </select>
        ) : (
          <div className="flex gap-1.5">
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder={lang === 'bn' ? 'বিষয়ের নাম লিখুন...' : 'Enter subject...'}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <button
              type="button"
              onClick={() => {
                setCustomSubjectMode(false);
                if (!subject.trim()) setSubject(subjectOptions[0] || 'বাংলা');
              }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] shrink-0 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {lang === 'bn' ? 'তালিকা' : 'List'}
            </button>
          </div>
        )}
      </div>

      <div>
        <label className="block mb-1 font-medium text-slate-500">
          {lang === 'bn' ? 'তারিখ' : 'Date'}
        </label>
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
        />
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
          {t('dailyEval')}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {lang === 'bn'
            ? 'উপস্থিতি নিশ্চিত করোন এবং দৈনিক মূল্যায়ন করোন — নিচের যেকোনো বাটনে ক্লিক করে পপআপে কাজ সম্পন্ন করুন।'
            : 'Choose Confirm Attendance or Daily Evaluation below to open the popup workspace.'}
        </p>
      </div>

      {/* Selector Bar */}
      {selectorGrid}

      {/* Two Action Buttons inside Daily Evaluation */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          type="button"
          disabled={!canConfirmAttendance}
          onClick={() => {
            setEvalOpen(false);
            setAttOpen(true);
          }}
          className="group text-left p-5 rounded-xl bg-white dark:bg-slate-900 border-2 border-emerald-700/80 dark:border-emerald-700 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-start gap-4 shadow-xs"
        >
          <div className="w-11 h-11 rounded-xl bg-emerald-900 text-white flex items-center justify-center shrink-0 group-hover:bg-emerald-800 transition-colors">
            <CheckSquare className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-base font-bold text-slate-950 dark:text-white">
                {lang === 'bn' ? 'উপস্থিতি নিশ্চিত করোন' : 'Confirm Attendance'}
              </span>
              <span className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                {lang === 'bn' ? 'পপআপ খুলুন →' : 'Open Popup →'}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {lang === 'bn'
                ? 'শ্রেণি ও বিষয়ভিত্তিক উপস্থিত শিক্ষার্থীদের টিক দিয়ে উপস্থিতি সংরক্ষণ করুন এবং অনুপস্থিতদের অভিভাবককে বার্তা পাঠান।'
                : 'Tick present students for the selected class & subject, save attendance, and notify guardians of absentees.'}
            </p>
            <div className="pt-1.5 flex flex-wrap items-center gap-3 text-xs font-medium">
              <span className="text-emerald-700 dark:text-emerald-400">
                {lang === 'bn' ? `উপস্থিত: ${presentStudents.length} জন` : `Present: ${presentStudents.length}`}
              </span>
              <span className="text-rose-700 dark:text-rose-400">
                {lang === 'bn' ? `অনুপস্থিত: ${absentStudents.length} জন` : `Absent: ${absentStudents.length}`}
              </span>
            </div>
          </div>
        </button>

        <button
          type="button"
          disabled={!canEvaluate}
          onClick={() => {
            setAttOpen(false);
            setFeedback(null);
            setError(null);
            setEvalOpen(true);
          }}
          className="group text-left p-5 rounded-xl bg-emerald-900 hover:bg-emerald-800 text-white border-2 border-emerald-900 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-start gap-4 shadow-xs"
        >
          <div className="w-11 h-11 rounded-xl bg-white/15 text-white flex items-center justify-center shrink-0">
            <ClipboardCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-base font-bold">
                {lang === 'bn' ? 'দৈনিক মূল্যায়ন করোন' : 'Perform Daily Evaluation'}
              </span>
              <span className="text-[11px] font-semibold text-emerald-100">
                {lang === 'bn' ? 'পপআপ খুলুন →' : 'Open Popup →'}
              </span>
            </div>
            <p className="text-xs text-emerald-100/90">
              {lang === 'bn'
                ? 'উপস্থিত শিক্ষার্থীদের বাড়ির কাজ, ক্লাসওয়ার্ক, অংশগ্রহণ, আচরণ ও মন্তব্য এন্ট্রি করুন (অনুপস্থিতদের মূল্যায়ন বন্ধ থাকে)।'
                : 'Record homework, classwork, participation, behavior & comments for present students.'}
            </p>
            <div className="pt-1.5 flex flex-wrap items-center gap-3 text-xs font-medium text-emerald-100">
              <span>
                {lang === 'bn'
                  ? `মূল্যায়নযোগ্য: ${presentStudents.length} জন`
                  : `Eligible: ${presentStudents.length}`}
              </span>
              <span>
                {lang === 'bn'
                  ? `আজ সংরক্ষিত: ${savedEvalCountForClass} জন`
                  : `Saved today: ${savedEvalCountForClass}`}
              </span>
            </div>
          </div>
        </button>
      </div>

      {/* Selected Class Summary Strip */}
      <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-slate-900 dark:text-white">
            {selectedClass} - {selectedSection} · {subject || (lang === 'bn' ? 'সাধারণ' : 'General')}
          </span>
          <span className="font-mono text-slate-500">{date}</span>
        </div>
        <div className="flex flex-wrap items-center gap-4 font-medium">
          <span className="text-slate-600 dark:text-slate-300">
            {lang === 'bn' ? `মোট সক্রিয় শিক্ষার্থী: ${classStudents.length} জন` : `Total active: ${classStudents.length}`}
          </span>
          <span className="text-emerald-700 dark:text-emerald-400">
            {lang === 'bn' ? `উপস্থিত: ${presentStudents.length} জন` : `Present: ${presentStudents.length}`}
          </span>
          <span className="text-rose-700 dark:text-rose-400">
            {lang === 'bn' ? `অনুপস্থিত: ${absentStudents.length} জন` : `Absent: ${absentStudents.length}`}
          </span>
          <span className="text-sky-700 dark:text-sky-400">
            {lang === 'bn' ? `মূল্যায়িত: ${savedEvalCountForClass} জন` : `Evaluated: ${savedEvalCountForClass}`}
          </span>
        </div>
      </div>

      {/* Popup 1: Confirm Attendance Modal */}
      {canConfirmAttendance && attOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 no-print"
          onClick={() => setAttOpen(false)}
        >
          <div
            className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <ClassAttendanceConfirmationPanel
              lang={lang}
              user={user}
              settings={settings}
              students={students}
              teachers={teachers}
              attendance={attendance}
              evaluations={evaluations}
              examMarks={examMarks}
              portalToken={portalToken}
              isOffline={isOffline}
              onPendingChanged={onPendingChanged}
              onSaved={onPortalEvalSuccess}
              onClose={() => setAttOpen(false)}
              onStartDailyEval={() => {
                setAttOpen(false);
                setEvalOpen(true);
              }}
              controlledClass={selectedClass}
              controlledSection={selectedSection}
              controlledSubject={subject}
              controlledDate={date}
              onControlledClassChange={handleClassChange}
              onControlledSectionChange={setSelectedSection}
              onControlledSubjectChange={setSubject}
              onControlledDateChange={setDate}
            />
          </div>
        </div>
      )}

      {/* Popup 2: Daily Evaluation Modal */}
      {canEvaluate && evalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 no-print"
          onClick={() => setEvalOpen(false)}
        >
          <div
            className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-slate-950 dark:text-white flex items-center gap-2">
                  <ClipboardCheck className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                  <span>{lang === 'bn' ? 'দৈনিক মূল্যায়ন করোন' : 'Perform Daily Evaluation'}</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {lang === 'bn'
                    ? 'উপস্থিত শিক্ষার্থীদের বাড়ির কাজ, ক্লাসওয়ার্ক, অংশগ্রহণ ও আচরণ মূল্যায়ন করুন (অনুপস্থিতদের মূল্যায়ন বন্ধ থাকে)।'
                    : 'Record subject-wise homework, classwork, participation, and behavior for present students.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEvalOpen(false)}
                aria-label={lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
                className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
              {selectorGrid}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={sendImmediateAlert}
                    onChange={(e) => setSendImmediateAlert(e.target.checked)}
                  />
                  <span>
                    {lang === 'bn'
                      ? 'বাড়ির কাজ অসম্পন্ন থাকলে অভিভাবকের WhatsApp Queue-তে তাৎক্ষণিক বার্তা যোগ করুন'
                      : 'Queue immediate WhatsApp alert when homework is marked Incomplete'}
                  </span>
                </label>

                {classStudents.length > 0 && (
                  <div className="flex items-center gap-3 text-xs font-medium">
                    <span className="text-emerald-700 dark:text-emerald-400">
                      {lang === 'bn'
                        ? `উপস্থিত: ${presentStudents.length} জন`
                        : `Present: ${presentStudents.length}`}
                    </span>
                    {absentStudents.length > 0 && (
                      <span className="text-rose-700 dark:text-rose-400">
                        {lang === 'bn'
                          ? `অনুপস্থিত: ${absentStudents.length} জন (মূল্যায়ন বন্ধ)`
                          : `Absent: ${absentStudents.length} (Evaluation disabled)`}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {fromProfile && absentStudents.length > 0 && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-900 dark:text-rose-200 flex items-center gap-2">
                  <Ban className="w-4 h-4 shrink-0" />
                  <span>
                    {lang === 'bn'
                      ? `অনুপস্থিত ${absentStudents.length} জন শিক্ষার্থীর জন্য প্রোফাইল থেকে দৈনিক মূল্যায়নের কোনো অপশন রাখা হয়নি।`
                      : `${absentStudents.length} absent students have evaluation options disabled.`}
                  </span>
                </div>
              )}

              {feedback && (
                <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                  {isOffline ? (
                    <Clock className="w-4 h-4 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  )}
                  <span>{feedback}</span>
                </div>
              )}

              {error && (
                <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Checklist Grid */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-3 px-4 font-medium">
                        {lang === 'bn' ? 'রোল ও শিক্ষার্থী' : 'Roll & Student'}
                      </th>
                      <th className="py-3 px-4 font-medium">
                        {lang === 'bn' ? 'বাড়ির কাজ' : 'Homework'}
                      </th>
                      <th className="py-3 px-4 font-medium">
                        {lang === 'bn' ? 'ক্লাসওয়ার্ক' : 'Classwork'}
                      </th>
                      <th className="py-3 px-4 font-medium">
                        {lang === 'bn' ? 'অংশগ্রহণ' : 'Participation'}
                      </th>
                      <th className="py-3 px-4 font-medium">
                        {lang === 'bn' ? 'আচরণ' : 'Behavior'}
                      </th>
                      <th className="py-3 px-4 font-medium">
                        {lang === 'bn' ? 'মন্তব্য' : 'Comment'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {classStudents.map((stu) => {
                      const isAbsent = absentStudentIds.has(stu.id);
                      if (isAbsent) {
                        return (
                          <tr key={stu.id} className="bg-rose-50/40 dark:bg-rose-950/20">
                            <td className="py-3 px-4">
                              <p className="font-semibold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                                <span>
                                  <span className="font-mono text-slate-500 mr-2">#{stu.roll}</span>
                                  {lang === 'bn' ? stu.nameBn : stu.nameEn}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 text-[11px] font-semibold">
                                  {lang === 'bn' ? 'অনুপস্থিত' : 'Absent'}
                                </span>
                              </p>
                              <p className="font-mono text-[11px] text-slate-500">
                                {stu.studentCode}
                              </p>
                            </td>
                            <td
                              colSpan={5}
                              className="py-3 px-4 text-rose-800 dark:text-rose-300 font-medium"
                            >
                              <div className="inline-flex items-center gap-2">
                                <Ban className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {lang === 'bn'
                                    ? 'অনুপস্থিত — মূল্যায়নের কোনো অপশন নেই'
                                    : 'Absent — Evaluation disabled'}
                                </span>
                              </div>
                            </td>
                          </tr>
                        );
                      }

                      const row = getRow(stu.id);
                      return (
                        <tr key={stu.id}>
                          <td className="py-3 px-4">
                            <p className="font-semibold text-slate-900 dark:text-white">
                              <span className="font-mono text-slate-500 mr-2">#{stu.roll}</span>
                              {lang === 'bn' ? stu.nameBn : stu.nameEn}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">{stu.studentCode}</p>
                          </td>
                          <td className="py-3 px-4">
                            <div className="inline-flex rounded-lg p-0.5 bg-slate-100 dark:bg-slate-800">
                              <button
                                type="button"
                                onClick={() => updateRow(stu.id, { homeworkStatus: 'Done' })}
                                className={`px-2.5 py-1 rounded-md font-medium ${
                                  row.homeworkStatus === 'Done'
                                    ? 'bg-emerald-800 text-white'
                                    : 'text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {lang === 'bn' ? 'সম্পন্ন' : 'Done'}
                              </button>
                              <button
                                type="button"
                                onClick={() => updateRow(stu.id, { homeworkStatus: 'Incomplete' })}
                                className={`px-2.5 py-1 rounded-md font-medium ${
                                  row.homeworkStatus === 'Incomplete'
                                    ? 'bg-rose-700 text-white'
                                    : 'text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {lang === 'bn' ? 'অসম্পন্ন' : 'Incomplete'}
                              </button>
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="inline-flex rounded-lg p-0.5 bg-slate-100 dark:bg-slate-800">
                              <button
                                type="button"
                                onClick={() => updateRow(stu.id, { classworkStatus: 'Done' })}
                                className={`px-2.5 py-1 rounded-md font-medium ${
                                  row.classworkStatus === 'Done'
                                    ? 'bg-emerald-800 text-white'
                                    : 'text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {lang === 'bn' ? 'সম্পন্ন' : 'Done'}
                              </button>
                              <button
                                type="button"
                                onClick={() => updateRow(stu.id, { classworkStatus: 'Incomplete' })}
                                className={`px-2.5 py-1 rounded-md font-medium ${
                                  row.classworkStatus === 'Incomplete'
                                    ? 'bg-rose-700 text-white'
                                    : 'text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {lang === 'bn' ? 'অসম্পন্ন' : 'Incomplete'}
                              </button>
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <select
                              value={row.participation}
                              onChange={(e) =>
                                updateRow(stu.id, {
                                  participation: e.target.value as DraftRow['participation'],
                                })
                              }
                              className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            >
                              <option value="Good">{lang === 'bn' ? 'ভালো' : 'Good'}</option>
                              <option value="Satisfactory">
                                {lang === 'bn' ? 'সন্তোষজনক' : 'Satisfactory'}
                              </option>
                              <option value="Needs_Improvement">
                                {lang === 'bn' ? 'উন্নতি প্রয়োজন' : 'Needs Work'}
                              </option>
                            </select>
                          </td>
                          <td className="py-3 px-4">
                            <select
                              value={row.behavior}
                              onChange={(e) =>
                                updateRow(stu.id, {
                                  behavior: e.target.value as DraftRow['behavior'],
                                })
                              }
                              className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                            >
                              <option value="Good">{lang === 'bn' ? 'ভালো' : 'Good'}</option>
                              <option value="Satisfactory">
                                {lang === 'bn' ? 'সন্তোষজনক' : 'Satisfactory'}
                              </option>
                              <option value="Needs_Improvement">
                                {lang === 'bn' ? 'উন্নতি প্রয়োজন' : 'Needs Work'}
                              </option>
                            </select>
                          </td>
                          <td className="py-3 px-4">
                            <input
                              type="text"
                              value={row.comment}
                              onChange={(e) => updateRow(stu.id, { comment: e.target.value })}
                              placeholder={lang === 'bn' ? 'সংক্ষিপ্ত মন্তব্য...' : 'Short note...'}
                              className="w-40 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                            />
                          </td>
                        </tr>
                      );
                    })}
                    {classStudents.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-500">
                          <div className="inline-flex items-center gap-2">
                            <AlertTriangle className="w-4 h-4 text-amber-600" />
                            <span>
                              {lang === 'bn'
                                ? `${selectedClass}-${selectedSection} শ্রেণিতে কোনো সক্রিয় শিক্ষার্থী নেই।`
                                : `No active students found in ${selectedClass}-${selectedSection}.`}
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-3 shrink-0">
              {canConfirmAttendance ? (
                <button
                  type="button"
                  onClick={() => {
                    setEvalOpen(false);
                    setAttOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-700 text-emerald-800 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-50 dark:hover:bg-slate-800"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  {lang === 'bn' ? 'উপস্থিতি নিশ্চিত করোন' : 'Confirm Attendance'}
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setEvalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {lang === 'bn' ? 'বন্ধ করুন' : 'Close'}
                </button>
                <button
                  type="button"
                  disabled={!canEvaluate || saving || classStudents.length === 0}
                  onClick={handleBulkSave}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <Save className="w-4 h-4" />
                  {saving ? '...' : t('saveEvaluations')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
