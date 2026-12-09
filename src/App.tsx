import { useCallback, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  activeFirebaseConfig,
  auth,
  db,
  handleFirestoreError,
  OperationType,
  refreshFirebaseSession,
  sendFirebaseEmailVerification,
  signInFirebaseEmail,
} from './lib/firebase';
import {
  DEFAULT_DEMO_BANNERS,
  DEFAULT_DEMO_NOTICES,
  DEFAULT_DEMO_STUDENTS_PUBLIC,
  DEFAULT_DEMO_TEACHERS_PUBLIC,
  DEFAULT_SCHOOL_SETTINGS,
  seedSampleSchoolData,
} from './lib/defaultSchoolData';
import {
  cacheCoreSchoolData,
  clearSyncedOperations,
  getCachedSnapshot,
  listPendingOperations,
  updateOperationStatus,
  type PendingOperation,
} from './lib/offlineSync';
import { useT } from './i18n/translations';
import {
  getDefaultLandingTab,
  hasPermission,
  resolveUserPermissions,
} from './lib/permissions';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PublicPortal } from './components/PublicPortal';
import { WorkspaceShell, type WorkspaceTab } from './components/WorkspaceShell';
import { DashboardView } from './components/views/DashboardView';
import { StudentsView } from './components/views/StudentsView';
import { TeachersView } from './components/views/TeachersView';
import { DailyEvaluationView } from './components/views/DailyEvaluationView';
import { QrScannerView } from './components/views/QrScannerView';
import { ExamsResultsView } from './components/views/ExamsResultsView';
import { FinanceView } from './components/views/FinanceView';
import { NoticesBannersView } from './components/views/NoticesBannersView';
import { SettingsAndLogsView } from './components/views/SettingsAndLogsView';
import { PersonalPortalView } from './components/views/PersonalPortalView';
import { LibraryView } from './components/views/LibraryView';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  type AttendanceEvent,
  type AuditLog,
  type DailyEvaluation,
  type ExamMark,
  type FinanceLedgerEntry,
  type HomeBanner,
  type Language,
  type LibraryBook,
  type Notice,
  type NotificationQueueItem,
  type PermissionKey,
  type QrToken,
  type ScannerDevice,
  type SchoolMessage,
  type SchoolSettings,
  type StudentFee,
  type StudentPrivateRecord,
  type StudentPublicProfile,
  type TeacherPrivateRecord,
  type TeacherPublicProfile,
  type UserAccount,
} from './types/school';

