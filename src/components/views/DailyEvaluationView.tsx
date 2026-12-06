import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, Save, AlertTriangle } from 'lucide-react';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getApiAvailable } from '../../lib/apiClient';
import { enqueueOfflineOperation } from '../../lib/offlineSync';
import { normalizePhoneForStorage, toWhatsAppDigits } from '../../lib/phoneUtils';
import { useT } from '../../i18n/translations';
import type {
  DailyEvaluation,
  Language,
  SchoolSettings,
  StudentPrivateRecord,
  UserAccount,
} from '../../types/school';

interface DailyEvaluationViewProps {
  lang: Language;
  user: UserAccount;
  settings: SchoolSettings;
  students: StudentPrivateRecord[];
  evaluations: DailyEvaluation[];
  isOffline: boolean;
  onPendingChanged: () => void;
  initialClass?: string;
  initialSection?: string;
  initialSubject?: string;
  portalToken?: string | null;
  onPortalEvalSuccess?: () => void;
}

interface DraftRow {
  homeworkStatus: 'Done' | 'Incomplete' | 'NA';
  classworkStatus: 'Done' | 'Incomplete' | 'NA';
  participation: 'Good' | 'Satisfactory' | 'Needs_Improvement';
  behavior: 'Good' | 'Satisfactory' | 'Needs_Improvement';
  comment: string;
}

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
  settings,
  students,
  evaluations,
  isOffline,
  onPendingChanged,
  initialClass,
  initialSection,
  initialSubject,
  portalToken,
  onPortalEvalSuccess,
}) => {
  const t = useT(lang);
  const classOptions = Array.from(new Set(students.map((s) => s.className)));
  const [selectedClass, setSelectedClass] = useState(initialClass || classOptions[0] || 'Class 9');
  const [selectedSection, setSelectedSection] = useState(initialSection || 'A');
  const [subject, setSubject] = useState(initialSubject || 'বাংলা');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [sendImmediateAlert, setSendImmediateAlert] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, DraftRow>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (initialClass) setSelectedClass(initialClass);
    if (initialSection) setSelectedSection(initialSection);
    if (initialSubject) setSubject(initialSubject);
  }, [initialClass, initialSection, initialSubject]);

  const classStudents = useMemo(
    () =>
      students.filter(
        (s) =>
          s.status === 'Active' &&
          s.className === selectedClass &&
          s.section.toLowerCase() === selectedSection.toLowerCase()
      ),
    [students, selectedClass, selectedSection]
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
        comment: existing.comment || '',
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
    if (classStudents.length === 0) return;
    setSaving(true);
    setFeedback(null);

    const subjectSlug = toSubjectKey(subject);

    try {
      if (portalToken && !isOffline) {
        const items = classStudents.map((stu) => {
          const row = getRow(stu.id);
          const docId = `${date}_${subjectSlug}_${stu.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
          const operationId = `eval_${docId}_${Date.now()}`;
          return {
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
              comment: row.comment.trim().slice(0, 400),
              teacherUid: user.uid,
              teacherName: user.displayName,
              operationId,
              ownerUid: stu.ownerUid || '',
              parentUid: stu.parentUid || '',
            },
          };
        });
        const resp = await fetch('/api/portal/teacher-eval', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${portalToken}`,
          },
          body: JSON.stringify({ items }),
        });
        if (!resp.ok) throw new Error('Failed to submit evaluation');
        onPortalEvalSuccess?.();
        setFeedback(
          lang === 'bn'
            ? `${classStudents.length} জন শিক্ষার্থীর দৈনিক মূল্যায়ন সংরক্ষিত হয়েছে।`
            : `Saved daily evaluations for ${classStudents.length} students.`
        );
        return;
      }

      if (isOffline) {
        for (const stu of classStudents) {
          const row = getRow(stu.id);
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
              comment: row.comment.slice(0, 400),
              teacherUid: user.uid,
              teacherName: user.displayName,
              operationId,
              ownerUid: stu.ownerUid || '',
              parentUid: stu.parentUid || '',
            },
          });
        }
        onPendingChanged();
        setFeedback(
          lang === 'bn'
            ? 'অফলাইন অবস্থায় মূল্যায়ন সংরক্ষিত হয়েছে। ইন্টারনেট ফিরলে স্বয়ংক্রিয়ভাবে সার্ভারে সিঙ্ক হবে।'
            : 'Saved to Offline Pending Queue. Will auto-sync when online.'
        );
        return;
      }

      const batch = writeBatch(db);
      const now = serverTimestamp();
      const actorUid = auth.currentUser?.uid || user.uid;

      for (const stu of classStudents) {
        const row = getRow(stu.id);
        const computedDocId = `${date}_${subjectSlug}_${stu.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        const existingLocal = evaluations.find(
          (ev) => ev.id === computedDocId || (ev.studentId === stu.id && ev.date === date && ev.subject === subject)
        );
        const docId = existingLocal?.id || computedDocId;
        const evalRef = doc(db, 'daily_evaluations', docId);
        const existingSnap = await getDoc(evalRef).catch(() => null);
        const operationId = `eval_${docId}_${Date.now()}`;

        if (existingSnap && existingSnap.exists()) {
          batch.update(evalRef, {
            homeworkStatus: row.homeworkStatus,
            classworkStatus: row.classworkStatus,
            participation: row.participation,
            behavior: row.behavior,
            comment: row.comment.trim().slice(0, 400),
            operationId,
            updatedAt: now,
          });
        } else {
          batch.set(evalRef, {
            date,
            className: stu.className || 'Class 9',
            section: stu.section || 'A',
            subject: subject.trim(),
            studentId: stu.id,
            studentCode: stu.studentCode || stu.id,
            studentNameBn: stu.nameBn || stu.nameEn || 'Student',
            studentNameEn: stu.nameEn || stu.nameBn || 'Student',
            homeworkStatus: row.homeworkStatus,
            classworkStatus: row.classworkStatus,
            participation: row.participation,
            behavior: row.behavior,
            comment: row.comment.trim().slice(0, 400),
            teacherUid: actorUid,
            teacherName: user.displayName || 'Teacher',
            operationId,
            ownerUid: stu.ownerUid || '',
            parentUid: stu.parentUid || '',
            createdAt: now,
            updatedAt: now,
          });
        }

        // SRS §7.5: Immediate WhatsApp alert for incomplete homework if guardian opted in
        if (
          sendImmediateAlert &&
          settings.whatsappEnabled &&
          stu.guardianOptIn &&
          row.homeworkStatus === 'Incomplete'
        ) {
          const eventId = `notif_hw_${docId}`;
          const notifRef = doc(db, 'notification_queue', eventId);
          const notifSnap = await getDoc(notifRef).catch(() => null);
          if (!notifSnap || !notifSnap.exists()) {
            const messageBn = `আপনার সন্তান ${stu.nameBn}, ${date}-এ ${subject} বিষয়ের বাড়ির কাজ সম্পন্ন করেনি। শিক্ষক: ${user.displayName}। বিস্তারিত দেখতে অ্যাপ খুলুন।`;
            const messageEn = `Your child ${stu.nameEn} did not complete ${subject} homework on ${date}. Teacher: ${user.displayName}.`;
            batch.set(notifRef, {
              eventId,
              recipientName: stu.guardianName || 'Guardian',
              recipientPhone: normalizePhoneForStorage(stu.guardianWhatsapp, stu.guardianPhone),
              studentId: stu.id,
              channel: 'WhatsApp',
              templateType: 'Daily_Evaluation',
              messageBn,
              messageEn,
              status: 'Pending',
              ownerUid: stu.ownerUid || '',
              parentUid: stu.parentUid || '',
              createdBy: actorUid,
              createdAt: now,
              updatedAt: now,
            });
          }
        }
      }

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'SUBMIT_DAILY_EVALUATION',
        module: 'daily_evaluations',
        targetId: `${selectedClass}_${selectedSection}_${date}`.slice(0, 128),
        summary: `Saved ${classStudents.length} evaluations for ${selectedClass}-${selectedSection} (${subject})`.slice(0, 500),
        actorUid,
        actorEmail: (user.email || '').slice(0, 200),
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();

      // Attempt server WhatsApp dispatch for incomplete homework alerts if backend is active
      if (getApiAvailable() && sendImmediateAlert && settings.whatsappEnabled) {
        const idToken = await auth.currentUser?.getIdToken().catch(() => null);
        if (idToken) {
          for (const stu of classStudents) {
            const row = getRow(stu.id);
            const waDigits = toWhatsAppDigits(stu.guardianWhatsapp, stu.guardianPhone);
            if (stu.guardianOptIn && row.homeworkStatus === 'Incomplete' && waDigits) {
              const messageBn = `আপনার সন্তান ${stu.nameBn}, ${date}-এ ${subject} বিষয়ের বাড়ির কাজ সম্পন্ন করেনি। শিক্ষক: ${user.displayName}।`;
              void fetch('/api/whatsapp/dispatch', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${idToken}`,
                },
                body: JSON.stringify({
                  to: waDigits,
                  message: messageBn,
                }),
              });
            }
          }
        }
      }

      setFeedback(
        lang === 'bn'
          ? `${classStudents.length} জন শিক্ষার্থীর দৈনিক মূল্যায়ন সংরক্ষিত হয়েছে।`
          : `Saved daily evaluations for ${classStudents.length} students.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'daily_evaluations');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            {t('dailyEval')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {lang === 'bn'
              ? 'বিষয়ভিত্তিক বাড়ির কাজ, ক্লাসওয়ার্ক, অংশগ্রহণ ও আচরণ মূল্যায়ন (Exit বার্তায় স্বয়ংক্রিয়ভাবে যুক্ত হয়)'
              : 'Record subject-wise homework, classwork, participation, and behavior (automatically summarized on gate Exit).'}
          </p>
        </div>

        <button
          type="button"
          disabled={saving || classStudents.length === 0}
          onClick={handleBulkSave}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-900 text-white text-xs font-medium hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap"
        >
          <Save className="w-4 h-4" />
          {saving ? '...' : t('saveEvaluations')}
        </button>
      </div>

      {/* Selector Bar */}
      <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
        <div>
          <label className="block mb-1 font-medium text-slate-500">
            {lang === 'bn' ? 'শ্রেণি' : 'Class'}
          </label>
          <select
            value={selectedClass}
            onChange={(e) => setSelectedClass(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            {(classOptions.length > 0 ? classOptions : ['Class 9', 'Class 10']).map((c) => (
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
            value={selectedSection}
            onChange={(e) => setSelectedSection(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
          />
        </div>

        <div>
          <label className="block mb-1 font-medium text-slate-500">
            {lang === 'bn' ? 'বিষয়' : 'Subject'}
          </label>
          <input
            list="daily-eval-subject-options"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          />
          <datalist id="daily-eval-subject-options">
            <option value="বাংলা" />
            <option value="ইংরেজি" />
            <option value="গণিত" />
            <option value="বিজ্ঞান" />
            <option value="তথ্য ও যোগাযোগ প্রযুক্তি" />
          </datalist>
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

      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
          {isOffline ? <Clock className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{feedback}</span>
        </div>
      )}

      {/* Checklist Grid */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
            <tr>
              <th className="py-3 px-4 font-medium">Roll & Student</th>
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'বাড়ির কাজ' : 'Homework'}</th>
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'ক্লাসওয়ার্ক' : 'Classwork'}</th>
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'অংশগ্রহণ' : 'Participation'}</th>
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'আচরণ' : 'Behavior'}</th>
              <th className="py-3 px-4 font-medium">{lang === 'bn' ? 'মন্তব্য' : 'Comment'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {classStudents.map((stu) => {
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
                      <option value="Satisfactory">{lang === 'bn' ? 'সন্তোষজনক' : 'Satisfactory'}</option>
                      <option value="Needs_Improvement">{lang === 'bn' ? 'উন্নতি প্রয়োজন' : 'Needs Work'}</option>
                    </select>
                  </td>
                  <td className="py-3 px-4">
                    <select
                      value={row.behavior}
                      onChange={(e) =>
                        updateRow(stu.id, { behavior: e.target.value as DraftRow['behavior'] })
                      }
                      className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="Good">{lang === 'bn' ? 'ভালো' : 'Good'}</option>
                      <option value="Satisfactory">{lang === 'bn' ? 'সন্তোষজনক' : 'Satisfactory'}</option>
                      <option value="Needs_Improvement">{lang === 'bn' ? 'উন্নতি প্রয়োজন' : 'Needs Work'}</option>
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
  );
};
