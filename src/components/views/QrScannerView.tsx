import React, { useEffect, useRef, useState } from 'react';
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

        {/* Right Column: Recent Scans + Register Device */}
        <div className="lg:col-span-5 space-y-6">
          <div className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h2 className="text-base font-semibold text-slate-950 dark:text-white">
              {lang === 'bn' ? 'সর্বশেষ উপস্থিতি লগ' : 'Recent Attendance Events'}
            </h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-72 overflow-y-auto text-xs">
              {attendance.slice(0, 12).map((ev) => (
                <div key={ev.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-medium text-slate-900 dark:text-white">
                      {lang === 'bn' ? ev.studentNameBn : ev.studentNameEn}
                    </p>
                    <p className="text-slate-500 font-mono">
                      {ev.studentCode} · {ev.date} {ev.timeLabel}
                    </p>
                  </div>
                  <span
                    className={`font-semibold ${
                      ev.eventType === 'Entry' ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {ev.eventType}
                  </span>
                </div>
              ))}
              {attendance.length === 0 && (
                <p className="py-6 text-center text-slate-500">
                  {lang === 'bn' ? 'কোনো স্ক্যান রেকর্ড নেই।' : 'No attendance events recorded yet.'}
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
    </div>
  );
};