function SchoolAppContent() {
  const [lang, setLang] = useState<Language>('bn');
  const [darkMode, setDarkMode] = useState(false);
  const [mode, setMode] = useState<'public' | 'workspace'>('public');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('dashboard');
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [authBannerMsg, setAuthBannerMsg] = useState<string | null>(null);
  const [firestoreRulesBanner, setFirestoreRulesBanner] = useState<{
    paths: string[];
    statusMsg?: string;
  } | null>(null);
  const [rulesActionBusy, setRulesActionBusy] = useState(false);

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [portalSession, setPortalSession] = useState<{
    token: string;
    user: UserAccount;
  } | null>(null);
  const [resolvedPortalPermissions, setResolvedPortalPermissions] = useState<PermissionKey[] | null>(
    null
  );

  const [settings, setSettings] = useState<SchoolSettings>(DEFAULT_SCHOOL_SETTINGS);
  const [banners, setBanners] = useState<HomeBanner[]>(DEFAULT_DEMO_BANNERS);
  const [notices, setNotices] = useState<Notice[]>(DEFAULT_DEMO_NOTICES);
  const [studentsPublic, setStudentsPublic] = useState<StudentPublicProfile[]>(
    DEFAULT_DEMO_STUDENTS_PUBLIC
  );
  const [teachersPublic, setTeachersPublic] = useState<TeacherPublicProfile[]>(
    DEFAULT_DEMO_TEACHERS_PUBLIC
  );

  // Authenticated collections
  const [students, setStudents] = useState<StudentPrivateRecord[]>([]);
  const [teachers, setTeachers] = useState<TeacherPrivateRecord[]>([]);
  const [peerTeachers, setPeerTeachers] = useState<TeacherPrivateRecord[]>([]);
  const [qrTokens, setQrTokens] = useState<QrToken[]>([]);
  const [scanners, setScanners] = useState<ScannerDevice[]>([]);
  const [attendance, setAttendance] = useState<AttendanceEvent[]>([]);
  const [evaluations, setEvaluations] = useState<DailyEvaluation[]>([]);
  const [examMarks, setExamMarks] = useState<ExamMark[]>([]);
  const [fees, setFees] = useState<StudentFee[]>([]);
  const [ledger, setLedger] = useState<FinanceLedgerEntry[]>([]);
  const [notifications, setNotifications] = useState<NotificationQueueItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [usersList, setUsersList] = useState<UserAccount[]>([]);
  const [messages, setMessages] = useState<SchoolMessage[]>([]);
  const [libraryBooks, setLibraryBooks] = useState<LibraryBook[]>([]);
  const [publicLibraryBooks, setPublicLibraryBooks] = useState<LibraryBook[]>([]);

  const [evalContext, setEvalContext] = useState<{
    subject?: string;
    className?: string;
    section?: string;
    date?: string;
    fromProfile?: boolean;
  }>({});

  const [pendingOps, setPendingOps] = useState<PendingOperation[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [serverCapabilities, setServerCapabilities] = useState({
    cloudinarySignedReady: false,
    whatsappReady: false,
  });

  const t = useT(lang);
  const activeUser = portalSession?.user || userAccount;
  const isCredentialSession = Boolean(portalSession);
  const userPerms: Set<PermissionKey> = activeUser
    ? isCredentialSession && resolvedPortalPermissions
      ? new Set<PermissionKey>(resolvedPortalPermissions)
      : resolveUserPermissions(activeUser, settings)
    : new Set<PermissionKey>();

  const historyReadyRef = useRef(false);
  const skipHistoryPushRef = useRef(false);
  const hasUserRef = useRef(false);
  hasUserRef.current = Boolean(activeUser);

  useEffect(() => {
    if (mode !== 'workspace' || !activeUser) return;
    const isTabAllowed = (tab: WorkspaceTab): boolean => {
      switch (tab) {
        case 'dashboard':
          return hasPermission(userPerms, 'view_dashboard');
        case 'students':
          return hasPermission(userPerms, 'view_students') || hasPermission(userPerms, 'manage_students');
        case 'teachers':
          return hasPermission(userPerms, 'view_teachers') || hasPermission(userPerms, 'manage_teachers');
        case 'dailyEval':
          return hasPermission(userPerms, 'daily_evaluation');
        case 'qrScanner':
          return (
            hasPermission(userPerms, 'qr_scan') ||
            hasPermission(userPerms, 'view_attendance_log') ||
            hasPermission(userPerms, 'manage_scanner_devices')
          );
        case 'exams':
          return (
            hasPermission(userPerms, 'view_exams') ||
            hasPermission(userPerms, 'enter_marks') ||
            hasPermission(userPerms, 'publish_marks')
          );
        case 'finance':
          return (
            hasPermission(userPerms, 'view_fees') ||
            hasPermission(userPerms, 'collect_fees') ||
            hasPermission(userPerms, 'manage_cashbook')
          );
        case 'bannersNotices':
          return !isCredentialSession && hasPermission(userPerms, 'manage_notices');
        case 'settings':
          return (
            hasPermission(userPerms, 'manage_settings') ||
            hasPermission(userPerms, 'manage_permissions')
          );
        case 'library':
          return hasPermission(userPerms, 'view_library') || hasPermission(userPerms, 'manage_library');
        case 'myPortal':
          return hasPermission(userPerms, 'view_my_portal');
        default:
          return false;
      }
    };
    if (!isTabAllowed(activeTab)) {
      const next = getDefaultLandingTab(userPerms, activeUser.role);
      if (next !== activeTab) {
        setActiveTab(next);
      }
    }
  }, [mode, activeUser, userPerms, isCredentialSession, activeTab]);

  useEffect(() => {
    document.title = 'School Management System';
  }, []);

  // Mobile & browser Back button navigation support
  useEffect(() => {
    const initialState = window.history.state as {
      portalView?: 'public' | 'workspace';
      activeTab?: WorkspaceTab;
    } | null;
    if (!initialState || !initialState.portalView) {
      window.history.replaceState(
        { portalView: 'public', activeTab: 'dashboard' },
        '',
        window.location.href
      );
    }
    historyReadyRef.current = true;

    const handlePopState = (event: PopStateEvent) => {
      const st = event.state as {
        portalView?: 'public' | 'workspace';
        activeTab?: WorkspaceTab;
      } | null;
      skipHistoryPushRef.current = true;
      if (st?.portalView === 'workspace' && hasUserRef.current) {
        setMode('workspace');
        if (st.activeTab) {
          setActiveTab(st.activeTab);
        }
      } else {
        setMode('public');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (!historyReadyRef.current) return;
    if (skipHistoryPushRef.current) {
      skipHistoryPushRef.current = false;
      return;
    }
    const effectiveMode: 'public' | 'workspace' =
      mode === 'workspace' && activeUser ? 'workspace' : 'public';
    const current = window.history.state as {
      portalView?: 'public' | 'workspace';
      activeTab?: WorkspaceTab;
    } | null;
    if (
      current?.portalView === effectiveMode &&
      (effectiveMode === 'public' || current?.activeTab === activeTab)
    ) {
      return;
    }
    window.history.pushState(
      { portalView: effectiveMode, activeTab },
      '',
      window.location.pathname + window.location.search
    );
  }, [mode, activeTab, activeUser]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Network online/offline listeners + IndexedDB initial hydration
  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    void (async () => {
      const [cSettings, cBanners, cNotices, cStuPub, cTchPub, cPending] = await Promise.all([
        getCachedSnapshot<SchoolSettings>('settings'),
        getCachedSnapshot<HomeBanner[]>('banners'),
        getCachedSnapshot<Notice[]>('notices'),
        getCachedSnapshot<StudentPublicProfile[]>('studentsPublic'),
        getCachedSnapshot<TeacherPublicProfile[]>('teachersPublic'),
        listPendingOperations(),
      ]);
      if (cSettings) setSettings(cSettings);
      if (cBanners && cBanners.length > 0) setBanners(cBanners);
      if (cNotices && cNotices.length > 0) setNotices(cNotices);
      if (cStuPub && cStuPub.length > 0) setStudentsPublic(cStuPub);
      if (cTchPub && cTchPub.length > 0) setTeachersPublic(cTchPub);
      setPendingOps(cPending);
    })();

    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) {
          setServerCapabilities({
            cloudinarySignedReady: Boolean(data.cloudinarySignedReady),
            whatsappReady: Boolean(data.whatsappReady),
          });
        }
      })
      .catch(() => {
        // offline
      });

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const refreshPending = useCallback(async () => {
    const ops = await listPendingOperations();
    setPendingOps(ops.filter((o) => o.status !== 'Synced'));
  }, []);

  const handleSyncNow = useCallback(async () => {
    if (!navigator.onLine || !firebaseUser) return;
    const ops = await listPendingOperations();
    const toSync = ops.filter((o) => o.status === 'Pending' || o.status === 'Failed');
    if (toSync.length === 0) return;

    setSyncing(true);
    try {
      for (const op of toSync) {
        await updateOperationStatus(op.operationId, 'Syncing');
        try {
          const batch = writeBatch(db);
          const now = serverTimestamp();
          if (op.type === 'attendance') {
            batch.set(doc(db, 'attendance_events', op.docId), {
              ...op.payload,
              createdAt: now,
            });
          } else {
            batch.set(doc(db, 'daily_evaluations', op.docId), {
              ...op.payload,
              createdAt: now,
              updatedAt: now,
            });
          }
          await batch.commit();
          await updateOperationStatus(op.operationId, 'Synced');
        } catch (err) {
          await updateOperationStatus(
            op.operationId,
            'Failed',
            err instanceof Error ? err.message : 'Sync failed'
          );
        }
      }
      await clearSyncedOperations();
      await refreshPending();
    } finally {
      setSyncing(false);
    }
  }, [firebaseUser, refreshPending]);

  useEffect(() => {
    if (!isOffline && firebaseUser) {
      void handleSyncNow();
    }
  }, [isOffline, firebaseUser, handleSyncNow]);

  // Auth listener & User RBAC profile bootstrap + super_admin repair
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (!fbUser) {
        setUserAccount(null);
        setAuthReady(true);
        setMode((prev) => (portalSession ? prev : 'public'));
        return;
      }

      try {
        const userRef = doc(db, 'users', fbUser.uid);
        const snap = await getDoc(userRef);
        const isBootstrapAdmin =
          Boolean(fbUser.emailVerified) && fbUser.email === BOOTSTRAP_ADMIN_EMAIL;

        if (snap.exists()) {
          const account = snap.data() as UserAccount;
          if (isBootstrapAdmin && account.role !== 'super_admin') {
            await updateDoc(userRef, {
              role: 'super_admin',
              updatedAt: serverTimestamp(),
            });
            account.role = 'super_admin';
          }
          if (isBootstrapAdmin) {
            const adminRef = doc(db, 'admins', fbUser.uid);
            const adminSnap = await getDoc(adminRef).catch(() => null);
            if (!adminSnap || !adminSnap.exists()) {
              await setDoc(adminRef, {
                uid: fbUser.uid,
                email: fbUser.email || BOOTSTRAP_ADMIN_EMAIL,
                createdAt: serverTimestamp(),
              });
            }
          }
          setUserAccount(account);
          setPortalSession(null);
          setResolvedPortalPermissions(null);
          const computedPerms = resolveUserPermissions(account, settings);
          setActiveTab(getDefaultLandingTab(computedPerms, account.role));
        } else {
          const initialRole = isBootstrapAdmin ? 'super_admin' : 'student';
          const newAccount: UserAccount = {
            uid: fbUser.uid,
            displayName: fbUser.displayName || fbUser.email || 'School User',
            email: fbUser.email || '',
            role: initialRole,
            photoUrl: fbUser.photoURL || '',
          };
          await setDoc(userRef, {
            ...newAccount,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (isBootstrapAdmin) {
            await setDoc(doc(db, 'admins', fbUser.uid), {
              uid: fbUser.uid,
              email: newAccount.email,
              createdAt: serverTimestamp(),
            });
          }
          setUserAccount(newAccount);
          setPortalSession(null);
          setResolvedPortalPermissions(null);
          const computedPerms = resolveUserPermissions(newAccount, settings);
          setActiveTab(getDefaultLandingTab(computedPerms, initialRole));
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
      } finally {
        setAuthReady(true);
      }
    });
    return unsub;
  }, []);

  // Public collections listeners (zero PII)
  useEffect(() => {
    const unsubSettings = onSnapshot(
      doc(db, 'school_settings', 'main'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as SchoolSettings;
          setSettings(data);
          void cacheCoreSchoolData({ settings: data });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'school_settings/main')
    );

    const unsubBanners = onSnapshot(
      query(collection(db, 'home_banners'), limit(20)),
      (snap) => {
        if (!snap.empty) {
          const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as HomeBanner);
          setBanners(list);
          void cacheCoreSchoolData({ banners: list });
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'home_banners')
    );

    const unsubStuPub = onSnapshot(
      query(collection(db, 'student_public_profiles'), limit(50)),
      (snap) => {
        if (!snap.empty) {
          const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as StudentPublicProfile);
          setStudentsPublic(list);
          void cacheCoreSchoolData({ studentsPublic: list });
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'student_public_profiles')
    );

    const unsubTchPub = onSnapshot(
      query(collection(db, 'teacher_public_profiles'), limit(50)),
      (snap) => {
        if (!snap.empty) {
          const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as TeacherPublicProfile);
          setTeachersPublic(list);
          void cacheCoreSchoolData({ teachersPublic: list });
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'teacher_public_profiles')
    );

    const unsubPubLib = onSnapshot(
      query(
        collection(db, 'library_books'),
        where('published', '==', true),
        where('visibility', '==', 'Public'),
        limit(40)
      ),
      (snap) => {
        setPublicLibraryBooks(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LibraryBook));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'library_books')
    );

    return () => {
      unsubSettings();
      unsubBanners();
      unsubStuPub();
      unsubTchPub();
      unsubPubLib();
    };
  }, []);

  // Notices listener (respects audience rules)
  useEffect(() => {
    if (portalSession) return;
    const role = userAccount?.role;
    const isStaff =
      role &&
      ['super_admin', 'school_admin', 'head_teacher', 'teacher', 'accountant', 'receptionist'].includes(
        role
      );
    const noticesQ = isStaff
      ? query(collection(db, 'notices'), limit(50))
      : userAccount
        ? query(
            collection(db, 'notices'),
            where('audience', 'in', ['All', 'Students', 'Guardians']),
            limit(50)
          )
        : query(collection(db, 'notices'), where('audience', '==', 'All'), limit(30));

    const unsub = onSnapshot(
      noticesQ,
      (snap) => {
        if (!snap.empty) {
          const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Notice);
          setNotices(list);
          void cacheCoreSchoolData({ notices: list });
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notices')
    );
    return unsub;
  }, [userAccount, portalSession]);

  // Role-gated authenticated listeners
  useEffect(() => {
    if (!authReady || !firebaseUser || !userAccount || portalSession) return;
    if (firebaseUser.emailVerified) {
      setFirestoreRulesBanner(null);
    }

    const reportListenerError = (err: unknown, op: OperationType, path: string) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        !firebaseUser.emailVerified &&
        (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient'))
      ) {
        setFirestoreRulesBanner((prev) => ({
          paths: prev ? (prev.paths.includes(path) ? prev.paths : [...prev.paths, path]) : [path],
          statusMsg: prev?.statusMsg,
        }));
      }
      handleFirestoreError(err, op, path);
    };

    const uid = firebaseUser.uid;
    const role = userAccount.role;
    const isAdmin = role === 'super_admin' || role === 'school_admin';
    const isHead = isAdmin || role === 'head_teacher';
    const isTeacher = isHead || role === 'teacher';
    const isAccountant = isHead || role === 'accountant';
    const isReceptionist = role === 'receptionist';
    const isStaff = isTeacher || isAccountant || isReceptionist;
    const isScanner = role === 'scanner_device';
    const isParent = role === 'parent';
    const ownershipField = isParent ? 'parentUid' : 'ownerUid';

    const unsubs: (() => void)[] = [];

    // Scanner-device Firebase user only listens to scanner/QR/attendance
    if (isScanner) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'qr_tokens'), limit(80)),
          (s) => setQrTokens(s.docs.map((d) => ({ id: d.id, ...d.data() }) as QrToken)),
          (e) => reportListenerError(e, OperationType.LIST, 'qr_tokens')
        ),
        onSnapshot(
          query(collection(db, 'scanner_devices'), limit(20)),
          (s) => setScanners(s.docs.map((d) => ({ id: d.id, ...d.data() }) as ScannerDevice)),
          (e) => reportListenerError(e, OperationType.LIST, 'scanner_devices')
        ),
        onSnapshot(
          query(collection(db, 'attendance_events'), limit(100)),
          (s) => setAttendance(s.docs.map((d) => ({ id: d.id, ...d.data() }) as AttendanceEvent)),
          (e) => reportListenerError(e, OperationType.LIST, 'attendance_events')
        )
      );
      return () => {
        unsubs.forEach((fn) => fn());
      };
    }

    // Students
    const stuQ = isStaff
      ? query(collection(db, 'students'), limit(250))
      : query(collection(db, 'students'), where(ownershipField, '==', uid), limit(10));
    unsubs.push(
      onSnapshot(
        stuQ,
        (s) => setStudents(s.docs.map((d) => ({ id: d.id, ...d.data() }) as StudentPrivateRecord)),
        (e) => reportListenerError(e, OperationType.LIST, 'students')
      )
    );

    // Attendance
    const attQ = isStaff
      ? query(collection(db, 'attendance_events'), limit(250))
      : query(collection(db, 'attendance_events'), where(ownershipField, '==', uid), limit(30));
    unsubs.push(
      onSnapshot(
        attQ,
        (s) => setAttendance(s.docs.map((d) => ({ id: d.id, ...d.data() }) as AttendanceEvent)),
        (e) => reportListenerError(e, OperationType.LIST, 'attendance_events')
      )
    );

    // Daily Evaluations
    const evalQ = isStaff
      ? query(collection(db, 'daily_evaluations'), limit(250))
      : query(collection(db, 'daily_evaluations'), where(ownershipField, '==', uid), limit(30));
    unsubs.push(
      onSnapshot(
        evalQ,
        (s) => setEvaluations(s.docs.map((d) => ({ id: d.id, ...d.data() }) as DailyEvaluation)),
        (e) => reportListenerError(e, OperationType.LIST, 'daily_evaluations')
      )
    );

    // Exam Marks
    const marksQ = isTeacher
      ? query(collection(db, 'exam_marks'), limit(80))
      : query(
          collection(db, 'exam_marks'),
          where('published', '==', true),
          where(ownershipField, '==', uid),
          limit(30)
        );
    unsubs.push(
      onSnapshot(
        marksQ,
        (s) => setExamMarks(s.docs.map((d) => ({ id: d.id, ...d.data() }) as ExamMark)),
        (e) => reportListenerError(e, OperationType.LIST, 'exam_marks')
      )
    );

    // Fees
    if (isAccountant || isReceptionist || !isStaff) {
      const feesQ =
        isAccountant || isReceptionist
          ? query(collection(db, 'student_fees'), limit(80))
          : query(collection(db, 'student_fees'), where(ownershipField, '==', uid), limit(30));
      unsubs.push(
        onSnapshot(
          feesQ,
          (s) => setFees(s.docs.map((d) => ({ id: d.id, ...d.data() }) as StudentFee)),
          (e) => reportListenerError(e, OperationType.LIST, 'student_fees')
        )
      );
    }

    // QR tokens (Staff see all; linked student/teacher owner sees own)
    if (isStaff) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'qr_tokens'), limit(80)),
          (s) => {
            const list = s.docs.map((d) => ({ id: d.id, ...d.data() }) as QrToken);
            setQrTokens(list);
            void cacheCoreSchoolData({ qrTokens: list });
          },
          (e) => reportListenerError(e, OperationType.LIST, 'qr_tokens')
        ),
        onSnapshot(
          query(collection(db, 'scanner_devices'), limit(20)),
          (s) => setScanners(s.docs.map((d) => ({ id: d.id, ...d.data() }) as ScannerDevice)),
          (e) => reportListenerError(e, OperationType.LIST, 'scanner_devices')
        ),
        onSnapshot(
          query(collection(db, 'notification_queue'), limit(80)),
          (s) =>
            setNotifications(
              s.docs.map((d) => ({ id: d.id, ...d.data() }) as NotificationQueueItem)
            ),
          (e) => reportListenerError(e, OperationType.LIST, 'notification_queue')
        )
      );
    } else if (!isParent) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'qr_tokens'), where('ownerUid', '==', uid), limit(10)),
          (s) => setQrTokens(s.docs.map((d) => ({ id: d.id, ...d.data() }) as QrToken)),
          (e) => reportListenerError(e, OperationType.LIST, 'qr_tokens')
        )
      );
    }

    // Teachers (Head/Admin see all; other staff see own linked teacher record)
    if (isHead) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'teachers'), limit(80)),
          (s) =>
            setTeachers(s.docs.map((d) => ({ id: d.id, ...d.data() }) as TeacherPrivateRecord)),
          (e) => reportListenerError(e, OperationType.LIST, 'teachers')
        ),
        onSnapshot(
          query(collection(db, 'audit_logs'), limit(100)),
          (s) => setAuditLogs(s.docs.map((d) => ({ id: d.id, ...d.data() }) as AuditLog)),
          (e) => reportListenerError(e, OperationType.LIST, 'audit_logs')
        )
      );
    } else if (isStaff) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'teachers'), where('ownerUid', '==', uid), limit(5)),
          (s) =>
            setTeachers(s.docs.map((d) => ({ id: d.id, ...d.data() }) as TeacherPrivateRecord)),
          (e) => reportListenerError(e, OperationType.LIST, 'teachers')
        )
      );
    }

    // Messages listener
    if (isHead) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'messages'), orderBy('createdAt', 'desc'), limit(150)),
          (s) => setMessages(s.docs.map((d) => ({ id: d.id, ...d.data() }) as SchoolMessage)),
          (e) => reportListenerError(e, OperationType.LIST, 'messages')
        )
      );
    } else {
      const msgMap = new Map<string, Map<string, SchoolMessage>>();
      const mergeMsgs = (bucket: string, snapDocs: SchoolMessage[]) => {
        const b = new Map<string, SchoolMessage>();
        snapDocs.forEach((m) => b.set(m.id, m));
        msgMap.set(bucket, b);
        const combined = new Map<string, SchoolMessage>();
        msgMap.forEach((m) => m.forEach((v, k) => combined.set(k, v)));
        setMessages(Array.from(combined.values()));
      };
      unsubs.push(
        onSnapshot(
          query(collection(db, 'messages'), where('recipientUid', '==', uid), limit(30)),
          (s) => mergeMsgs('rec', s.docs.map((d) => ({ id: d.id, ...d.data() }) as SchoolMessage)),
          (e) => reportListenerError(e, OperationType.LIST, 'messages')
        ),
        onSnapshot(
          query(collection(db, 'messages'), where('senderUid', '==', uid), limit(30)),
          (s) => mergeMsgs('snd', s.docs.map((d) => ({ id: d.id, ...d.data() }) as SchoolMessage)),
          (e) => reportListenerError(e, OperationType.LIST, 'messages')
        )
      );
      if (isStaff) {
        unsubs.push(
          onSnapshot(
            query(collection(db, 'messages'), where('recipientType', '==', 'all_staff'), limit(30)),
            (s) => mergeMsgs('all', s.docs.map((d) => ({ id: d.id, ...d.data() }) as SchoolMessage)),
            (e) => reportListenerError(e, OperationType.LIST, 'messages')
          )
        );
      } else if (userAccount.linkedStudentId) {
        unsubs.push(
          onSnapshot(
            query(
              collection(db, 'messages'),
              where('recipientId', '==', userAccount.linkedStudentId),
              limit(30)
            ),
            (s) => mergeMsgs('stu', s.docs.map((d) => ({ id: d.id, ...d.data() }) as SchoolMessage)),
            (e) => reportListenerError(e, OperationType.LIST, 'messages')
          )
        );
      }
    }

    if (isAccountant) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'finance_ledger'), limit(80)),
          (s) =>
            setLedger(s.docs.map((d) => ({ id: d.id, ...d.data() }) as FinanceLedgerEntry)),
          (e) => reportListenerError(e, OperationType.LIST, 'finance_ledger')
        )
      );
    }

    if (isHead) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'users'), limit(120)),
          (s) => setUsersList(s.docs.map((d) => d.data() as UserAccount)),
          (e) => reportListenerError(e, OperationType.LIST, 'users')
        )
      );
    }

    // Library Books
    const libQ = isStaff
      ? query(collection(db, 'library_books'), limit(80))
      : query(
          collection(db, 'library_books'),
          where('published', '==', true),
          where('visibility', 'in', ['Public', 'All', 'Students', 'Specific_Class']),
          limit(60)
        );
    unsubs.push(
      onSnapshot(
        libQ,
        (s) => setLibraryBooks(s.docs.map((d) => ({ id: d.id, ...d.data() }) as LibraryBook)),
        (e) => reportListenerError(e, OperationType.LIST, 'library_books')
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, firebaseUser, userAccount, portalSession]);

  // Staff/Admin: Sync school snapshot to server for ID+Password portal logins & flush pending credential writes
  useEffect(() => {
    if (!firebaseUser || !userAccount || portalSession || isOffline) return;
    const role = userAccount.role;
    const isAdmin = role === 'super_admin' || role === 'school_admin';
    const isHead = isAdmin || role === 'head_teacher';
    const isTeacher = isHead || role === 'teacher';
    const isAccountant = isHead || role === 'accountant';
    const isStaff = isTeacher || isAccountant || role === 'receptionist';
    if (!isStaff) return;

    const timer = window.setTimeout(async () => {
      try {
        const idToken = await firebaseUser.getIdToken().catch(() => null);
        if (!idToken) return;
        await fetch('/api/admin/portal-sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            settings,
            notices,
            students,
            teachers: isHead ? teachers : undefined,
            qrTokens,
            scanners,
            attendance,
            evaluations,
            examMarks: isTeacher ? examMarks : undefined,
            fees: isAccountant || role === 'receptionist' ? fees : undefined,
            ledger: isAccountant ? ledger : undefined,
            messages,
            libraryBooks,
          }),
        });
      } catch {
        // ignore network hiccup
      }
    }, 1500);

    return () => window.clearTimeout(timer);
  }, [
    firebaseUser,
    userAccount,
    portalSession,
    isOffline,
    settings,
    notices,
    students,
    teachers,
    qrTokens,
    scanners,
    attendance,
    evaluations,
    examMarks,
    fees,
    ledger,
    messages,
    libraryBooks,
  ]);

  const flushPortalPending = useCallback(async () => {
    if (!firebaseUser || !userAccount || portalSession || isOffline) return;
    const isStaff = [
      'super_admin',
      'school_admin',
      'head_teacher',
      'teacher',
      'accountant',
      'receptionist',
    ].includes(userAccount.role);
    if (!isStaff) return;

    try {
      const idToken = await firebaseUser.getIdToken().catch(() => null);
      if (!idToken) return;
      const resp = await fetch('/api/admin/portal-pending', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        items?: {
          id: string;
          kind:
            | 'evaluation'
            | 'message'
            | 'attendance'
            | 'exam_mark'
            | 'student'
            | 'student_public'
            | 'teacher'
            | 'teacher_public'
            | 'qr_token'
            | 'fee'
            | 'ledger'
            | 'scanner_device'
            | 'notification';
          docId: string;
          payload: Record<string, unknown>;
        }[];
      };
      const items = data.items || [];
      if (items.length === 0) return;

      const ackIds: string[] = [];
      for (const item of items) {
        try {
          const batch = writeBatch(db);
          const now = serverTimestamp();
          if (item.kind === 'evaluation') {
            const evalRef = doc(db, 'daily_evaluations', item.docId);
            const existingSnap = await getDoc(evalRef).catch(() => null);
            if (existingSnap && existingSnap.exists()) {
              batch.update(evalRef, {
                homeworkStatus: item.payload.homeworkStatus,
                classworkStatus: item.payload.classworkStatus,
                participation: item.payload.participation,
                behavior: item.payload.behavior,
                comment: String(item.payload.comment || '').slice(0, 400),
                operationId: String(item.payload.operationId || item.docId).slice(0, 128),
                updatedAt: now,
              });
            } else {
              batch.set(evalRef, {
                ...item.payload,
                teacherUid: firebaseUser.uid,
                createdAt: now,
                updatedAt: now,
              });
            }
          } else if (item.kind === 'message') {
            batch.set(doc(db, 'messages', item.docId), {
              ...item.payload,
              senderUid: firebaseUser.uid,
              senderName: String(item.payload.senderName || userAccount.displayName || 'Teacher').slice(0, 160) || 'Teacher',
              senderRole: String(item.payload.senderRole || userAccount.role || 'teacher').slice(0, 60) || 'teacher',
              recipientName: String(item.payload.recipientName || 'Recipient').slice(0, 160) || 'Recipient',
              recipientPhone: String(item.payload.recipientPhone || '').slice(0, 40),
              createdAt: now,
            });
          } else if (item.kind === 'attendance') {
            const attRef = doc(db, 'attendance_events', item.docId);
            const existingSnap = await getDoc(attRef).catch(() => null);
            if (existingSnap && existingSnap.exists()) {
              batch.update(attRef, {
                eventType: item.payload.eventType,
                timeLabel: String(item.payload.timeLabel || '').slice(0, 20),
                subject: String(item.payload.subject || '').slice(0, 100),
                deviceId: String(item.payload.deviceId || 'profile_attendance').slice(0, 128),
                deviceName: String(item.payload.deviceName || 'Class Attendance').slice(0, 120),
                operationId: String(item.payload.operationId || item.docId).slice(0, 128),
                isLate: Boolean(item.payload.isLate),
                isEarlyExit: Boolean(item.payload.isEarlyExit),
                recordedBy: firebaseUser.uid,
              });
            } else {
              batch.set(attRef, {
                ...item.payload,
                recordedBy: firebaseUser.uid,
                createdAt: now,
              });
            }
          } else if (item.kind === 'student') {
            const stuRef = doc(db, 'students', item.docId);
            if (item.payload._deleted === true) {
              batch.delete(stuRef);
              batch.delete(doc(db, 'student_public_profiles', item.docId));
            } else {
              const existingSnap = await getDoc(stuRef).catch(() => null);
              if (existingSnap && existingSnap.exists()) {
                const { createdBy: _cb, createdAt: _ca, ...rest } = item.payload;
                void _cb;
                void _ca;
                batch.update(stuRef, { ...rest, updatedAt: now });
              } else {
                batch.set(stuRef, {
                  ...item.payload,
                  createdBy: firebaseUser.uid,
                  createdAt: now,
                  updatedAt: now,
                });
              }
            }
          } else if (item.kind === 'student_public') {
            batch.set(
              doc(db, 'student_public_profiles', item.docId),
              {
                ...item.payload,
                updatedBy: firebaseUser.uid,
                updatedAt: now,
              },
              { merge: true }
            );
          } else if (item.kind === 'teacher') {
            const tchRef = doc(db, 'teachers', item.docId);
            const existingSnap = await getDoc(tchRef).catch(() => null);
            if (existingSnap && existingSnap.exists()) {
              const { createdBy: _cb, createdAt: _ca, ...rest } = item.payload;
              void _cb;
              void _ca;
              batch.update(tchRef, { ...rest, updatedAt: now });
            } else {
              batch.set(tchRef, {
                ...item.payload,
                createdBy: firebaseUser.uid,
                createdAt: now,
                updatedAt: now,
              });
            }
          } else if (item.kind === 'teacher_public') {
            batch.set(
              doc(db, 'teacher_public_profiles', item.docId),
              {
                ...item.payload,
                updatedBy: firebaseUser.uid,
                updatedAt: now,
              },
              { merge: true }
            );
          } else if (item.kind === 'qr_token') {
            const qrRef = doc(db, 'qr_tokens', item.docId);
            const existingSnap = await getDoc(qrRef).catch(() => null);
            if (existingSnap && existingSnap.exists()) {
              const { createdBy: _cb, createdAt: _ca, ...rest } = item.payload;
              void _cb;
              void _ca;
              batch.update(qrRef, { ...rest, updatedAt: now });
            } else {
              batch.set(qrRef, {
                ...item.payload,
                createdBy: firebaseUser.uid,
                createdAt: now,
                updatedAt: now,
              });
            }
          } else if (item.kind === 'exam_mark') {
            const markRef = doc(db, 'exam_marks', item.docId);
            if (item.payload._deleted === true) {
              batch.delete(markRef);
            } else {
              const existingSnap = await getDoc(markRef).catch(() => null);
              if (existingSnap && existingSnap.exists()) {
                const { recordedBy: _rb, createdAt: _ca, ...rest } = item.payload;
                void _rb;
                void _ca;
                batch.update(markRef, { ...rest, updatedAt: now });
              } else {
                batch.set(markRef, {
                  ...item.payload,
                  recordedBy: firebaseUser.uid,
                  createdAt: now,
                  updatedAt: now,
                });
              }
            }
          } else if (item.kind === 'fee') {
            const feeRef = doc(db, 'student_fees', item.docId);
            const existingSnap = await getDoc(feeRef).catch(() => null);
            if (existingSnap && existingSnap.exists()) {
              const { collectedBy: _cb, createdAt: _ca, ...rest } = item.payload;
              void _cb;
              void _ca;
              batch.update(feeRef, { ...rest, updatedAt: now });
            } else {
              batch.set(feeRef, {
                ...item.payload,
                collectedBy: firebaseUser.uid,
                createdAt: now,
                updatedAt: now,
              });
            }
          } else if (item.kind === 'ledger') {
            const ledRef = doc(db, 'finance_ledger', item.docId);
            if (item.payload._deleted === true) {
              batch.delete(ledRef);
            } else {
              batch.set(ledRef, {
                ...item.payload,
                recordedBy: firebaseUser.uid,
                createdAt: now,
              });
            }
          } else if (item.kind === 'scanner_device') {
            const devRef = doc(db, 'scanner_devices', item.docId);
            const existingSnap = await getDoc(devRef).catch(() => null);
            if (existingSnap && existingSnap.exists()) {
              const { createdBy: _cb, createdAt: _ca, ...rest } = item.payload;
              void _cb;
              void _ca;
              batch.update(devRef, { ...rest, updatedAt: now });
            } else {
              batch.set(devRef, {
                ...item.payload,
                createdBy: firebaseUser.uid,
                createdAt: now,
                updatedAt: now,
              });
            }
          } else if (item.kind === 'notification') {
            batch.set(doc(db, 'notification_queue', item.docId), {
              ...item.payload,
              createdBy: firebaseUser.uid,
              createdAt: now,
              updatedAt: now,
            });
          }
          await batch.commit();
          ackIds.push(item.id);
        } catch {
          // skip item if current user lacks Firestore permission for this doc kind
        }
      }
      if (ackIds.length > 0) {
        await fetch('/api/admin/portal-pending/ack', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ ids: ackIds }),
        });
      }
    } catch {
      // ignore
    }
  }, [firebaseUser, userAccount, portalSession, isOffline]);

  useEffect(() => {
    void flushPortalPending();
  }, [flushPortalPending]);

  const fetchPortalData = useCallback(async (token: string): Promise<PermissionKey[] | null> => {
    const resp = await fetch('/api/portal/data', {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      resolvedPermissions?: PermissionKey[];
      customPermissions?: PermissionKey[];
      customRestrictions?: PermissionKey[];
      settings?: SchoolSettings | null;
      students?: StudentPrivateRecord[];
      teachers?: TeacherPrivateRecord[];
      peerTeachers?: TeacherPrivateRecord[];
      qrTokens?: QrToken[];
      scanners?: ScannerDevice[];
      attendance?: AttendanceEvent[];
      evaluations?: DailyEvaluation[];
      examMarks?: ExamMark[];
      fees?: StudentFee[];
      ledger?: FinanceLedgerEntry[];
      notices?: Notice[];
      messages?: SchoolMessage[];
      libraryBooks?: LibraryBook[];
    };
    if (Array.isArray(data.resolvedPermissions)) {
      setResolvedPortalPermissions(data.resolvedPermissions);
    }
    if (Array.isArray(data.customPermissions) || Array.isArray(data.customRestrictions)) {
      setPortalSession((prev) =>
        prev
          ? {
              ...prev,
              user: {
                ...prev.user,
                customPermissions: data.customPermissions ?? prev.user.customPermissions,
                customRestrictions: data.customRestrictions ?? prev.user.customRestrictions,
              },
            }
          : prev
      );
    }
    if (data.settings) setSettings(data.settings);
    if (Array.isArray(data.students)) setStudents(data.students);
    if (Array.isArray(data.teachers)) setTeachers(data.teachers);
    if (Array.isArray(data.peerTeachers)) setPeerTeachers(data.peerTeachers);
    if (Array.isArray(data.qrTokens)) setQrTokens(data.qrTokens);
    if (Array.isArray(data.scanners)) setScanners(data.scanners);
    if (Array.isArray(data.attendance)) setAttendance(data.attendance);
    if (Array.isArray(data.evaluations)) setEvaluations(data.evaluations);
    if (Array.isArray(data.examMarks)) setExamMarks(data.examMarks);
    if (Array.isArray(data.fees)) setFees(data.fees);
    if (Array.isArray(data.ledger)) setLedger(data.ledger);
    if (Array.isArray(data.notices) && data.notices.length > 0) setNotices(data.notices);
    if (Array.isArray(data.messages)) setMessages(data.messages);
    if (Array.isArray(data.libraryBooks)) setLibraryBooks(data.libraryBooks);
    return data.resolvedPermissions || null;
  }, []);

  const handleCredentialLogin = async (
    identifierRaw: string,
    password: string
  ): Promise<string | null> => {
    if (!navigator.onLine) {
      return t('noInternetLogin');
    }
    const identifier = identifierRaw.trim();
    if (!identifier || !password) {
      return lang === 'bn'
        ? 'Email / User ID এবং পাসওয়ার্ড দিন।'
        : 'Email / User ID and password are required.';
    }

    let firebaseErrCode = '';
    if (identifier.includes('@')) {
      try {
        await signInFirebaseEmail(identifier, password);
        setAuthBannerMsg(null);
        setPortalSession(null);
        setResolvedPortalPermissions(null);
        setMode('workspace');
        return null;
      } catch (err) {
        firebaseErrCode =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: string }).code || '')
            : '';
        if (firebaseErrCode === 'auth/too-many-requests') {
          return lang === 'bn'
            ? 'অতিরিক্ত ভুল চেষ্টার কারণে সাময়িকভাবে লগইন বন্ধ রয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।'
            : 'Too many failed attempts. Please wait a moment and try again.';
        }
      }
    }

    try {
      const resp = await fetch('/api/portal/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: identifier, password }),
      });
      const data = (await resp.json()) as {
        token?: string;
        user?: UserAccount;
        permissions?: PermissionKey[];
        error?: string;
      };
      if (!resp.ok || !data.token || !data.user) {
        if (firebaseErrCode === 'auth/operation-not-allowed') {
          return lang === 'bn'
            ? 'Firebase Console-এ Email/Password লগইন চালু করা নেই অথবা প্রদত্ত ইমেইল ও পাসওয়ার্ড সঠিক নয়।'
            : 'Email/Password sign-in is not enabled in Firebase Console, or credentials are invalid.';
        }
        return (
          data.error ||
          (lang === 'bn'
            ? 'Email / User ID বা পাসওয়ার্ড সঠিক নয়।'
            : 'Invalid Email / User ID or password.')
        );
      }
      setAuthBannerMsg(null);
      setPortalSession({ token: data.token, user: data.user });
      if (Array.isArray(data.permissions)) {
        setResolvedPortalPermissions(data.permissions);
      }
      const latestPerms = await fetchPortalData(data.token);
      const permSet = new Set<PermissionKey>(
        latestPerms || data.permissions || Array.from(resolveUserPermissions(data.user, settings))
      );
      setActiveTab(getDefaultLandingTab(permSet, data.user.role));
      setMode('workspace');
      return null;
    } catch {
      return lang === 'bn' ? 'সার্ভারে লগইন করতে ব্যর্থ হয়েছে।' : 'Unable to reach portal login service.';
    }
  };

  const handleSignOut = async () => {
    setFirestoreRulesBanner(null);
    if (portalSession) {
      setPortalSession(null);
      setResolvedPortalPermissions(null);
      setStudents([]);
      setTeachers([]);
      setPeerTeachers([]);
      setScanners([]);
      setMessages([]);
      setAttendance([]);
      setEvaluations([]);
      setExamMarks([]);
      setFees([]);
      setLedger([]);
      setLibraryBooks([]);
      setMode('public');
      return;
    }
    setLibraryBooks([]);
    await signOut(auth);
    setMode('public');
  };

  const handleCopyFirestoreRules = async () => {
    if (!firebaseUser) return;
    setRulesActionBusy(true);
    try {
      const idToken = await firebaseUser.getIdToken();
      const resp = await fetch('/api/firebase-rules', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!resp.ok) {
        setFirestoreRulesBanner((prev) =>
          prev
            ? {
                ...prev,
                statusMsg:
                  lang === 'bn'
                    ? 'ফাইল থেকে firestore.rules কপি করে Firebase Console -> Firestore -> Rules-এ Publish করুন।'
                    : 'Copy firestore.rules from the project and publish it in Firebase Console -> Firestore -> Rules.',
              }
            : null
        );
        return;
      }
      const data = (await resp.json()) as { rules?: string };
      if (data.rules && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(data.rules);
        setFirestoreRulesBanner((prev) =>
          prev
            ? {
                ...prev,
                statusMsg:
                  lang === 'bn'
                    ? 'firestore.rules ক্লিপবোর্ডে কপি হয়েছে! Firebase Console -> Firestore Database -> Rules-এ পেস্ট করে Publish করুন।'
                    : 'Copied firestore.rules! Paste and Publish it in Firebase Console -> Firestore Database -> Rules.',
              }
            : null
        );
      }
    } catch {
      setFirestoreRulesBanner((prev) =>
        prev
          ? {
              ...prev,
              statusMsg:
                lang === 'bn'
                  ? 'ক্লিপবোর্ডে কপি করা যায়নি। প্রজেক্টের firestore.rules ফাইলটি ব্যবহার করুন।'
                  : 'Unable to access clipboard; copy directly from the firestore.rules file.',
            }
          : null
      );
    } finally {
      setRulesActionBusy(false);
    }
  };

  const handleSendVerificationEmail = async () => {
    setRulesActionBusy(true);
    try {
      const sent = await sendFirebaseEmailVerification();
      setFirestoreRulesBanner((prev) =>
        prev
          ? {
              ...prev,
              statusMsg: sent
                ? lang === 'bn'
                  ? 'ভেরিফিকেশন ইমেইল পাঠানো হয়েছে। ইমেইলের লিংকে ক্লিক করে "Refresh Session" চাপুন।'
                  : 'Verification email sent. Click the link in your inbox, then click Refresh Session.'
                : lang === 'bn'
                  ? 'ইমেইল ইতিমধ্যেই যাচাইকৃত অথবা পাঠানো সম্ভব হয়নি।'
                  : 'Email is already verified or unavailable.',
            }
          : null
      );
    } catch (err) {
      setFirestoreRulesBanner((prev) =>
        prev
          ? {
              ...prev,
              statusMsg: err instanceof Error ? err.message : 'Failed to send verification email.',
            }
          : null
      );
    } finally {
      setRulesActionBusy(false);
    }
  };

  const handleRefreshVerifiedSession = async () => {
    setRulesActionBusy(true);
    try {
      const verified = await refreshFirebaseSession();
      if (verified) {
        window.location.reload();
      } else {
        setFirestoreRulesBanner((prev) =>
          prev
            ? {
                ...prev,
                statusMsg:
                  lang === 'bn'
                    ? 'ইমেইল এখনও যাচাইকৃত নয়। অথবা Firebase Console-এ firestore.rules Publish করুন।'
                    : 'Email is still unverified. Publish firestore.rules in Firebase Console to allow unverified Email/Password login.',
              }
            : null
        );
      }
    } finally {
      setRulesActionBusy(false);
    }
  };

  const handleSeedDemo = async () => {
    if (!userAccount) return;
    setSeeding(true);
    try {
      await seedSampleSchoolData(userAccount.uid);
    } finally {
      setSeeding(false);
    }
  };

  const handleStartDailyEval = (
    subject?: string,
    classSection?: string,
    date?: string,
    fromProfile?: boolean
  ) => {
    let className: string | undefined;
    let section: string | undefined;
    if (classSection) {
      const parts = classSection.split(' - ').map((s) => s.trim());
      if (parts[0]) className = parts[0];
      if (parts[1]) section = parts[1];
    }
    setEvalContext({ subject, className, section, date, fromProfile });
    setActiveTab('dailyEval');
  };

  const isHeadOrAdmin = Boolean(
    activeUser && ['super_admin', 'school_admin', 'head_teacher'].includes(activeUser.role)
  );

  const fallbackPeerTeachers: TeacherPrivateRecord[] =
    peerTeachers.length > 0
      ? peerTeachers
      : isHeadOrAdmin
        ? teachers
        : teachersPublic.map((tp) => ({
            id: tp.id,
            teacherCode: tp.teacherCode,
            roleType: tp.roleType || 'teacher',
            nameBn: tp.nameBn,
            nameEn: tp.nameEn,
            designationBn: tp.designationBn,
            designationEn: tp.designationEn,
            subject: tp.subject,
            phone: '',
            status: tp.status,
          }));

  if (mode === 'public' || !activeUser) {
    return (
      <>
        {authBannerMsg && (
          <div className="bg-rose-700 text-white text-xs font-medium px-6 py-2.5 text-center">
            {authBannerMsg}
          </div>
        )}
        <PublicPortal
          lang={lang}
          onLangChange={setLang}
          darkMode={darkMode}
          onToggleDark={() => setDarkMode((d) => !d)}
          settings={settings}
          banners={banners}
          notices={notices}
          studentsPublic={studentsPublic}
          teachersPublic={teachersPublic}
          publicBooks={publicLibraryBooks}
          user={activeUser}
          isOffline={isOffline}
          onCredentialLogin={handleCredentialLogin}
          onOpenPortal={() => setMode('workspace')}
        />
      </>
    );
  }

  const canOpenStudents =
    hasPermission(userPerms, 'view_students') || hasPermission(userPerms, 'manage_students');
  const canOpenTeachers =
    hasPermission(userPerms, 'view_teachers') || hasPermission(userPerms, 'manage_teachers');
  const canOpenDailyEval = hasPermission(userPerms, 'daily_evaluation');
  const canOpenQrScanner =
    hasPermission(userPerms, 'qr_scan') ||
    hasPermission(userPerms, 'view_attendance_log') ||
    hasPermission(userPerms, 'manage_scanner_devices');
  const canOpenExams =
    hasPermission(userPerms, 'view_exams') ||
    hasPermission(userPerms, 'enter_marks') ||
    hasPermission(userPerms, 'publish_marks');
  const canOpenFinance =
    hasPermission(userPerms, 'view_fees') ||
    hasPermission(userPerms, 'collect_fees') ||
    hasPermission(userPerms, 'manage_cashbook');
  const canOpenSettings =
    hasPermission(userPerms, 'manage_settings') || hasPermission(userPerms, 'manage_permissions');
  const canOpenLibrary =
    hasPermission(userPerms, 'view_library') || hasPermission(userPerms, 'manage_library');
  const canOpenMyPortal = hasPermission(userPerms, 'view_my_portal');

  const onPortalRefresh = () =>
    portalSession ? fetchPortalData(portalSession.token).then(() => undefined) : Promise.resolve();

  return (
    <>
      {firestoreRulesBanner && !isCredentialSession && (
        <div className="bg-amber-50 dark:bg-amber-950/90 border-b border-amber-300 dark:border-amber-800 px-4 sm:px-6 py-3 text-xs text-amber-950 dark:text-amber-100">
          <div className="max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="font-semibold">
                {lang === 'bn'
                  ? `Firebase (${activeFirebaseConfig.projectId}) Security Rules আপডেট প্রয়োজন (${firestoreRulesBanner.paths.join(', ')})`
                  : `Firestore Security Rules update required on ${activeFirebaseConfig.projectId} (${firestoreRulesBanner.paths.join(', ')})`}
              </p>
              <p className="text-amber-800 dark:text-amber-200">
                {lang === 'bn'
                  ? `আপনি Email/Password (${firebaseUser?.email || ''}, emailVerified: false) দিয়ে লগইন করেছেন। লাইভ Firebase প্রজেক্টে আপডেট করা firestore.rules Publish করুন অথবা ইমেইল ভেরিফাই করুন।`
                  : `Signed in via Email/Password (${firebaseUser?.email || ''}, emailVerified: false). Publish the updated firestore.rules in Firebase Console -> Firestore Database -> Rules, or verify your email.`}
              </p>
              {firestoreRulesBanner.statusMsg && (
                <p className="font-medium text-emerald-800 dark:text-emerald-300">
                  {firestoreRulesBanner.statusMsg}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isHeadOrAdmin && (
                <button
                  type="button"
                  disabled={rulesActionBusy}
                  onClick={() => void handleCopyFirestoreRules()}
                  className="px-3 py-1.5 rounded-lg bg-amber-900 text-white font-semibold hover:bg-amber-800 disabled:opacity-50"
                >
                  {lang === 'bn' ? 'firestore.rules কপি করুন' : 'Copy firestore.rules'}
                </button>
              )}
              <button
                type="button"
                disabled={rulesActionBusy}
                onClick={() => void handleSendVerificationEmail()}
                className="px-3 py-1.5 rounded-lg border border-amber-400 dark:border-amber-700 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/60 disabled:opacity-50"
              >
                {lang === 'bn' ? 'ভেরিফিকেশন ইমেইল পাঠান' : 'Send Verification Email'}
              </button>
              <button
                type="button"
                disabled={rulesActionBusy}
                onClick={() => void handleRefreshVerifiedSession()}
                className="px-3 py-1.5 rounded-lg border border-amber-400 dark:border-amber-700 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/60 disabled:opacity-50"
              >
                {lang === 'bn' ? 'সেশন রিফ্রেশ' : 'Refresh Session'}
              </button>
            </div>
          </div>
        </div>
      )}
      <WorkspaceShell
      lang={lang}
      onLangChange={setLang}
      darkMode={darkMode}
      onToggleDark={() => setDarkMode((d) => !d)}
      user={activeUser}
      settings={settings}
      permissions={userPerms}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      isOffline={isOffline}
      pendingCount={pendingOps.length}
      isCredentialSession={isCredentialSession}
      onBackToPublic={() => setMode('public')}
      onSignOut={() => void handleSignOut()}
    >
      {activeTab === 'dashboard' && hasPermission(userPerms, 'view_dashboard') && (
        <DashboardView
          lang={lang}
          user={activeUser}
          permissions={userPerms}
          students={students}
          teachers={teachers}
          attendance={attendance}
          evaluations={evaluations}
          fees={fees}
          notices={notices}
          scanners={scanners}
          notifications={notifications}
          pendingOps={pendingOps}
          isOffline={isOffline}
          isCredentialSession={isCredentialSession}
          syncing={syncing}
          seeding={seeding}
          onSyncNow={() => void handleSyncNow()}
          onSeedDemo={() => void handleSeedDemo()}
          onNavigate={(tab) => setActiveTab(tab as WorkspaceTab)}
        />
      )}

      {activeTab === 'students' && canOpenStudents && (
        <StudentsView
          lang={lang}
          user={activeUser}
          permissions={userPerms}
          settings={settings}
          students={students}
          qrTokens={qrTokens}
          attendance={attendance}
          evaluations={evaluations}
          examMarks={examMarks}
          fees={fees}
          portalToken={portalSession?.token || null}
          onPortalRefresh={onPortalRefresh}
          onOpenSettings={() => setActiveTab('settings')}
        />
      )}

      {activeTab === 'teachers' && canOpenTeachers && (
        <TeachersView
          lang={lang}
          user={activeUser}
          permissions={userPerms}
          settings={settings}
          teachers={teachers}
          students={students}
          qrTokens={qrTokens}
          messages={messages}
          portalToken={portalSession?.token || null}
          onPortalRefresh={onPortalRefresh}
          onOpenSettings={() => setActiveTab('settings')}
          onStartDailyEval={handleStartDailyEval}
        />
      )}

      {activeTab === 'dailyEval' && canOpenDailyEval && (
        <DailyEvaluationView
          lang={lang}
          user={activeUser}
          permissions={userPerms}
          settings={settings}
          students={students}
          teachers={fallbackPeerTeachers}
          evaluations={evaluations}
          examMarks={examMarks}
          attendance={attendance}
          isOffline={isOffline}
          onPendingChanged={() => void refreshPending()}
          initialClass={evalContext.className}
          initialSection={evalContext.section}
          initialSubject={evalContext.subject}
          initialDate={evalContext.date}
          fromProfile={evalContext.fromProfile}
          portalToken={portalSession?.token || null}
          onPortalEvalSuccess={onPortalRefresh}
        />
      )}

      {activeTab === 'qrScanner' && canOpenQrScanner && (
        <QrScannerView
          lang={lang}
          user={activeUser}
          permissions={userPerms}
          settings={settings}
          students={students}
          teachers={teachers}
          qrTokens={qrTokens}
          scanners={scanners}
          attendance={attendance}
          evaluations={evaluations}
          isOffline={isOffline}
          portalToken={portalSession?.token || null}
          onPortalRefresh={onPortalRefresh}
          onPendingChanged={() => void refreshPending()}
        />
      )}

      {activeTab === 'exams' && canOpenExams && (
        <ExamsResultsView
          lang={lang}
          user={activeUser}
          permissions={userPerms}
          settings={settings}
          students={students}
          examMarks={examMarks}
          portalToken={portalSession?.token || null}
          onPortalRefresh={onPortalRefresh}
        />
      )}

      {activeTab === 'finance' && canOpenFinance && (
        <FinanceView
          lang={lang}
          user={activeUser}
          permissions={userPerms}
          settings={settings}
          students={students}
          fees={fees}
          ledger={ledger}
          portalToken={portalSession?.token || null}
          onPortalRefresh={onPortalRefresh}
        />
      )}

      {activeTab === 'bannersNotices' &&
        !isCredentialSession &&
        hasPermission(userPerms, 'manage_notices') && (
          <NoticesBannersView
            lang={lang}
            user={activeUser}
            settings={settings}
            banners={banners}
            notices={notices}
            onOpenSettings={() => setActiveTab('settings')}
          />
        )}

      {activeTab === 'settings' && canOpenSettings && (
        <SettingsAndLogsView
          lang={lang}
          user={activeUser}
          permissions={userPerms}
          settings={settings}
          usersList={usersList}
          students={students}
          teachers={teachers}
          qrTokens={qrTokens}
          notifications={notifications}
          auditLogs={auditLogs}
          serverCapabilities={serverCapabilities}
          portalToken={portalSession?.token || null}
          onPortalRefresh={onPortalRefresh}
          onCapabilitiesChange={setServerCapabilities}
        />
      )}

      {activeTab === 'library' && canOpenLibrary && (
        <LibraryView
          lang={lang}
          user={activeUser}
          permissions={userPerms}
          settings={settings}
          books={libraryBooks}
          myStudents={students}
          portalToken={portalSession?.token || null}
          isCredentialSession={isCredentialSession}
          onOpenSettings={() => setActiveTab('settings')}
        />
      )}

      {activeTab === 'myPortal' && canOpenMyPortal && (
        <PersonalPortalView
          lang={lang}
          user={activeUser}
          permissions={userPerms}
          settings={settings}
          myStudents={students}
          myTeachers={teachers}
          peerTeachers={fallbackPeerTeachers}
          qrTokens={qrTokens}
          attendance={attendance}
          evaluations={evaluations}
          examMarks={examMarks}
          fees={fees}
          notices={notices}
          messages={messages}
          portalToken={portalSession?.token || null}
          isOffline={isOffline}
          onPendingChanged={() => void refreshPending()}
          onStartDailyEval={(subject, classSection, date) =>
            handleStartDailyEval(subject, classSection, date, true)
          }
          onPortalMessageSent={onPortalRefresh}
        />
      )}
    </WorkspaceShell>
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SchoolAppContent />
    </ErrorBoundary>
  );
}
