import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Download,
  FileArchive,
  Headphones,
  Loader2,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { INDIAN_LANGUAGES, matchBrowserVoices } from '../data/languages';
import type { ServerVoice } from './SpeechStudio';

interface WebsiteSectionsProps {
  selectedLangCode: string;
  onSelectLanguageSample: (code: string) => void;
  browserVoices: SpeechSynthesisVoice[];
  serverVoices: ServerVoice[];
}

const FAQ_ITEMS = [
  {
    q: 'Is TEXT TO SPEECH completely free without login or subscription?',
    a: 'Yes. Every feature—PDF and Word reading, image OCR, Indian language translation, browser speech playback, and MP3/WAV audio export—is 100% free with no account creation, no subscription tiers, and no locked tools.',
  },
  {
    q: 'Why do some Indian languages show "No browser voice installed" on my device?',
    a: 'Web Speech API voices depend on the operating system (Windows, macOS, Android, Linux) and browser you are using. Many desktop systems only pre-install English or Hindi voices. For languages supported by our free Neural Stream engine (including Marathi, Bengali, Gujarati, Punjabi, Tamil, Telugu, Kannada, Malayalam, Urdu, Nepali, and Indian English), you can listen directly via Neural Stream and download MP3 or WAV files even when your local browser lacks that voice.',
  },
  {
    q: 'How does reading scanned PDFs and photos of documents work?',
    a: 'When you upload a PDF, the website first reads selectable text locally using PDF.js. If a page is a scanned image with fewer than 20 readable characters (or if you check "Force OCR on Scanned PDF"), it renders that page to a canvas in your browser and runs optical character recognition via Tesseract.js. You can also upload multiple JPG/PNG photos or use your camera directly.',
  },
  {
    q: 'Are there any usage limits on free translation or audio downloads?',
    a: 'Yes, we disclose all third-party limits honestly. Translation uses the free public MyMemory API (up to 5,000 characters per request, subject to an anonymous daily quota of ~5,000 characters per IP). Downloadable MP3/WAV audio generation supports up to 25,000 characters per page download request so the free public server stays responsive for everyone.',
  },
  {
    q: 'Are my uploaded PDF, Word, or image files saved on your servers?',
    a: 'No. PDF, DOCX, and image OCR files are processed entirely inside your browser and never leave your device. Legacy binary .doc files and audio export text are processed strictly in server memory and discarded immediately after returning the result.',
  },
  {
    q: 'Can I download the source code and host this website on my own domain?',
    a: 'Yes. Use the Download Project Source (.zip) button below to download the complete React, TypeScript, and Node.js Express codebase along with README instructions for publishing on Cloud Run, Render, Railway, or any Linux VPS with HTTPS.',
  },
];

