import React, { useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  XCircle,
  Plus,
  QrCode,
  ShieldAlert,
  Volume2,
  VolumeX,
  Eye,
  Search,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { enqueueOfflineOperation } from '../../lib/offlineSync';
import { parsePhoneList, pickValidPhone } from '../../lib/phone';
import { useT } from '../../i18n/translations';
import type {
  AttendanceEvent,
  DailyEvaluation,
  Language,
  QrToken,
  ScannerDevice,
  SchoolSettings,
  StudentPrivateRecord,
  TeacherPrivateRecord,
  UserAccount,
} from '../../types/school';

interface QrScannerViewProps {
  lang: Language;
  user: UserAccount;
  settings: SchoolSettings;
  students: StudentPrivateRecord[];
  teachers: TeacherPrivateRecord[];
  qrTokens: QrToken[];
  scanners: ScannerDevice[];
  attendance: AttendanceEvent[];
  evaluations: DailyEvaluation[];
  isOffline: boolean;
  onPendingChanged: () => void;
}

type SoundPreset = 'chime' | 'bell' | 'melody' | 'click' | 'mute';

function playTone(type: 'success' | 'error', preset: SoundPreset = 'chime', volumePercent = 80) {
  if (preset === 'mute' || volumePercent <= 0) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const vol = Math.min(1, Math.max(0.01, volumePercent / 100)) * 0.35;

    const scheduleNote = (
      freq: number,
      startOffset: number,
      duration: number,
      wave: OscillatorType = 'sine',
      peak = vol
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
      gain.gain.linearRampToValueAtTime(peak, ctx.currentTime + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + startOffset);
      osc.stop(ctx.currentTime + startOffset + duration + 0.02);
    };

    if (type === 'error') {
      scheduleNote(260, 0, 0.14, 'sawtooth', vol * 0.7);
      scheduleNote(190, 0.14, 0.2, 'sawtooth', vol * 0.7);
      return;
    }

    if (preset === 'bell') {
      scheduleNote(659.25, 0, 0.45, 'triangle', vol);
      scheduleNote(1318.5, 0, 0.35, 'sine', vol * 0.45);
    } else if (preset === 'melody') {
      scheduleNote(523.25, 0, 0.12, 'sine', vol);
      scheduleNote(659.25, 0.1, 0.12, 'sine', vol);
      scheduleNote(783.99, 0.2, 0.22, 'sine', vol);
    } else if (preset === 'click') {
      scheduleNote(1400, 0, 0.08, 'square', vol * 0.55);
    } else {
      // 'chime'
      scheduleNote(880, 0, 0.14, 'sine', vol);
      scheduleNote(1174.66, 0.11, 0.24, 'sine', vol);
    }
  } catch {
    // ignore audio block
  }
}

