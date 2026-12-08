import { useCallback, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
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
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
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

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [portalSession, setPortalSession] = useState<{
    token: string;
    user: UserAccount;
  } | null>(null);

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

  const historyReadyRef = useRef(false);
  const skipHistoryPushRef = useRef(false);
  const hasUserRef = useRef(false);
  hasUserRef.current = Boolean(activeUser);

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
          const isStaff = [
            'super_admin',
            'school_admin',
            'head_teacher',
            'teacher',
            'accountant',
            'receptionist',
          ].includes(account.role);
          setActiveTab(isStaff ? 'dashboard' : 'myPortal');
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
          setActiveTab(isBootstrapAdmin ? 'dashboard' : 'myPortal');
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

    const uid = firebaseUser.uid;
    const role = userAccount.role;
    const isAdmin = role === 'super_admin' || role === 'school_admin';
    const isHead = isAdmin || role === 'head_teacher';
    const isTeacher = isHead || role === 'teacher';
    const isAccountant = isHead || role === 'accountant';
    const isStaff = isTeacher || isAccountant || role === 'receptionist';
    const isParent = role === 'parent';
    const ownershipField = isParent ? 'parentUid' : 'ownerUid';

    const unsubs: (() => void)[] = [];

    // Students
    const stuQ = isStaff
      ? query(collection(db, 'students'), limit(250))
      : query(collection(db, 'students'), where(ownershipField, '==', uid), limit(10));
    unsubs.push(
      onSnapshot(
        stuQ,
        (s) => setStudents(s.docs.map((d) => ({ id: d.id, ...d.data() }) as StudentPrivateRecord)),
        (e) => handleFirestoreError(e, OperationType.LIST, 'students')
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
        (e) => handleFirestoreError(e, OperationType.LIST, 'attendance_events')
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
        (e) => handleFirestoreError(e, OperationType.LIST, 'daily_evaluations')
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
        (e) => handleFirestoreError(e, OperationType.LIST, 'exam_marks')
      )
    );

    // Fees
    if (isAccountant || !isStaff) {
      const feesQ = isAccountant
        ? query(collection(db, 'student_fees'), limit(80))
        : query(collection(db, 'student_fees'), where(ownershipField, '==', uid), limit(30));
      unsubs.push(
        onSnapshot(
          feesQ,
          (s) => setFees(s.docs.map((d) => ({ id: d.id, ...d.data() }) as StudentFee)),
          (e) => handleFirestoreError(e, OperationType.LIST, 'student_fees')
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
          (e) => handleFirestoreError(e, OperationType.LIST, 'qr_tokens')
        ),
        onSnapshot(
          query(collection(db, 'scanner_devices'), limit(20)),
          (s) => setScanners(s.docs.map((d) => ({ id: d.id, ...d.data() }) as ScannerDevice)),
          (e) => handleFirestoreError(e, OperationType.LIST, 'scanner_devices')
        ),
        onSnapshot(
          query(collection(db, 'notification_queue'), limit(80)),
          (s) =>
            setNotifications(
              s.docs.map((d) => ({ id: d.id, ...d.data() }) as NotificationQueueItem)
            ),
          (e) => handleFirestoreError(e, OperationType.LIST, 'notification_queue')
        )
      );
    } else if (!isParent) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'qr_tokens'), where('ownerUid', '==', uid), limit(10)),
          (s) => setQrTokens(s.docs.map((d) => ({ id: d.id, ...d.data() }) as QrToken)),
          (e) => handleFirestoreError(e, OperationType.LIST, 'qr_tokens')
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
          (e) => handleFirestoreError(e, OperationType.LIST, 'teachers')
        ),
        onSnapshot(
          query(collection(db, 'audit_logs'), limit(100)),
          (s) => setAuditLogs(s.docs.map((d) => ({ id: d.id, ...d.data() }) as AuditLog)),
          (e) => handleFirestoreError(e, OperationType.LIST, 'audit_logs')
        )
      );
    } else if (isStaff) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'teachers'), where('ownerUid', '==', uid), limit(5)),
          (s) =>
            setTeachers(s.docs.map((d) => ({ id: d.id, ...d.data() }) as TeacherPrivateRecord)),
          (e) => handleFirestoreError(e, OperationType.LIST, 'teachers')
        )
      );
    }

    // Messages listener
    if (isHead) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'messages'), orderBy('createdAt', 'desc'), limit(150)),
          (s) => setMessages(s.docs.map((d) => ({ id: d.id, ...d.data() }) as SchoolMessage)),
          (e) => handleFirestoreError(e, OperationType.LIST, 'messages')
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
          (e) => handleFirestoreError(e, OperationType.LIST, 'messages')
        ),
        onSnapshot(
          query(collection(db, 'messages'), where('senderUid', '==', uid), limit(30)),
          (s) => mergeMsgs('snd', s.docs.map((d) => ({ id: d.id, ...d.data() }) as SchoolMessage)),
          (e) => handleFirestoreError(e, OperationType.LIST, 'messages')
        )
      );
      if (isStaff) {
        unsubs.push(
          onSnapshot(
            query(collection(db, 'messages'), where('recipientType', '==', 'all_staff'), limit(30)),
            (s) => mergeMsgs('all', s.docs.map((d) => ({ id: d.id, ...d.data() }) as SchoolMessage)),
            (e) => handleFirestoreError(e, OperationType.LIST, 'messages')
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
            (e) => handleFirestoreError(e, OperationType.LIST, 'messages')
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
          (e) => handleFirestoreError(e, OperationType.LIST, 'finance_ledger')
        )
      );
    }

    if (isAdmin) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'users'), limit(80)),
          (s) => setUsersList(s.docs.map((d) => d.data() as UserAccount)),
          (e) => handleFirestoreError(e, OperationType.LIST, 'users')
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
        (e) => handleFirestoreError(e, OperationType.LIST, 'library_books')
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
            attendance,
            evaluations,
            examMarks: isTeacher ? examMarks : undefined,
            fees: isAccountant ? fees : undefined,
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
    attendance,
    evaluations,
    examMarks,
    fees,
    messages,
    libraryBooks,
  ]);

  const flushPortalPending = useCallback(async () => {
    if (!firebaseUser || !userAccount || portalSession || isOffline) return;
    const isTeacher = ['super_admin', 'school_admin', 'head_teacher', 'teacher'].includes(
      userAccount.role
    );
    if (!isTeacher) return;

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
          kind: 'evaluation' | 'message' | 'attendance';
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
          }
          await batch.commit();
          ackIds.push(item.id);
        } catch {
          // skip failed item and continue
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

  const fetchPortalData = useCallback(async (token: string) => {
    const resp = await fetch('/api/portal/data', {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as {
      settings?: SchoolSettings | null;
      students?: StudentPrivateRecord[];
      teachers?: TeacherPrivateRecord[];
      peerTeachers?: TeacherPrivateRecord[];
      qrTokens?: QrToken[];
      attendance?: AttendanceEvent[];
      evaluations?: DailyEvaluation[];
      examMarks?: ExamMark[];
      fees?: StudentFee[];
      notices?: Notice[];
      messages?: SchoolMessage[];
      libraryBooks?: LibraryBook[];
    };
    if (data.settings) setSettings(data.settings);
    if (Array.isArray(data.students)) setStudents(data.students);
    if (Array.isArray(data.teachers)) setTeachers(data.teachers);
    if (Array.isArray(data.peerTeachers)) setPeerTeachers(data.peerTeachers);
    if (Array.isArray(data.qrTokens)) setQrTokens(data.qrTokens);
    if (Array.isArray(data.attendance)) setAttendance(data.attendance);
    if (Array.isArray(data.evaluations)) setEvaluations(data.evaluations);
    if (Array.isArray(data.examMarks)) setExamMarks(data.examMarks);
    if (Array.isArray(data.fees)) setFees(data.fees);
    if (Array.isArray(data.notices) && data.notices.length > 0) setNotices(data.notices);
    if (Array.isArray(data.messages)) setMessages(data.messages);
    if (Array.isArray(data.libraryBooks)) setLibraryBooks(data.libraryBooks);
  }, []);

  const handleCredentialLogin = async (
    userId: string,
    password: string
  ): Promise<string | null> => {
    if (!navigator.onLine) {
      return t('noInternetLogin');
    }
    try {
      const resp = await fetch('/api/portal/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, password }),
      });
      const data = (await resp.json()) as {
        token?: string;
        user?: UserAccount;
        error?: string;
      };
      if (!resp.ok || !data.token || !data.user) {
        return (
          data.error ||
          (lang === 'bn' ? 'ইউজার আইডি বা পাসওয়ার্ড সঠিক নয়।' : 'Invalid User ID or password.')
        );
      }
      setPortalSession({ token: data.token, user: data.user });
      await fetchPortalData(data.token);
      setActiveTab('myPortal');
      setMode('workspace');
      return null;
    } catch {
      return lang === 'bn' ? 'সার্ভারে লগইন করতে ব্যর্থ হয়েছে।' : 'Unable to reach portal login service.';
    }
  };

  const handleSignIn = async () => {
    setAuthBannerMsg(null);
    if (!navigator.onLine) {
      setAuthBannerMsg(t('noInternetLogin'));
      return;
    }
    try {
      await signInWithPopup(auth, googleProvider);
      setPortalSession(null);
      setMode('workspace');
    } catch (err) {
      setAuthBannerMsg(err instanceof Error ? err.message : 'Sign-in cancelled.');
    }
  };

  const handleSignOut = async () => {
    if (portalSession) {
      setPortalSession(null);
      setStudents([]);
      setTeachers([]);
      setPeerTeachers([]);
      setMessages([]);
      setAttendance([]);
      setEvaluations([]);
      setExamMarks([]);
      setFees([]);
      setLibraryBooks([]);
      setMode('public');
      return;
    }
    setLibraryBooks([]);
    await signOut(auth);
    setMode('public');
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
          onSignInClick={() => void handleSignIn()}
          onCredentialLogin={handleCredentialLogin}
          onOpenPortal={() => setMode('workspace')}
        />
      </>
    );
  }

  return (
    <WorkspaceShell
      lang={lang}
      onLangChange={setLang}
      darkMode={darkMode}
      onToggleDark={() => setDarkMode((d) => !d)}
      user={activeUser}
      settings={settings}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      isOffline={isOffline}
      pendingCount={pendingOps.length}
      isCredentialSession={isCredentialSession}
      onBackToPublic={() => setMode('public')}
      onSignOut={() => void handleSignOut()}
    >
      {activeTab === 'dashboard' && !isCredentialSession && (
        <DashboardView
          lang={lang}
          user={activeUser}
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
          syncing={syncing}
          seeding={seeding}
          onSyncNow={() => void handleSyncNow()}
          onSeedDemo={() => void handleSeedDemo()}
          onNavigate={(tab) => setActiveTab(tab as WorkspaceTab)}
        />
      )}

      {activeTab === 'students' && !isCredentialSession && (
        <StudentsView
          lang={lang}
          user={activeUser}
          settings={settings}
          students={students}
          qrTokens={qrTokens}
          attendance={attendance}
          evaluations={evaluations}
          examMarks={examMarks}
          fees={fees}
          onOpenSettings={() => setActiveTab('settings')}
        />
      )}

      {activeTab === 'teachers' && !isCredentialSession && (
        <TeachersView
          lang={lang}
          user={activeUser}
          settings={settings}
          teachers={teachers}
          qrTokens={qrTokens}
          messages={messages}
          onOpenSettings={() => setActiveTab('settings')}
          onStartDailyEval={handleStartDailyEval}
        />
      )}

      {activeTab === 'dailyEval' && (
        <DailyEvaluationView
          lang={lang}
          user={activeUser}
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
          onPortalEvalSuccess={() =>
            portalSession ? fetchPortalData(portalSession.token) : Promise.resolve()
          }
        />
      )}

      {activeTab === 'qrScanner' && !isCredentialSession && (
        <QrScannerView
          lang={lang}
          user={activeUser}
          settings={settings}
          students={students}
          teachers={teachers}
          qrTokens={qrTokens}
          scanners={scanners}
          attendance={attendance}
          evaluations={evaluations}
          isOffline={isOffline}
          onPendingChanged={() => void refreshPending()}
        />
      )}

      {activeTab === 'exams' && !isCredentialSession && (
        <ExamsResultsView
          lang={lang}
          user={activeUser}
          settings={settings}
          students={students}
          examMarks={examMarks}
        />
      )}

      {activeTab === 'finance' && !isCredentialSession && (
        <FinanceView
          lang={lang}
          user={activeUser}
          settings={settings}
          students={students}
          fees={fees}
          ledger={ledger}
        />
      )}

      {activeTab === 'bannersNotices' && !isCredentialSession && (
        <NoticesBannersView
          lang={lang}
          user={activeUser}
          settings={settings}
          banners={banners}
          notices={notices}
          onOpenSettings={() => setActiveTab('settings')}
        />
      )}

      {activeTab === 'settings' && !isCredentialSession && (
        <SettingsAndLogsView
          lang={lang}
          user={activeUser}
          settings={settings}
          usersList={usersList}
          students={students}
          teachers={teachers}
          qrTokens={qrTokens}
          notifications={notifications}
          auditLogs={auditLogs}
          serverCapabilities={serverCapabilities}
          onCapabilitiesChange={setServerCapabilities}
        />
      )}

      {activeTab === 'library' && (
        <LibraryView
          lang={lang}
          user={activeUser}
          settings={settings}
          books={libraryBooks}
          myStudents={students}
          portalToken={portalSession?.token || null}
          isCredentialSession={isCredentialSession}
          onOpenSettings={() => setActiveTab('settings')}
        />
      )}

      {activeTab === 'myPortal' && (
        <PersonalPortalView
          lang={lang}
          user={activeUser}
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
          onPortalMessageSent={() =>
            portalSession ? fetchPortalData(portalSession.token) : Promise.resolve()
          }
        />
      )}
    </WorkspaceShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SchoolAppContent />
    </ErrorBoundary>
  );
}