export const WebsiteSections: React.FC<WebsiteSectionsProps> = ({
  selectedLangCode,
  onSelectLanguageSample,
  browserVoices,
  serverVoices,
}) => {
  const [langFilter, setLangFilter] = useState<'all' | 'speech-ready' | 'browser-only'>('all');
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactMessage, setContactMessage] = useState('');
  const [contactLoading, setContactLoading] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);
  const [contactSuccess, setContactSuccess] = useState<string | null>(null);
  const [featureImgError, setFeatureImgError] = useState(false);

  const enrichedLanguages = useMemo(() => {
    return INDIAN_LANGUAGES.map((lang) => {
      const deviceVoices = matchBrowserVoices(browserVoices, lang);
      const neuralVoices = serverVoices.filter((v) => v.langCode === lang.code);
      const speechReady = deviceVoices.length > 0 || neuralVoices.length > 0;
      return {
        lang,
        deviceVoiceCount: deviceVoices.length,
        neuralVoiceCount: neuralVoices.length,
        speechReady,
      };
    });
  }, [browserVoices, serverVoices]);

  const filteredLanguages = useMemo(() => {
    if (langFilter === 'speech-ready') {
      return enrichedLanguages.filter((item) => item.speechReady);
    }
    if (langFilter === 'browser-only') {
      return enrichedLanguages.filter((item) => item.deviceVoiceCount > 0);
    }
    return enrichedLanguages;
  }, [enrichedLanguages, langFilter]);

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactError(null);
    setContactSuccess(null);

    if (!contactName.trim() || !contactEmail.trim() || !contactMessage.trim()) {
      setContactError('Please fill in your name, email address, and message.');
      return;
    }

    setContactLoading(true);
    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: contactName,
          email: contactEmail,
          message: contactMessage,
        }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Could not submit message.');
      }
      setContactSuccess(data.message || 'Message received. Thank you for writing to us.');
      setContactName('');
      setContactEmail('');
      setContactMessage('');
    } catch (err) {
      setContactError(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setContactLoading(false);
    }
  };

  return (
    <div className="divide-y divide-slate-200 dark:divide-slate-800">
      {/* Supported Languages Section */}
      <section id="languages" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white text-balance">
              Supported Languages
            </h2>
            <p className="mt-2 text-base text-slate-600 dark:text-slate-300">
              All 22 scheduled Indian languages plus Indian English displayed in native script, showing live voice availability on your browser and free neural audio support. Click any language to test it in the studio.
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setLangFilter('all')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                langFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              All ({enrichedLanguages.length})
            </button>
            <button
              type="button"
              onClick={() => setLangFilter('speech-ready')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                langFilter === 'speech-ready'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              Speech Ready ({enrichedLanguages.filter((i) => i.speechReady).length})
            </button>
            <button
              type="button"
              onClick={() => setLangFilter('browser-only')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                langFilter === 'browser-only'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
              }`}
            >
              Device Voices ({enrichedLanguages.filter((i) => i.deviceVoiceCount > 0).length})
            </button>
          </div>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filteredLanguages.map(({ lang, deviceVoiceCount, neuralVoiceCount, speechReady }) => {
            const isSelected = lang.code === selectedLangCode;
            return (
              <button
                key={lang.code}
                type="button"
                onClick={() => onSelectLanguageSample(lang.code)}
                className={`flex flex-col justify-between rounded-lg border p-4 text-left transition-colors ${
                  isSelected
                    ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/40'
                    : 'border-slate-200 bg-white hover:border-blue-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-baseline justify-between gap-3">
                    <span
                      dir={lang.rtl ? 'rtl' : 'ltr'}
                      className="text-xl font-bold text-slate-900 dark:text-white"
                    >
                      {lang.nativeName}
                    </span>
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      {lang.scheduledOrder ? `Schedule ${lang.scheduledOrder}` : 'English'}
                    </span>
                  </div>
                  <div className="mt-1 text-sm font-medium text-slate-700 dark:text-slate-300">
                    {lang.name} <span aria-hidden="true">·</span>{' '}
                    <span className="text-xs text-slate-500 dark:text-slate-400">{lang.script}</span>
                  </div>
                </div>

                <div className="mt-3 pt-2.5 border-t border-slate-100 text-xs dark:border-slate-800">
                  {speechReady ? (
                    <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                      {deviceVoiceCount > 0
                        ? `${deviceVoiceCount} browser voice${deviceVoiceCount > 1 ? 's' : ''}`
                        : 'No browser voice'}
                      {' · '}
                      {neuralVoiceCount > 0
                        ? `${neuralVoiceCount} neural export voice${neuralVoiceCount > 1 ? 's' : ''}`
                        : 'Browser playback only'}
                    </span>
                  ) : (
                    <span className="text-amber-700 dark:text-amber-400 font-medium">
                      Unsupported in current browser & free engine
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* How It Works Section */}
      <section id="how-it-works" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
          <div className="flex flex-col justify-center lg:col-span-7">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white text-balance">
              How It Works
            </h2>
            <p className="mt-2 text-base text-slate-600 dark:text-slate-300">
              Four straightforward steps designed for students, professionals, and senior citizens alike.
            </p>

            <ol className="mt-8 space-y-6">
              <li className="border-b border-slate-200 pb-5 dark:border-slate-800">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  01. Upload PDF, Word, or Images
                </h3>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  Drop a PDF, scanned PDF, DOC, DOCX, or multiple JPG/PNG photos—or snap a page directly with your phone camera. Everything extracts cleanly right in your browser.
                </p>
              </li>
              <li className="border-b border-slate-200 pb-5 dark:border-slate-800">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  02. Auto-Correct OCR, Edit, or Translate
                </h3>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  The reader detects your document&apos;s Indian script automatically. Use Auto Correct Page Text to clean scanned OCR spacing and spelling while keeping names, numbers, and dates intact, or translate between supported Indian languages.
                </p>
              </li>
              <li className="border-b border-slate-200 pb-5 dark:border-slate-800">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  03. Listen Continuously Like an Audiobook
                </h3>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  Click Play Complete Page to read every paragraph on the selected page automatically with natural pauses, live word highlighting, speed control from 0.5x to 2.0x, and Pause/Resume support.
                </p>
              </li>
              <li>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  04. Save Genuine MP3 or WAV Audio
                </h3>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  Download the full document, selected paragraphs, or translated text as a real MP3 or WAV audio file with your own filename.
                </p>
              </li>
            </ol>
          </div>

          <div className="lg:col-span-5">
            <div className="h-full min-h-[280px] overflow-hidden rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900">
              {!featureImgError ? (
                <img
                  src="/src/assets/images/feature_audio_listening_1796528500990.jpg"
                  alt="Matte navy wireless headphones resting beside printed pages on a white stone desk"
                  referrerPolicy="no-referrer"
                  onError={() => setFeatureImgError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                  <Headphones className="h-12 w-12 text-blue-600 dark:text-blue-400" />
                  <p className="mt-3 text-sm font-medium text-slate-700 dark:text-slate-300">
                    Clear audio playback and MP3/WAV export
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section id="features" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white text-balance">
            Built for Accessibility, Clarity, and Open Access
          </h2>
          <p className="mt-2 text-base text-slate-600 dark:text-slate-300">
            Every core document and voice capability works out of the box without sign-ups or paywalls.
          </p>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-6 md:col-span-2 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
              Scanned PDF & Multi-Image OCR in Indian Scripts
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Pages without selectable text are automatically rendered at high resolution in your browser and scanned with Tesseract.js across Devanagari, Bengali, Gujarati, Gurmukhi, Tamil, Telugu, Kannada, Malayalam, Odia, Urdu, and English—so printed circulars, books, and phone photos become listenable text.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
              Senior-Friendly Design
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              High-contrast white and cobalt blue interface, optional Large Text mode, dark mode for evening reading, and automatic session memory to resume from your last paragraph.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
              Page-by-Page Control
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              Switch effortlessly between individual PDF pages or read the entire document continuously with live speed adjustments between 0.5x and 2.0x.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 md:col-span-2 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
              Honest Voice & Audio File Export
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              We inspect your browser&apos;s actual installed Web Speech voices and clearly flag unsupported languages instead of faking availability. Where neural voices are supported, you can listen online or export real MP3 and PCM WAV files with custom filenames.
            </p>
          </div>
        </div>
      </section>

      {/* FAQ Section */}
      <section id="faq" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white text-balance">
            Frequently Asked Questions
          </h2>
          <p className="mt-2 text-base text-slate-600 dark:text-slate-300">
            Clear answers about free access, browser voice availability, translation limits, and privacy.
          </p>
        </div>

        <div className="mt-8 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaqIdx === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-base font-medium text-slate-900 transition-colors hover:bg-slate-50 dark:text-white dark:hover:bg-slate-800/60"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`h-5 w-5 text-slate-400 transition-transform shrink-0 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-5 pb-5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Privacy Policy Section */}
      <section id="privacy" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-6 sm:p-8 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-6 w-6 text-blue-600 dark:text-blue-400" />
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Privacy Policy
            </h2>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-6 text-sm leading-relaxed text-slate-600 md:grid-cols-2 dark:text-slate-300">
            <div className="space-y-2.5">
              <p>
                <strong className="text-slate-900 dark:text-white">Local-First Document Reading:</strong>{' '}
                PDF text extraction, DOCX parsing, and Tesseract OCR on images run directly inside your web browser. Those documents are not uploaded to our server.
              </p>
              <p>
                <strong className="text-slate-900 dark:text-white">Zero Accounts & Zero Tracking:</strong>{' '}
                We do not require sign-ups, passwords, or tracking cookies. Your reading progress for "Continue Last Position" is saved only in your own browser&apos;s localStorage.
              </p>
            </div>
            <div className="space-y-2.5">
              <p>
                <strong className="text-slate-900 dark:text-white">Immediate Memory Disposal:</strong>{' '}
                Legacy binary .doc uploads and audio export requests are processed strictly in temporary memory, and any temporary WAV conversion buffers are immediately deleted after streaming.
              </p>
              <p>
                <strong className="text-slate-900 dark:text-white">File Validation & HTTPS:</strong>{' '}
                All uploads validate file extensions and enforce a 15 MB limit. In public production hosting, always serve this website behind HTTPS TLS encryption.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Contact Us, Source ZIP & Hosting Guide */}
      <section id="contact" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
          {/* Contact Form */}
          <div className="lg:col-span-6">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Contact Us
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              Report an accessibility issue, suggest an Indian language improvement, or ask about hosting.
            </p>

            <form onSubmit={handleContactSubmit} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="contact-name"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Your Name
                </label>
                <input
                  id="contact-name"
                  type="text"
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Enter your name"
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-email"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Email Address
                </label>
                <input
                  id="contact-email"
                  type="email"
                  required
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-message"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Message
                </label>
                <textarea
                  id="contact-message"
                  rows={4}
                  required
                  value={contactMessage}
                  onChange={(e) => setContactMessage(e.target.value)}
                  placeholder="How can we help?"
                  className="w-full rounded-lg border border-slate-300 bg-white p-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>

              {contactError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{contactError}</span>
                </div>
              )}

              {contactSuccess && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                  <Check className="h-4 w-4 shrink-0" />
                  <span>{contactSuccess}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={contactLoading}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
              >
                {contactLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span>{contactLoading ? 'Sending...' : 'Send Message'}</span>
              </button>
            </form>
          </div>

          {/* Complete Project ZIP & Hosting Instructions */}
          <div className="lg:col-span-6">
            <div className="rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center gap-2.5">
                <FileArchive className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">
                  Download Source Code & Publish Website
                </h3>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                Download the complete React, TypeScript, Vite, and Express source code archive including README instructions to host this website on your own domain.
              </p>

              <div className="mt-5">
                <a
                  href="/api/download-source"
                  download="text-to-speech-website.zip"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <Download className="h-4 w-4" />
                  <span>Download Complete Project ZIP</span>
                </a>
              </div>

              <div className="mt-6 border-t border-slate-200 pt-5 text-xs leading-relaxed text-slate-600 space-y-2 dark:border-slate-800 dark:text-slate-300">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Quick Public Hosting Steps:
                </p>
                <p>
                  1. Unzip the archive and install dependencies with <code className="font-mono text-slate-900 dark:text-slate-100">npm install</code>.
                </p>
                <p>
                  2. Build the frontend bundle with <code className="font-mono text-slate-900 dark:text-slate-100">npm run build</code>.
                </p>
                <p>
                  3. Deploy to Cloud Run, Render, Railway, or an Ubuntu VPS using <code className="font-mono text-slate-900 dark:text-slate-100">NODE_ENV=production npm start</code> with HTTPS enabled (install <code className="font-mono text-slate-900 dark:text-slate-100">ffmpeg</code> on the host to enable WAV export).
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
