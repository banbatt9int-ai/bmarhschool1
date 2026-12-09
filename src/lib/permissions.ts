import type {
  Language,
  PermissionKey,
  SchoolSettings,
  TeacherStaffCategory,
  UserAccount,
  UserRole,
} from '../types/school';

export interface PermissionMeta {
  key: PermissionKey;
  group:
    | 'core'
    | 'students'
    | 'staff'
    | 'academic'
    | 'finance'
    | 'scanner'
    | 'admin';
  labelBn: string;
  labelEn: string;
}

export const ALL_PERMISSION_META: PermissionMeta[] = [
  { key: 'view_dashboard', group: 'core', labelBn: 'ড্যাশবোর্ড দেখা', labelEn: 'View Dashboard' },
  { key: 'view_my_portal', group: 'core', labelBn: 'ব্যক্তিগত পোর্টাল দেখা', labelEn: 'View Personal Portal' },
  { key: 'view_library', group: 'core', labelBn: 'লাইব্রেরি পড়া', labelEn: 'View School Library' },
  { key: 'manage_library', group: 'core', labelBn: 'লাইব্রেরিতে বই যোগ/সম্পাদনা', labelEn: 'Manage Library Books' },

  { key: 'view_students', group: 'students', labelBn: 'শিক্ষার্থী তালিকা ও প্রোফাইল দেখা', labelEn: 'Search & View Students' },
  { key: 'manage_students', group: 'students', labelBn: 'নতুন শিক্ষার্থী ভর্তি ও সম্পাদনা', labelEn: 'Admissions & Edit Students' },
  { key: 'delete_students', group: 'students', labelBn: 'শিক্ষার্থী মুছে ফেলা', labelEn: 'Delete Students' },
  { key: 'view_student_sensitive', group: 'students', labelBn: 'সংবেদনশীল তথ্য (জন্ম নিবন্ধন/ঠিকানা/জরুরি নম্বর)', labelEn: 'View Sensitive Student PII' },
  { key: 'guardian_communication', group: 'students', labelBn: 'অভিভাবক যোগাযোগ ও বার্তা পাঠানো', labelEn: 'Guardian Communication' },

  { key: 'view_teachers', group: 'staff', labelBn: 'শিক্ষক/কর্মী তালিকা দেখা', labelEn: 'View Teachers & Staff' },
  { key: 'manage_teachers', group: 'staff', labelBn: 'শিক্ষক/কর্মী ও লগইন আইডি তৈরি/সম্পাদনা', labelEn: 'Manage Teachers, Staff & IDs' },

  { key: 'confirm_attendance', group: 'academic', labelBn: 'দৈনিক শ্রেণি উপস্থিতি নিশ্চিতকরণ', labelEn: 'Confirm Class Attendance' },
  { key: 'daily_evaluation', group: 'academic', labelBn: 'দৈনিক বিষয়ভিত্তিক মূল্যায়ন এন্ট্রি', labelEn: 'Daily Subject Evaluation' },
  { key: 'view_exams', group: 'academic', labelBn: 'পরীক্ষার নম্বর ও ট্যাবুলেশন দেখা', labelEn: 'View Exams & Tabulation' },
  { key: 'enter_marks', group: 'academic', labelBn: 'পরীক্ষার নম্বর এন্ট্রি', labelEn: 'Enter Exam Marks' },
  { key: 'publish_marks', group: 'academic', labelBn: 'ফলাফল প্রকাশ ও অনুমোদন', labelEn: 'Publish Exam Results' },
  { key: 'delete_marks', group: 'academic', labelBn: 'পরীক্ষার নম্বর মুছে ফেলা', labelEn: 'Delete Exam Marks' },

  { key: 'view_fees', group: 'finance', labelBn: 'শিক্ষার্থীর ফি ও বকেয়া তালিকা দেখা', labelEn: 'View Student Fees & Dues' },
  { key: 'collect_fees', group: 'finance', labelBn: 'ফি গ্রহণ ও পেমেন্ট এন্ট্রি', labelEn: 'Collect Fees & Payments' },
  { key: 'view_receipts', group: 'finance', labelBn: 'রিসিপ্ট প্রিন্ট ও ডাউনলোড', labelEn: 'Print & View Receipts' },
  { key: 'manage_cashbook', group: 'finance', labelBn: 'স্কুলের আয়-ব্যয় ও ক্যাশবুক ব্যবস্থাপনা', labelEn: 'Manage Income/Expense Cashbook' },

  { key: 'qr_scan', group: 'scanner', labelBn: 'QR স্ক্যান ও উপস্থিতি ইভেন্ট তৈরি', labelEn: 'QR Scan & Create Attendance Events' },
  { key: 'view_attendance_log', group: 'scanner', labelBn: 'উপস্থিতির লগ দেখা', labelEn: 'View Attendance Logs' },
  { key: 'manage_scanner_devices', group: 'scanner', labelBn: 'স্ক্যানার ডিভাইস ও স্ট্যাটাস নিয়ন্ত্রণ', labelEn: 'Manage Scanner Devices & Status' },

  { key: 'manage_notices', group: 'admin', labelBn: 'নোটিশ ও ব্যানার ব্যবস্থাপনা', labelEn: 'Manage Notices & Banners' },
  { key: 'manage_settings', group: 'admin', labelBn: 'স্কুল সেটিংস ও অডিট লগ', labelEn: 'Manage School Settings & Logs' },
  { key: 'manage_permissions', group: 'admin', labelBn: 'ভূমিকা ও ব্যবহারকারীভিত্তিক অনুমতি নিয়ন্ত্রণ', labelEn: 'Manage Role & User Permissions' },
];

