import React, { useEffect, useState } from 'react';
import {
  Plus,
  Download,
  Printer,
  CheckCircle2,
  AlertCircle,
  FileText,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { downloadFeeReceiptPdf } from '../../lib/pdfReceipt';
import { useT } from '../../i18n/translations';
import type {
  FinanceLedgerEntry,
  Language,
  SchoolSettings,
  StudentFee,
  StudentPrivateRecord,
  UserAccount,
} from '../../types/school';

interface FinanceViewProps {
  lang: Language;
  user: UserAccount;
  settings: SchoolSettings;
  students: StudentPrivateRecord[];
  fees: StudentFee[];
  ledger: FinanceLedgerEntry[];
}

export const FinanceView: React.FC<FinanceViewProps> = ({
  lang,
  user,
  settings,
  students,
  fees,
  ledger,
}) => {
  const t = useT(lang);
  const [tab, setTab] = useState<'fees' | 'ledger'>('fees');

  const classOptions = Array.from(
    new Set(students.map((s) => s.className).filter(Boolean))
  );
  const effectiveClasses =
    classOptions.length > 0 ? classOptions : ['Class 6', 'Class 7', 'Class 8', 'Class 9', 'Class 10'];

  const [selectedClass, setSelectedClass] = useState<string>('All');
  const [subject, setSubject] = useState('সকল বিষয় / General');
  const classStudents =
    selectedClass === 'All'
      ? students
      : students.filter((s) => s.className === selectedClass);

  const [studentId, setStudentId] = useState('');
  const [feeType, setFeeType] = useState<StudentFee['feeType']>('Monthly_Tuition');
  const [monthLabel, setMonthLabel] = useState('December 2026');
  const [amountDue, setAmountDue] = useState(1800);
  const [discount, setDiscount] = useState(0);
  const [amountPaid, setAmountPaid] = useState(1800);
  const [paymentMethod, setPaymentMethod] = useState('Cash');

  const [ledgerType, setLedgerType] = useState<'Income' | 'Expense'>('Expense');
  const [ledgerCategory, setLedgerCategory] = useState('Electricity & Utilities');
  const [ledgerDescription, setLedgerDescription] = useState('');
  const [ledgerAmount, setLedgerAmount] = useState(2500);
  const [accountType, setAccountType] = useState<'Cash' | 'Bank'>('Cash');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<StudentFee | null>(null);
  const [downloadingPdfId, setDownloadingPdfId] = useState<string | null>(null);

  // Keep selectedClass and studentId synchronized when Firestore students snapshot arrives or class changes
  useEffect(() => {
    if (students.length === 0) {
      setStudentId('');
      return;
    }
    const pool =
      selectedClass === 'All'
        ? students
        : students.filter((s) => s.className === selectedClass);
    if (pool.length === 0 && classOptions.length > 0) {
      const nextCls = classOptions[0];
      setSelectedClass(nextCls);
      const firstInCls = students.find((s) => s.className === nextCls);
      setStudentId(firstInCls?.id || '');
      return;
    }
    if (!pool.some((s) => s.id === studentId)) {
      setStudentId(pool[0]?.id || '');
    }
  }, [students, selectedClass, studentId, classOptions]);

  const handleClassChange = (nextClass: string) => {
    setSelectedClass(nextClass);
    const pool =
      nextClass === 'All'
        ? students
        : students.filter((s) => s.className === nextClass);
    setStudentId(pool[0]?.id || '');
  };

  const totalIncome = ledger
    .filter((l) => l.type === 'Income')
    .reduce((sum, l) => sum + l.amount, 0);
  const totalExpense = ledger
    .filter((l) => l.type === 'Expense')
    .reduce((sum, l) => sum + l.amount, 0);

  const handleCollectFee = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const stu = students.find((s) => s.id === studentId);
    if (!stu) {
      setFeedback({
        type: 'err',
        text:
          lang === 'bn'
            ? 'অনুগ্রহ করে একজন শিক্ষার্থী নির্বাচন করুন।'
            : 'Please select a student before collecting a fee.',
      });
      return;
    }

    const actorUid = auth.currentUser?.uid || user.uid;
    if (!actorUid) {
      setFeedback({
        type: 'err',
        text:
          lang === 'bn'
            ? 'সাইন-ইন সেশন পাওয়া যায়নি। পুনরায় লগইন করুন।'
            : 'Active session not found. Please sign in again.',
      });
      return;
    }

    const cleanDue = Number.isFinite(Number(amountDue)) ? Math.max(0, Number(amountDue)) : 0;
    const cleanDiscount = Number.isFinite(Number(discount)) ? Math.max(0, Number(discount)) : 0;
    const cleanPaid = Number.isFinite(Number(amountPaid)) ? Math.max(0, Number(amountPaid)) : 0;
    const cleanMonth = (monthLabel.trim() || new Date().toISOString().slice(0, 7)).slice(0, 40);

    setSaving(true);
    try {
      const now = serverTimestamp();
      const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const feeId = `fee_${uniqueSuffix}`;
      const receiptNo = `RCP-${Date.now().toString().slice(-6)}`;
      const netDue = Math.max(0, cleanDue - cleanDiscount);
      const status: StudentFee['status'] =
        cleanPaid >= netDue ? 'Paid' : cleanPaid > 0 ? 'Partial' : 'Unpaid';
      const todayStr = new Date().toISOString().slice(0, 10);

      const feeDocPayload = {
        studentId: stu.id,
        studentCode: (stu.studentCode || stu.id).slice(0, 40),
        studentNameBn: (stu.nameBn || stu.nameEn || 'Student').slice(0, 160),
        studentNameEn: (stu.nameEn || stu.nameBn || 'Student').slice(0, 160),
        className: (stu.className || 'Class 9').slice(0, 40),
        subject: subject.trim().slice(0, 100),
        feeType,
        monthLabel: cleanMonth,
        amountDue: cleanDue,
        discount: cleanDiscount,
        fine: 0,
        amountPaid: cleanPaid,
        status,
        receiptNo: receiptNo.slice(0, 60),
        paymentMethod: (paymentMethod || 'Cash').slice(0, 40),
        paidDate: todayStr,
        ownerUid: (stu.ownerUid || '').slice(0, 128),
        parentUid: (stu.parentUid || '').slice(0, 128),
        collectedBy: actorUid,
        createdAt: now,
        updatedAt: now,
      };

      const batch = writeBatch(db);
      batch.set(doc(db, 'student_fees', feeId), feeDocPayload);

      if (cleanPaid > 0) {
        batch.set(doc(db, 'finance_ledger', `inc_${uniqueSuffix}`), {
          type: 'Income',
          category: `Student Fee (${feeType})`.slice(0, 100),
          description: `${feeDocPayload.studentCode} — ${cleanMonth}`.slice(0, 400),
          amount: cleanPaid,
          accountType: paymentMethod === 'Bank' ? 'Bank' : 'Cash',
          date: todayStr,
          referenceNo: receiptNo,
          recordedBy: actorUid,
          createdAt: now,
        });
      }

      batch.set(doc(db, 'audit_logs', `log_${uniqueSuffix}`), {
        action: 'COLLECT_FEE',
        module: 'student_fees',
        targetId: feeId,
        summary: `Recorded ৳${cleanPaid} (${status}) for ${feeDocPayload.studentCode} · Receipt ${receiptNo}`.slice(
          0,
          500
        ),
        actorUid,
        actorEmail: (user.email || '').slice(0, 200),
        actorRole: user.role.slice(0, 60),
        createdAt: now,
      });

      await batch.commit();

      const recordedReceipt: StudentFee = {
        id: feeId,
        ...feeDocPayload,
      };
      setActiveReceipt(recordedReceipt);
      setFeedback({
        type: 'ok',
        text:
          lang === 'bn'
            ? `ফি সংগ্রহ সফল হয়েছে! রসিদ নং ${receiptNo} — ${stu.nameBn} (৳${cleanPaid})`
            : `Fee recorded successfully! Receipt ${receiptNo} — ${stu.nameEn} (৳${cleanPaid})`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({
        type: 'err',
        text:
          lang === 'bn'
            ? `ফি সংরক্ষণ ব্যর্থ হয়েছে: ${msg}`
            : `Failed to record fee: ${msg}`,
      });
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
        handleFirestoreError(err, OperationType.WRITE, 'student_fees');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAddLedger = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!ledgerDescription.trim()) return;
    const actorUid = auth.currentUser?.uid || user.uid;
    if (!actorUid) return;

    setSaving(true);
    try {
      const now = serverTimestamp();
      const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const entryId = `led_${uniqueSuffix}`;
      const cleanAmt = Number.isFinite(Number(ledgerAmount)) ? Math.max(0, Number(ledgerAmount)) : 0;

      const batch = writeBatch(db);
      batch.set(doc(db, 'finance_ledger', entryId), {
        type: ledgerType,
        category: (ledgerCategory.trim() || 'General').slice(0, 100),
        description: ledgerDescription.trim().slice(0, 400),
        amount: cleanAmt,
        accountType,
        date: new Date().toISOString().slice(0, 10),
        referenceNo: `TXN-${Date.now().toString().slice(-5)}`,
        recordedBy: actorUid,
        createdAt: now,
      });
      await batch.commit();
      setLedgerDescription('');
      setFeedback({
        type: 'ok',
        text:
          lang === 'bn'
            ? `${ledgerType === 'Income' ? 'আয়' : 'ব্যয়'} এন্ট্রি সফলভাবে সংরক্ষিত হয়েছে।`
            : `${ledgerType} entry recorded successfully.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({ type: 'err', text: msg });
      if (msg.toLowerCase().includes('permission')) {
        handleFirestoreError(err, OperationType.WRITE, 'finance_ledger');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadPdf = async (fee: StudentFee) => {
    setDownloadingPdfId(fee.id);
    try {
      await downloadFeeReceiptPdf(fee, settings, lang);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'PDF export failed.',
      });
    } finally {
      setDownloadingPdfId(null);
    }
  };

  const exportFinanceCsv = () => {
    const header = ['Date', 'Type', 'Category', 'Description', 'Account', 'Amount', 'Ref'];
    const rows = ledger.map((l) => [
      l.date,
      l.type,
      l.category,
      l.description,
      l.accountType,
      l.amount,
      l.referenceNo || '',
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `school_cashbook_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className={activeReceipt ? 'no-print space-y-6' : 'space-y-6'}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
              {t('finance')}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {lang === 'bn'
                ? 'শিক্ষার্থী ফি সংগ্রহ, আংশিক পেমেন্ট, PDF রসিদ ডাউনলোড, প্রিন্ট ও দৈনিক ক্যাশবুক'
                : 'Student fee collection, PDF receipt download & print, and school cashbook.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportFinanceCsv}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              {t('exportCsv')}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium"
            >
              <Printer className="w-3.5 h-3.5" />
              {t('print')}
            </button>
          </div>
        </div>

        {feedback && (
          <div
            className={`p-3.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-3 no-print ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {feedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-700 dark:text-rose-400" />
              )}
              <span className="font-medium">{feedback.text}</span>
            </div>
            {feedback.type === 'ok' && activeReceipt && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadPdf(activeReceipt)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800"
                >
                  <Download className="w-3.5 h-3.5" />
                  {lang === 'bn' ? 'PDF রসিদ ডাউনলোড' : 'Download PDF Receipt'}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Balance Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 no-print">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500">{lang === 'bn' ? 'মোট আয়' : 'Total Income'}</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              ৳{totalIncome.toLocaleString()}
            </p>
          </div>
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500">{lang === 'bn' ? 'মোট ব্যয়' : 'Total Expense'}</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-rose-700 dark:text-rose-400">
              ৳{totalExpense.toLocaleString()}
            </p>
          </div>
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500">{lang === 'bn' ? 'নিট ব্যালেন্স' : 'Net Cash / Bank Balance'}</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-950 dark:text-white">
              ৳{(totalIncome - totalExpense).toLocaleString()}
            </p>
          </div>
        </div>

        <div className="inline-flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 no-print">
          <button
            type="button"
            onClick={() => setTab('fees')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium ${
              tab === 'fees'
                ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t('collectFee')}
          </button>
          <button
            type="button"
            onClick={() => setTab('ledger')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium ${
              tab === 'ledger'
                ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t('addExpense')}
          </button>
        </div>

        {tab === 'fees' ? (
          <div className="space-y-6">
            <form
              onSubmit={handleCollectFee}
              className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 text-xs no-print"
            >
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? '১. শ্রেণি (Class)' : '1. Class'}
                </label>
                <select
                  value={selectedClass}
                  onChange={(e) => handleClassChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="All">{t('allClasses')}</option>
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
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="সকল বিষয় / General">সকল বিষয় / General</option>
                  <option value="বাংলা">বাংলা (Bangla)</option>
                  <option value="ইংরেজি">ইংরেজি (English)</option>
                  <option value="গণিত">গণিত (Mathematics)</option>
                  <option value="বিজ্ঞান">বিজ্ঞান (Science)</option>
                  <option value="তথ্য ও যোগাযোগ প্রযুক্তি">ICT / Practical</option>
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? '৩. শিক্ষার্থী (Student)' : '3. Student'}
                </label>
                <select
                  required
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {classStudents.length === 0 && (
                    <option value="">
                      {lang === 'bn' ? '-- কোনো শিক্ষার্থী নেই --' : '-- No students --'}
                    </option>
                  )}
                  {classStudents.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.className} Roll {s.roll} — {lang === 'bn' ? s.nameBn : s.nameEn} ({s.studentCode})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'ফির ধরন' : 'Fee Type'}
                </label>
                <select
                  value={feeType}
                  onChange={(e) => setFeeType(e.target.value as StudentFee['feeType'])}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="Monthly_Tuition">Monthly Tuition</option>
                  <option value="Admission">Admission Fee</option>
                  <option value="Exam">Exam Fee</option>
                  <option value="Session">Session Fee</option>
                  <option value="Transport">Transport</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'মাস / সময়কাল' : 'Month / Period'}
                </label>
                <input
                  required
                  value={monthLabel}
                  onChange={(e) => setMonthLabel(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'পেমেন্ট মাধ্যম' : 'Payment Method'}
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="Cash">Cash</option>
                  <option value="Bank">Bank / Mobile Banking</option>
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'নির্ধারিত ফি (৳)' : 'Amount Due (৳)'}
                </label>
                <input
                  type="number"
                  min={0}
                  value={amountDue}
                  onChange={(e) => setAmountDue(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'ছাড় (৳)' : 'Discount (৳)'}
                </label>
                <input
                  type="number"
                  min={0}
                  value={discount}
                  onChange={(e) => setDiscount(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">
                  {lang === 'bn' ? 'প্রদেয় / আদায়কৃত (৳)' : 'Amount Paid (৳)'}
                </label>
                <input
                  type="number"
                  min={0}
                  value={amountPaid}
                  onChange={(e) => setAmountPaid(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={saving || !studentId}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  {saving ? '...' : t('collectFee')}
                </button>
              </div>
            </form>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto print-card">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-medium">Receipt</th>
                    <th className="py-3 px-4 font-medium">Student</th>
                    <th className="py-3 px-4 font-medium">Fee & Period</th>
                    <th className="py-3 px-4 font-medium text-right">Due</th>
                    <th className="py-3 px-4 font-medium text-right">Paid</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right no-print">
                      {lang === 'bn' ? 'রসিদ (PDF / প্রিন্ট)' : 'Receipt'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {fees.map((f) => (
                    <tr key={f.id}>
                      <td className="py-3 px-4 font-mono">{f.receiptNo || '-'}</td>
                      <td className="py-3 px-4">
                        <p className="font-semibold">
                          {lang === 'bn' ? f.studentNameBn : f.studentNameEn}
                        </p>
                        <p className="font-mono text-slate-500">
                          {f.studentCode} · {f.className}
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        {f.feeType} · {f.monthLabel}
                        {f.subject ? ` · ${f.subject}` : ''}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">৳{f.amountDue}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                        ৳{f.amountPaid}
                      </td>
                      <td className="py-3 px-4 font-semibold text-emerald-700 dark:text-emerald-400">
                        {f.status}
                      </td>
                      <td className="py-3 px-4 text-right no-print">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDownloadPdf(f)}
                            disabled={downloadingPdfId === f.id}
                            title={lang === 'bn' ? 'PDF রসিদ ডাউনলোড' : 'Download PDF Receipt'}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 text-[11px] font-medium disabled:opacity-50"
                          >
                            <Download className="w-3 h-3" />
                            <span>{downloadingPdfId === f.id ? '...' : 'PDF'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveReceipt(f)}
                            title={lang === 'bn' ? 'রসিদ দেখুন ও প্রিন্ট করুন' : 'View & Print Receipt'}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px] font-medium"
                          >
                            <FileText className="w-3 h-3" />
                            <span>{lang === 'bn' ? 'প্রিন্ট' : 'Receipt'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {fees.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        {lang === 'bn'
                          ? 'এখনও কোনো ফি রেকর্ড যুক্ত হয়নি। উপরের ফর্ম থেকে ফি সংগ্রহ করুন।'
                          : 'No fee records yet. Collect a fee using the form above.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <form
              onSubmit={handleAddLedger}
              className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 text-xs no-print"
            >
              <div>
                <label className="block mb-1 font-medium">Type</label>
                <select
                  value={ledgerType}
                  onChange={(e) => setLedgerType(e.target.value as 'Income' | 'Expense')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="Income">Income</option>
                  <option value="Expense">Expense</option>
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium">Category</label>
                <input
                  required
                  value={ledgerCategory}
                  onChange={(e) => setLedgerCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Description</label>
                <input
                  required
                  value={ledgerDescription}
                  onChange={(e) => setLedgerDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Amount (৳)</label>
                <input
                  type="number"
                  min={0}
                  value={ledgerAmount}
                  onChange={(e) => setLedgerAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div className="flex items-end gap-2">
                <select
                  value={accountType}
                  onChange={(e) => setAccountType(e.target.value as 'Cash' | 'Bank')}
                  className="px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="Cash">Cash</option>
                  <option value="Bank">Bank</option>
                </select>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800"
                >
                  {t('save')}
                </button>
              </div>
            </form>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto print-card">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-medium">Date</th>
                    <th className="py-3 px-4 font-medium">Type</th>
                    <th className="py-3 px-4 font-medium">Category & Details</th>
                    <th className="py-3 px-4 font-medium">Account</th>
                    <th className="py-3 px-4 font-medium text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {ledger.map((l) => (
                    <tr key={l.id}>
                      <td className="py-3 px-4 font-mono">{l.date}</td>
                      <td
                        className={`py-3 px-4 font-semibold ${
                          l.type === 'Income'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {l.type}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold">{l.category}</p>
                        <p className="text-slate-500">{l.description}</p>
                      </td>
                      <td className="py-3 px-4">{l.accountType}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                        ৳{l.amount.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Printable & Downloadable Official Fee Receipt Modal */}
      {activeReceipt && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-xl w-full max-h-[92vh] overflow-y-auto rounded-2xl bg-white text-slate-900 border border-slate-200 p-6 space-y-5 print-card">
            <div className="flex items-start justify-between gap-4 no-print">
              <h2 className="text-sm font-bold text-slate-900">
                {lang === 'bn' ? 'অফিসিয়াল ফি রসিদ' : 'Official Fee Receipt'}
              </h2>
              <button
                type="button"
                onClick={() => setActiveReceipt(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="border-2 border-emerald-900 rounded-xl p-6 space-y-5 bg-white">
              <div className="text-center border-b border-slate-200 pb-4 space-y-1">
                <h3 className="text-lg font-bold text-emerald-950">{settings.nameBn}</h3>
                <p className="text-xs font-semibold text-slate-700">{settings.nameEn}</p>
                <p className="text-[11px] text-slate-500">
                  {settings.addressBn || settings.addressEn} · EIIN {settings.eiin}
                </p>
                <div className="pt-2">
                  <span className="inline-block px-4 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">
                    {lang === 'bn' ? 'বেতন ও ফি প্রদানের রসিদ' : 'FEE PAYMENT RECEIPT'}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs font-mono text-slate-600">
                <span>
                  {lang === 'bn' ? 'রসিদ নং:' : 'Receipt:'} <strong>{activeReceipt.receiptNo}</strong>
                </span>
                <span>
                  {lang === 'bn' ? 'তারিখ:' : 'Date:'} <strong>{activeReceipt.paidDate || '-'}</strong>
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                <div>
                  <p className="text-slate-500">{lang === 'bn' ? 'শিক্ষার্থীর নাম' : 'Student'}</p>
                  <p className="font-bold text-slate-900">
                    {activeReceipt.studentNameBn} ({activeReceipt.studentNameEn})
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">{lang === 'bn' ? 'আইডি ও শ্রেণি' : 'ID & Class'}</p>
                  <p className="font-mono font-semibold text-slate-900">
                    {activeReceipt.studentCode} · {activeReceipt.className}
                  </p>
                </div>
              </div>

              <table className="w-full text-xs border border-slate-200">
                <thead className="bg-slate-900 text-white">
                  <tr>
                    <th className="py-2 px-3 text-left">{lang === 'bn' ? 'বিবরণ' : 'Description'}</th>
                    <th className="py-2 px-3 text-right">{lang === 'bn' ? 'টাকা' : 'Amount'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  <tr>
                    <td className="py-2 px-3">
                      {activeReceipt.feeType} — {activeReceipt.monthLabel}
                      {activeReceipt.subject ? ` (${activeReceipt.subject})` : ''}
                    </td>
                    <td className="py-2 px-3 text-right font-mono">৳{activeReceipt.amountDue}</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3">{lang === 'bn' ? 'ছাড় / ডিসকাউন্ট' : 'Discount'}</td>
                    <td className="py-2 px-3 text-right font-mono">- ৳{activeReceipt.discount}</td>
                  </tr>
                  <tr className="font-bold bg-emerald-50 text-emerald-950">
                    <td className="py-2.5 px-3">{lang === 'bn' ? 'পরিশোধিত' : 'Amount Paid'}</td>
                    <td className="py-2.5 px-3 text-right font-mono">৳{activeReceipt.amountPaid}</td>
                  </tr>
                  <tr className="font-semibold">
                    <td className="py-2 px-3">{lang === 'bn' ? 'বকেয়া' : 'Balance Due'}</td>
                    <td className="py-2 px-3 text-right font-mono">
                      ৳{Math.max(0, activeReceipt.amountDue - activeReceipt.discount - activeReceipt.amountPaid)}
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="pt-4 flex items-end justify-between text-xs">
                <div className="px-3 py-1 rounded border-2 border-emerald-700 text-emerald-800 font-bold">
                  {activeReceipt.status.toUpperCase()} ({activeReceipt.paymentMethod || 'Cash'})
                </div>
                <div className="text-center">
                  <div className="w-40 border-t border-slate-400 pt-1 text-[11px] text-slate-600">
                    {lang === 'bn' ? 'আদায়কারীর স্বাক্ষর' : 'Collector Signature'}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => void handleDownloadPdf(activeReceipt)}
                disabled={downloadingPdfId === activeReceipt.id}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white text-xs font-medium hover:bg-emerald-800 disabled:opacity-50"
              >
                <Download className="w-4 h-4" />
                {lang === 'bn' ? 'PDF ডাউনলোড করুন' : 'Download PDF'}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 text-slate-800 text-xs font-medium hover:bg-slate-50"
              >
                <Printer className="w-4 h-4" />
                {lang === 'bn' ? 'প্রিন্ট করুন' : 'Print Receipt'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
