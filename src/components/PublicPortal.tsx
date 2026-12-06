import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Search,
  MapPin,
  Phone,
  Mail,
  ExternalLink,
  Calendar,
  BookOpen,
  Pin,
  X,
  Moon,
  Sun,
  ShieldCheck,
  KeyRound,
  GraduationCap,
  Library,
  PhoneCall,
  MessageCircle,
} from 'lucide-react';
import { useT } from '../i18n/translations';
import { DEFAULT_DEMO_LIBRARY_BOOKS, SCHOOL_IMAGES } from '../lib/defaultSchoolData';
import { toTelHref, toWhatsAppDigits } from '../lib/phoneUtils';
import type {
  HomeBanner,
  Language,
  LibraryBook,
  Notice,
  SchoolSettings,
  StudentPublicProfile,
  TeacherPublicProfile,
  UserAccount,
} from '../types/school';

interface PublicPortalProps {
  lang: Language;
  onLangChange: (lang: Language) => void;
  darkMode: boolean;
  onToggleDark: () => void;
  settings: SchoolSettings;
  banners: HomeBanner[];
  notices: Notice[];
  libraryBooks?: LibraryBook[];
  studentsPublic: StudentPublicProfile[];
  teachersPublic: TeacherPublicProfile[];
  user: UserAccount | null;
  isOffline: boolean;
  apiAvailable?: boolean;
  onSignInClick: () => void;
  onCredentialLogin: (userId: string, password: string) => Promise<string | null>;
  onOpenPortal: () => void;
}