export const ALL_PERMISSION_KEYS: PermissionKey[] = ALL_PERMISSION_META.map((m) => m.key);

const ALL_KEYS_SET = new Set<PermissionKey>(ALL_PERMISSION_KEYS);

export const CONFIGURABLE_PORTAL_ROLES: UserRole[] = [
  'teacher',
  'accountant',
  'receptionist',
  'student',
  'parent',
  'scanner_device',
];

export const TEACHER_STAFF_CATEGORIES: {
  value: TeacherStaffCategory;
  labelBn: string;
  labelEn: string;
  defaultDesignationBn: string;
  defaultDesignationEn: string;
  defaultSubject: string;
  codePrefix: string;
}[] = [
  {
    value: 'teacher',
    labelBn: 'শিক্ষক (Teacher)',
    labelEn: 'Teacher',
    defaultDesignationBn: 'সহকারী শিক্ষক',
    defaultDesignationEn: 'Assistant Teacher',
    defaultSubject: 'General',
    codePrefix: 'TCH',
  },
  {
    value: 'accountant',
    labelBn: 'হিসাবরক্ষক (Accountant)',
    labelEn: 'Accountant',
    defaultDesignationBn: 'হিসাবরক্ষক',
    defaultDesignationEn: 'Accountant',
    defaultSubject: 'Accounts & Finance',
    codePrefix: 'ACC',
  },
  {
    value: 'receptionist',
    labelBn: 'রিসেপশনিস্ট (Receptionist)',
    labelEn: 'Receptionist',
    defaultDesignationBn: 'রিসেপশনিস্ট',
    defaultDesignationEn: 'Receptionist',
    defaultSubject: 'Front Desk & Admissions',
    codePrefix: 'REC',
  },
  {
    value: 'parent',
    labelBn: 'অভিভাবক (Parent/Guardian)',
    labelEn: 'Parent / Guardian',
    defaultDesignationBn: 'অভিভাবক',
    defaultDesignationEn: 'Parent / Guardian',
    defaultSubject: 'Guardian Portal',
    codePrefix: 'PRT',
  },
  {
    value: 'scanner_device',
    labelBn: 'স্ক্যানার ডিভাইস (Scanner Device)',
    labelEn: 'Scanner Device',
    defaultDesignationBn: 'গেট QR স্ক্যানার ডিভাইস',
    defaultDesignationEn: 'Campus QR Scanner Device',
    defaultSubject: 'QR Attendance Terminal',
    codePrefix: 'SCN',
  },
];

export const DEFAULT_ROLE_PERMISSIONS: Record<UserRole, PermissionKey[]> = {
  super_admin: [...ALL_PERMISSION_KEYS],
  school_admin: [...ALL_PERMISSION_KEYS],
  head_teacher: ALL_PERMISSION_KEYS.filter((k) => k !== 'manage_settings'),
  teacher: [
    'view_dashboard',
    'view_my_portal',
    'view_students',
    'confirm_attendance',
    'daily_evaluation',
    'view_exams',
    'enter_marks',
    'guardian_communication',
    'view_attendance_log',
    'view_library',
    'manage_library',
  ],
  accountant: [
    'view_dashboard',
    'view_my_portal',
    'view_students',
    'view_fees',
    'collect_fees',
    'view_receipts',
    'manage_cashbook',
    'view_library',
  ],
  receptionist: [
    'view_dashboard',
    'view_my_portal',
    'view_students',
    'manage_students',
    'guardian_communication',
    'view_fees',
    'collect_fees',
    'view_receipts',
    'view_attendance_log',
    'view_library',
  ],
  student: ['view_my_portal', 'view_library'],
  parent: ['view_my_portal', 'view_library'],
  scanner_device: ['qr_scan', 'view_attendance_log', 'manage_scanner_devices'],
};

export function normalizePortalRole(rawRole?: string): UserRole {
  if (
    rawRole === 'super_admin' ||
    rawRole === 'school_admin' ||
    rawRole === 'head_teacher' ||
    rawRole === 'teacher' ||
    rawRole === 'accountant' ||
    rawRole === 'receptionist' ||
    rawRole === 'student' ||
    rawRole === 'parent' ||
    rawRole === 'scanner_device'
  ) {
    return rawRole;
  }
  if (rawRole === 'staff') {
    return 'receptionist';
  }
  return 'student';
}