export const QrScannerView: React.FC<QrScannerViewProps> = ({
  lang,
  user,
  settings,
  students,
  teachers,
  qrTokens,
  scanners,
  attendance,
  evaluations,
  isOffline,
  onPendingChanged,
}) => {
  const t = useT(lang);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastScanRef = useRef<{ token: string; ts: number }>({ token: '', ts: 0 });

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [selectedDeviceId, setSelectedDeviceId] = useState(scanners[0]?.id || 'gate_entry_01');
  const [scanMode, setScanMode] = useState<'Entry' | 'Exit'>('Entry');
  const [manualToken, setManualToken] = useState('');
  const [lastResult, setLastResult] = useState<{
    ok: boolean;
    title: string;
    detail: string;
    photoUrl?: string;
    exitSummary?: string;
  } | null>(null);

  const [newDeviceName, setNewDeviceName] = useState('');
  const [newDeviceLocation, setNewDeviceLocation] = useState('');
  const [attendanceDate, setAttendanceDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [attendanceClassFilter, setAttendanceClassFilter] = useState<string>('All');
  const [attendanceSearch, setAttendanceSearch] = useState<string>('');
  const [inspectAttendanceId, setInspectAttendanceId] = useState<string | null>(null);

  const [soundPreset, setSoundPreset] = useState<SoundPreset>(() => {
    const saved = localStorage.getItem('provati_scanner_sound');
    return saved === 'bell' || saved === 'melody' || saved === 'click' || saved === 'mute'
      ? saved
      : 'chime';
  });
  const [soundVolume, setSoundVolume] = useState<number>(() => {
    const saved = Number(localStorage.getItem('provati_scanner_volume'));
    return Number.isFinite(saved) && saved >= 0 && saved <= 100 ? saved : 80;
  });

  useEffect(() => {
    localStorage.setItem('provati_scanner_sound', soundPreset);
  }, [soundPreset]);

  useEffect(() => {
    localStorage.setItem('provati_scanner_volume', String(soundVolume));
  }, [soundVolume]);

  const classOptions = useMemo(() => {
    const set = new Set<string>(['Class 6', 'Class 7', 'Class 8', 'Class 9', 'Class 10']);
    students.forEach((s) => {
      if (s.className) set.add(s.className);
    });
    return Array.from(set).sort();
  }, [students]);

  interface ConsolidatedDailyAttendanceRow {
    personId: string;
    personType: 'student' | 'teacher' | 'staff';
    code: string;
    nameBn: string;
    nameEn: string;
    className: string;
    section: string;
    roll?: string;
    events: AttendanceEvent[];
    entryEvents: AttendanceEvent[];
    exitEvents: AttendanceEvent[];
    firstEntry?: AttendanceEvent;
    lastExit?: AttendanceEvent;
    latestScan?: AttendanceEvent;
    hasLate: boolean;
    hasEarlyExit: boolean;
    status: 'Present' | 'Late' | 'Exited' | 'Absent';
  }

  const consolidatedDailyAttendance = useMemo<ConsolidatedDailyAttendanceRow[]>(() => {
    const dateEvents = attendance.filter((ev) => ev.date === attendanceDate);
    const eventsByPerson = new Map<string, AttendanceEvent[]>();
    for (const ev of dateEvents) {
      const list = eventsByPerson.get(ev.studentId) || [];
      list.push(ev);
      eventsByPerson.set(ev.studentId, list);
    }

    const studentMap = new Map<string, StudentPrivateRecord>();
    students.forEach((s) => studentMap.set(s.id, s));

    const teacherMap = new Map<string, TeacherPrivateRecord>();
    teachers.forEach((tch) => teacherMap.set(tch.id, tch));

    const rowMap = new Map<string, ConsolidatedDailyAttendanceRow>();

    const buildRow = (
      personId: string,
      personEvents: AttendanceEvent[],
      stu?: StudentPrivateRecord,
      tch?: TeacherPrivateRecord
    ): ConsolidatedDailyAttendanceRow => {
      const sortedAsc = [...personEvents].sort((a, b) => {
        const tCmp = (a.timeLabel || '').localeCompare(b.timeLabel || '');
        if (tCmp !== 0) return tCmp;
        return (a.operationId || a.id).localeCompare(b.operationId || b.id);
      });
      const sortedDesc = [...sortedAsc].reverse();

      const entryEvents = sortedAsc.filter(
        (e) =>
          e.eventType === 'Entry' ||
          e.eventType === 'Manual_Present' ||
          e.eventType === 'Manual_Late'
      );
      const exitEvents = sortedAsc.filter((e) => e.eventType === 'Exit');
      const hasLate = sortedAsc.some((e) => Boolean(e.isLate) || e.eventType === 'Manual_Late');
      const hasEarlyExit = sortedAsc.some((e) => Boolean(e.isEarlyExit));
      const allManualAbsent =
        sortedAsc.length > 0 && sortedAsc.every((e) => e.eventType === 'Manual_Absent');

      let status: ConsolidatedDailyAttendanceRow['status'] = 'Absent';
      if (sortedAsc.length > 0 && !allManualAbsent) {
        if (exitEvents.length > 0) status = 'Exited';
        else if (hasLate) status = 'Late';
        else status = 'Present';
      }

      const sample = sortedDesc[0];
      const personType: ConsolidatedDailyAttendanceRow['personType'] =
        sample?.personType ||
        (tch ? (tch.roleType === 'staff' ? 'staff' : 'teacher') : 'student');

      return {
        personId,
        personType,
        code: stu?.studentCode || tch?.teacherCode || sample?.studentCode || '',
        nameBn: stu?.nameBn || tch?.nameBn || sample?.studentNameBn || '',
        nameEn: stu?.nameEn || tch?.nameEn || sample?.studentNameEn || '',
        className:
          stu?.className ||
          sample?.className ||
          (tch ? (tch.roleType === 'staff' ? 'Staff' : 'Faculty') : ''),
        section: stu?.section || sample?.section || tch?.designationBn || '',
        roll: stu?.roll,
        events: sortedDesc,
        entryEvents,
        exitEvents,
        firstEntry: entryEvents[0],
        lastExit: exitEvents[exitEvents.length - 1],
        latestScan: sortedDesc[0],
        hasLate,
        hasEarlyExit,
        status,
      };
    };

    if (attendanceClassFilter === '__staff__') {
      for (const tch of teachers) {
        rowMap.set(
          tch.id,
          buildRow(tch.id, eventsByPerson.get(tch.id) || [], undefined, tch)
        );
      }
      for (const [pid, evs] of eventsByPerson.entries()) {
        if (!rowMap.has(pid) && evs.some((e) => e.personType && e.personType !== 'student')) {
          rowMap.set(pid, buildRow(pid, evs, undefined, teacherMap.get(pid)));
        }
      }
    } else if (attendanceClassFilter !== 'All') {
      const classStudents = students.filter((s) => s.className === attendanceClassFilter);
      for (const stu of classStudents) {
        rowMap.set(
          stu.id,
          buildRow(stu.id, eventsByPerson.get(stu.id) || [], stu, undefined)
        );
      }
      for (const [pid, evs] of eventsByPerson.entries()) {
        if (
          !rowMap.has(pid) &&
          evs.some(
            (e) =>
              e.className === attendanceClassFilter &&
              (!e.personType || e.personType === 'student')
          )
        ) {
          rowMap.set(pid, buildRow(pid, evs, studentMap.get(pid), undefined));
        }
      }
    } else {
      for (const [pid, evs] of eventsByPerson.entries()) {
        rowMap.set(pid, buildRow(pid, evs, studentMap.get(pid), teacherMap.get(pid)));
      }
    }

    const q = attendanceSearch.trim().toLowerCase();
    const list = Array.from(rowMap.values()).filter((r) => {
      if (!q) return true;
      return (
        r.nameBn.toLowerCase().includes(q) ||
        r.nameEn.toLowerCase().includes(q) ||
        r.code.toLowerCase().includes(q) ||
        r.className.toLowerCase().includes(q) ||
        (r.roll ? String(r.roll).toLowerCase().includes(q) : false)
      );
    });

    if (attendanceClassFilter === 'All') {
      list.sort((a, b) => {
        const tA = a.latestScan?.timeLabel || '';
        const tB = b.latestScan?.timeLabel || '';
        if (tA !== tB) return tB.localeCompare(tA);
        return (a.nameEn || a.nameBn).localeCompare(b.nameEn || b.nameBn);
      });
    } else {
      list.sort((a, b) => {
        if (a.roll && b.roll) {
          const diff = Number(a.roll) - Number(b.roll);
          if (!Number.isNaN(diff) && diff !== 0) return diff;
        }
        return (a.nameEn || a.nameBn).localeCompare(b.nameEn || b.nameBn);
      });
    }

    return list;
  }, [attendance, attendanceDate, attendanceClassFilter, attendanceSearch, students, teachers]);

  const dailyAttendanceSummary = useMemo(() => {
    let present = 0;
    let late = 0;
    let exited = 0;
    let absent = 0;
    let totalScans = 0;
    for (const r of consolidatedDailyAttendance) {
      totalScans += r.events.length;
      if (r.status === 'Absent') absent += 1;
      else present += 1;
      if (r.hasLate) late += 1;
      if (r.exitEvents.length > 0) exited += 1;
    }
    return { present, late, exited, absent, totalScans };
  }, [consolidatedDailyAttendance]);

  const inspectedAttendanceRow = useMemo(() => {
    if (!inspectAttendanceId) return null;
    const found = consolidatedDailyAttendance.find((r) => r.personId === inspectAttendanceId);
    if (found) return found;
    const stu = students.find((s) => s.id === inspectAttendanceId);
    const tch = teachers.find((tItem) => tItem.id === inspectAttendanceId);
    const dateEvs = attendance
      .filter((e) => e.studentId === inspectAttendanceId && e.date === attendanceDate)
      .sort((a, b) => (b.timeLabel || '').localeCompare(a.timeLabel || ''));
    if (!stu && !tch && dateEvs.length === 0) return null;
    const entryEvents = [...dateEvs]
      .reverse()
      .filter(
        (e) =>
          e.eventType === 'Entry' ||
          e.eventType === 'Manual_Present' ||
          e.eventType === 'Manual_Late'
      );
    const exitEvents = [...dateEvs].reverse().filter((e) => e.eventType === 'Exit');
    const hasLate = dateEvs.some((e) => Boolean(e.isLate) || e.eventType === 'Manual_Late');
    const hasEarlyExit = dateEvs.some((e) => Boolean(e.isEarlyExit));
    return {
      personId: inspectAttendanceId,
      personType: tch ? (tch.roleType === 'staff' ? ('staff' as const) : ('teacher' as const)) : ('student' as const),
      code: stu?.studentCode || tch?.teacherCode || dateEvs[0]?.studentCode || '',
      nameBn: stu?.nameBn || tch?.nameBn || dateEvs[0]?.studentNameBn || '',
      nameEn: stu?.nameEn || tch?.nameEn || dateEvs[0]?.studentNameEn || '',
      className: stu?.className || dateEvs[0]?.className || '',
      section: stu?.section || dateEvs[0]?.section || '',
      roll: stu?.roll,
      events: dateEvs,
      entryEvents,
      exitEvents,
      firstEntry: entryEvents[0],
      lastExit: exitEvents[exitEvents.length - 1],
      latestScan: dateEvs[0],
      hasLate,
      hasEarlyExit,
      status:
        dateEvs.length === 0
          ? ('Absent' as const)
          : exitEvents.length > 0
            ? ('Exited' as const)
            : hasLate
              ? ('Late' as const)
              : ('Present' as const),
    };
  }, [inspectAttendanceId, consolidatedDailyAttendance, students, teachers, attendance, attendanceDate]);

  const inspectedPersonOtherDates = useMemo(() => {
    if (!inspectAttendanceId) return [];
    return attendance
      .filter((e) => e.studentId === inspectAttendanceId && e.date !== attendanceDate)
      .slice(0, 12);
  }, [inspectAttendanceId, attendance, attendanceDate]);

  const activeDevice = scanners.find((s) => s.id === selectedDeviceId);

  const processQrToken = async (rawToken: string) => {
    const cleanToken = rawToken.trim();
    if (!cleanToken) return;

    const nowMs = Date.now();
    // Instant local debounce to prevent frame-by-frame double triggers
    if (lastScanRef.current.token === cleanToken && nowMs - lastScanRef.current.ts < 3000) {
      return;
    }
    lastScanRef.current = { token: cleanToken, ts: nowMs };

    const tokenRecord = qrTokens.find((q) => q.token === cleanToken);
    if (!tokenRecord || !tokenRecord.active) {
      playTone('error', soundPreset, soundVolume);
      setLastResult({
        ok: false,
        title: lang === 'bn' ? 'অবৈধ বা বাতিলকৃত QR কার্ড' : 'Invalid or Revoked QR Token',
        detail: cleanToken,
      });
      return;
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const timeLabel = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const windowMs = (settings.duplicateScanWindowSec || 120) * 1000;

    // Duplicate Scan Protection within Admin-configured window
    const recentDup = attendance.find(
      (ev) =>
        ev.studentId === tokenRecord.studentId &&
        ev.date === todayStr &&
        ev.eventType === scanMode &&
        Math.abs(nowMs - Number(ev.operationId.split('_').pop() || 0)) < windowMs
    );

    if (recentDup) {
      playTone('error', soundPreset, soundVolume);
      setLastResult({
        ok: false,
        title: lang === 'bn' ? 'ডুপ্লিকেট স্ক্যান বাতিল হয়েছে' : 'Duplicate Scan Blocked',
        detail: `${tokenRecord.nameBn} (${tokenRecord.studentCode}) — already scanned ${scanMode} within ${settings.duplicateScanWindowSec}s window.`,
        photoUrl: tokenRecord.photoUrl,
      });
      return;
    }

    const holderType = tokenRecord.holderType || 'student';
    const student = holderType === 'student' ? students.find((s) => s.id === tokenRecord.studentId) : undefined;
    const teacher = holderType !== 'student' ? teachers.find((t) => t.id === tokenRecord.studentId) : undefined;
    const ownerUid = student?.ownerUid || teacher?.ownerUid || tokenRecord.ownerUid || '';
    const parentUid = student?.parentUid || '';

    const lateCutoff = settings.lateEntryTime || '08:15';
    const earlyCutoff = settings.earlyExitTime || '13:30';
    const isLate = scanMode === 'Entry' && timeLabel > lateCutoff;
    const isEarlyExit = scanMode === 'Exit' && timeLabel < earlyCutoff;
    const operationId = `qr_${tokenRecord.studentId}_${scanMode}_${nowMs}`;
    const eventId = operationId;

    // SRS §7.6: Compile latest daily evaluations on Exit for students (never fabricate)
    let exitEvalSummaryBn = '';
    let exitEvalSummaryEn = '';
    if (holderType === 'student' && scanMode === 'Exit') {
      const todayEvals = evaluations.filter(
        (ev) => ev.studentId === tokenRecord.studentId && ev.date === todayStr
      );
      if (todayEvals.length > 0) {
        const partsBn = todayEvals.map(
          (ev) =>
            `${ev.subject}—${ev.homeworkStatus === 'Done' ? 'বাড়ির কাজ সম্পন্ন' : ev.homeworkStatus === 'Incomplete' ? 'বাড়ির কাজ অসম্পন্ন' : 'মূল্যায়িত'}`
        );
        const partsEn = todayEvals.map(
          (ev) => `${ev.subject}: HW ${ev.homeworkStatus}`
        );
        exitEvalSummaryBn = ` আজকের মূল্যায়ন: ${partsBn.join('; ')}। বিস্তারিত অ্যাপে দেখুন।`;
        exitEvalSummaryEn = ` Today's Evaluation: ${partsEn.join('; ')}. Open app for details.`;
      }
    }

    const staffRoleLabelBn = tokenRecord.designationBn || (holderType === 'staff' ? 'কর্মচারী' : 'শিক্ষক');
    const staffRoleLabelEn = tokenRecord.designationEn || (holderType === 'staff' ? 'Staff' : 'Teacher');

    const msgBn =
      holderType === 'student'
        ? scanMode === 'Entry'
          ? `প্রিয় অভিভাবক, আপনার সন্তান ${tokenRecord.nameBn} আজ ${todayStr} ${timeLabel}-এ ${settings.nameBn}-এ প্রবেশ করেছে।`
          : `প্রিয় অভিভাবক, আপনার সন্তান ${tokenRecord.nameBn} আজ ${timeLabel}-এ স্কুল ত্যাগ করেছে।${exitEvalSummaryBn}`
        : `স্কুল এলার্ট: ${tokenRecord.nameBn} (${staffRoleLabelBn}) আজ ${todayStr} ${timeLabel}-এ ${settings.nameBn}-এ ${scanMode === 'Entry' ? 'প্রবেশ (Entry)' : 'প্রস্থান (Exit)'} স্ক্যান করেছেন।`;

    const msgEn =
      holderType === 'student'
        ? scanMode === 'Entry'
          ? `Dear Guardian, your child ${tokenRecord.nameEn} entered ${settings.nameEn} on ${todayStr} at ${timeLabel}.`
          : `Dear Guardian, your child ${tokenRecord.nameEn} exited campus at ${timeLabel}.${exitEvalSummaryEn}`
        : `Staff Alert: ${tokenRecord.nameEn} (${staffRoleLabelEn}) recorded ${scanMode} at ${settings.nameEn} on ${todayStr} ${timeLabel}.`;

    // Build alert targets for Teacher/Staff scans (Head Teacher + designated numbers)
    const staffAlertTargets: { name: string; phone: string }[] = [];
    if (holderType !== 'student') {
      const seenPhones = new Set<string>();
      const headTeacherRecord = teachers.find(
        (tch) =>
          (tch.designationEn || '').toLowerCase().includes('head') ||
          (tch.designationEn || '').toLowerCase().includes('principal') ||
          (tch.designationBn || '').includes('প্রধান')
      );
      const htPhone = pickValidPhone(
        settings.headTeacherPhone,
        headTeacherRecord?.phone,
        settings.phone
      );
      if (htPhone) {
        seenPhones.add(htPhone);
        staffAlertTargets.push({
          name:
            settings.headTeacherNameBn ||
            settings.headTeacherNameEn ||
            headTeacherRecord?.nameBn ||
            'Head Teacher',
          phone: htPhone,
        });
      }
      for (const extraPhone of parsePhoneList(settings.staffAlertPhones)) {
        if (!seenPhones.has(extraPhone)) {
          seenPhones.add(extraPhone);
          staffAlertTargets.push({
            name: lang === 'bn' ? 'নির্ধারিত কর্তৃপক্ষ' : 'Designated Alert Number',
            phone: extraPhone,
          });
        }
      }
    }
    const studentGuardianPhone =
      holderType === 'student'
        ? pickValidPhone(student?.guardianWhatsapp, student?.guardianPhone)
        : '';

    if (isOffline) {
      await enqueueOfflineOperation({
        operationId,
        type: 'attendance',
        docId: eventId,
        payload: {
          personType: holderType,
          studentId: tokenRecord.studentId,
          studentCode: tokenRecord.studentCode,
          studentNameBn: tokenRecord.nameBn,
          studentNameEn: tokenRecord.nameEn,
          className: tokenRecord.className,
          section: tokenRecord.section,
          date: todayStr,
          timeLabel,
          eventType: scanMode,
          deviceId: activeDevice?.id || 'offline_device',
          deviceName: activeDevice?.name || 'Offline Scanner',
          qrToken: cleanToken,
          operationId,
          isLate,
          isEarlyExit,
          ownerUid,
          parentUid,
          recordedBy: user.uid,
        },
      });
      onPendingChanged();
      playTone('success', soundPreset, soundVolume);
      setLastResult({
        ok: true,
        title: `${tokenRecord.nameBn} — ${scanMode} (Offline Queued)`,
        detail: `${tokenRecord.className}-${tokenRecord.section} · ${timeLabel}`,
        photoUrl: tokenRecord.photoUrl,
        exitSummary: holderType === 'student' && scanMode === 'Exit' ? msgBn : undefined,
      });
      return;
    }

    try {
      const batch = writeBatch(db);
      const now = serverTimestamp();

      batch.set(doc(db, 'attendance_events', eventId), {
        personType: holderType,
        studentId: tokenRecord.studentId,
        studentCode: tokenRecord.studentCode,
        studentNameBn: tokenRecord.nameBn,
        studentNameEn: tokenRecord.nameEn,
        className: tokenRecord.className,
        section: tokenRecord.section,
        date: todayStr,
        timeLabel,
        eventType: scanMode,
        deviceId: activeDevice?.id || 'web_scanner',
        deviceName: activeDevice?.name || 'Web Kiosk Scanner',
        qrToken: cleanToken,
        operationId,
        isLate,
        isEarlyExit,
        ownerUid,
        parentUid,
        recordedBy: user.uid,
        createdAt: now,
      });

      const queuedNotifs: { id: string; phone: string; message: string }[] = [];

      if (holderType === 'student' && settings.whatsappEnabled && student?.guardianOptIn) {
        const notifId = `notif_${operationId}`;
        batch.set(doc(db, 'notification_queue', notifId), {
          eventId: operationId,
          recipientName: student.guardianName,
          recipientPhone: studentGuardianPhone,
          studentId: student.id,
          channel: 'WhatsApp',
          templateType:
            scanMode === 'Entry' ? 'Attendance_Entry' : 'Attendance_Exit_Evaluation',
          messageBn: msgBn,
          messageEn: msgEn,
          status: studentGuardianPhone ? 'Pending' : 'Failed',
          errorReason: studentGuardianPhone ? '' : 'Missing valid guardian phone number',
          ownerUid,
          parentUid,
          createdBy: user.uid,
          createdAt: now,
          updatedAt: now,
        });
        if (studentGuardianPhone) {
          queuedNotifs.push({ id: notifId, phone: studentGuardianPhone, message: msgBn });
        }
      } else if (holderType !== 'student' && staffAlertTargets.length > 0) {
        staffAlertTargets.forEach((target, idx) => {
          const notifId = `notif_${operationId}_${idx}`;
          batch.set(doc(db, 'notification_queue', notifId), {
            eventId: `${operationId}_${idx}`,
            recipientName: target.name.slice(0, 160),
            recipientPhone: target.phone.slice(0, 40),
            studentId: tokenRecord.studentId,
            channel: 'WhatsApp',
            templateType:
              scanMode === 'Entry' ? 'Attendance_Entry' : 'Attendance_Exit_Evaluation',
            messageBn: msgBn,
            messageEn: msgEn,
            status: 'Pending',
            ownerUid,
            parentUid: '',
            createdBy: user.uid,
            createdAt: now,
            updatedAt: now,
          });
          queuedNotifs.push({ id: notifId, phone: target.phone, message: msgBn });
        });
      }

      await batch.commit();

      if (queuedNotifs.length > 0) {
        const idToken = await auth.currentUser?.getIdToken().catch(() => null);
        if (idToken) {
          void Promise.all(
            queuedNotifs.map(async (q) => {
              try {
                const resp = await fetch('/api/whatsapp/dispatch', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${idToken}`,
                  },
                  body: JSON.stringify({
                    to: q.phone,
                    message: q.message,
                  }),
                });
                const resJson = (await resp.json().catch(() => ({}))) as {
                  status?: 'Pending' | 'Sent' | 'Failed';
                  errorReason?: string;
                };
                if (resJson.status) {
                  await updateDoc(doc(db, 'notification_queue', q.id), {
                    status: resJson.status,
                    errorReason: (resJson.errorReason || '').slice(0, 300),
                    updatedAt: serverTimestamp(),
                  }).catch(() => {});
                }
              } catch {
                // queue item remains Pending for manual retry / WhatsApp link
              }
            })
          );
        }
      }

      const staffNotifLine =
        holderType !== 'student'
          ? staffAlertTargets.length > 0
            ? lang === 'bn'
              ? `প্রধান শিক্ষক ও নির্ধারিত নম্বরে এলার্ট পাঠানো হয়েছে: ${staffAlertTargets.map((tItem) => `${tItem.name} (${tItem.phone})`).join(', ')}`
              : `Head Teacher & designated alert queued for: ${staffAlertTargets.map((tItem) => `${tItem.name} (${tItem.phone})`).join(', ')}`
            : lang === 'bn'
              ? 'প্রধান শিক্ষক / নির্ধারিত এলার্ট নম্বর সেটিংস থেকে যুক্ত করুন।'
              : 'Add Head Teacher / designated alert phone numbers in Settings to send scan alerts.'
          : undefined;

      playTone('success', soundPreset, soundVolume);
      setLastResult({
        ok: true,
        title: `${lang === 'bn' ? tokenRecord.nameBn : tokenRecord.nameEn} — ${scanMode}`,
        detail: `${holderType !== 'student' ? `${tokenRecord.designationBn || holderType} · ` : ''}${tokenRecord.className}-${tokenRecord.section} · ${timeLabel}${isLate ? ' (Late)' : ''}${isEarlyExit ? ' (Early Exit)' : ''}`,
        photoUrl: tokenRecord.photoUrl,
        exitSummary:
          holderType === 'student' && scanMode === 'Exit'
            ? msgBn
            : staffNotifLine,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'attendance_events');
    }
  };

  // Continuous automatic camera frame loop (No Scan Button needed)
  useEffect(() => {
    if (!cameraActive) return;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let cancelled = false;

    const startCamera = async () => {
      try {
        setCameraError(null);
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (cancelled || !videoRef.current) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();

        const tick = () => {
          if (cancelled || !videoRef.current || !canvasRef.current) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (video.readyState === video.HAVE_ENOUGH_DATA) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'dontInvert',
              });
              if (decoded?.data) {
                void processQrToken(decoded.data);
              }
            }
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch (err) {
        setCameraError(
          err instanceof Error ? err.message : 'Unable to access camera device.'
        );
        setCameraActive(false);
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((tr) => tr.stop());
      }
    };
  }, [cameraActive, scanMode, selectedDeviceId]);

  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeviceName.trim()) return;
    try {
      const id = `scanner_${Date.now()}`;
      const batch = writeBatch(db);
      const now = serverTimestamp();
      batch.set(doc(db, 'scanner_devices', id), {
        deviceCode: `DEV-${Date.now().toString().slice(-4)}`,
        name: newDeviceName.trim().slice(0, 120),
        location: newDeviceLocation.trim().slice(0, 160) || 'Main Gate',
        mode: scanMode,
        active: true,
        online: true,
        lastSeenAt: new Date().toISOString(),
        createdBy: user.uid,
        createdAt: now,
        updatedAt: now,
      });
      await batch.commit();
      setNewDeviceName('');
      setNewDeviceLocation('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'scanner_devices');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            {t('qrScanner')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {lang === 'bn'
              ? 'ক্যামেরার সামনে QR কার্ড ধরলেই স্বয়ংক্রিয়ভাবে প্রবেশ/প্রস্থান ও দৈনিক মূল্যায়ন সারাংশ তৈরি হয়'
              : 'Hold a Student QR ID Card in front of the camera for automatic Entry/Exit recording and Exit Evaluation WhatsApp summary.'}
          </p>
        </div>

        <div className="inline-flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setScanMode('Entry')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${
              scanMode === 'Entry'
                ? 'bg-emerald-900 text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t('entryMode')}
          </button>
          <button
            type="button"
            onClick={() => setScanMode('Exit')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium ${
              scanMode === 'Exit'
                ? 'bg-amber-600 text-white'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t('exitMode')}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Live Camera Kiosk */}
        <div className="lg:col-span-7 p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {scanners.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.location})
                </option>
              ))}
              {scanners.length === 0 && <option value="gate_entry_01">Web Kiosk Scanner</option>}
            </select>

            <button
              type="button"
              onClick={() => setCameraActive((v) => !v)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium text-white ${
                cameraActive ? 'bg-rose-700 hover:bg-rose-600' : 'bg-emerald-900 hover:bg-emerald-800'
              }`}
            >
              {cameraActive ? <CameraOff className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
              {cameraActive ? t('stopCamera') : t('startCamera')}
            </button>
          </div>

          {/* Scanner Sound & Volume Controls */}
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              {soundPreset === 'mute' || soundVolume === 0 ? (
                <VolumeX className="w-4 h-4 text-slate-400" />
              ) : (
                <Volume2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
              )}
              <label className="font-medium text-slate-700 dark:text-slate-300">
                {lang === 'bn' ? 'স্ক্যান শব্দ:' : 'Sound:'}
              </label>
              <select
                value={soundPreset}
                onChange={(e) => {
                  const next = e.target.value as SoundPreset;
                  setSoundPreset(next);
                  playTone('success', next, soundVolume);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="chime">{lang === 'bn' ? 'চাইম (Chime)' : 'Chime'}</option>
                <option value="bell">{lang === 'bn' ? 'স্কুল ঘণ্টা (Bell)' : 'School Bell'}</option>
                <option value="melody">{lang === 'bn' ? 'মেলোডি (Melody)' : 'Melody'}</option>
                <option value="click">{lang === 'bn' ? 'ডিজিটাল বিপ (Beep)' : 'Digital Beep'}</option>
                <option value="mute">{lang === 'bn' ? 'নিঃশব্দ (Mute)' : 'Mute'}</option>
              </select>
            </div>

            <div className="flex items-center gap-2.5 flex-1 min-w-[180px] max-w-xs">
              <span className="text-slate-500 whitespace-nowrap">
                {lang === 'bn' ? 'ভলিউম:' : 'Vol:'}
              </span>
              <input
                type="range"
                min={0}
                max={100}
                value={soundVolume}
                onChange={(e) => setSoundVolume(Number(e.target.value))}
                className="w-full accent-emerald-800"
              />
              <span className="font-mono w-9 text-right">{soundVolume}%</span>
              <button
                type="button"
                onClick={() => playTone('success', soundPreset, soundVolume)}
                className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {lang === 'bn' ? 'শুনুন' : 'Test'}
              </button>
            </div>
          </div>

          <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-video flex items-center justify-center border border-slate-800">
            <video ref={videoRef} playsInline muted className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`} />
            <canvas ref={canvasRef} className="hidden" />
            {!cameraActive && (
              <div className="text-center p-6 space-y-2 text-slate-400">
                <QrCode className="w-10 h-10 mx-auto text-slate-500" />
                <p className="text-xs">
                  {lang === 'bn'
                    ? 'স্বয়ংক্রিয় স্ক্যানিং শুরু করতে ক্যামেরা চালু করুন অথবা নিচে QR টোকেন যাচাই করুন।'
                    : 'Start camera for continuous automatic QR detection, or verify a token below.'}
                </p>
              </div>
            )}
          </div>

          {cameraError && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{cameraError}</span>
            </div>
          )}

          {/* Manual / Desktop QR Token Verification */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              {t('testScan')}
            </label>
            <div className="flex gap-2">
              <input
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                placeholder="QR_STD_2026_001"
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
              />
              <button
                type="button"
                onClick={() => void processQrToken(manualToken)}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-emerald-800 text-white text-xs font-medium whitespace-nowrap"
              >
                {scanMode}
              </button>
            </div>
            {qrTokens.filter((q) => q.active).length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {qrTokens
                  .filter((q) => q.active)
                  .slice(0, 8)
                  .map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => {
                        setManualToken(q.token);
                        void processQrToken(q.token);
                      }}
                      className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-mono hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      {q.studentCode}{q.holderType && q.holderType !== 'student' ? ` (${q.holderType})` : ''}
                    </button>
                  ))}
              </div>
            )}
          </div>

          {lastResult && (
            <div
              className={`p-4 rounded-xl border ${
                lastResult.ok
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-950 dark:text-emerald-100'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-950 dark:text-rose-100'
              } space-y-2`}
            >
              <div className="flex items-center gap-3">
                {lastResult.ok ? (
                  <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0" />
                ) : (
                  <XCircle className="w-6 h-6 text-rose-700 shrink-0" />
                )}
                <div>
                  <p className="text-sm font-bold">{lastResult.title}</p>
                  <p className="text-xs opacity-80">{lastResult.detail}</p>
                </div>
              </div>
              {lastResult.exitSummary && (
                <p className="text-xs pt-2 border-t border-emerald-200 dark:border-emerald-800 leading-relaxed">
                  <strong>{lang === 'bn' ? 'WhatsApp বার্তা / এলার্ট:' : 'WhatsApp Alert / Summary:'}</strong>{' '}
                  {lastResult.exitSummary}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Consolidated Date & Class Attendance Log + Register Device */}
        <div className="lg:col-span-5 space-y-6">
          <div className="p-5 sm:p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-950 dark:text-white">
                {lang === 'bn' ? 'সর্বশেষ উপস্থিতি লগ' : 'Recent Attendance Events'}
              </h2>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                {attendanceDate}
              </span>
            </div>

            {/* Date (default today), Class & Quick Search Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block mb-1 text-[11px] font-medium text-slate-500">
                  {lang === 'bn' ? 'তারিখ' : 'Date'}
                </label>
                <input
                  type="date"
                  value={attendanceDate}
                  onChange={(e) =>
                    setAttendanceDate(e.target.value || new Date().toISOString().slice(0, 10))
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 text-[11px] font-medium text-slate-500">
                  {lang === 'bn' ? 'শ্রেণি নির্বাচন' : 'Select Class'}
                </label>
                <select
                  value={attendanceClassFilter}
                  onChange={(e) => setAttendanceClassFilter(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="All">
                    {lang === 'bn' ? 'সকল শ্রেণি ও স্টাফ' : 'All Classes & Staff'}
                  </option>
                  {classOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                  <option value="__staff__">
                    {lang === 'bn' ? 'শিক্ষক ও কর্মচারী' : 'Teachers & Staff'}
                  </option>
                </select>
              </div>
              <div className="sm:col-span-2 relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={attendanceSearch}
                  onChange={(e) => setAttendanceSearch(e.target.value)}
                  placeholder={
                    lang === 'bn'
                      ? 'নাম, আইডি বা রোল দিয়ে খুঁজুন...'
                      : 'Search by name, code, or roll...'
                  }
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-xs"
                />
              </div>
            </div>

            {/* Compact Summary Strip */}
            <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
              <div className="p-2 rounded-lg bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900">
                <p className="text-slate-500">{lang === 'bn' ? 'উপস্থিত' : 'Present'}</p>
                <p className="font-bold font-mono text-emerald-800 dark:text-emerald-300">
                  {dailyAttendanceSummary.present}
                </p>
              </div>
              <div className="p-2 rounded-lg bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-900">
                <p className="text-slate-500">{lang === 'bn' ? 'বিলম্ব / প্রস্থান' : 'Late / Exit'}</p>
                <p className="font-bold font-mono text-amber-800 dark:text-amber-300">
                  {dailyAttendanceSummary.late} / {dailyAttendanceSummary.exited}
                </p>
              </div>
              <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <p className="text-slate-500">
                  {attendanceClassFilter !== 'All'
                    ? lang === 'bn'
                      ? 'অনুপস্থিত'
                      : 'Absent'
                    : lang === 'bn'
                      ? 'মোট স্ক্যান'
                      : 'Total Scans'}
                </p>
                <p className="font-bold font-mono text-slate-900 dark:text-white">
                  {attendanceClassFilter !== 'All'
                    ? dailyAttendanceSummary.absent
                    : dailyAttendanceSummary.totalScans}
                </p>
              </div>
            </div>

            {/* Consolidated Single Row Per Person */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto text-xs">
              {consolidatedDailyAttendance.map((row) => (
                <div
                  key={row.personId}
                  className="py-2.5 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <p className="font-semibold text-slate-900 dark:text-white truncate">
                        {lang === 'bn' ? row.nameBn : row.nameEn}
                      </p>
                      {row.hasLate && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                          {lang === 'bn' ? 'বিলম্ব' : 'Late'}
                        </span>
                      )}
                      {row.hasEarlyExit && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300 text-[10px] font-semibold">
                          {lang === 'bn' ? 'আগাম প্রস্থান' : 'Early Exit'}
                        </span>
                      )}
                    </div>
                    <p className="text-slate-500 font-mono text-[11px] truncate">
                      {row.code} · {row.className}
                      {row.roll ? ` · Roll ${row.roll}` : row.section ? ` · ${row.section}` : ''}
                    </p>
                    <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300 mt-0.5">
                      {row.events.length === 0 ? (
                        <span className="text-rose-600 dark:text-rose-400">
                          {lang === 'bn' ? 'এই তারিখে কোনো স্ক্যান নেই' : 'No scans on this date'}
                        </span>
                      ) : (
                        <>
                          {row.firstEntry
                            ? `${lang === 'bn' ? 'প্রবেশ' : 'In'}: ${row.firstEntry.timeLabel}`
                            : ''}
                          {row.firstEntry && row.lastExit ? ' · ' : ''}
                          {row.lastExit
                            ? `${lang === 'bn' ? 'প্রস্থান' : 'Out'}: ${row.lastExit.timeLabel}`
                            : ''}
                          {!row.firstEntry && !row.lastExit && row.latestScan
                            ? `${row.latestScan.eventType} (${row.latestScan.timeLabel})`
                            : ''}
                        </>
                      )}
                    </p>
                  </div>

                  <div className="shrink-0 flex items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                        row.status === 'Absent'
                          ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                          : row.status === 'Exited'
                            ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                            : row.status === 'Late'
                              ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                              : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {row.status === 'Absent'
                        ? lang === 'bn'
                          ? 'অনুপস্থিত'
                          : 'Absent'
                        : row.status === 'Exited'
                          ? lang === 'bn'
                            ? 'প্রস্থান'
                            : 'Exited'
                          : row.status === 'Late'
                            ? lang === 'bn'
                              ? 'বিলম্ব'
                              : 'Late'
                            : lang === 'bn'
                              ? 'উপস্থিত'
                              : 'Present'}
                    </span>

                    <button
                      type="button"
                      onClick={() => setInspectAttendanceId(row.personId)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-emerald-900 hover:text-white text-slate-700 dark:text-slate-200 text-[11px] font-medium transition-colors"
                    >
                      <Eye className="w-3 h-3" />
                      <span>
                        {lang === 'bn' ? `লগ (${row.events.length})` : `Logs (${row.events.length})`}
                      </span>
                    </button>
                  </div>
                </div>
              ))}
              {consolidatedDailyAttendance.length === 0 && (
                <p className="py-8 text-center text-slate-500">
                  {lang === 'bn'
                    ? `${attendanceDate} তারিখে নির্ধারিত শ্রেণির কোনো উপস্থিতি লগ পাওয়া যায়নি।`
                    : `No attendance records found on ${attendanceDate} for the selected filter.`}
                </p>
              )}
            </div>
          </div>

          {(user.role === 'super_admin' || user.role === 'school_admin') && (
            <form
              onSubmit={handleRegisterDevice}
              className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs"
            >
              <h3 className="text-sm font-semibold text-slate-950 dark:text-white">
                {lang === 'bn' ? 'নতুন QR স্ক্যানার নিবন্ধন' : 'Register New Scanner Device'}
              </h3>
              <input
                required
                value={newDeviceName}
                onChange={(e) => setNewDeviceName(e.target.value)}
                placeholder={lang === 'bn' ? 'ডিভাইসের নাম (যেমন: গেট ২ স্ক্যানার)' : 'Device name (e.g. Gate 2 Tablet)'}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
              <input
                value={newDeviceLocation}
                onChange={(e) => setNewDeviceLocation(e.target.value)}
                placeholder={lang === 'bn' ? 'অবস্থান (যেমন: পূর্ব গেট)' : 'Location (e.g. East Gate)'}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800"
              >
                <Plus className="w-3.5 h-3.5" />
                {lang === 'bn' ? 'ডিভাইস যুক্ত করুন' : 'Register Device'}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Consolidated Single-Person Daily QR Scan Logs Modal */}
      {inspectedAttendanceRow && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-2xl w-full max-h-[88vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-5 text-xs">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-slate-950 dark:text-white">
                  {lang === 'bn' ? inspectedAttendanceRow.nameBn : inspectedAttendanceRow.nameEn}
                </h2>
                <p className="font-mono text-slate-500">
                  {inspectedAttendanceRow.code} · {inspectedAttendanceRow.className}
                  {inspectedAttendanceRow.roll
                    ? ` · Roll ${inspectedAttendanceRow.roll}`
                    : inspectedAttendanceRow.section
                      ? ` · ${inspectedAttendanceRow.section}`
                      : ''}{' '}
                  · {attendanceDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectAttendanceId(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <p className="text-[11px] text-slate-500">
                  {lang === 'bn' ? 'মোট স্ক্যান' : 'Scans on Date'}
                </p>
                <p className="text-sm font-bold font-mono">{inspectedAttendanceRow.events.length}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <p className="text-[11px] text-slate-500">
                  {lang === 'bn' ? 'প্রথম প্রবেশ' : 'First Entry'}
                </p>
                <p className="text-sm font-bold font-mono text-emerald-700 dark:text-emerald-400">
                  {inspectedAttendanceRow.firstEntry?.timeLabel || '-'}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <p className="text-[11px] text-slate-500">
                  {lang === 'bn' ? 'সর্বশেষ প্রস্থান' : 'Last Exit'}
                </p>
                <p className="text-sm font-bold font-mono text-amber-700 dark:text-amber-400">
                  {inspectedAttendanceRow.lastExit?.timeLabel || '-'}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <p className="text-[11px] text-slate-500">
                  {lang === 'bn' ? 'অবস্থা' : 'Status'}
                </p>
                <p className="text-sm font-bold">{inspectedAttendanceRow.status}</p>
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                {lang === 'bn'
                  ? `${attendanceDate} তারিখের সকল QR স্ক্যান ও উপস্থিতি লগ`
                  : `All Attendance Scans on ${attendanceDate}`}
              </h3>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
                <table className="w-full min-w-[480px] text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3 font-medium">#</th>
                      <th className="py-2.5 px-3 font-medium">{lang === 'bn' ? 'সময়' : 'Time'}</th>
                      <th className="py-2.5 px-3 font-medium">{lang === 'bn' ? 'ধরন' : 'Type'}</th>
                      <th className="py-2.5 px-3 font-medium">{lang === 'bn' ? 'ডিভাইস / গেট' : 'Device'}</th>
                      <th className="py-2.5 px-3 font-medium">{lang === 'bn' ? 'মন্তব্য' : 'Notes'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {inspectedAttendanceRow.events.map((ev, idx) => (
                      <tr key={ev.id}>
                        <td className="py-2.5 px-3 font-mono text-slate-500">{idx + 1}</td>
                        <td className="py-2.5 px-3 font-mono font-semibold">{ev.timeLabel}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`font-semibold ${
                              ev.eventType === 'Entry' || ev.eventType === 'Manual_Present'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : ev.eventType === 'Manual_Absent'
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {ev.eventType}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                          {ev.deviceName || ev.deviceId || '-'}
                        </td>
                        <td className="py-2.5 px-3">
                          {ev.isLate && (
                            <span className="inline-block mr-1 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                              {lang === 'bn' ? 'বিলম্ব' : 'Late'}
                            </span>
                          )}
                          {ev.isEarlyExit && (
                            <span className="inline-block px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300 text-[10px] font-semibold">
                              {lang === 'bn' ? 'আগাম প্রস্থান' : 'Early Exit'}
                            </span>
                          )}
                          {!ev.isLate && !ev.isEarlyExit && <span className="text-slate-400">-</span>}
                        </td>
                      </tr>
                    ))}
                    {inspectedAttendanceRow.events.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          {lang === 'bn'
                            ? `${attendanceDate} তারিখে কোনো স্ক্যান লগ পাওয়া যায়নি।`
                            : `No scan events logged on ${attendanceDate}.`}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {inspectedPersonOtherDates.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <h4 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                  {lang === 'bn' ? 'অন্যান্য তারিখের সাম্প্রতিক লগ' : 'Recent History (Other Dates)'}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {inspectedPersonOtherDates.map((ev) => (
                    <div
                      key={ev.id}
                      className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between font-mono text-[11px]"
                    >
                      <span>
                        {ev.date} · {ev.timeLabel}
                      </span>
                      <span
                        className={`font-semibold ${
                          ev.eventType === 'Entry' || ev.eventType === 'Manual_Present'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {ev.eventType}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
