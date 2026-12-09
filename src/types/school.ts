export type Language = 'bn' | 'en';

export type UserRole =
  | 'super_admin'
  | 'school_admin'
  | 'head_teacher'
  | 'teacher'
  | 'accountant'
  | 'receptionist'
  | 'student'
  | 'parent'
  | 'scanner_device';

export type TeacherStaffCategory =
  | 'teacher'
  | 'accountant'
  | 'receptionist'
  | 'parent'
  | 'scanner_device'
  | 'staff';

export type PermissionKey =
  | 'view_dashboard'
  | 'view_my_portal'
  | 'view_library'
  | 'manage_library'
  | 'view_students'
  | 'manage_students'
  | 'delete_students'
  | 'view_student_sensitive'
  | 'guardian_communication'
  | 'view_teachers'
  | 'manage_teachers'
  | 'confirm_attendance'
  | 'daily_evaluation'
  | 'view_exams'
  | 'enter_marks'
  | 'publish_marks'
  | 'delete_marks'
  | 'view_fees'
  | 'collect_fees'
  | 'view_receipts'
  | 'manage_cashbook'
  | 'qr_scan'
  | 'view_attendance_log'
  | 'manage_scanner_devices'
  | 'manage_notices'
  | 'manage_settings'
  | 'manage_permissions';

export interface UserPermissionOverride {
  allow?: PermissionKey[];
  deny?: PermissionKey[];
}

export const BOOTSTRAP_ADMIN_EMAIL = 'banbatt9int@gmail.com';

export const LIMITS = {
  NAME_MAX: 160,
  TITLE_MAX: 240,
  BODY_MAX: 3000,
  COMMENT_MAX: 400,
  URL_MAX: 1000,
  CODE_MAX: 40,
  PHONE_MAX: 40,
  EMAIL_MAX: 160,
  ASSIGNED_CLASSES_MAX: 10,
} as const;