export function sanitizePermissionList(list: unknown): PermissionKey[] {
  if (!Array.isArray(list)) return [];
  const out: PermissionKey[] = [];
  const seen = new Set<PermissionKey>();
  for (const item of list) {
    if (typeof item === 'string' && ALL_KEYS_SET.has(item as PermissionKey)) {
      const key = item as PermissionKey;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(key);
      }
    }
  }
  return out;
}

export function resolveUserPermissions(
  user:
    | Pick<UserAccount, 'role' | 'uid' | 'userId' | 'customPermissions' | 'customRestrictions'>
    | null
    | undefined,
  settings?: Pick<SchoolSettings, 'rolePermissions' | 'userPermissionOverrides'> | null
): Set<PermissionKey> {
  if (!user) return new Set<PermissionKey>();

  const role = normalizePortalRole(user.role);
  if (role === 'super_admin') {
    return new Set<PermissionKey>(ALL_PERMISSION_KEYS);
  }

  const configuredRolePerms = settings?.rolePermissions?.[role];
  const baseList = Array.isArray(configuredRolePerms)
    ? sanitizePermissionList(configuredRolePerms)
    : DEFAULT_ROLE_PERMISSIONS[role] || [];

  const result = new Set<PermissionKey>(baseList);

  const overrides = settings?.userPermissionOverrides || {};
  const candidateKeys = [
    user.uid,
    user.userId ? user.userId.trim() : '',
    user.userId ? user.userId.trim().toLowerCase() : '',
  ].filter(Boolean);

  for (const k of candidateKeys) {
    const ov = overrides[k];
    if (ov) {
      for (const p of sanitizePermissionList(ov.allow)) {
        result.add(p);
      }
      for (const p of sanitizePermissionList(ov.deny)) {
        result.delete(p);
      }
    }
  }

  for (const p of sanitizePermissionList(user.customPermissions)) {
    result.add(p);
  }
  for (const p of sanitizePermissionList(user.customRestrictions)) {
    result.delete(p);
  }

  if (role === 'school_admin') {
    result.add('manage_permissions');
    result.add('manage_settings');
    result.add('view_dashboard');
  }
  if (role === 'head_teacher') {
    result.add('manage_permissions');
  }

  return result;
}

export function hasPermission(
  perms: Set<PermissionKey> | null | undefined,
  key: PermissionKey
): boolean {
  return Boolean(perms && perms.has(key));
}

export function getDefaultLandingTab(
  perms: Set<PermissionKey>,
  role: UserRole | string
):
  | 'dashboard'
  | 'students'
  | 'teachers'
  | 'dailyEval'
  | 'qrScanner'
  | 'exams'
  | 'finance'
  | 'bannersNotices'
  | 'settings'
  | 'library'
  | 'myPortal' {
  const norm = normalizePortalRole(role);
  if (norm === 'scanner_device' && perms.has('qr_scan')) return 'qrScanner';
  if (norm === 'student' || norm === 'parent') {
    return perms.has('view_my_portal') ? 'myPortal' : perms.has('view_library') ? 'library' : 'myPortal';
  }
  if (norm === 'accountant' && (perms.has('view_fees') || perms.has('manage_cashbook'))) {
    return 'finance';
  }
  if (norm === 'receptionist' && perms.has('view_students')) {
    return 'students';
  }
  if (perms.has('view_dashboard')) return 'dashboard';
  if (perms.has('view_my_portal')) return 'myPortal';
  if (perms.has('qr_scan')) return 'qrScanner';
  if (perms.has('daily_evaluation')) return 'dailyEval';
  if (perms.has('view_students')) return 'students';
  if (perms.has('view_fees') || perms.has('manage_cashbook')) return 'finance';
  if (perms.has('view_exams')) return 'exams';
  if (perms.has('view_library')) return 'library';
  return 'myPortal';
}

export function formatRoleLabel(role: string | undefined, lang: Language): string {
  switch (role) {
    case 'super_admin':
      return lang === 'bn' ? 'সুপার অ্যাডমিন' : 'Super Admin';
    case 'school_admin':
      return lang === 'bn' ? 'স্কুল অ্যাডমিন' : 'School Admin';
    case 'head_teacher':
      return lang === 'bn' ? 'প্রধান শিক্ষক' : 'Head Teacher';
    case 'teacher':
      return lang === 'bn' ? 'শিক্ষক' : 'Teacher';
    case 'accountant':
      return lang === 'bn' ? 'হিসাবরক্ষক' : 'Accountant';
    case 'receptionist':
      return lang === 'bn' ? 'রিসেপশনিস্ট' : 'Receptionist';
    case 'student':
      return lang === 'bn' ? 'শিক্ষার্থী' : 'Student';
    case 'parent':
      return lang === 'bn' ? 'অভিভাবক' : 'Parent / Guardian';
    case 'scanner_device':
      return lang === 'bn' ? 'স্ক্যানার ডিভাইস' : 'Scanner Device';
    case 'staff':
      return lang === 'bn' ? 'কর্মচারী' : 'Staff';
    default:
      return role || (lang === 'bn' ? 'ব্যবহারকারী' : 'User');
  }
}
