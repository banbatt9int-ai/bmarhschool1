import React, { useState } from 'react';
import { Plus, Download, Printer } from 'lucide-react';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useT } from '../../i18n/translations';
import type {
  FinanceLedgerEntry,
  Language,
  StudentFee,
  StudentPrivateRecord,
  UserAccount,
} from '../../types/school';

interface FinanceViewProps {
  lang: Language;
  user: UserAccount;
  students: StudentPrivateRecord[];
  fees: StudentFee[];
  ledger: FinanceLedgerEntry[];
}

export const FinanceView: React.FC<FinanceViewProps> = ({
  lang,
  user,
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

  const [selectedClass, setSelectedClass] = useState(effectiveClasses[0] || 'Class 9');
  const [subject, setSubject] = useState('সকল বিষয় / General');
  const classStudents = students.filter((s) => s.className === selectedClass);

  const [studentId, setStudentId] = useState(
    () => students.find((s) => s.className === (effectiveClasses[0] || 'Class 9'))?.id || ''
  );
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

  const handleClassChange = (nextClass: string) => {
    setSelectedClass(nextClass);
    const first = students.find((s) => s.className === nextClass);
    setStudentId(first?.id || '');
  };

  const totalIncome = ledger
    .filter((l) => l.type === 'Income')
    .reduce((sum, l) => sum + l.amount, 0);
  const totalExpense = ledger
    .filter((l) => l.type === 'Expense')
    .reduce((sum, l) => sum + l.amount, 0);

  const handleCollectFee = async (e: React.FormEvent) => {
    e.preventDefault();
    const stu = students.find((s) => s.id === studentId);
    if (!stu) return;
    setSaving(true);
    try {
      const now = serverTimestamp();
      const feeId = `fee_${Date.now()}`;
      const receiptNo = `RCP-${Date.now().toString().slice(-6)}`;
      const netDue = Math.max(0, Number(amountDue) - Number(discount));
      const paid = Number(amountPaid);
      const status: StudentFee['status'] =
        paid >= netDue ? 'Paid' : paid > 0 ? 'Partial' : 'Unpaid';
      const todayStr = new Date().toISOString().slice(0, 10);

      const batch = writeBatch(db);

      batch.set(doc(db, 'student_fees', feeId), {
        studentId: stu.id,
        studentCode: stu.studentCode,
        studentNameBn: stu.nameBn,
        studentNameEn: stu.nameEn,
        className: stu.className,
        subject: subject.trim(),
        feeType,
        monthLabel: monthLabel.trim(),
        amountDue: Number(amountDue),
        discount: Number(discount),
        fine: 0,
        amountPaid: paid,
        status,
        receiptNo,
        paymentMethod,
        paidDate: todayStr,
        ownerUid: stu.ownerUid || '',
        parentUid: stu.parentUid || '',
        collectedBy: user.uid,
        createdAt: now,
        updatedAt: now,
      });

      if (paid > 0) {
        batch.set(doc(db, 'finance_ledger', `inc_${Date.now()}`), {
          type: 'Income',
          category: `Student Fee (${feeType})`,
          description: `${stu.studentCode} — ${monthLabel}`,
          amount: paid,
          accountType: paymentMethod === 'Bank' ? 'Bank' : 'Cash',
          date: todayStr,
          referenceNo: receiptNo,
          recordedBy: user.uid,
          createdAt: now,
        });
      }

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'COLLECT_FEE',
        module: 'student_fees',
        targetId: feeId,
        summary: `Recorded ৳${paid} (${status}) for ${stu.studentCode} · Receipt ${receiptNo}`,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'student_fees');
    } finally {
      setSaving(false);
    }
  };

  const handleAddLedger = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ledgerDescription.trim()) return;
    setSaving(true);
    try {
      const now = serverTimestamp();
      const entryId = `led_${Date.now()}`;
      const batch = writeBatch(db);
      batch.set(doc(db, 'finance_ledger', entryId), {
        type: ledgerType,
        category: ledgerCategory.trim(),
        description: ledgerDescription.trim(),
        amount: Number(ledgerAmount),
        accountType,
        date: new Date().toISOString().slice(0, 10),
        referenceNo: `TXN-${Date.now().toString().slice(-5)}`,
        recordedBy: user.uid,
        createdAt: now,
      });
      await batch.commit();
      setLedgerDescription('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'finance_ledger');
    } finally {
      setSaving(false);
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            {t('finance')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {lang === 'bn'
              ? 'শিক্ষার্থী ফি সংগ্রহ, আংশিক পেমেন্ট, রসিদ ও দৈনিক ক্যাশবুক'
              : 'Student fee collection, receipts, and school income & expense cashbook.'}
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

      {/* Balance Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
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
            tab === 'fees' ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          {t('collectFee')}
        </button>
        <button
          type="button"
          onClick={() => setTab('ledger')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-medium ${
            tab === 'ledger' ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'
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
                {lang === 'bn' ? 'শ্রেণি (Class)' : '1. Class'}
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
                {lang === 'bn' ? 'বিষয় (Subject)' : '2. Subject'}
              </label>
              <select
                required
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
                {lang === 'bn' ? 'শিক্ষার্থী (Student)' : '3. Student'}
              </label>
              <select
                required
                value={studentId}
                onChange={(e) => setStudentId(e.target.value)}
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
              <label className="block mb-1 font-medium">Fee Type</label>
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
              <label className="block mb-1 font-medium">Month / Period</label>
              <input
                required
                value={monthLabel}
                onChange={(e) => setMonthLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Payment Method</label>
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
              <label className="block mb-1 font-medium">Amount Due (৳)</label>
              <input
                type="number"
                min={0}
                value={amountDue}
                onChange={(e) => setAmountDue(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Discount (৳)</label>
              <input
                type="number"
                min={0}
                value={discount}
                onChange={(e) => setDiscount(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
            </div>
            <div>
              <label className="block mb-1 font-medium">Amount Paid (৳)</label>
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
                {t('collectFee')}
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
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {fees.map((f) => (
                  <tr key={f.id}>
                    <td className="py-3 px-4 font-mono">{f.receiptNo || '-'}</td>
                    <td className="py-3 px-4">
                      <p className="font-semibold">{lang === 'bn' ? f.studentNameBn : f.studentNameEn}</p>
                      <p className="font-mono text-slate-500">{f.studentCode}</p>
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
                  </tr>
                ))}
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
                        l.type === 'Income' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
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
  );
};