export interface UserAccount {
  uid: string;
  userId?: string;
  displayName: string;
  email: string;
  role: UserRole;
  linkedStudentId?: string;
  linkedTeacherId?: string;
  photoUrl?: string;
  customPermissions?: PermissionKey[];
  customRestrictions?: PermissionKey[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SchoolSettings {
  nameBn: string;
  nameEn: string;
  eiin: string;
  established?: string;
  addressBn?: string;
  addressEn?: string;
  phone?: string;
  email?: string;
  website?: string;
  logoUrl?: string;
  headTeacherNameBn?: string;
  headTeacherNameEn?: string;
  headTeacherPhotoUrl?: string;
  missionBn?: string;
  missionEn?: string;
  aboutBn?: string;
  aboutEn?: string;
  academicYear: string;
  lateEntryTime?: string;
  earlyExitTime?: string;
  duplicateScanWindowSec: number;
  weeklyHolidays?: number[];
  holidayDates?: string[];
  cloudinaryCloudName?: string;
  cloudinaryUploadPreset?: string;
  whatsappEnabled: boolean;
  headTeacherPhone?: string;
  staffAlertPhones?: string;
  whatsappTemplates?: WhatsAppTemplates;
  rolePermissions?: Partial<Record<UserRole, PermissionKey[]>>;
  userPermissionOverrides?: Record<string, UserPermissionOverride>;
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface WhatsAppTemplates {
  studentEntryBn?: string;
  studentExitBn?: string;
  staffScanBn?: string;
  homeworkIncompleteBn?: string;
  classAbsentGuardianBn?: string;
  classAbsentHeadBn?: string;
  noticeAlertBn?: string;
  directMessageBn?: string;
}

export interface HomeBanner {
  id: string;
  titleBn: string;
  titleEn: string;
  descriptionBn?: string;
  descriptionEn?: string;
  imageUrl: string;
  cloudinaryPublicId?: string;
  linkUrl?: string;
  order: number;
  active: boolean;
  startDate?: string;
  endDate?: string;
  createdBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Notice {
  id: string;
  titleBn: string;
  titleEn: string;
  bodyBn: string;
  bodyEn: string;
  category: 'General' | 'Important' | 'Emergency';
  audience: 'All' | 'Teachers' | 'Students' | 'Guardians';
  targetClass?: string;
  pinned: boolean;
  imageUrl?: string;
  cloudinaryPublicId?: string;
  publishDate: string;
  expiryDate?: string;
  status: 'Published' | 'Archived';
  createdBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StudentPublicProfile {
  id: string;
  studentCode: string;
  nameBn: string;
  nameEn: string;
  className: string;
  section: string;
  roll: string;
  academicYear: string;
  photoUrl?: string;
  cloudinaryPublicId?: string;
  bioBn?: string;
  bioEn?: string;
  status: 'Active' | 'Leave' | 'Transferred';
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface StudentPrivateRecord {
  id: string;
  studentCode: string;
  admissionNo: string;
  nameBn: string;
  nameEn: string;
  photoUrl?: string;
  cloudinaryPublicId?: string;
  dob?: string;
  gender?: 'Male' | 'Female' | 'Other';
  bloodGroup?: string;
  address?: string;
  className: string;
  section: string;
  roll: string;
  academicYear: string;
  admissionDate?: string;
  previousSchool?: string;
  guardianName: string;
  guardianRelation?: string;
  guardianPhone: string;
  guardianWhatsapp?: string;
  guardianOptIn: boolean;
  guardianEmail?: string;
  emergencyContact?: string;
  birthRegNo?: string;
  portalUserId?: string;
  status: 'Active' | 'Leave' | 'Transferred';
  ownerUid?: string;
  parentUid?: string;
  createdBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TeacherPublicProfile {
  id: string;
  teacherCode: string;
  roleType?: TeacherStaffCategory;
  nameBn: string;
  nameEn: string;
  designationBn: string;
  designationEn: string;
  subject: string;
  qualification?: string;
  experience?: string;
  joiningDate?: string;
  photoUrl?: string;
  cloudinaryPublicId?: string;
  bioBn?: string;
  bioEn?: string;
  assignedClasses?: string[];
  status: 'Active' | 'OnLeave' | 'Inactive';
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface TeacherPrivateRecord {
  id: string;
  teacherCode: string;
  roleType: TeacherStaffCategory;
  linkedStudentId?: string;
  nameBn: string;
  nameEn: string;
  designationBn: string;
  designationEn: string;
  subject: string;
  qualification?: string;
  experience?: string;
  joiningDate?: string;
  bloodGroup?: string;
  address?: string;
  dob?: string;
  nidNumber?: string;
  bioBn?: string;
  bioEn?: string;
  portalUserId?: string;
  phone: string;
  email?: string;
  salaryAmount?: number;
  assignedClasses?: string[];
  photoUrl?: string;
  cloudinaryPublicId?: string;
  ownerUid?: string;
  status: 'Active' | 'OnLeave' | 'Inactive';
  createdBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QrToken {
  id: string;
  token: string;
  holderType?: 'student' | TeacherStaffCategory;
  studentId: string;
  studentCode: string;
  nameBn: string;
  nameEn: string;
  className: string;
  section: string;
  roll: string;
  designationBn?: string;
  designationEn?: string;
  subject?: string;
  ownerUid?: string;
  photoUrl?: string;
  active: boolean;
  createdBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ScannerDevice {
  id: string;
  deviceCode: string;
  name: string;
  location: string;
  mode: 'Entry' | 'Exit' | 'General';
  active: boolean;
  online: boolean;
  lastSeenAt?: string;
  createdBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AttendanceEvent {
  id: string;
  personType?: 'student' | TeacherStaffCategory;
  studentId: string;
  studentCode: string;
  studentNameBn: string;
  studentNameEn: string;
  className: string;
  section: string;
  date: string;
  timeLabel: string;
  eventType: 'Entry' | 'Exit' | 'Manual_Present' | 'Manual_Absent' | 'Manual_Late';
  subject?: string;
  deviceId?: string;
  deviceName?: string;
  qrToken?: string;
  operationId: string;
  isLate?: boolean;
  isEarlyExit?: boolean;
  ownerUid?: string;
  parentUid?: string;
  recordedBy?: string;
  createdAt?: unknown;
}

export interface DailyEvaluation {
  id: string;
  date: string;
  className: string;
  section: string;
  subject: string;
  studentId: string;
  studentCode: string;
  studentNameBn: string;
  studentNameEn: string;
  homeworkStatus: 'Done' | 'Incomplete' | 'NA';
  classworkStatus: 'Done' | 'Incomplete' | 'NA';
  participation: 'Good' | 'Satisfactory' | 'Needs_Improvement';
  preparation?: 'Good' | 'Needs_Improvement';
  behavior: 'Good' | 'Satisfactory' | 'Needs_Improvement';
  comment?: string;
  teacherUid: string;
  teacherName: string;
  operationId: string;
  ownerUid?: string;
  parentUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ExamMark {
  id: string;
  examId: string;
  examNameBn: string;
  examNameEn: string;
  academicYear: string;
  studentId: string;
  studentCode: string;
  studentNameBn: string;
  studentNameEn: string;
  className: string;
  section: string;
  roll: string;
  subject: string;
  marksObtained: number;
  fullMarks: number;
  passMarks: number;
  grade: string;
  gpa: number;
  published: boolean;
  ownerUid?: string;
  parentUid?: string;
  recordedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StudentFee {
  id: string;
  studentId: string;
  studentCode: string;
  studentNameBn: string;
  studentNameEn: string;
  className: string;
  subject?: string;
  feeType: 'Admission' | 'Monthly_Tuition' | 'Exam' | 'Session' | 'Transport' | 'Other';
  monthLabel: string;
  amountDue: number;
  discount: number;
  fine: number;
  amountPaid: number;
  status: 'Unpaid' | 'Partial' | 'Paid';
  receiptNo?: string;
  paymentMethod?: string;
  paidDate?: string;
  ownerUid?: string;
  parentUid?: string;
  collectedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FinanceLedgerEntry {
  id: string;
  type: 'Income' | 'Expense';
  category: string;
  description: string;
  amount: number;
  accountType: 'Cash' | 'Bank';
  date: string;
  referenceNo?: string;
  recordedBy?: string;
  createdAt?: unknown;
}

export interface NotificationQueueItem {
  id: string;
  eventId: string;
  recipientName: string;
  recipientPhone?: string;
  studentId?: string;
  channel: 'WhatsApp' | 'Push' | 'Both';
  templateType: 'Attendance_Entry' | 'Attendance_Exit_Evaluation' | 'Daily_Evaluation' | 'Notice' | 'Fee_Update';
  messageBn: string;
  messageEn: string;
  status: 'Pending' | 'Sent' | 'Delivered' | 'Failed';
  errorReason?: string;
  ownerUid?: string;
  parentUid?: string;
  createdBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  action: string;
  module: string;
  targetId: string;
  summary: string;
  actorUid: string;
  actorEmail?: string;
  actorRole: string;
  createdAt?: unknown;
}

export interface SchoolMessage {
  id: string;
  senderUid: string;
  senderName: string;
  senderRole: string;
  recipientType: 'teacher' | 'accountant' | 'receptionist' | 'parent' | 'scanner_device' | 'staff' | 'student' | 'all_staff';
  recipientId: string;
  recipientUid?: string;
  recipientName: string;
  recipientPhone?: string;
  subject: string;
  body: string;
  sendWhatsapp: boolean;
  whatsappStatus: 'None' | 'Pending' | 'Sent' | 'Failed';
  read: boolean;
  createdAt?: unknown;
}

export type LibraryVisibility = 'Public' | 'All' | 'Students' | 'Teachers' | 'Specific_Class';

export type LibraryCategory =
  | 'Textbook'
  | 'Reference'
  | 'Literature'
  | 'Science'
  | 'Exam_Guide'
  | 'Other';

export interface LibraryBook {
  id: string;
  titleBn: string;
  titleEn: string;
  author?: string;
  category: LibraryCategory;
  description?: string;
  visibility: LibraryVisibility;
  targetClass?: string;
  coverUrl?: string;
  coverPublicId?: string;
  pdfUrl: string;
  pdfFileName?: string;
  pdfSizeBytes?: number;
  published: boolean;
  createdBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

