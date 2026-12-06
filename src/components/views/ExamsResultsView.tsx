import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Printer, CheckCircle2, X, FileText } from 'lucide-react';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useT } from '../../i18n/translations';
import { ExamMarksheetSection } from '../ExamMarksheetSection';
import type {
  ExamMark,
  Language,
  SchoolSettings,
  StudentPrivateRecord,
  UserAccount,
} from '../../types/school';

interface ExamsResultsViewProps {
  lang: Language;
  user: UserAccount;
  settings: SchoolSettings;
  students: StudentPrivateRecord[];
  examMarks: ExamMark[];
}

function toBnDigits(input: string): string {
  const bn = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  return input.replace(/[0-9]/g, (d) => bn[Number(d)] ?? d);
}

function shortHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function toSafeSlug(input: string, prefix: string, maxAscii = 28): string {
  const ascii = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxAscii);
  const hash = shortHash(input.trim().toLowerCase());
  return ascii ? `${ascii}_${hash}` : `${prefix}_${hash}`;
}

function computeGrade(marks: number, full: number, pass = 33): { grade: string; gpa: number } {
  if (marks < pass) return { grade: 'F', gpa: 0.0 };
  const pct = (marks / Math.max(1, full)) * 100;
  if (pct >= 80) return { grade: 'A+', gpa: 5.0 };
  if (pct >= 70) return { grade: 'A', gpa: 4.0 };
  if (pct >= 60) return { grade: 'A-', gpa: 3.5 };
  if (pct >= 50) return { grade: 'B', gpa: 3.0 };
  if (pct >= 40) return { grade: 'C', gpa: 2.0 };
  if (pct >= 33) return { grade: 'D', gpa: 1.0 };
  return { grade: 'F', gpa: 0.0 };
}

const STANDARD_SUBJECTS = [
  { value: 'বাংলা', label: 'বাংলা (Bangla)' },
  { value: 'বাংলা প্রথম পত্র', label: 'বাংলা প্রথম পত্র (Bangla 1st Paper)' },
  { value: 'বাংলা দ্বিতীয় পত্র', label: 'বাংলা দ্বিতীয় পত্র (Bangla 2nd Paper)' },
  { value: 'ইংরেজি', label: 'ইংরেজি (English)' },
  { value: 'ইংরেজি প্রথম পত্র', label: 'ইংরেজি প্রথম পত্র (English 1st Paper)' },
  { value: 'ইংরেজি দ্বিতীয় পত্র', label: 'ইংরেজি দ্বিতীয় পত্র (English 2nd Paper)' },
  { value: 'গণিত', label: 'গণিত (Mathematics)' },
  { value: 'উচ্চতর গণিত', label: 'উচ্চতর গণিত (Higher Mathematics)' },
  { value: 'বিজ্ঞান', label: 'বিজ্ঞান (General Science)' },
  { value: 'পদার্থবিজ্ঞান', label: 'পদার্থবিজ্ঞান (Physics)' },
  { value: 'রসায়ন', label: 'রসায়ন (Chemistry)' },
  { value: 'জীববিজ্ঞান', label: 'জীববিজ্ঞান (Biology)' },
  { value: 'তথ্য ও যোগাযোগ প্রযুক্তি', label: 'তথ্য ও যোগাযোগ প্রযুক্তি (ICT)' },
  { value: 'বাংলাদেশ ও বিশ্বপরিচয়', label: 'বাংলাদেশ ও বিশ্বপরিচয় (BGS)' },
  { value: 'ধর্ম ও নৈতিক শিক্ষা', label: 'ধর্ম ও নৈতিক শিক্ষা (Religion & Moral)' },
  { value: 'কৃষি শিক্ষা', label: 'কৃষি শিক্ষা (Agriculture)' },
];

