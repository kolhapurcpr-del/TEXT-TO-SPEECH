import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, BookOpen, Menu, X } from 'lucide-react';
import { SpeechStudio, type ServerVoice } from './components/SpeechStudio';
import { WebsiteSections } from './components/WebsiteSections';

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('tts_theme') === 'dark';
  });
  const [easyReading, setEasyReading] = useState<boolean>(false);
  const [selectedLangCode, setSelectedLangCode] = useState<string>('hi');
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [serverVoices, setServerVoices] = useState<ServerVoice[]>([]);
  const [supportedExportFormats, setSupportedExportFormats] = useState<('mp3' | 'wav')[]>(['mp3']);
  const [supportedTranslationCodes, setSupportedTranslationCodes] = useState<string[]>([
    'hi', 'mr', 'bn', 'gu', 'pa', 'ta', 'te', 'kn', 'ml', 'or', 'as', 'ur', 'sa', 'ne', 'sd', 'en',
  ]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [heroImgError, setHeroImgError] = useState<boolean>(false);
  const [sampleSignal, setSampleSignal] = useState<{ code: string; ts: number } | null>(null);

  // Sync dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('tts_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('tts_theme', 'light');
    }
  }, [darkMode]);

  // Discover genuine Web Speech API voices installed on user's device
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const voices = window.speechSynthesis.getVoices();
      if (voices.length > 0) {
        setBrowserVoices(voices);
      }
    };
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
    };
  }, []);

  // Discover real server-side audio voices, WAV capability & supported translation languages
  useEffect(() => {
    fetch('/api/tts/voices')
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            voices?: ServerVoice[];
            formats?: ('mp3' | 'wav')[];
            supportedTranslationCodes?: string[];
          } | null
        ) => {
          if (data?.voices) setServerVoices(data.voices);
          if (data?.formats) setSupportedExportFormats(data.formats);
          if (data?.supportedTranslationCodes?.length) {
            setSupportedTranslationCodes(data.supportedTranslationCodes);
          }
        }
      )
      .catch(() => {
        // Fallback silently if offline
      });
  }, []);

  const handleSelectLanguageFromMatrix = useCallback((code: string) => {
    setSelectedLangCode(code);
    setSampleSignal({ code, ts: Date.now() });
    document.getElementById('studio')?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  return (
    <div className="min-h-screen bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar: Strictly 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6 lg:px-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <a
            href="#top"
            className="text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 dark:text-white"
          >
            TEXT TO SPEECH
          </a>

          {/* Zone 2: 5 concise single-line navigation links */}
          <nav
            aria-label="Primary Navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            <a
              href="#studio"
              className="hover:text-blue-600 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 dark:hover:text-blue-400"
            >
              Studio
            </a>
            <a
              href="#languages"
              className="hover:text-blue-600 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 dark:hover:text-blue-400"
            >
              Languages
            </a>
            <a
              href="#how-it-works"
              className="hover:text-blue-600 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 dark:hover:text-blue-400"
            >
              How It Works
            </a>
            <a
              href="#faq"
              className="hover:text-blue-600 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 dark:hover:text-blue-400"
            >
              FAQ
            </a>
            <a
              href="#contact"
              className="hover:text-blue-600 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 dark:hover:text-blue-400"
            >
              Contact
            </a>
          </nav>

          {/* Zone 3: 1 primary action + mobile menu button */}
          <div className="flex items-center gap-3 shrink-0">
            <a
              href="#studio"
              className="hidden sm:inline-flex min-h-[40px] items-center justify-center rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
            >
              Start Listening
            </a>
            <button
              type="button"
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 md:hidden dark:border-slate-700 dark:text-slate-200"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <nav
            aria-label="Mobile Navigation"
            className="border-t border-slate-200 bg-white px-4 py-3 space-y-1 md:hidden dark:border-slate-800 dark:bg-slate-950"
          >
            {[
              { href: '#studio', label: 'Studio' },
              { href: '#languages', label: 'Languages' },
              { href: '#how-it-works', label: 'How It Works' },
              { href: '#faq', label: 'FAQ' },
              { href: '#privacy', label: 'Privacy Policy' },
              { href: '#contact', label: 'Contact & Source' },
            ].map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileMenuOpen(false)}
                className="block rounded-lg px-3 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-900"
              >
                {item.label}
              </a>
            ))}
          </nav>
        )}
      </header>

      <main id="top">
        {/* Hero Section */}
        <section className="border-b border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-900/40">
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
            <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
              <div className="flex flex-col justify-center lg:col-span-7">
                <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
                  Every Document <span aria-hidden="true">·</span> Every Indian Language <span aria-hidden="true">·</span> Every Voice
                </p>

                <h1 className="mt-3 text-4xl font-extrabold tracking-tight text-slate-900 sm:text-5xl dark:text-white text-balance leading-[1.12]">
                  Convert Your Documents Into Speech
                </h1>

                <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg dark:text-slate-300">
                  Upload PDF, Word, Images or Text and listen in your preferred Indian language.
                </p>

                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  100% Free Public Access <span aria-hidden="true">·</span> No Login Required <span aria-hidden="true">·</span> 22 Scheduled Indian Languages &amp; English
                </p>

                <div className="mt-7 flex flex-wrap items-center gap-4">
                  <a
                    href="#studio"
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-lg bg-blue-600 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
                  >
                    <span>Open Document Studio</span>
                    <ArrowRight className="h-4 w-4" />
                  </a>
                  <a
                    href="#languages"
                    className="inline-flex min-h-[46px] items-center gap-2 text-sm font-semibold text-slate-700 hover:text-blue-600 hover:underline underline-offset-4 whitespace-nowrap dark:text-slate-200 dark:hover:text-blue-400"
                  >
                    <span>View 22 Indian Languages</span>
                  </a>
                </div>
              </div>

              <div className="lg:col-span-5">
                <div className="h-full min-h-[240px] overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                  {!heroImgError ? (
                    <img
                      src="/src/assets/images/hero_indian_documents_1796528502540.jpg"
                      alt="Open hardcover book, printed policy document, and reading glasses on a clean white desk"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgError(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                      <BookOpen className="h-12 w-12 text-blue-600 dark:text-blue-400" />
                      <p className="mt-3 text-sm font-medium text-slate-700 dark:text-slate-300">
                        PDF, Word, Scanned Pages &amp; Images
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Interactive Document & Speech Studio */}
        <SpeechStudio
          selectedLangCode={selectedLangCode}
          onSelectLangCode={setSelectedLangCode}
          browserVoices={browserVoices}
          serverVoices={serverVoices}
          supportedExportFormats={supportedExportFormats}
          supportedTranslationCodes={supportedTranslationCodes}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((prev) => !prev)}
          easyReading={easyReading}
          onToggleEasyReading={() => setEasyReading((prev) => !prev)}
          triggerLoadSampleSignal={sampleSignal}
        />

        {/* Supported Languages, How It Works, Features, FAQ, Privacy, Contact & Source Download */}
        <WebsiteSections
          selectedLangCode={selectedLangCode}
          onSelectLanguageSample={handleSelectLanguageFromMatrix}
          browserVoices={browserVoices}
          serverVoices={serverVoices}
        />
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8 dark:text-slate-400">
          <div>
            <span className="font-semibold text-slate-900 dark:text-white">TEXT TO SPEECH</span>
            <span aria-hidden="true"> · </span>
            <span>Every Document. Every Indian Language. Every Voice.</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <a href="#languages" className="hover:text-slate-900 dark:hover:text-white">
              Languages
            </a>
            <a href="#privacy" className="hover:text-slate-900 dark:hover:text-white">
              Privacy Policy
            </a>
            <a href="#faq" className="hover:text-slate-900 dark:hover:text-white">
              FAQ
            </a>
            <a href="#contact" className="hover:text-slate-900 dark:hover:text-white">
              Contact
            </a>
            <a
              href="/api/download-source"
              download="text-to-speech-website.zip"
              className="font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              Download Source ZIP
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
