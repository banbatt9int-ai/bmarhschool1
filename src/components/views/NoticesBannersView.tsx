import React, { useState } from 'react';
import { Plus, Trash2, Pin, BookOpen } from 'lucide-react';
import { deleteDoc, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { useT } from '../../i18n/translations';
import { CloudinaryImageUpload } from '../CloudinaryImageUpload';
import type {
  HomeBanner,
  Language,
  LibraryBook,
  Notice,
  SchoolSettings,
  UserAccount,
} from '../../types/school';

interface NoticesBannersViewProps {
  lang: Language;
  user: UserAccount;
  settings: SchoolSettings;
  banners: HomeBanner[];
  notices: Notice[];
  libraryBooks: LibraryBook[];
  onOpenSettings: () => void;
}

export const NoticesBannersView: React.FC<NoticesBannersViewProps> = ({
  lang,
  user,
  settings,
  banners,
  notices,
  libraryBooks,
  onOpenSettings,
}) => {
  const t = useT(lang);
  const [subTab, setSubTab] = useState<'banners' | 'notices' | 'library'>('banners');
  const [saving, setSaving] = useState(false);

  const [bannerForm, setBannerForm] = useState({
    titleBn: '',
    titleEn: '',
    descriptionBn: '',
    descriptionEn: '',
    imageUrl: '',
    cloudinaryPublicId: '',
    linkUrl: '',
    order: banners.length + 1,
    active: true,
  });

  const [noticeForm, setNoticeForm] = useState({
    titleBn: '',
    titleEn: '',
    bodyBn: '',
    bodyEn: '',
    category: 'General' as Notice['category'],
    audience: 'All' as Notice['audience'],
    pinned: false,
    imageUrl: '',
    cloudinaryPublicId: '',
  });

  const [bookForm, setBookForm] = useState({
    bookCode: `LIB-${101 + libraryBooks.length}`,
    titleBn: '',
    titleEn: '',
    authorBn: '',
    authorEn: '',
    category: 'Textbooks' as LibraryBook['category'],
    classLevel: '',
    shelfLocation: '',
    totalCopies: 10,
    availableCopies: 10,
    coverUrl: '',
    cloudinaryPublicId: '',
    descriptionBn: '',
    descriptionEn: '',
  });

  const handleSaveBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bannerForm.imageUrl.trim()) return;
    setSaving(true);
    try {
      const id = `banner_${Date.now()}`;
      const now = serverTimestamp();
      const batch = writeBatch(db);

      batch.set(doc(db, 'home_banners', id), {
        titleBn: bannerForm.titleBn.trim(),
        titleEn: bannerForm.titleEn.trim(),
        descriptionBn: bannerForm.descriptionBn.trim(),
        descriptionEn: bannerForm.descriptionEn.trim(),
        imageUrl: bannerForm.imageUrl.trim(),
        cloudinaryPublicId: bannerForm.cloudinaryPublicId.trim(),
        linkUrl: bannerForm.linkUrl.trim(),
        order: Number(bannerForm.order) || 1,
        active: bannerForm.active,
        createdBy: user.uid,
        createdAt: now,
        updatedAt: now,
      });

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'CREATE_BANNER',
        module: 'home_banners',
        targetId: id,
        summary: `Added home banner: ${bannerForm.titleEn}`,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();
      setBannerForm({
        titleBn: '',
        titleEn: '',
        descriptionBn: '',
        descriptionEn: '',
        imageUrl: '',
        cloudinaryPublicId: '',
        linkUrl: '',
        order: banners.length + 2,
        active: true,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'home_banners');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleBanner = async (banner: HomeBanner) => {
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'home_banners', banner.id), {
        active: !banner.active,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `home_banners/${banner.id}`);
    }
  };

  const handleDeleteBanner = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'home_banners', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `home_banners/${id}`);
    }
  };

  const handleSaveNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const id = `notice_${Date.now()}`;
      const now = serverTimestamp();
      const publishDate = new Date().toISOString().slice(0, 10);
      const batch = writeBatch(db);

      batch.set(doc(db, 'notices', id), {
        titleBn: noticeForm.titleBn.trim(),
        titleEn: noticeForm.titleEn.trim(),
        bodyBn: noticeForm.bodyBn.trim(),
        bodyEn: noticeForm.bodyEn.trim(),
        category: noticeForm.category,
        audience: noticeForm.audience,
        pinned: noticeForm.pinned,
        imageUrl: noticeForm.imageUrl.trim(),
        cloudinaryPublicId: noticeForm.cloudinaryPublicId.trim(),
        publishDate,
        status: 'Published',
        createdBy: user.uid,
        createdAt: now,
        updatedAt: now,
      });

      // Queue Notice Notification (SRS §8.3 & §22.3)
      if (settings.whatsappEnabled) {
        const eventId = `notif_notice_${id}`;
        batch.set(doc(db, 'notification_queue', eventId), {
          eventId,
          recipientName: `Audience: ${noticeForm.audience}`,
          channel: 'Both',
          templateType: 'Notice',
          messageBn: `নতুন নোটিশ: ${noticeForm.titleBn}। প্রকাশের তারিখ: ${publishDate}।`,
          messageEn: `New Notice: ${noticeForm.titleEn}. Published: ${publishDate}.`,
          status: 'Pending',
          createdBy: user.uid,
          createdAt: now,
          updatedAt: now,
        });
      }

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'PUBLISH_NOTICE',
        module: 'notices',
        targetId: id,
        summary: `Published ${noticeForm.category} notice (${noticeForm.audience}): ${noticeForm.titleEn}`,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();
      setNoticeForm({
        titleBn: '',
        titleEn: '',
        bodyBn: '',
        bodyEn: '',
        category: 'General',
        audience: 'All',
        pinned: false,
        imageUrl: '',
        cloudinaryPublicId: '',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'notices');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteNotice = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'notices', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `notices/${id}`);
    }
  };

  const handleSaveBook = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const id = `book_${Date.now()}`;
      const now = serverTimestamp();
      const total = Math.max(1, Number(bookForm.totalCopies) || 1);
      const avail = Math.min(total, Math.max(0, Number(bookForm.availableCopies) || 0));
      const batch = writeBatch(db);

      batch.set(doc(db, 'library_books', id), {
        bookCode: bookForm.bookCode.trim(),
        titleBn: bookForm.titleBn.trim(),
        titleEn: bookForm.titleEn.trim(),
        authorBn: bookForm.authorBn.trim(),
        authorEn: bookForm.authorEn.trim(),
        category: bookForm.category,
        classLevel: bookForm.classLevel.trim(),
        shelfLocation: bookForm.shelfLocation.trim(),
        totalCopies: total,
        availableCopies: avail,
        coverUrl: bookForm.coverUrl.trim(),
        cloudinaryPublicId: bookForm.cloudinaryPublicId.trim(),
        descriptionBn: bookForm.descriptionBn.trim(),
        descriptionEn: bookForm.descriptionEn.trim(),
        available: avail > 0,
        createdBy: user.uid,
        createdAt: now,
        updatedAt: now,
      });

      batch.set(doc(db, 'audit_logs', `log_${Date.now()}`), {
        action: 'ADD_LIBRARY_BOOK',
        module: 'library_books',
        targetId: id,
        summary: `Added library book ${bookForm.bookCode}: ${bookForm.titleEn}`,
        actorUid: user.uid,
        actorEmail: user.email,
        actorRole: user.role,
        createdAt: now,
      });

      await batch.commit();
      setBookForm({
        bookCode: `LIB-${102 + libraryBooks.length}`,
        titleBn: '',
        titleEn: '',
        authorBn: '',
        authorEn: '',
        category: 'Textbooks',
        classLevel: '',
        shelfLocation: '',
        totalCopies: 10,
        availableCopies: 10,
        coverUrl: '',
        cloudinaryPublicId: '',
        descriptionBn: '',
        descriptionEn: '',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'library_books');
    } finally {
      setSaving(false);
    }
  };

  const handleAdjustBookCopies = async (book: LibraryBook, delta: number) => {
    const nextAvail = Math.min(book.totalCopies, Math.max(0, book.availableCopies + delta));
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'library_books', book.id), {
        availableCopies: nextAvail,
        available: nextAvail > 0,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `library_books/${book.id}`);
    }
  };

  const handleDeleteBook = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'library_books', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `library_books/${id}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            {t('bannersNotices')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {lang === 'bn'
              ? 'হোম পেজের ব্যানার স্লাইডার, কেন্দ্রীয় নোটিশ বোর্ড ও আমাদের লাইব্রেরী পরিচালনা'
              : 'Manage home page banner carousel, central notices, and Our Library catalog.'}
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setSubTab('banners')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium ${
              subTab === 'banners' ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {lang === 'bn' ? 'হোম ব্যানার' : 'Home Banners'}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('notices')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium ${
              subTab === 'notices' ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t('notices')}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('library')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-medium ${
              subTab === 'library' ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {t('library')}
          </button>
        </div>
      </div>

      {subTab === 'banners' ? (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveBanner}
            className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 text-xs"
          >
            <h2 className="text-sm font-semibold text-slate-950 dark:text-white">{t('addBanner')}</h2>

            <CloudinaryImageUpload
              lang={lang}
              folder="school/banners"
              currentUrl={bannerForm.imageUrl}
              cloudName={settings.cloudinaryCloudName}
              uploadPreset={settings.cloudinaryUploadPreset}
              label={lang === 'bn' ? 'ব্যানার ছবি আপলোড (Cloudinary)' : 'Upload Banner Image (Cloudinary)'}
              onUploaded={(res) =>
                setBannerForm((prev) => ({
                  ...prev,
                  imageUrl: res.secureUrl,
                  cloudinaryPublicId: res.publicId,
                }))
              }
              onOpenSettings={onOpenSettings}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block mb-1 font-medium">শিরোনাম (বাংলা)</label>
                <input
                  required
                  value={bannerForm.titleBn}
                  onChange={(e) => setBannerForm({ ...bannerForm, titleBn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Title (English)</label>
                <input
                  required
                  value={bannerForm.titleEn}
                  onChange={(e) => setBannerForm({ ...bannerForm, titleEn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">বিবরণ (বাংলা)</label>
                <input
                  value={bannerForm.descriptionBn}
                  onChange={(e) => setBannerForm({ ...bannerForm, descriptionBn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Description (English)</label>
                <input
                  value={bannerForm.descriptionEn}
                  onChange={(e) => setBannerForm({ ...bannerForm, descriptionEn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Order</label>
                <input
                  type="number"
                  min={1}
                  value={bannerForm.order}
                  onChange={(e) => setBannerForm({ ...bannerForm, order: Number(e.target.value) })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Optional Link URL</label>
                <input
                  value={bannerForm.linkUrl}
                  onChange={(e) => setBannerForm({ ...bannerForm, linkUrl: e.target.value })}
                  placeholder="https://..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={saving || !bannerForm.imageUrl}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              {t('save')}
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {banners.map((b) => (
              <div
                key={b.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
              >
                <img
                  src={b.imageUrl}
                  alt={b.titleEn}
                  referrerPolicy="no-referrer"
                  className="w-full h-44 object-cover"
                />
                <div className="p-4 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-950 dark:text-white truncate">
                      #{b.order} · {lang === 'bn' ? b.titleBn : b.titleEn}
                    </p>
                    <p className="text-slate-500">{b.active ? 'Published' : 'Hidden'}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleBanner(b)}
                      className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700"
                    >
                      {b.active ? 'Hide' : 'Publish'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteBanner(b.id)}
                      className="p-1.5 rounded-md text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : subTab === 'notices' ? (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveNotice}
            className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 text-xs"
          >
            <h2 className="text-sm font-semibold text-slate-950 dark:text-white">{t('addNotice')}</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block mb-1 font-medium">শিরোনাম (বাংলা)</label>
                <input
                  required
                  value={noticeForm.titleBn}
                  onChange={(e) => setNoticeForm({ ...noticeForm, titleBn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Title (English)</label>
                <input
                  required
                  value={noticeForm.titleEn}
                  onChange={(e) => setNoticeForm({ ...noticeForm, titleEn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">বিস্তারিত (বাংলা)</label>
                <textarea
                  required
                  rows={3}
                  value={noticeForm.bodyBn}
                  onChange={(e) => setNoticeForm({ ...noticeForm, bodyBn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Details (English)</label>
                <textarea
                  required
                  rows={3}
                  value={noticeForm.bodyEn}
                  onChange={(e) => setNoticeForm({ ...noticeForm, bodyEn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Priority Category</label>
                <select
                  value={noticeForm.category}
                  onChange={(e) =>
                    setNoticeForm({ ...noticeForm, category: e.target.value as Notice['category'] })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="General">General</option>
                  <option value="Important">Important</option>
                  <option value="Emergency">Emergency</option>
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium">Audience</label>
                <select
                  value={noticeForm.audience}
                  onChange={(e) =>
                    setNoticeForm({ ...noticeForm, audience: e.target.value as Notice['audience'] })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="All">All</option>
                  <option value="Teachers">Teachers</option>
                  <option value="Students">Students</option>
                  <option value="Guardians">Guardians</option>
                </select>
              </div>
            </div>

            <CloudinaryImageUpload
              lang={lang}
              folder="school/notices"
              currentUrl={noticeForm.imageUrl}
              cloudName={settings.cloudinaryCloudName}
              uploadPreset={settings.cloudinaryUploadPreset}
              label={lang === 'bn' ? 'ঐচ্ছিক সংযুক্তি ছবি (Cloudinary)' : 'Optional Notice Attachment (Cloudinary)'}
              onUploaded={(res) =>
                setNoticeForm((prev) => ({
                  ...prev,
                  imageUrl: res.secureUrl,
                  cloudinaryPublicId: res.publicId,
                }))
              }
              onOpenSettings={onOpenSettings}
            />

            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={noticeForm.pinned}
                onChange={(e) => setNoticeForm({ ...noticeForm, pinned: e.target.checked })}
              />
              <span>Pin / Highlight Notice</span>
            </label>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800"
            >
              <Plus className="w-4 h-4" />
              {t('save')}
            </button>
          </form>

          <div className="space-y-3">
            {notices.map((n) => (
              <div
                key={n.id}
                className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 text-xs"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 text-slate-500">
                    <span className="font-semibold text-emerald-800 dark:text-emerald-400">
                      {n.category}
                    </span>
                    <span>·</span>
                    <span>{n.audience}</span>
                    <span>·</span>
                    <span className="font-mono">{n.publishDate}</span>
                    {n.pinned && <Pin className="w-3.5 h-3.5 text-amber-600" />}
                  </div>
                  <p className="font-semibold text-sm text-slate-950 dark:text-white truncate">
                    {lang === 'bn' ? n.titleBn : n.titleEn}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteNotice(n.id)}
                  className="p-2 rounded-lg text-rose-600 hover:bg-rose-50 shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveBook}
            className="p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 text-xs"
          >
            <h2 className="text-sm font-semibold text-slate-950 dark:text-white flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              <span>{lang === 'bn' ? 'লাইব্রেরীতে নতুন বই যোগ করুন' : 'Add Book to Library Catalog'}</span>
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block mb-1 font-medium">বই কোড (Book Code)</label>
                <input
                  required
                  value={bookForm.bookCode}
                  onChange={(e) => setBookForm({ ...bookForm, bookCode: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">বইয়ের নাম (বাংলা)</label>
                <input
                  required
                  value={bookForm.titleBn}
                  onChange={(e) => setBookForm({ ...bookForm, titleBn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Book Title (English)</label>
                <input
                  required
                  value={bookForm.titleEn}
                  onChange={(e) => setBookForm({ ...bookForm, titleEn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">লেখক (বাংলা)</label>
                <input
                  required
                  value={bookForm.authorBn}
                  onChange={(e) => setBookForm({ ...bookForm, authorBn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Author (English)</label>
                <input
                  required
                  value={bookForm.authorEn}
                  onChange={(e) => setBookForm({ ...bookForm, authorEn: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">Category</label>
                <select
                  value={bookForm.category}
                  onChange={(e) =>
                    setBookForm({ ...bookForm, category: e.target.value as LibraryBook['category'] })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="Textbooks">Textbooks (পাঠ্যবই)</option>
                  <option value="Science_Reference">Science & Reference (বিজ্ঞান)</option>
                  <option value="Literature">Literature (সাহিত্য)</option>
                  <option value="General">General (সাধারণ)</option>
                </select>
              </div>
              <div>
                <label className="block mb-1 font-medium">শ্রেণি (Optional Class Level)</label>
                <input
                  value={bookForm.classLevel}
                  onChange={(e) => setBookForm({ ...bookForm, classLevel: e.target.value })}
                  placeholder="Class 9-10"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div>
                <label className="block mb-1 font-medium">শেল্ফ / র‍্যাক (Shelf)</label>
                <input
                  value={bookForm.shelfLocation}
                  onChange={(e) => setBookForm({ ...bookForm, shelfLocation: e.target.value })}
                  placeholder="Rack A-1"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block mb-1 font-medium">Total Copies</label>
                  <input
                    type="number"
                    min={1}
                    value={bookForm.totalCopies}
                    onChange={(e) => setBookForm({ ...bookForm, totalCopies: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Available</label>
                  <input
                    type="number"
                    min={0}
                    value={bookForm.availableCopies}
                    onChange={(e) => setBookForm({ ...bookForm, availableCopies: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                  />
                </div>
              </div>
              <div className="sm:col-span-3 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block mb-1 font-medium">সংক্ষিপ্ত বিবরণ (বাংলা)</label>
                  <input
                    value={bookForm.descriptionBn}
                    onChange={(e) => setBookForm({ ...bookForm, descriptionBn: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                  />
                </div>
                <div>
                  <label className="block mb-1 font-medium">Description (English)</label>
                  <input
                    value={bookForm.descriptionEn}
                    onChange={(e) => setBookForm({ ...bookForm, descriptionEn: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                  />
                </div>
              </div>
            </div>

            <CloudinaryImageUpload
              lang={lang}
              folder="school/library"
              currentUrl={bookForm.coverUrl}
              cloudName={settings.cloudinaryCloudName}
              uploadPreset={settings.cloudinaryUploadPreset}
              label={lang === 'bn' ? 'বইয়ের প্রচ্ছদ ছবি (ঐচ্ছিক)' : 'Book Cover Image (Optional)'}
              onUploaded={(res) =>
                setBookForm((prev) => ({
                  ...prev,
                  coverUrl: res.secureUrl,
                  cloudinaryPublicId: res.publicId,
                }))
              }
              onOpenSettings={onOpenSettings}
            />

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              {t('save')}
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {libraryBooks.map((book) => (
              <div
                key={book.id}
                className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 h-14 rounded-lg overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0 flex items-center justify-center">
                    {book.coverUrl ? (
                      <img
                        src={book.coverUrl}
                        alt={book.titleEn}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <BookOpen className="w-5 h-5 text-emerald-700" />
                    )}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-mono text-[11px] text-slate-500">
                      {book.bookCode} · {book.category}
                    </p>
                    <p className="font-semibold text-sm text-slate-950 dark:text-white truncate">
                      {lang === 'bn' ? book.titleBn : book.titleEn}
                    </p>
                    <p className="text-slate-500 truncate">
                      {lang === 'bn' ? book.authorBn : book.authorEn} · {book.availableCopies}/{book.totalCopies}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleAdjustBookCopies(book, -1)}
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 font-mono"
                    title="Issue 1 copy"
                  >
                    -1
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAdjustBookCopies(book, 1)}
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 font-mono"
                    title="Return 1 copy"
                  >
                    +1
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteBook(book.id)}
                    className="p-1.5 rounded text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