export const ExamsResultsView: React.FC<ExamsResultsViewProps> = ({
  lang,
  user,
  settings,
  students,
  examMarks,
}) => {
  const t = useT(lang);
  const yearEn = (settings.academicYear || '2026').trim();
  const yearBn = toBnDigits(yearEn);

  const examPresets = useMemo(() => {
    const base = [
      { bn: `প্রথম সাময়িক পরীক্ষা ${yearBn}`, en: `First Terminal Examination ${yearEn}` },
      { bn: `অর্ধবার্ষিক পরীক্ষা ${yearBn}`, en: `Half-Yearly Examination ${yearEn}` },
      { bn: `দ্বিতীয় সাময়িক পরীক্ষা ${yearBn}`, en: `Second Terminal Examination ${yearEn}` },
      { bn: `বার্ষিক পরীক্ষা ${yearBn}`, en: `Annual Examination ${yearEn}` },
      { bn: `প্রাক-নির্বাচনী পরীক্ষা ${yearBn}`, en: `Pre-Test Examination ${yearEn}` },
      { bn: `নির্বাচনী (টেস্ট) পরীক্ষা ${yearBn}`, en: `Test Examination ${yearEn}` },
      { bn: `মাসিক মূল্যায়ন পরীক্ষা ${yearBn}`, en: `Monthly Assessment ${yearEn}` },
    ];
    for (const m of examMarks) {
      if (
        m.examNameBn &&
        m.examNameEn &&
        !base.some((p) => p.en === m.examNameEn || p.bn === m.examNameBn)
      ) {
        base.push({ bn: m.examNameBn, en: m.examNameEn });
      }
    }
    return base;
  }, [yearBn, yearEn, examMarks]);

  const subjectOptions = useMemo(() => {
    const list = [...STANDARD_SUBJECTS];
    for (const m of examMarks) {
      if (m.subject && !list.some((s) => s.value === m.subject)) {
        list.push({ value: m.subject, label: m.subject });
      }
    }
    return list;
  }, [examMarks]);

  const classOptions = Array.from(
    new Set(students.map((s) => s.className).filter(Boolean))
  );
  const effectiveClasses =
    classOptions.length > 0 ? classOptions : ['Class 6', 'Class 7', 'Class 8', 'Class 9', 'Class 10'];

  const [selectedClass, setSelectedClass] = useState(effectiveClasses[0] || 'Class 9');
  const classStudents = students.filter((s) => s.className === selectedClass);

  const [selectedStudentId, setSelectedStudentId] = useState(
    () => students.find((s) => s.className === (effectiveClasses[0] || 'Class 9'))?.id || ''
  );

  useEffect(() => {
    if (!selectedStudentId && classStudents.length > 0) {
      setSelectedStudentId(classStudents[0].id);
    }
  }, [selectedStudentId, classStudents]);

  const [examNameBn, setExamNameBn] = useState(`বার্ষিক পরীক্ষা ${yearBn}`);
  const [examNameEn, setExamNameEn] = useState(`Annual Examination ${yearEn}`);
  const [customExamMode, setCustomExamMode] = useState(false);

  const [subject, setSubject] = useState('গণিত');
  const [customSubjectMode, setCustomSubjectMode] = useState(false);

  const [marksObtained, setMarksObtained] = useState(84);
  const [fullMarks, setFullMarks] = useState(100);
  const [passMarks, setPassMarks] = useState(33);
  const [published, setPublished] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [filterExamEn, setFilterExamEn] = useState('All');
  const [filterClass, setFilterClass] = useState('All');
  const [previewStudent, setPreviewStudent] = useState<StudentPrivateRecord | null>(null);

  const isAdmin = user.role === 'super_admin' || user.role === 'school_admin';
  const canPublish =
    isAdmin || user.role === 'head_teacher';

  const handleClassChange = (nextClass: string) => {
    setSelectedClass(nextClass);
    const firstInClass = students.find((s) => s.className === nextClass);
    setSelectedStudentId(firstInClass?.id || '');
  };

  const handleExamBnSelect = (val: string) => {
    if (val === '__custom__') {
      setCustomExamMode(true);
      return;
    }
    setCustomExamMode(false);
    const match = examPresets.find((p) => p.bn === val);
    setExamNameBn(val);
    if (match) setExamNameEn(match.en);
  };

  const handleExamEnSelect = (val: string) => {
    if (val === '__custom__') {
      setCustomExamMode(true);
      return;
    }
    setCustomExamMode(false);
    const match = examPresets.find((p) => p.en === val);
    setExamNameEn(val);
    if (match) setExamNameBn(match.bn);
  };

  const handleSubjectSelect = (val: string) => {
    if (val === '__custom__') {
      setCustomSubjectMode(true);
      setSubject('');
      return;
    }
    setCustomSubjectMode(false);
    setSubject(val);
  };

  const handleSaveMark = async (e: React.FormEvent) => {
    e.preventDefault();
    const stu = students.find((s) => s.id === selectedStudentId);
    const cleanExamBn = examNameBn.trim().slice(0, 160);
    const cleanExamEn = examNameEn.trim().slice(0, 160);
    const cleanSubject = subject.trim().slice(0, 100);
    if (!stu || !cleanExamBn || !cleanExamEn || !cleanSubject) return;

    setSaving(true);
    setSavedNotice(null);
    setSaveError(null);
    try {
      const safeFull = Math.min(1000, Math.max(1, Number.isFinite(fullMarks) ? Number(fullMarks) : 100));
      const safePass = Math.min(1000, Math.max(0, Number.isFinite(passMarks) ? Number(passMarks) : 33));
      const safeObtained = Math.min(1000, Math.max(0, Number.isFinite(marksObtained) ? Number(marksObtained) : 0));
      const { grade, gpa } = computeGrade(safeObtained, safeFull, safePass);

      const examId = toSafeSlug(cleanExamEn, 'exam', 36).slice(0, 60);
      const subjSlug = toSafeSlug(cleanSubject, 'subj', 24);
      const computedDocId = `${examId}_${stu.id}_${subjSlug}`
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 120);

      const matchedLocal = examMarks.find(
        (m) =>
          m.id === computedDocId ||
          (m.studentId === stu.id &&
            m.subject.trim() === cleanSubject &&
            (m.examNameEn.trim() === cleanExamEn || m.examId === examId))
      );
      const targetDocId = matchedLocal?.id || computedDocId;
      const markRef = doc(db, 'exam_marks', targetDocId);
      const existingSnap = await getDoc(markRef).catch(() => null);

      const actorUid = auth.currentUser?.uid || user.uid;
      const batch = writeBatch(db);
      const now = serverTimestamp();

      if (existingSnap && existingSnap.exists()) {
        const existingData = existingSnap.data() as ExamMark;
        if (!canPublish && existingData.published) {
          setSaveError(
            lang === 'bn'
              ? 'প্রকাশিত নম্বর শুধুমাত্র প্রধান শিক্ষক বা অ্যাডমিন পরিবর্তন করতে পারবেন।'
              : 'Published marks can only be modified by the Head Teacher or Admin.'
          );
          setSaving(false);
          return;
        }

        if (isAdmin) {
          batch.update(markRef, {
            examNameBn: cleanExamBn,
            examNameEn: cleanExamEn,
            academicYear: (settings.academicYear || '2026').trim().slice(0, 20),
            marksObtained: safeObtained,
            fullMarks: safeFull,
            passMarks: safePass,
            grade,
            gpa,
            published,
            updatedAt: now,
          });
        } else if (user.role === 'head_teacher') {
          batch.update(markRef, {
            marksObtained: safeObtained,
            grade,
            gpa,
            published,
            updatedAt: now,
          });
        } else {
          batch.update(markRef, {
            marksObtained: safeObtained,
            grade,
            gpa,
            updatedAt: now,
          });
        }
      } else {
        batch.set(markRef, {
          examId,
          examNameBn: cleanExamBn,
          examNameEn: cleanExamEn,
          academicYear: (settings.academicYear || '2026').trim().slice(0, 20),
          studentId: stu.id,
          studentCode: (stu.studentCode || stu.id).trim().slice(0, 40),
          studentNameBn: (stu.nameBn || stu.nameEn || 'Student').trim().slice(0, 160),
          studentNameEn: (stu.nameEn || stu.nameBn || 'Student').trim().slice(0, 160),
          className: (stu.className || 'Class 9').trim().slice(0, 40),
          section: (stu.section || 'A').trim().slice(0, 40),
          roll: String(stu.roll || '01').trim().slice(0, 20),
          subject: cleanSubject,
          marksObtained: safeObtained,
          fullMarks: safeFull,
          passMarks: safePass,
          grade,
          gpa,
          published: canPublish ? published : false,
          ownerUid: stu.ownerUid || '',
          parentUid: stu.parentUid || '',
          recordedBy: actorUid,
          createdAt: now,
          updatedAt: now,
        });
      }

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: existingSnap?.exists() ? 'UPDATE_EXAM_MARK' : 'SAVE_EXAM_MARK',
        module: 'exam_marks',
        targetId: targetDocId,
        summary: `Saved ${safeObtained}/${safeFull} (${grade}) in ${cleanSubject} for ${stu.studentCode || stu.id}`.slice(0, 500),
        actorUid,
        actorEmail: (user.email || '').slice(0, 200),
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();
      setSavedNotice(
        lang === 'bn'
          ? `${stu.nameBn}-এর ${cleanSubject} নম্বর সংরক্ষিত হয়েছে এবং প্রোফাইল মার্কশিটে যুক্ত হয়েছে।`
          : `Saved ${cleanSubject} marks for ${stu.nameEn}. Updated student marksheet.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'exam_marks');
    } finally {
      setSaving(false);
    }
  };

  const distinctSavedExams = Array.from(new Set(examMarks.map((m) => m.examNameEn).filter(Boolean)));
  const distinctSavedClasses = Array.from(new Set(examMarks.map((m) => m.className).filter(Boolean)));
  const visibleMarks = examMarks.filter((m) => {
    if (filterExamEn !== 'All' && m.examNameEn !== filterExamEn) return false;
    if (filterClass !== 'All' && m.className !== filterClass) return false;
    return true;
  });

  const handleOpenMarksheet = (mark: ExamMark) => {
    const matched = students.find(
      (s) => s.id === mark.studentId || s.studentCode === mark.studentCode
    );
    if (matched) {
      setPreviewStudent(matched);
      return;
    }
    setPreviewStudent({
      id: mark.studentId,
      studentCode: mark.studentCode,
      admissionNo: mark.studentCode,
      nameBn: mark.studentNameBn,
      nameEn: mark.studentNameEn,
      className: mark.className,
      section: mark.section,
      roll: mark.roll,
      academicYear: mark.academicYear || settings.academicYear,
      guardianName: '',
      guardianPhone: '',
      guardianOptIn: false,
      status: 'Active',
    });
  };

  const selectedBnDropdown = customExamMode
    ? '__custom__'
    : examPresets.some((p) => p.bn === examNameBn)
      ? examNameBn
      : '__custom__';

  const selectedEnDropdown = customExamMode
    ? '__custom__'
    : examPresets.some((p) => p.en === examNameEn)
      ? examNameEn
      : '__custom__';

  const selectedSubjectDropdown = customSubjectMode
    ? '__custom__'
    : subjectOptions.some((s) => s.value === subject)
      ? subject
      : '__custom__';

  return (
    <div className="space-y-6">
      <div className={previewStudent ? 'no-print space-y-6' : 'space-y-6'}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            {t('exams')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {lang === 'bn'
              ? 'পরীক্ষা ও বিষয়ভিত্তিক নম্বর এন্ট্রি, স্বয়ংক্রিয় GPA/গ্রেড নির্ণয় এবং শিক্ষার্থী প্রোফাইলে পরীক্ষাভিত্তিক মার্কশিট'
              : 'Subject-wise marks entry with exam dropdowns, automatic GPA & grade, and exam-wise student marksheets.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
        >
          <Printer className="w-4 h-4" />
          {t('print')}
        </button>
      </div>

      {/* Marks Entry Form */}
      <form
        onSubmit={handleSaveMark}
        className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 text-xs no-print"
      >
        <h2 className="text-sm font-semibold text-slate-950 dark:text-white">
          {lang === 'bn' ? 'নম্বর এন্ট্রি ফর্ম' : 'Subject Marks Entry'}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block mb-1 font-medium">
              {lang === 'bn' ? '১. শ্রেণি (Class)' : '1. Class'}
            </label>
            <select
              required
              value={selectedClass}
              onChange={(e) => handleClassChange(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {effectiveClasses.map((cls) => (
                <option key={cls} value={cls}>
                  {cls}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block mb-1 font-medium">
              {lang === 'bn' ? '২. বিষয় (Subject)' : '2. Subject'}
            </label>
            <select
              required={!customSubjectMode}
              value={selectedSubjectDropdown}
              onChange={(e) => handleSubjectSelect(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {subjectOptions.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
              <option value="__custom__">
                {lang === 'bn' ? '+ অন্যান্য বিষয় লিখুন...' : '+ Other Subject...'}
              </option>
            </select>
            {selectedSubjectDropdown === '__custom__' && (
              <input
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={lang === 'bn' ? 'বিষয়ের নাম লিখুন...' : 'Enter subject name...'}
                className="mt-2 w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            )}
          </div>

          <div>
            <label className="block mb-1 font-medium">
              {lang === 'bn' ? '৩. শিক্ষার্থী (Student)' : '3. Student'}
            </label>
            <select
              required
              value={selectedStudentId}
              onChange={(e) => setSelectedStudentId(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="">
                {lang === 'bn' ? '-- শিক্ষার্থী নির্বাচন করুন --' : '-- Select Student --'}
              </option>
              {classStudents.map((s) => (
                <option key={s.id} value={s.id}>
                  Roll {s.roll} — {lang === 'bn' ? s.nameBn : s.nameEn} ({s.studentCode})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block mb-1 font-medium">Exam Name (BN)</label>
            <select
              required={!customExamMode}
              value={selectedBnDropdown}
              onChange={(e) => handleExamBnSelect(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {examPresets.map((p) => (
                <option key={p.bn} value={p.bn}>
                  {p.bn}
                </option>
              ))}
              <option value="__custom__">
                {lang === 'bn' ? '+ নতুন পরীক্ষার নাম লিখুন...' : '+ Custom Exam Name...'}
              </option>
            </select>
            {selectedBnDropdown === '__custom__' && (
              <input
                required
                value={examNameBn}
                onChange={(e) => setExamNameBn(e.target.value)}
                placeholder="পরীক্ষার নাম (বাংলা)"
                className="mt-2 w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            )}
          </div>

          <div>
            <label className="block mb-1 font-medium">Exam Name (EN)</label>
            <select
              required={!customExamMode}
              value={selectedEnDropdown}
              onChange={(e) => handleExamEnSelect(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {examPresets.map((p) => (
                <option key={p.en} value={p.en}>
                  {p.en}
                </option>
              ))}
              <option value="__custom__">
                {lang === 'bn' ? '+ Custom English Name...' : '+ Custom Exam Name...'}
              </option>
            </select>
            {selectedEnDropdown === '__custom__' && (
              <input
                required
                value={examNameEn}
                onChange={(e) => setExamNameEn(e.target.value)}
                placeholder="Exam Name (English)"
                className="mt-2 w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            )}
          </div>

          <div>
            <label className="block mb-1 font-medium">Marks Obtained</label>
            <input
              type="number"
              min={0}
              max={1000}
              value={marksObtained}
              onChange={(e) => setMarksObtained(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium">Full Marks</label>
            <input
              type="number"
              min={1}
              max={1000}
              value={fullMarks}
              onChange={(e) => setFullMarks(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
            />
          </div>
          <div>
            <label className="block mb-1 font-medium">Pass Marks</label>
            <input
              type="number"
              min={0}
              max={1000}
              value={passMarks}
              onChange={(e) => setPassMarks(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-4 pt-1">
            {saveError ? (
              <span className="text-rose-600 dark:text-rose-400 font-medium">{saveError}</span>
            ) : savedNotice ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium">
                <CheckCircle2 className="w-4 h-4" />
                {savedNotice}
              </span>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-4">
              {canPublish && (
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={published}
                    onChange={(e) => setPublished(e.target.checked)}
                  />
                  <span>{t('publishResult')}</span>
                </label>
              )}
              <button
                type="submit"
                disabled={saving || !selectedStudentId}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                {saving ? '...' : t('save')}
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* Results Sheet Filter + Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto print-card">
        {examMarks.length > 0 && (
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs no-print">
            <div>
              <span className="font-semibold text-slate-700 dark:text-slate-300">
                {lang === 'bn' ? 'সংরক্ষিত ফলাফল তালিকা' : 'Recorded Marks Sheet'}
              </span>
              <span className="ml-2 text-[11px] text-slate-500">
                {lang === 'bn'
                  ? '(Student ID-তে ক্লিক করলে সম্পূর্ণ মার্কশিট দেখা যাবে)'
                  : '(Click a Student ID to open full marksheet)'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filterClass}
                onChange={(e) => setFilterClass(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="All">{lang === 'bn' ? 'সকল শ্রেণি' : 'All Classes'}</option>
                {distinctSavedClasses.map((cls) => (
                  <option key={cls} value={cls}>
                    {cls}
                  </option>
                ))}
              </select>
              <select
                value={filterExamEn}
                onChange={(e) => setFilterExamEn(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="All">{lang === 'bn' ? 'সকল পরীক্ষা' : 'All Exams'}</option>
                {distinctSavedExams.map((en) => (
                  <option key={en} value={en}>
                    {en}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
            <tr>
              <th className="py-3 px-4 font-medium">Student</th>
              <th className="py-3 px-4 font-medium">Exam</th>
              <th className="py-3 px-4 font-medium">Subject</th>
              <th className="py-3 px-4 font-medium text-right">Marks</th>
              <th className="py-3 px-4 font-medium text-right">Grade / GPA</th>
              <th className="py-3 px-4 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {visibleMarks.map((m) => (
              <tr key={m.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                <td className="py-3 px-4">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {lang === 'bn' ? m.studentNameBn : m.studentNameEn}
                  </p>
                  <div className="flex items-center gap-1.5 font-mono text-slate-500 mt-0.5">
                    <button
                      type="button"
                      onClick={() => handleOpenMarksheet(m)}
                      className="inline-flex items-center gap-1 text-emerald-800 dark:text-emerald-400 hover:underline font-semibold"
                      title={lang === 'bn' ? 'মার্কশিট দেখুন' : 'View Marksheet'}
                    >
                      <FileText className="w-3 h-3" />
                      {m.studentCode}
                    </button>
                    <span>
                      · {m.className}-{m.section}
                    </span>
                  </div>
                </td>
                <td className="py-3 px-4">{lang === 'bn' ? m.examNameBn : m.examNameEn}</td>
                <td className="py-3 px-4">{m.subject}</td>
                <td className="py-3 px-4 text-right font-mono tabular-nums">
                  {m.marksObtained} / {m.fullMarks}
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                  {m.grade} ({m.gpa.toFixed(2)})
                </td>
                <td className="py-3 px-4">
                  {m.published ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Published
                    </span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-400">Draft</span>
                  )}
                </td>
              </tr>
            ))}
            {visibleMarks.length === 0 && (
              <tr>
                <td colSpan={6} className="py-10 text-center text-slate-500">
                  {lang === 'bn' ? 'এখনও কোনো পরীক্ষার নম্বর এন্ট্রি হয়নি।' : 'No exam marks recorded yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      </div>

      {/* Marksheet Preview Modal */}
      {previewStudent && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-4xl w-full max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-3 no-print">
              <div>
                <h2 className="text-base font-bold text-slate-950 dark:text-white">
                  {lang === 'bn' ? previewStudent.nameBn : previewStudent.nameEn}
                </h2>
                <p className="text-xs font-mono text-slate-500">
                  {previewStudent.studentCode} · {previewStudent.className}-{previewStudent.section} · Roll{' '}
                  {previewStudent.roll}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewStudent(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ExamMarksheetSection
              lang={lang}
              settings={settings}
              student={previewStudent}
              examMarks={examMarks}
            />
          </div>
        </div>
      )}
    </div>
  );
};

