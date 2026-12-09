import React from 'react';
import {
  Users,
  BookOpen,
  QrCode,
  ClipboardCheck,
  Wallet,
  Bell,
  RefreshCw,
  Database,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { useT } from '../../i18n/translations';
import { formatRoleLabel, hasPermission } from '../../lib/permissions';
import type { PendingOperation } from '../../lib/offlineSync';
import type {
  AttendanceEvent,
  DailyEvaluation,
  Language,
  Notice,
  NotificationQueueItem,
  PermissionKey,
  ScannerDevice,
  StudentFee,
  StudentPrivateRecord,
  TeacherPrivateRecord,
  UserAccount,
} from '../../types/school';

interface DashboardViewProps {
  lang: Language;
  user: UserAccount;
  permissions?: Set<PermissionKey>;
  students: StudentPrivateRecord[];
  teachers: TeacherPrivateRecord[];
  attendance: AttendanceEvent[];
  evaluations: DailyEvaluation[];
  fees: StudentFee[];
  notices: Notice[];
  scanners: ScannerDevice[];
  notifications: NotificationQueueItem[];
  pendingOps: PendingOperation[];
  isOffline: boolean;
  isCredentialSession?: boolean;
  syncing: boolean;
  seeding: boolean;
  onSyncNow: () => void;
  onSeedDemo: () => void;
  onNavigate: (tab: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  lang,
  user,
  permissions,
  students,
  teachers,
  attendance,
  evaluations,
  fees,
  notices,
  scanners,
  notifications,
  pendingOps,
  isOffline,
  isCredentialSession = false,
  syncing,
  seeding,
  onSyncNow,
  onSeedDemo,
  onNavigate,
}) => {
  const t = useT(lang);
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayEntries = attendance.filter(
    (a) => a.date === todayStr && (a.eventType === 'Entry' || a.eventType === 'Manual_Present')
  ).length;
  const todayEvals = evaluations.filter((e) => e.date === todayStr).length;
  const totalCollected = fees.reduce((sum, f) => sum + (f.amountPaid || 0), 0);
  const pendingNotifs = notifications.filter((n) => n.status === 'Pending' || n.status === 'Failed').length;

  const isAdmin = !isCredentialSession && (user.role === 'super_admin' || user.role === 'school_admin');
  const canStudents = hasPermission(permissions, 'view_students') || hasPermission(permissions, 'manage_students');
  const canTeachers = hasPermission(permissions, 'view_teachers') || hasPermission(permissions, 'manage_teachers');
  const canScanner =
    hasPermission(permissions, 'qr_scan') ||
    hasPermission(permissions, 'view_attendance_log') ||
    hasPermission(permissions, 'manage_scanner_devices');
  const canEval = hasPermission(permissions, 'daily_evaluation');
  const canFinance =
    hasPermission(permissions, 'view_fees') ||
    hasPermission(permissions, 'collect_fees') ||
    hasPermission(permissions, 'manage_cashbook');
  const canSettings =
    hasPermission(permissions, 'manage_settings') || hasPermission(permissions, 'manage_permissions');

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            {t('dashboard')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {lang === 'bn'
              ? `স্বাগতম, ${user.displayName} (${formatRoleLabel(user.role, lang)})`
              : `Welcome, ${user.displayName} (${formatRoleLabel(user.role, lang)})`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {isAdmin && students.length === 0 && (
            <button
              type="button"
              disabled={seeding || isOffline}
              onClick={onSeedDemo}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-emerald-700 text-emerald-900 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/50 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Database className="w-4 h-4" />
              {seeding
                ? lang === 'bn'
                  ? 'লোড হচ্ছে...'
                  : 'Loading Demo Data...'
                : t('seedDemoBtn')}
            </button>
          )}

          {!isCredentialSession && (
            <button
              type="button"
              disabled={isOffline || syncing || pendingOps.length === 0}
              onClick={onSyncNow}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-900 text-white text-xs font-medium hover:bg-emerald-800 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {pendingOps.length > 0
                ? `${t('syncNow')} (${pendingOps.length})`
                : t('syncedAll')}
            </button>
          )}
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        {canStudents && (
          <button
            type="button"
            onClick={() => onNavigate('students')}
            className="text-left p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-700/50 transition-colors flex items-center justify-between"
          >
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('totalStudents')}</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-950 dark:text-white">
                {students.length}
              </p>
            </div>
            <Users className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
          </button>
        )}

        {canTeachers && (
          <button
            type="button"
            onClick={() => onNavigate('teachers')}
            className="text-left p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-700/50 transition-colors flex items-center justify-between"
          >
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('totalTeachers')}</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-950 dark:text-white">
                {teachers.length}
              </p>
            </div>
            <BookOpen className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
          </button>
        )}

        {(canScanner || hasPermission(permissions, 'confirm_attendance')) && (
          <button
            type="button"
            onClick={() => canScanner ? onNavigate('qrScanner') : onNavigate('myPortal')}
            className="text-left p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-700/50 transition-colors flex items-center justify-between"
          >
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('todayAttendance')}</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-950 dark:text-white">
                {todayEntries}
              </p>
            </div>
            <QrCode className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
          </button>
        )}

        {canEval && (
          <button
            type="button"
            onClick={() => onNavigate('dailyEval')}
            className="text-left p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-700/50 transition-colors flex items-center justify-between"
          >
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('todayEvaluations')}</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-950 dark:text-white">
                {todayEvals}
              </p>
            </div>
            <ClipboardCheck className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
          </button>
        )}

        {canFinance && (
          <button
            type="button"
            onClick={() => onNavigate('finance')}
            className="text-left p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-700/50 transition-colors flex items-center justify-between"
          >
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('monthlyCollection')}</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-950 dark:text-white">
                ৳{totalCollected.toLocaleString()}
              </p>
            </div>
            <Wallet className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
          </button>
        )}

        {canSettings && (
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="text-left p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-700/50 transition-colors flex items-center justify-between"
          >
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t('pendingQueue')}</p>
              <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-950 dark:text-white">
                {pendingNotifs}
              </p>
            </div>
            <Bell className="w-5 h-5 text-amber-600" />
          </button>
        )}
      </div>

      {/* Scanner Devices & Offline Sync Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-950 dark:text-white">
              {lang === 'bn' ? 'নিবন্ধিত QR স্ক্যানার ডিভাইস' : 'Registered QR Scanner Devices'}
            </h2>
            {canScanner && (
              <button
                type="button"
                onClick={() => onNavigate('qrScanner')}
                className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline"
              >
                {lang === 'bn' ? 'স্ক্যানার খুলুন' : 'Open Scanner'}
              </button>
            )}
          </div>

          {scanners.length === 0 ? (
            <p className="text-sm text-slate-500">
              {lang === 'bn' ? 'এখনও কোনো স্ক্যানার নিবন্ধিত হয়নি।' : 'No scanner devices registered yet.'}
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {scanners.map((dev) => (
                <div key={dev.id} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-white">{dev.name}</p>
                    <p className="text-xs text-slate-500 font-mono">
                      {dev.deviceCode} · {dev.location}
                    </p>
                  </div>
                  <div className="text-right text-xs">
                    <p className="font-semibold text-emerald-800 dark:text-emerald-400">{dev.mode}</p>
                    <p className="text-slate-500">
                      {dev.active ? (dev.online ? 'Online' : 'Offline') : 'Inactive'}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-950 dark:text-white">
              {lang === 'bn' ? 'সর্বশেষ নোটিশ ও সিঙ্ক অবস্থা' : 'Recent Notices & Sync Queue'}
            </h2>
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
              {pendingOps.length === 0 ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                  <span>{t('syncedAll')}</span>
                </>
              ) : (
                <>
                  <Clock className="w-3.5 h-3.5 text-amber-600" />
                  <span>
                    {pendingOps.length} {t('syncPending')}
                  </span>
                </>
              )}
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {notices.slice(0, 4).map((notice) => (
              <div key={notice.id} className="py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                    {lang === 'bn' ? notice.titleBn : notice.titleEn}
                  </p>
                  <p className="text-xs text-slate-500">
                    {notice.category} · {notice.audience} · {notice.publishDate}
                  </p>
                </div>
              </div>
            ))}
            {notices.length === 0 && (
              <p className="text-sm text-slate-500 py-3">
                {lang === 'bn' ? 'কোনো নোটিশ পাওয়া যায়নি।' : 'No notices published yet.'}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