export const PublicPortal: React.FC<PublicPortalProps> = ({
  lang,
  onLangChange,
  darkMode,
  onToggleDark,
  settings,
  banners,
  notices,
  libraryBooks = DEFAULT_DEMO_LIBRARY_BOOKS,
  studentsPublic,
  teachersPublic,
  user,
  isOffline,
  apiAvailable = false,
  onSignInClick,
  onCredentialLogin,
  onOpenPortal,
}) => {
  const t = useT(lang);
  const activeBanners = banners.filter((b) => b.active).sort((a, b) => a.order - b.order);
  const [slideIdx, setSlideIdx] = useState(0);
  const [noticeFilter, setNoticeFilter] = useState<'All' | 'General' | 'Important' | 'Emergency'>('All');
  const [noticeQuery, setNoticeQuery] = useState('');
  const [selectedNotice, setSelectedNotice] = useState<Notice | null>(null);
  const [directoryRoleFilter, setDirectoryRoleFilter] = useState<'all' | 'teacher' | 'staff'>('all');
  const [directorySearch, setDirectorySearch] = useState('');
  const [libraryCategory, setLibraryCategory] = useState<
    'All' | 'Textbooks' | 'Science_Reference' | 'Literature' | 'General'
  >('All');
  const [librarySearch, setLibrarySearch] = useState('');
  const [phoneActionsOpen, setPhoneActionsOpen] = useState(false);

  // Portal Login Modal state
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [credUserId, setCredUserId] = useState('');
  const [credPassword, setCredPassword] = useState('');
  const [credLoading, setCredLoading] = useState(false);
  const [credError, setCredError] = useState<string | null>(null);

  useEffect(() => {
    if (activeBanners.length <= 1) return;
    const timer = window.setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % activeBanners.length);
    }, 6500);
    return () => window.clearInterval(timer);
  }, [activeBanners.length]);

  const currentBanner = activeBanners[slideIdx % Math.max(1, activeBanners.length)];

  const filteredNotices = notices
    .filter((n) => n.status === 'Published')
    .filter((n) => (noticeFilter === 'All' ? true : n.category === noticeFilter))
    .filter((n) => {
      const q = noticeQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        n.titleBn.toLowerCase().includes(q) ||
        n.titleEn.toLowerCase().includes(q) ||
        n.bodyBn.toLowerCase().includes(q) ||
        n.bodyEn.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));

  const filteredTeachers = teachersPublic
    .filter((item) => {
      if (directoryRoleFilter === 'all') return true;
      return (item.roleType || 'teacher') === directoryRoleFilter;
    })
    .filter((item) => {
      const q = directorySearch.trim().toLowerCase();
      if (!q) return true;
      return (
        item.nameBn.toLowerCase().includes(q) ||
        item.nameEn.toLowerCase().includes(q) ||
        item.subject.toLowerCase().includes(q) ||
        item.teacherCode.toLowerCase().includes(q) ||
        (item.qualification || '').toLowerCase().includes(q) ||
        (item.designationBn || '').toLowerCase().includes(q) ||
        (item.designationEn || '').toLowerCase().includes(q)
      );
    });

  const filteredLibraryBooks = (libraryBooks.length > 0 ? libraryBooks : DEFAULT_DEMO_LIBRARY_BOOKS)
    .filter((book) => (libraryCategory === 'All' ? true : book.category === libraryCategory))
    .filter((book) => {
      const q = librarySearch.trim().toLowerCase();
      if (!q) return true;
      return (
        book.titleBn.toLowerCase().includes(q) ||
        book.titleEn.toLowerCase().includes(q) ||
        book.authorBn.toLowerCase().includes(q) ||
        book.authorEn.toLowerCase().includes(q) ||
        book.bookCode.toLowerCase().includes(q) ||
        (book.classLevel || '').toLowerCase().includes(q)
      );
    });

  const phoneTelHref = toTelHref(settings.phone);
  const phoneWaDigits = toWhatsAppDigits(settings.phone);

  const handleCredSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCredError(null);
    if (!navigator.onLine) {
      setCredError(t('noInternetLogin'));
      return;
    }
    setCredLoading(true);
    const err = await onCredentialLogin(credUserId, credPassword);
    setCredLoading(false);
    if (err) {
      setCredError(err);
    } else {
      setLoginModalOpen(false);
      setCredPassword('');
    }
  };

  const schoolName = lang === 'bn' ? settings.nameBn : settings.nameEn;
  const aboutText =
    lang === 'bn'
      ? settings.aboutBn ||
        'একক স্কুলের কেন্দ্রীয় ডিজিটাল ব্যবস্থাপনার আওতায় প্রতিটি শ্রেণিকক্ষে বিষয়ভিত্তিক দৈনিক মূল্যায়ন, QR আইডি কার্ডের মাধ্যমে গেটে উপস্থিতি যাচাই এবং অভিভাবকদের কাছে তাৎক্ষণিক তথ্য পৌঁছে দেওয়া হয়।'
      : settings.aboutEn ||
        'Under our unified single-school management platform, teachers record daily subject evaluations, campus gates verify student entry and exit via QR tokens, and parents stay informed in real time.';

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="#top"
            className="flex items-center gap-2.5 min-w-0 max-w-[220px] sm:max-w-xs md:max-w-sm"
          >
            <img
              src={settings.logoUrl || SCHOOL_IMAGES.crestEmblem}
              alt={schoolName}
              referrerPolicy="no-referrer"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700 bg-white"
            />
            <span className="text-sm sm:text-lg font-bold tracking-tight text-emerald-950 dark:text-white truncate">
              {schoolName}
            </span>
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <a
              href="#top"
              className="hover:text-emerald-900 dark:hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              {t('home')}
            </a>
            <a
              href="#notices"
              className="hover:text-emerald-900 dark:hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              {t('notices')}
            </a>
            <a
              href="#directory"
              className="hover:text-emerald-900 dark:hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              {t('directory')}
            </a>
            <a
              href="#library"
              className="hover:text-emerald-900 dark:hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              {t('library')}
            </a>
            <a
              href="#about"
              className="hover:text-emerald-900 dark:hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              {t('about')}
            </a>
          </nav>

          <div className="shrink-0">
            {user ? (
              <button
                type="button"
                onClick={onOpenPortal}
                className="px-3.5 sm:px-4 py-2 rounded-lg bg-emerald-900 text-white text-xs sm:text-sm font-medium hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0"
              >
                {t('openDashboard')}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setCredError(null);
                  setLoginModalOpen(true);
                }}
                className="px-3.5 sm:px-4 py-2 rounded-lg bg-emerald-900 text-white text-xs sm:text-sm font-medium hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0"
              >
                {t('portalLogin')}
              </button>
            )}
          </div>
        </div>
        {/* Mobile Quick Anchor Strip */}
        <div className="md:hidden border-t border-slate-100 dark:border-slate-900 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium text-slate-600 dark:text-slate-300">
          <a href="#top" className="whitespace-nowrap shrink-0 hover:text-emerald-800">{t('home')}</a>
          <a href="#notices" className="whitespace-nowrap shrink-0 hover:text-emerald-800">{t('notices')}</a>
          <a href="#directory" className="whitespace-nowrap shrink-0 hover:text-emerald-800">{t('directory')}</a>
          <a href="#library" className="whitespace-nowrap shrink-0 hover:text-emerald-800">{t('library')}</a>
          <a href="#about" className="whitespace-nowrap shrink-0 hover:text-emerald-800">{t('about')}</a>
        </div>
      </header>

      {isOffline && (
        <div className="bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-900 px-6 py-2.5 text-center text-xs font-medium text-amber-900 dark:text-amber-200">
          {t('offlineBanner')}
        </div>
      )}

      {/* Hero Section with Banner Slider/Carousel */}
      <section id="top" className="max-w-7xl w-full mx-auto px-6 pt-8 pb-12 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400">
            <span>EIIN: <strong className="font-mono text-slate-900 dark:text-slate-200">{settings.eiin}</strong></span>
            <span aria-hidden="true">·</span>
            <span>{lang === 'bn' ? `স্থাপিত ${settings.established || '1986'}` : `Est. ${settings.established || '1986'}`}</span>
            <span aria-hidden="true">·</span>
            <span>{lang === 'bn' ? `শিক্ষাবর্ষ ${settings.academicYear}` : `Academic Year ${settings.academicYear}`}</span>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/70 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => onLangChange('bn')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  lang === 'bn'
                    ? 'bg-white dark:bg-slate-900 text-emerald-950 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                বাংলা
              </button>
              <button
                type="button"
                onClick={() => onLangChange('en')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  lang === 'en'
                    ? 'bg-white dark:bg-slate-900 text-emerald-950 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                English
              </button>
            </div>
            <button
              type="button"
              onClick={onToggleDark}
              aria-label="Toggle color theme"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Main Hero Carousel Frame (Mobile stacked + Desktop overlay, zero Login button clutter) */}
        <div className="relative rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900 w-full">
          {currentBanner ? (
            <div className="md:relative md:aspect-[16/9] md:max-h-[540px] w-full">
              <div className="relative aspect-[16/9] md:aspect-auto md:h-full w-full overflow-hidden">
                <img
                  src={currentBanner.imageUrl || SCHOOL_IMAGES.campusHero}
                  alt={lang === 'bn' ? currentBanner.titleBn : currentBanner.titleEn}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <div className="hidden md:block absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/45 to-slate-950/15" />

                {activeBanners.length > 1 && (
                  <div className="md:hidden absolute bottom-3 right-3 flex items-center gap-1.5 bg-slate-950/75 backdrop-blur-xs rounded-lg px-2 py-1">
                    <button
                      type="button"
                      aria-label="Previous banner"
                      onClick={() =>
                        setSlideIdx((prev) => (prev - 1 + activeBanners.length) % activeBanners.length)
                      }
                      className="p-1 text-white"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-[11px] font-mono text-white tabular-nums">
                      {(slideIdx % activeBanners.length) + 1}/{activeBanners.length}
                    </span>
                    <button
                      type="button"
                      aria-label="Next banner"
                      onClick={() => setSlideIdx((prev) => (prev + 1) % activeBanners.length)}
                      className="p-1 text-white"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              <div className="p-5 sm:p-6 md:p-10 md:absolute md:inset-x-0 md:bottom-0 bg-slate-900 md:bg-transparent flex flex-col md:flex-row md:items-end justify-between gap-4 sm:gap-6">
                <div className="max-w-2xl space-y-2.5 sm:space-y-3">
                  <div className="flex items-center gap-2.5">
                    <img
                      src={settings.logoUrl || SCHOOL_IMAGES.crestEmblem}
                      alt={schoolName}
                      referrerPolicy="no-referrer"
                      className="w-9 h-9 sm:w-11 sm:h-11 rounded-lg object-cover bg-white p-0.5 shrink-0"
                    />
                    <span className="text-xs font-medium text-amber-300 tracking-wide">
                      {lang === 'bn' ? settings.nameBn : settings.nameEn}
                    </span>
                  </div>
                  <h1 className="text-xl sm:text-3xl md:text-4xl font-bold text-white leading-snug tracking-tight">
                    {lang === 'bn' ? currentBanner.titleBn : currentBanner.titleEn}
                  </h1>
                  {(currentBanner.descriptionBn || currentBanner.descriptionEn) && (
                    <p className="text-xs sm:text-sm md:text-base text-slate-200 leading-relaxed max-w-xl">
                      {lang === 'bn' ? currentBanner.descriptionBn : currentBanner.descriptionEn}
                    </p>
                  )}
                  {currentBanner.linkUrl && (
                    <div className="pt-1">
                      <a
                        href={currentBanner.linkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white/15 text-white text-xs sm:text-sm font-medium hover:bg-white/25 transition-colors whitespace-nowrap"
                      >
                        {lang === 'bn' ? 'বিস্তারিত দেখুন' : 'Learn More'}
                        <ExternalLink className="w-4 h-4" />
                      </a>
                    </div>
                  )}
                </div>

                {activeBanners.length > 1 && (
                  <div className="hidden md:flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      aria-label="Previous banner"
                      onClick={() =>
                        setSlideIdx((prev) => (prev - 1 + activeBanners.length) % activeBanners.length)
                      }
                      className="p-2.5 rounded-lg bg-white/15 text-white hover:bg-white/25 transition-colors"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-mono text-white/90 px-2 tabular-nums">
                      {(slideIdx % activeBanners.length) + 1} / {activeBanners.length}
                    </span>
                    <button
                      type="button"
                      aria-label="Next banner"
                      onClick={() => setSlideIdx((prev) => (prev + 1) % activeBanners.length)}
                      className="p-2.5 rounded-lg bg-white/15 text-white hover:bg-white/25 transition-colors"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="w-full h-56 flex items-center justify-center text-slate-400">
              {schoolName}
            </div>
          )}
        </div>

        {/* Full-Width Quantitative Summary Strip below Hero */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">{t('totalStudents')}</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-950 dark:text-white">
              {studentsPublic.length}
            </p>
          </div>
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">{t('totalTeachers')}</p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-950 dark:text-white">
              {teachersPublic.length}
            </p>
          </div>
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'সক্রিয় নোটিশ' : 'Published Notices'}
            </p>
            <p className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-950 dark:text-white">
              {notices.filter((n) => n.status === 'Published').length}
            </p>
          </div>
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {lang === 'bn' ? 'ক্যাম্পাস উপস্থিতি মোড' : 'Campus Verification'}
            </p>
            <p className="mt-1 text-base font-semibold text-emerald-800 dark:text-emerald-400">
              {lang === 'bn' ? 'QR স্বয়ংক্রিয় স্ক্যান' : 'QR Entry & Exit'}
            </p>
          </div>
        </div>
      </section>

      {/* Central Notice Board */}
      <section id="notices" className="max-w-7xl w-full mx-auto px-6 py-10 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
              {t('notices')}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
              {lang === 'bn'
                ? 'প্রশাসন কর্তৃক প্রকাশিত সর্বশেষ ঘোষণা, পরীক্ষার সময়সূচি ও জরুরি নির্দেশনা'
                : 'Official announcements, exam schedules, and campus alerts published by school administration.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
              {(['All', 'General', 'Important', 'Emergency'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setNoticeFilter(cat)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    noticeFilter === cat
                      ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {cat === 'All'
                    ? t('allNotices')
                    : cat === 'General'
                      ? t('general')
                      : cat === 'Important'
                        ? t('important')
                        : t('emergency')}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={noticeQuery}
                onChange={(e) => setNoticeQuery(e.target.value)}
                placeholder={lang === 'bn' ? 'নোটিশ খুঁজুন...' : 'Search notices...'}
                className="pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 w-52"
              />
            </div>
          </div>
        </div>

        {filteredNotices.length === 0 ? (
          <div className="p-10 text-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-500">
            {lang === 'bn' ? 'কোনো নোটিশ পাওয়া যায়নি।' : 'No matching notices found.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {filteredNotices.map((notice) => (
              <article
                key={notice.id}
                onClick={() => setSelectedNotice(notice)}
                className="cursor-pointer p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-emerald-700/50 transition-colors space-y-3"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-semibold ${
                        notice.category === 'Emergency'
                          ? 'text-rose-700 dark:text-rose-400'
                          : notice.category === 'Important'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-emerald-800 dark:text-emerald-400'
                      }`}
                    >
                      {notice.category}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{notice.publishDate}</span>
                    <span aria-hidden="true">·</span>
                    <span>{notice.audience}</span>
                  </div>
                  {notice.pinned && <Pin className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                </div>

                <h3 className="text-base font-semibold text-slate-950 dark:text-white leading-snug">
                  {lang === 'bn' ? notice.titleBn : notice.titleEn}
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                  {lang === 'bn' ? notice.bodyBn : notice.bodyEn}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* School Profile & Principal Message */}
      <section id="about" className="max-w-7xl w-full mx-auto px-6 py-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-5 p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-6">
            <div className="flex items-center gap-4">
              <img
                src={settings.headTeacherPhotoUrl || SCHOOL_IMAGES.headTeacher}
                alt={lang === 'bn' ? settings.headTeacherNameBn : settings.headTeacherNameEn}
                referrerPolicy="no-referrer"
                className="w-20 h-20 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {lang === 'bn' ? 'প্রধান শিক্ষকের বার্তা' : 'Head Teacher Message'}
                </p>
                <h3 className="text-lg font-bold text-slate-950 dark:text-white mt-0.5">
                  {lang === 'bn' ? settings.headTeacherNameBn : settings.headTeacherNameEn}
                </h3>
              </div>
            </div>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
              {lang === 'bn' ? settings.missionBn : settings.missionEn}
            </p>
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 gap-4 text-xs text-slate-600 dark:text-slate-400">
              <div>
                <span className="block text-slate-400">{lang === 'bn' ? 'প্রবেশ সীমা' : 'Late Entry Cutoff'}</span>
                <strong className="font-mono text-slate-900 dark:text-slate-200">
                  {settings.lateEntryTime || '08:15'}
                </strong>
              </div>
              <div>
                <span className="block text-slate-400">{lang === 'bn' ? 'ছুটি নির্ধারিত সময়' : 'Standard Exit'}</span>
                <strong className="font-mono text-slate-900 dark:text-slate-200">
                  {settings.earlyExitTime || '13:30'}
                </strong>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <h2 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
                {t('about')}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                {aboutText}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-4 border-t border-slate-200 dark:border-slate-800 text-sm">
              <div className="flex items-start gap-3">
                <MapPin className="w-4 h-4 text-emerald-800 dark:text-emerald-400 mt-1 shrink-0" />
                <div>
                  <p className="text-xs text-slate-500">{lang === 'bn' ? 'ঠিকানা' : 'Address'}</p>
                  <p className="font-medium text-slate-900 dark:text-slate-200">
                    {lang === 'bn' ? settings.addressBn : settings.addressEn}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Phone className="w-4 h-4 text-emerald-800 dark:text-emerald-400 mt-1 shrink-0" />
                <div className="space-y-1.5">
                  <p className="text-xs text-slate-500">{lang === 'bn' ? 'ফোন' : 'Phone'}</p>
                  {settings.phone ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setPhoneActionsOpen((prev) => !prev)}
                        className="font-medium font-mono text-emerald-900 dark:text-emerald-400 hover:underline text-left"
                      >
                        {settings.phone}
                      </button>
                      {phoneActionsOpen && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {phoneTelHref && (
                            <a
                              href={phoneTelHref}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-900 text-white text-[11px] font-medium hover:bg-emerald-800"
                            >
                              <PhoneCall className="w-3 h-3" />
                              {lang === 'bn' ? 'সরাসরি কল' : 'Direct Call'}
                            </a>
                          )}
                          {phoneWaDigits && (
                            <a
                              href={`https://wa.me/${phoneWaDigits}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-600 text-white text-[11px] font-medium hover:bg-emerald-700"
                            >
                              <MessageCircle className="w-3 h-3" />
                              WhatsApp
                            </a>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="font-medium text-slate-400">—</p>
                  )}
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Mail className="w-4 h-4 text-emerald-800 dark:text-emerald-400 mt-1 shrink-0" />
                <div>
                  <p className="text-xs text-slate-500">{lang === 'bn' ? 'ইমেইল' : 'Email'}</p>
                  <p className="font-medium text-slate-900 dark:text-slate-200">{settings.email}</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Calendar className="w-4 h-4 text-emerald-800 dark:text-emerald-400 mt-1 shrink-0" />
                <div>
                  <p className="text-xs text-slate-500">{lang === 'bn' ? 'শিক্ষাবর্ষ' : 'Academic Year'}</p>
                  <p className="font-medium font-mono text-slate-900 dark:text-slate-200">{settings.academicYear}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Approved Faculty & Staff Biodata Directory (No Student Option, Zero PII) */}
      <section id="directory" className="max-w-7xl w-full mx-auto px-6 py-10 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
              {t('directory')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{t('publicProfileNote')}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
              {(
                [
                  ['all', lang === 'bn' ? 'সকল' : 'All'],
                  ['teacher', lang === 'bn' ? 'শিক্ষকবৃন্দ' : 'Teachers'],
                  ['staff', lang === 'bn' ? 'কর্মচারী' : 'Staff'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDirectoryRoleFilter(k)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    directoryRoleFilter === k
                      ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  {lbl}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={directorySearch}
                onChange={(e) => setDirectorySearch(e.target.value)}
                placeholder={t('searchPlaceholder')}
                className="pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 w-56"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredTeachers.map((teacher) => (
            <div
              key={teacher.id}
              className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col gap-4"
            >
              <div className="flex items-start gap-4">
                <div className="w-16 h-16 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0 flex items-center justify-center text-lg font-bold text-emerald-900 dark:text-emerald-400">
                  {teacher.photoUrl ? (
                    <img
                      src={teacher.photoUrl}
                      alt={lang === 'bn' ? teacher.nameBn : teacher.nameEn}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    (lang === 'bn' ? teacher.nameBn : teacher.nameEn).slice(0, 2)
                  )}
                </div>
                <div className="min-w-0 space-y-1">
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {teacher.teacherCode} · {teacher.roleType === 'staff' ? (lang === 'bn' ? 'কর্মচারী' : 'Staff') : (lang === 'bn' ? 'শিক্ষক' : 'Teacher')}
                  </p>
                  <h3 className="text-sm font-bold text-slate-950 dark:text-white truncate">
                    {lang === 'bn' ? teacher.nameBn : teacher.nameEn}
                  </h3>
                  <p className="text-xs text-emerald-800 dark:text-emerald-400 font-medium">
                    {lang === 'bn' ? teacher.designationBn : teacher.designationEn}
                  </p>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                <p>
                  <span className="text-slate-400">{lang === 'bn' ? 'বিষয় / বিভাগ: ' : 'Subject / Dept: '}</span>
                  <strong className="text-slate-900 dark:text-slate-100">{teacher.subject}</strong>
                </p>
                {teacher.qualification && (
                  <p className="flex items-start gap-1.5">
                    <GraduationCap className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 mt-0.5 shrink-0" />
                    <span>{teacher.qualification}</span>
                  </p>
                )}
                {teacher.assignedClasses && teacher.assignedClasses.length > 0 && (
                  <p>
                    <span className="text-slate-400">{lang === 'bn' ? 'শ্রেণিসমূহ: ' : 'Classes: '}</span>
                    <span>{teacher.assignedClasses.join(', ')}</span>
                  </p>
                )}
                {teacher.experience && (
                  <p>
                    <span className="text-slate-400">{lang === 'bn' ? 'অভিজ্ঞতা: ' : 'Experience: '}</span>
                    <span>{teacher.experience}</span>
                  </p>
                )}
                {teacher.joiningDate && (
                  <p>
                    <span className="text-slate-400">{lang === 'bn' ? 'যোগদানের তারিখ: ' : 'Joined: '}</span>
                    <span className="font-mono">{teacher.joiningDate}</span>
                  </p>
                )}
                {(teacher.bioBn || teacher.bioEn) && (
                  <p className="text-slate-500 dark:text-slate-400 pt-1 leading-relaxed">
                    {lang === 'bn' ? teacher.bioBn || teacher.bioEn : teacher.bioEn || teacher.bioBn}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Public Library Section ("আমাদের লাইব্রেরী") */}
      <section id="library" className="max-w-7xl w-full mx-auto px-6 py-10 space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white flex items-center gap-2.5">
              <Library className="w-6 h-6 text-emerald-800 dark:text-emerald-400" />
              <span>{t('library')}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {lang === 'bn'
                ? 'বিদ্যালয় গ্রন্থাগারে সংরক্ষিত পাঠ্যবই, বিজ্ঞান ও সাহিত্য বিষয়ক বইয়ের তালিকা ও প্রাপ্যতা'
                : 'Browse school library textbooks, science references, and literature availability.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex flex-wrap items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
              {(
                [
                  ['All', lang === 'bn' ? 'সকল বই' : 'All'],
                  ['Textbooks', lang === 'bn' ? 'পাঠ্যবই' : 'Textbooks'],
                  ['Science_Reference', lang === 'bn' ? 'বিজ্ঞান ও রেফারেন্স' : 'Science'],
                  ['Literature', lang === 'bn' ? 'সাহিত্য' : 'Literature'],
                  ['General', lang === 'bn' ? 'সাধারণ' : 'General'],
                ] as const
              ).map(([cat, label]) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setLibraryCategory(cat)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    libraryCategory === cat
                      ? 'bg-white dark:bg-slate-900 text-slate-950 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={librarySearch}
                onChange={(e) => setLibrarySearch(e.target.value)}
                placeholder={lang === 'bn' ? 'বই বা লেখক খুঁজুন...' : 'Search book or author...'}
                className="pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-700 w-52"
              />
            </div>
          </div>
        </div>

        {filteredLibraryBooks.length === 0 ? (
          <div className="p-8 text-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-500">
            {lang === 'bn' ? 'কোনো বই পাওয়া যায়নি।' : 'No matching library books found.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredLibraryBooks.map((book) => (
              <div
                key={book.id}
                className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start gap-4">
                  <div className="w-16 h-20 rounded-lg overflow-hidden bg-emerald-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shrink-0 flex items-center justify-center">
                    {book.coverUrl ? (
                      <img
                        src={book.coverUrl}
                        alt={lang === 'bn' ? book.titleBn : book.titleEn}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <BookOpen className="w-6 h-6 text-emerald-800 dark:text-emerald-400" />
                    )}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <p className="text-[11px] font-mono text-slate-500">
                      {book.bookCode} {book.classLevel ? `· ${book.classLevel}` : ''}
                    </p>
                    <h3 className="text-sm font-bold text-slate-950 dark:text-white leading-snug">
                      {lang === 'bn' ? book.titleBn : book.titleEn}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {lang === 'bn' ? book.authorBn : book.authorEn}
                    </p>
                  </div>
                </div>

                {(book.descriptionBn || book.descriptionEn) && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-2">
                    {lang === 'bn' ? book.descriptionBn || book.descriptionEn : book.descriptionEn || book.descriptionBn}
                  </p>
                )}

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                  <span className="text-slate-500">
                    {book.shelfLocation || (lang === 'bn' ? 'প্রধান লাইব্রেরী' : 'Main Library')}
                  </span>
                  <span
                    className={`font-semibold font-mono tabular-nums ${
                      book.available && book.availableCopies > 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {book.available && book.availableCopies > 0
                      ? lang === 'bn'
                        ? `উপলব্ধ (${book.availableCopies}/${book.totalCopies})`
                        : `Available (${book.availableCopies}/${book.totalCopies})`
                      : lang === 'bn'
                        ? 'ইস্যুকৃত (০)'
                        : 'Checked Out (0)'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Notice Detail Modal */}
      {selectedNotice && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-xl w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div className="text-xs text-slate-500 flex items-center gap-2">
                <span className="font-semibold text-emerald-800 dark:text-emerald-400">
                  {selectedNotice.category}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{selectedNotice.publishDate}</span>
                <span aria-hidden="true">·</span>
                <span>{selectedNotice.audience}</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNotice(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <h3 className="text-xl font-bold text-slate-950 dark:text-white">
              {lang === 'bn' ? selectedNotice.titleBn : selectedNotice.titleEn}
            </h3>
            {selectedNotice.imageUrl && (
              <img
                src={selectedNotice.imageUrl}
                alt="Notice attachment"
                referrerPolicy="no-referrer"
                className="w-full max-h-72 object-cover rounded-xl border border-slate-200 dark:border-slate-800"
              />
            )}
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
              {lang === 'bn' ? selectedNotice.bodyBn : selectedNotice.bodyEn}
            </p>
          </div>
        </div>
      )}

      {/* Unified Portal Login Modal (Student/Teacher ID+Password OR Google Workspace) */}
      {loginModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-950 dark:text-white flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <span>{t('portalLogin')}</span>
              </h2>
              <button
                type="button"
                onClick={() => setLoginModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {apiAvailable ? (
              <>
                <form onSubmit={handleCredSubmit} className="space-y-3 text-xs">
                  <p className="text-slate-500 dark:text-slate-400">
                    {lang === 'bn'
                      ? 'শিক্ষার্থী, শিক্ষক ও কর্মচারীরা User ID এবং পাসওয়ার্ড দিয়ে ব্যক্তিগত পোর্টালে প্রবেশ করুন।'
                      : 'Students, teachers, and staff may sign in with their assigned User ID and Password.'}
                  </p>
                  <div>
                    <label className="block mb-1 font-medium">User ID</label>
                    <input
                      required
                      value={credUserId}
                      onChange={(e) => setCredUserId(e.target.value)}
                      placeholder="STD-2026-001 / TCH-101"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                    />
                  </div>
                  <div>
                    <label className="block mb-1 font-medium">Password</label>
                    <input
                      type="password"
                      required
                      value={credPassword}
                      onChange={(e) => setCredPassword(e.target.value)}
                      placeholder="••••••"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent font-mono"
                    />
                  </div>
                  {credError && (
                    <p className="text-rose-600 dark:text-rose-400 font-medium">{credError}</p>
                  )}
                  <button
                    type="submit"
                    disabled={credLoading}
                    className="w-full py-2.5 rounded-lg bg-emerald-900 text-white font-medium hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {credLoading ? '...' : t('credentialLogin')}
                  </button>
                </form>

                <div className="relative flex py-1 items-center">
                  <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                  <span className="shrink mx-3 text-[11px] text-slate-400 uppercase">
                    {lang === 'bn' ? 'অথবা' : 'OR'}
                  </span>
                  <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setLoginModalOpen(false);
                    onSignInClick();
                  }}
                  className="w-full py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('signInGoogle')}
                </button>
              </>
            ) : (
              <div className="space-y-4 text-xs">
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  {lang === 'bn'
                    ? 'অ্যাডমিন, শিক্ষক, কর্মচারী, শিক্ষার্থী ও অভিভাবকরা আপনার Google অ্যাকাউন্ট দিয়ে নিরাপদভাবে পোর্টালে প্রবেশ করুন।'
                    : 'Admins, teachers, staff, students, and guardians can sign in securely using Google Sign-In.'}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setLoginModalOpen(false);
                    onSignInClick();
                  }}
                  className="w-full py-2.5 rounded-lg bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 transition-colors"
                >
                  {t('signInGoogle')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Quiet Institutional Footer */}
      <footer className="mt-auto border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
        <div className="max-w-7xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
            <span className="font-semibold text-slate-900 dark:text-white">{schoolName}</span>
            <span aria-hidden="true">·</span>
            <span>EIIN {settings.eiin}</span>
            <span aria-hidden="true">·</span>
            <span>
              Developed by{' '}
              <a
                href="https://www.facebook.com/sajiba.molla.115143"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-emerald-900 dark:text-emerald-400 hover:underline"
              >
                Sajib Mulla
              </a>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <a href="#notices" className="hover:text-slate-900 dark:hover:text-white">
              {t('notices')}
            </a>
            <a href="#directory" className="hover:text-slate-900 dark:hover:text-white">
              {t('directory')}
            </a>
            <a href="#library" className="hover:text-slate-900 dark:hover:text-white">
              {t('library')}
            </a>
            <button
              type="button"
              onClick={
                user
                  ? onOpenPortal
                  : () => {
                      setCredError(null);
                      setLoginModalOpen(true);
                    }
              }
              className="hover:text-slate-900 dark:hover:text-white font-medium"
            >
              {user ? t('openDashboard') : t('portalLogin')}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
