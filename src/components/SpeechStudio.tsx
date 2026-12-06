import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  Edit3,
  Eye,
  FileAudio,
  FileImage,
  FileText,
  FileType,
  Globe,
  Languages,
  Loader2,
  Moon,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  Square,
  Sun,
  Type,
  Undo2,
  Upload,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import {
  INDIAN_LANGUAGES,
  getLanguageByCode,
  inferVoiceGender,
  matchBrowserVoices,
  type LanguageConfig,
} from '../data/languages';
import {
  extractImagesWithOcr,
  extractPdfDocument,
  extractWordDocument,
  type ExtractedPage,
  type ExtractionProgress,
} from '../utils/documentParser';
import { detectIndianLanguage, type DetectionResult } from '../utils/languageDetect';
import {
  buildAudioReadingText,
  buildPageSpeechChunks,
  type SpeechChunk,
} from '../utils/speechQueue';

export interface ServerVoice {
  id: string;
  name: string;
  gender: 'Female' | 'Male';
  locale: string;
  langCode: string;
  engine: 'edge-neural' | 'google-tts';
}

interface SpeechStudioProps {
  selectedLangCode: string;
  onSelectLangCode: (code: string) => void;
  browserVoices: SpeechSynthesisVoice[];
  serverVoices: ServerVoice[];
  supportedExportFormats: ('mp3' | 'wav')[];
  supportedTranslationCodes: string[];
  darkMode: boolean;
  onToggleDarkMode: () => void;
  easyReading: boolean;
  onToggleEasyReading: () => void;
  triggerLoadSampleSignal?: { code: string; ts: number } | null;
}

interface SavedSession {
  text: string;
  langCode: string;
  pageIndex: number;
  updatedAt: string;
}

type GenderFilter = 'all' | 'Female' | 'Male';
type ExportScope =
  | 'original-page'
  | 'original-document'
  | 'translated-page'
  | 'translated-document';

const SESSION_STORAGE_KEY = 'tts_india_last_session_v1';
const MAX_UNDO_HISTORY = 20;

function createPage(
  pageNumber: number,
  label: string,
  text: string,
  method: ExtractedPage['method'] = 'manual'
): ExtractedPage {
  return {
    pageNumber,
    label,
    text,
    originalText: text,
    undoHistory: [],
    lowConfidenceWords: [],
    uncertainWords: [],
    method,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

class TtsFetchError extends Error {
  status?: number;
  retryable: boolean;

  constructor(message: string, status?: number, retryable = false) {
    super(message);
    this.name = 'TtsFetchError';
    this.status = status;
    this.retryable = retryable;
  }
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function splitRemainingChunksForBrowser(
  remainingChunks: SpeechChunk[],
  maxBrowserChars = 240
): SpeechChunk[] {
  const result: SpeechChunk[] = [];
  for (const chunk of remainingChunks) {
    if (chunk.text.length <= maxBrowserChars) {
      result.push({
        ...chunk,
        index: result.length,
      });
      continue;
    }
    const sub = buildPageSpeechChunks(chunk.text, maxBrowserChars).chunks;
    if (sub.length === 0) continue;
    sub.forEach((part, idx) => {
      const isLast = idx === sub.length - 1;
      result.push({
        index: result.length,
        text: part.text,
        paragraphIndex: chunk.paragraphIndex,
        startInParagraph: chunk.startInParagraph + part.startInParagraph,
        docStart: chunk.docStart + part.docStart,
        docEnd: Math.min(chunk.docEnd, chunk.docStart + part.docEnd),
        langCode: chunk.langCode,
        pauseAfterMs: isLast ? chunk.pauseAfterMs : part.pauseAfterMs,
      });
    });
  }
  return result;
}

function renderTextWithUncertainWords(
  segment: string,
  uncertainWords: string[],
  keyPrefix: string
): React.ReactNode {
  if (!segment || uncertainWords.length === 0) return segment;
  const cleanTokens = Array.from(
    new Set(uncertainWords.map((w) => w.trim()).filter((w) => w.length >= 2))
  ).slice(0, 40);

  if (cleanTokens.length === 0) return segment;

  cleanTokens.sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(${cleanTokens.map(escapeRegExp).join('|')})`, 'g');
  const tokenSet = new Set(cleanTokens);
  const parts = segment.split(pattern);

  if (parts.length <= 1) return segment;

  return parts.map((part, idx) => {
    if (tokenSet.has(part)) {
      return (
        <span
          key={`${keyPrefix}-u-${idx}`}
          title="Low-confidence or unclear OCR word — please verify manually"
          className="rounded bg-amber-100 px-0.5 text-amber-950 underline decoration-amber-500 decoration-wavy dark:bg-amber-900/50 dark:text-amber-100"
        >
          {part}
        </span>
      );
    }
    return <React.Fragment key={`${keyPrefix}-t-${idx}`}>{part}</React.Fragment>;
  });
}

function formatDurationClock(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const secs = Math.floor(totalSeconds);
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

/**
 * Renders Display Text character-for-character (preserving every blank line,
 * line break, indentation space, alignment, and heading), while applying
 * subtle continuous reading section highlights, spoken-word highlights,
 * and amber wavy underlines for low-confidence OCR words.
 */
function renderFormattedDocumentDisplay(
  displayText: string,
  uncertainWords: string[],
  activeDocSpan: { start: number; end: number } | null,
  spokenWordInSpan: { start: number; length: number } | null,
  activeSectionRef: React.RefObject<HTMLSpanElement | null>
): React.ReactNode {
  if (!activeDocSpan || activeDocSpan.end <= activeDocSpan.start) {
    return renderTextWithUncertainWords(displayText, uncertainWords, 'doc-full');
  }

  const spanStart = Math.max(0, Math.min(activeDocSpan.start, displayText.length));
  const spanEnd = Math.max(spanStart, Math.min(activeDocSpan.end, displayText.length));
  const before = displayText.slice(0, spanStart);
  const activeSlice = displayText.slice(spanStart, spanEnd);
  const after = displayText.slice(spanEnd);

  let activeContent: React.ReactNode;
  if (
    spokenWordInSpan &&
    spokenWordInSpan.start >= spanStart &&
    spokenWordInSpan.start + spokenWordInSpan.length <= spanEnd &&
    spokenWordInSpan.length > 0
  ) {
    const relStart = spokenWordInSpan.start - spanStart;
    const relEnd = relStart + spokenWordInSpan.length;
    activeContent = (
      <>
        {renderTextWithUncertainWords(activeSlice.slice(0, relStart), uncertainWords, 'act-pre')}
        <mark className="rounded bg-blue-600 px-0.5 text-white">
          {activeSlice.slice(relStart, relEnd)}
        </mark>
        {renderTextWithUncertainWords(activeSlice.slice(relEnd), uncertainWords, 'act-post')}
      </>
    );
  } else {
    activeContent = renderTextWithUncertainWords(activeSlice, uncertainWords, 'act-all');
  }

  return (
    <>
      {before && renderTextWithUncertainWords(before, uncertainWords, 'doc-pre')}
      <span
        ref={activeSectionRef}
        className="rounded bg-blue-50/90 dark:bg-blue-950/50 transition-colors"
      >
        {activeContent}
      </span>
      {after && renderTextWithUncertainWords(after, uncertainWords, 'doc-post')}
    </>
  );
}

function pickSensibleTargetCode(sourceCode: string, allowedCodes: string[]): string {
  const allowedSet = new Set(allowedCodes);
  if (sourceCode === 'mr' && allowedSet.has('hi')) return 'hi';
  if (sourceCode === 'hi' && allowedSet.has('mr')) return 'mr';
  if (sourceCode === 'en' && allowedSet.has('mr')) return 'mr';
  if (allowedSet.has('hi') && sourceCode !== 'hi') return 'hi';
  if (allowedSet.has('en') && sourceCode !== 'en') return 'en';
  return allowedCodes.find((c) => c !== sourceCode) || 'hi';
}

export const SpeechStudio: React.FC<SpeechStudioProps> = ({
  selectedLangCode,
  onSelectLangCode,
  browserVoices,
  serverVoices,
  supportedExportFormats,
  supportedTranslationCodes,
  darkMode,
  onToggleDarkMode,
  easyReading,
  onToggleEasyReading,
  triggerLoadSampleSignal,
}) => {
  // Original source language of the document
  const selectedLang: LanguageConfig = useMemo(
    () => getLanguageByCode(selectedLangCode),
    [selectedLangCode]
  );

  const translatableLanguages = useMemo(() => {
    const allowed = new Set(supportedTranslationCodes);
    return INDIAN_LANGUAGES.filter(
      (l) => l.translationCode && allowed.has(l.translationCode)
    );
  }, [supportedTranslationCodes]);

  // Document & Editor state
  const [pages, setPages] = useState<ExtractedPage[]>([
    createPage(1, 'Document', INDIAN_LANGUAGES[0].sampleText, 'manual'),
  ]);
  const [activePageIdx, setActivePageIdx] = useState<number>(0); // -1 means All Pages Combined
  const [sourceFileName, setSourceFileName] = useState<string>('Sample Hindi Document');
  const [editorMode, setEditorMode] = useState<'reader' | 'edit'>('reader');
  const [forcePdfOcr, setForcePdfOcr] = useState<boolean>(false);
  const [ocrLanguageChoice, setOcrLanguageChoice] = useState<string>('auto');
  const [extractionProgress, setExtractionProgress] = useState<ExtractionProgress | null>(null);
  const [extractionError, setExtractionError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  // Automatic Language Detection & Mixed-Language Support
  const [detection, setDetection] = useState<DetectionResult | null>(null);
  const [manualSourceOverride, setManualSourceOverride] = useState<boolean>(false);
  const [lowConfidenceConfirmed, setLowConfidenceConfirmed] = useState<boolean>(true);
  const [mixedVoiceSwitchEnabled, setMixedVoiceSwitchEnabled] = useState<boolean>(true);

  // Reading Mode ('original' = source text + source voice; 'translated' = target text + target voice)
  const [readingMode, setReadingMode] = useState<'original' | 'translated'>('original');

  // OCR Auto-Correction state
  const [isAutoCorrecting, setIsAutoCorrecting] = useState<boolean>(false);
  const [autoCorrectProgressNote, setAutoCorrectProgressNote] = useState<string>('');
  const [autoCorrectError, setAutoCorrectError] = useState<string | null>(null);
  const [autoCorrectSuccess, setAutoCorrectSuccess] = useState<string | null>(null);
  const [showConfirmCorrectAll, setShowConfirmCorrectAll] = useState<boolean>(false);
  const [showCompareOriginal, setShowCompareOriginal] = useState<boolean>(false);

  // Independent Original Voice controls
  const [playbackEngine, setPlaybackEngine] = useState<'browser' | 'server'>('browser');
  const [originalGenderFilter, setOriginalGenderFilter] = useState<GenderFilter>('all');
  const [selectedBrowserVoiceURI, setSelectedBrowserVoiceURI] = useState<string>('');
  const [selectedServerVoiceId, setSelectedServerVoiceId] = useState<string>('');

  // Translation & Independent Target Voice controls
  const [targetLangCode, setTargetLangCode] = useState<string>('mr');
  const targetLang: LanguageConfig = useMemo(
    () => getLanguageByCode(targetLangCode),
    [targetLangCode]
  );
  const [targetEngine, setTargetEngine] = useState<'browser' | 'server'>('server');
  const [targetGenderFilter, setTargetGenderFilter] = useState<GenderFilter>('all');
  const [targetBrowserVoiceURI, setTargetBrowserVoiceURI] = useState<string>('');
  const [targetServerVoiceId, setTargetServerVoiceId] = useState<string>('');

  // Per-page translated text map (key: pageIdx, or -1 for combined view) — keeps original text strictly separate
  const [translatedPages, setTranslatedPages] = useState<Record<number, string>>({});
  const [translationProviderNote, setTranslationProviderNote] = useState<string>('');
  const [isTranslating, setIsTranslating] = useState<boolean>(false);
  const [translateProgressNote, setTranslateProgressNote] = useState<string>('');
  const [translationError, setTranslationError] = useState<string | null>(null);
  const [showConfirmTranslateAll, setShowConfirmTranslateAll] = useState<boolean>(false);

  // Shared Speed & Pitch
  const [speed, setSpeed] = useState<number>(1.0);
  const [pitch, setPitch] = useState<number>(1.0);

  // Continuous page playback runtime state (single unified player per page)
  const [playbackStatus, setPlaybackStatus] = useState<'idle' | 'playing' | 'paused' | 'loading'>('idle');
  const [activePlaybackMode, setActivePlaybackMode] = useState<'original' | 'translated'>('original');
  const [activeDocSpan, setActiveDocSpan] = useState<{ start: number; end: number } | null>(null);
  const [spokenWordInSpan, setSpokenWordInSpan] = useState<{ start: number; length: number } | null>(null);
  const [activeChunkLangName, setActiveChunkLangName] = useState<string | null>(null);
  const [chunkProgress, setChunkProgress] = useState<{ current: number; total: number } | null>(null);
  const [audioTimeFraction, setAudioTimeFraction] = useState<number>(0);
  const [audioElapsedSec, setAudioElapsedSec] = useState<number>(0);
  const [audioDurationSec, setAudioDurationSec] = useState<number>(0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [playbackNotice, setPlaybackNotice] = useState<string | null>(null);
  const [retryAttemptNote, setRetryAttemptNote] = useState<string | null>(null);
  const [canRetryPlayback, setCanRetryPlayback] = useState<boolean>(false);
  const [savedSession, setSavedSession] = useState<SavedSession | null>(null);

  // Audio Download & Saved Audio state
  const [exportFilename, setExportFilename] = useState<string>('indian-tts-narration');
  const [exportFormat, setExportFormat] = useState<'mp3' | 'wav'>('mp3');
  const [exportScope, setExportScope] = useState<ExportScope>('original-page');
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [savedAudioUrl, setSavedAudioUrl] = useState<string | null>(null);
  const [savedAudioFilename, setSavedAudioFilename] = useState<string>('');
  const [savedAudioBlob, setSavedAudioBlob] = useState<Blob | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  // Searchable Language Dropdown state
  const [langDropdownOpen, setLangDropdownOpen] = useState<boolean>(false);
  const [langSearchQuery, setLangSearchQuery] = useState<string>('');

  // File & UI refs
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const wordInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const languageDropdownRef = useRef<HTMLDivElement | null>(null);
  const languageSearchInputRef = useRef<HTMLInputElement | null>(null);
  const activeSectionRef = useRef<HTMLSpanElement | null>(null);
  const activeTextRef = useRef<string>('');
  const activePageIdxRef = useRef<number>(0);
  const isAutoCorrectingRef = useRef<boolean>(false);
  const retryActionRef = useRef<(() => void) | null>(null);

  // Continuous playback refs (safe cancellation, pause/resume across gaps, prefetching)
  const streamAudioRef = useRef<HTMLAudioElement | null>(null);
  const playbackSessionIdRef = useRef<number>(0);
  const isPausedRef = useRef<boolean>(false);
  const pauseTimerRef = useRef<number | null>(null);
  const pendingNextChunkRef = useRef<{
    sessionId: number;
    engine: 'browser' | 'server';
    chunks: SpeechChunk[];
    nextIndex: number;
    langCfg: LanguageConfig;
    browserVoiceURI: string;
    serverVoiceId: string;
    rate: number;
    pitchVal: number;
    preferredGender: GenderFilter;
  } | null>(null);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const prefetchCacheRef = useRef<Map<string, Promise<Blob>>>(new Map());
  const editSnapshotAtRef = useRef<number>(0);

  // Voice lists for Original Source Language (filtered by gender if selected)
  const allOriginalBrowserVoices = useMemo(
    () => matchBrowserVoices(browserVoices, selectedLang),
    [browserVoices, selectedLang]
  );
  const allOriginalServerVoices = useMemo(
    () => serverVoices.filter((v) => v.langCode === selectedLang.code),
    [serverVoices, selectedLang.code]
  );

  const matchingBrowserVoices = useMemo(() => {
    if (originalGenderFilter === 'all') return allOriginalBrowserVoices;
    const filtered = allOriginalBrowserVoices.filter(
      (v) => inferVoiceGender(v.name) === originalGenderFilter
    );
    return filtered.length > 0 ? filtered : allOriginalBrowserVoices;
  }, [allOriginalBrowserVoices, originalGenderFilter]);

  const matchingServerVoices = useMemo(() => {
    if (originalGenderFilter === 'all') return allOriginalServerVoices;
    const filtered = allOriginalServerVoices.filter((v) => v.gender === originalGenderFilter);
    return filtered.length > 0 ? filtered : allOriginalServerVoices;
  }, [allOriginalServerVoices, originalGenderFilter]);

  // Voice lists for Target Translated Language (independent from Original!)
  const allTargetBrowserVoices = useMemo(
    () => matchBrowserVoices(browserVoices, targetLang),
    [browserVoices, targetLang]
  );
  const allTargetServerVoices = useMemo(
    () => serverVoices.filter((v) => v.langCode === targetLang.code),
    [serverVoices, targetLang.code]
  );

  const matchingTargetBrowserVoices = useMemo(() => {
    if (targetGenderFilter === 'all') return allTargetBrowserVoices;
    const filtered = allTargetBrowserVoices.filter(
      (v) => inferVoiceGender(v.name) === targetGenderFilter
    );
    return filtered.length > 0 ? filtered : allTargetBrowserVoices;
  }, [allTargetBrowserVoices, targetGenderFilter]);

  const matchingTargetServerVoices = useMemo(() => {
    if (targetGenderFilter === 'all') return allTargetServerVoices;
    const filtered = allTargetServerVoices.filter((v) => v.gender === targetGenderFilter);
    return filtered.length > 0 ? filtered : allTargetServerVoices;
  }, [allTargetServerVoices, targetGenderFilter]);

  // Current single page object (null when viewing All Pages combined)
  const currentPage: ExtractedPage | null = useMemo(() => {
    if (activePageIdx < 0 || activePageIdx >= pages.length) return null;
    return pages[activePageIdx];
  }, [pages, activePageIdx]);

  // Active Display Text computed strictly from selected page preserving original formatting verbatim
  const activeText = useMemo(() => {
    if (activePageIdx === -1) {
      return pages.map((p) => p.text).join('\n\n\n');
    }
    return pages[activePageIdx]?.text ?? '';
  }, [pages, activePageIdx]);

  activeTextRef.current = activeText;
  activePageIdxRef.current = activePageIdx;

  // Active translated text for the currently selected page (or combined document)
  const currentTranslatedText = useMemo(() => {
    if (activePageIdx === -1) {
      if (translatedPages[-1]) return translatedPages[-1];
      return pages
        .map((_, idx) => translatedPages[idx] || '')
        .filter(Boolean)
        .join('\n\n');
    }
    return translatedPages[activePageIdx] ?? '';
  }, [activePageIdx, pages, translatedPages]);

  const fullTranslatedDocumentText = useMemo(() => {
    const perPage = pages.map((_, idx) => (translatedPages[idx] || '').trim()).filter(Boolean);
    if (perPage.length > 0) return perPage.join('\n\n');
    return (translatedPages[-1] || '').trim();
  }, [pages, translatedPages]);

  const activeUncertainWords = useMemo(() => {
    if (currentPage) {
      return currentPage.uncertainWords.length > 0
        ? currentPage.uncertainWords
        : currentPage.lowConfidenceWords;
    }
    const merged = new Set<string>();
    for (const p of pages) {
      for (const w of p.uncertainWords) merged.add(w);
      for (const w of p.lowConfidenceWords) merged.add(w);
    }
    return Array.from(merged).slice(0, 40);
  }, [currentPage, pages]);

  // Auto-scroll active reading span into view during original audiobook playback
  useEffect(() => {
    if (
      playbackStatus === 'playing' &&
      activePlaybackMode === 'original' &&
      editorMode === 'reader' &&
      activeDocSpan
    ) {
      activeSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    }
  }, [activeDocSpan, playbackStatus, activePlaybackMode, editorMode]);

  // Load saved local session on mount
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedSession;
        if (parsed && parsed.text && parsed.text.trim().length > 0) {
          setSavedSession(parsed);
        }
      }
    } catch {
      // Ignore invalid localStorage
    }
  }, []);

  // Close language dropdown on outside click or Escape key
  useEffect(() => {
    if (!langDropdownOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        languageDropdownRef.current &&
        !languageDropdownRef.current.contains(e.target as Node)
      ) {
        setLangDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLangDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [langDropdownOpen]);

  // Filtered languages for real-time search bar inside language dropdown
  const filteredDropdownLanguages = useMemo(() => {
    const q = langSearchQuery.trim().toLowerCase();
    if (!q) return INDIAN_LANGUAGES;
    return INDIAN_LANGUAGES.filter(
      (lang) =>
        lang.name.toLowerCase().includes(q) ||
        lang.nativeName.toLowerCase().includes(q) ||
        lang.script.toLowerCase().includes(q) ||
        lang.code.toLowerCase().includes(q)
    );
  }, [langSearchQuery]);

  const openLanguageDropdownAndFocusSearch = useCallback(() => {
    setLangDropdownOpen(true);
    setTimeout(() => {
      languageSearchInputRef.current?.focus();
    }, 30);
  }, []);

  // Stop playback helper: cancels all queued chunks, timers, fetches, audio element, and speechSynthesis
  const stopPlayback = useCallback(() => {
    playbackSessionIdRef.current += 1;
    isPausedRef.current = false;
    pendingNextChunkRef.current = null;

    if (pauseTimerRef.current !== null) {
      window.clearTimeout(pauseTimerRef.current);
      pauseTimerRef.current = null;
    }

    if (fetchAbortRef.current) {
      fetchAbortRef.current.abort();
      fetchAbortRef.current = null;
    }
    prefetchCacheRef.current.clear();

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    if (streamAudioRef.current) {
      streamAudioRef.current.ontimeupdate = null;
      streamAudioRef.current.onloadedmetadata = null;
      streamAudioRef.current.onended = null;
      streamAudioRef.current.onerror = null;
      streamAudioRef.current.pause();
      streamAudioRef.current.src = '';
      streamAudioRef.current = null;
    }

    setPlaybackStatus('idle');
    setActiveDocSpan(null);
    setSpokenWordInSpan(null);
    setChunkProgress(null);
    setActiveChunkLangName(null);
    setAudioTimeFraction(0);
    setAudioElapsedSec(0);
    setAudioDurationSec(0);
    setRetryAttemptNote(null);
    setPlaybackNotice(null);
  }, []);

  // Safe page navigation (stops previous page playback & runs automatic per-page language check)
  const goToPage = useCallback(
    (targetIdx: number) => {
      stopPlayback();
      setActivePageIdx(targetIdx);
      setAutoCorrectError(null);
      setAutoCorrectSuccess(null);
      setTranslationError(null);
      setShowCompareOriginal(false);
      setShowConfirmCorrectAll(false);

      if (!manualSourceOverride && targetIdx >= 0 && pages[targetIdx]) {
        const pageDetected = detectIndianLanguage(pages[targetIdx].text);
        if (pageDetected.confidence !== 'Low') {
          onSelectLangCode(pageDetected.language.code);
          setLowConfidenceConfirmed(true);
        }
      }
    },
    [stopPlayback, manualSourceOverride, pages, onSelectLangCode]
  );

  // Respond when user clicks a language card in Supported Languages section
  useEffect(() => {
    if (!triggerLoadSampleSignal) return;
    const lang = getLanguageByCode(triggerLoadSampleSignal.code);
    stopPlayback();
    setPages([createPage(1, 'Sample', lang.sampleText, 'manual')]);
    setActivePageIdx(0);
    setSourceFileName(`${lang.name} Sample`);
    setTranslatedPages({});
    setReadingMode('original');
    setExportScope('original-page');
    setManualSourceOverride(false);
    setLowConfidenceConfirmed(true);
    setAutoCorrectError(null);
    setAutoCorrectSuccess(null);
    setTranslationError(null);
    setShowCompareOriginal(false);
    setTargetLangCode((prev) =>
      prev === lang.translationCode
        ? pickSensibleTargetCode(lang.code, supportedTranslationCodes)
        : prev
    );
  }, [triggerLoadSampleSignal, stopPlayback, supportedTranslationCodes]);

  // Auto-select appropriate ORIGINAL voice & engine when source language or voices update
  useEffect(() => {
    if (matchingBrowserVoices.length > 0) {
      const exists = matchingBrowserVoices.some((v) => v.voiceURI === selectedBrowserVoiceURI);
      if (!exists) {
        setSelectedBrowserVoiceURI(matchingBrowserVoices[0].voiceURI);
      }
    } else {
      setSelectedBrowserVoiceURI('');
    }

    if (matchingServerVoices.length > 0) {
      const exists = matchingServerVoices.some((v) => v.id === selectedServerVoiceId);
      if (!exists) {
        setSelectedServerVoiceId(matchingServerVoices[0].id);
      }
    } else {
      setSelectedServerVoiceId('');
    }

    if (matchingBrowserVoices.length === 0 && matchingServerVoices.length > 0) {
      setPlaybackEngine('server');
    } else if (matchingBrowserVoices.length > 0 && matchingServerVoices.length === 0) {
      setPlaybackEngine('browser');
    }
  }, [
    matchingBrowserVoices,
    matchingServerVoices,
    selectedBrowserVoiceURI,
    selectedServerVoiceId,
  ]);

  // Auto-select appropriate TARGET voice & engine independently when target language or voices update
  useEffect(() => {
    if (matchingTargetBrowserVoices.length > 0) {
      const exists = matchingTargetBrowserVoices.some(
        (v) => v.voiceURI === targetBrowserVoiceURI
      );
      if (!exists) {
        setTargetBrowserVoiceURI(matchingTargetBrowserVoices[0].voiceURI);
      }
    } else {
      setTargetBrowserVoiceURI('');
    }

    if (matchingTargetServerVoices.length > 0) {
      const exists = matchingTargetServerVoices.some((v) => v.id === targetServerVoiceId);
      if (!exists) {
        setTargetServerVoiceId(matchingTargetServerVoices[0].id);
      }
    } else {
      setTargetServerVoiceId('');
    }

    if (matchingTargetBrowserVoices.length === 0 && matchingTargetServerVoices.length > 0) {
      setTargetEngine('server');
    } else if (matchingTargetBrowserVoices.length > 0 && matchingTargetServerVoices.length === 0) {
      setTargetEngine('browser');
    }
  }, [
    matchingTargetBrowserVoices,
    matchingTargetServerVoices,
    targetBrowserVoiceURI,
    targetServerVoiceId,
  ]);

  // Auto-detect language whenever activeText changes
  useEffect(() => {
    if (activeText.trim().length < 6) {
      setDetection(null);
      return;
    }
    const result = detectIndianLanguage(activeText);
    setDetection(result);
  }, [activeText]);

  // Sync default Audio Download scope cleanly when switching Reading Language
  const handleSwitchReadingMode = (mode: 'original' | 'translated') => {
    if (mode !== readingMode) {
      stopPlayback();
      setReadingMode(mode);
      setExportScope(mode === 'translated' ? 'translated-page' : 'original-page');
    }
  };

  // Persist reading session locally (privacy-safe: browser-only)
  const persistSessionProgress = useCallback(() => {
    if (!activeText.trim()) return;
    const session: SavedSession = {
      text: activeText.slice(0, 15000),
      langCode: selectedLangCode,
      pageIndex: activePageIdx,
      updatedAt: new Date().toISOString(),
    };
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
      setSavedSession(session);
    } catch {
      // Ignore quota errors
    }
  }, [activeText, selectedLangCode, activePageIdx]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopPlayback();
      if (savedAudioUrl) URL.revokeObjectURL(savedAudioUrl);
    };
  }, [stopPlayback, savedAudioUrl]);

  // Build Tesseract OCR language string
  const resolveOcrLanguages = useCallback((): string => {
    if (ocrLanguageChoice !== 'auto') {
      return ocrLanguageChoice === 'eng' ? 'eng' : `${ocrLanguageChoice}+eng`;
    }
    if (selectedLang.tesseractCode && selectedLang.tesseractCode !== 'eng') {
      return `${selectedLang.tesseractCode}+eng`;
    }
    return 'eng+hin';
  }, [ocrLanguageChoice, selectedLang]);

  // Unified File Ingestion Handler with Automatic Language Detection & Voice Selection
  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    stopPlayback();
    setExtractionError(null);
    setAutoCorrectError(null);
    setAutoCorrectSuccess(null);
    setTranslationError(null);
    setShowCompareOriginal(false);
    setShowConfirmCorrectAll(false);
    setShowConfirmTranslateAll(false);
    setExtractionProgress({ stage: 'Validating files...', percent: 5 });

    try {
      const firstExt = files[0].name.toLowerCase().slice(files[0].name.lastIndexOf('.'));
      const ocrLangs = resolveOcrLanguages();

      let result;
      if (firstExt === '.pdf') {
        result = await extractPdfDocument(files[0], ocrLangs, forcePdfOcr, setExtractionProgress);
      } else if (firstExt === '.doc' || firstExt === '.docx') {
        result = await extractWordDocument(files[0], setExtractionProgress);
      } else {
        result = await extractImagesWithOcr(files, ocrLangs, setExtractionProgress);
      }

      setPages(result.pages);
      setActivePageIdx(0);
      setSourceFileName(result.fileName);
      setEditorMode('reader');

      // Clear any previous document's translations & reset to Original Language reading mode
      setTranslatedPages({});
      setTranslationProviderNote('');
      setReadingMode('original');
      setExportScope('original-page');
      setManualSourceOverride(false);

      // Automatic Source Language Detection directly from extracted document text
      const firstPageSample = result.pages[0]?.text || '';
      const detected = detectIndianLanguage(
        firstPageSample.trim().length >= 25 ? firstPageSample : result.fullText
      );
      setDetection(detected);

      if (detected.confidence === 'High' || detected.confidence === 'Medium') {
        onSelectLangCode(detected.language.code);
        setLowConfidenceConfirmed(true);
        setTargetLangCode((prev) =>
          prev === detected.language.translationCode
            ? pickSensibleTargetCode(detected.language.code, supportedTranslationCodes)
            : prev
        );
      } else {
        // Low confidence: ask the user to confirm the source language explicitly
        setLowConfidenceConfirmed(false);
      }
    } catch (err) {
      setExtractionError(err instanceof Error ? err.message : 'Failed to read the uploaded file.');
    } finally {
      setExtractionProgress(null);
    }
  };

  // Update text for current page in editor (maintains originalText & debounced undo snapshot)
  const handleEditCurrentText = (newText: string, forcePushUndo = false) => {
    stopPlayback();
    setPlaybackError(null);
    setCanRetryPlayback(false);
    const now = Date.now();

    if (activePageIdx === -1) {
      activeTextRef.current = newText;
      setPages([createPage(1, 'Document', newText, 'manual')]);
      setActivePageIdx(0);
      return;
    }

    activeTextRef.current = newText;
    setPages((prev) =>
      prev.map((p, idx) => {
        if (idx !== activePageIdx) return p;
        const shouldSnapshot =
          forcePushUndo ||
          (p.text !== newText && now - editSnapshotAtRef.current > 2000);
        const nextHistory = shouldSnapshot
          ? [...p.undoHistory, p.text].slice(-MAX_UNDO_HISTORY)
          : p.undoHistory;
        if (shouldSnapshot) {
          editSnapshotAtRef.current = now;
        }
        return {
          ...p,
          text: newText,
          undoHistory: nextHistory,
        };
      })
    );
  };

  // Helper to resolve per-chunk voice when a mixed-language section switches language
  const resolveServerVoiceForChunk = useCallback(
    (
      chunkLangCode: string,
      primaryLangCode: string,
      primaryServerVoiceId: string,
      preferredGender: GenderFilter
    ): string => {
      if (chunkLangCode === primaryLangCode && primaryServerVoiceId) {
        return primaryServerVoiceId;
      }
      const candidates = serverVoices.filter((v) => v.langCode === chunkLangCode);
      if (candidates.length === 0) return primaryServerVoiceId;

      const primaryVoice = serverVoices.find((v) => v.id === primaryServerVoiceId);
      const desiredGender =
        preferredGender !== 'all' ? preferredGender : primaryVoice?.gender;

      if (desiredGender) {
        const matchGender = candidates.find((v) => v.gender === desiredGender);
        if (matchGender) return matchGender.id;
      }
      return candidates[0].id;
    },
    [serverVoices]
  );

  // Fetch neural TTS audio blob with abort, prefetch, buffer validation, and bounded retry on transient errors
  const fetchNeuralChunkBlob = useCallback(
    (
      chunkText: string,
      langCode: string,
      voiceId: string,
      rate: number,
      pitchVal: number,
      cacheKey: string,
      signal: AbortSignal,
      onRetryAttempt?: (attempt: number, maxAttempts: number) => void
    ): Promise<Blob> => {
      const existing = prefetchCacheRef.current.get(cacheKey);
      if (existing) {
        prefetchCacheRef.current.delete(cacheKey);
        return existing;
      }

      const maxAttempts = 3;
      const reqPromise = (async () => {
        let lastError: Error = new Error('Audio synthesis failed.');
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }

          if (attempt > 1) {
            onRetryAttempt?.(attempt, maxAttempts);
            await sleepAbortable(350 * (attempt - 1), signal);
          }

          try {
            const res = await fetch('/api/tts/synthesize', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal,
              body: JSON.stringify({
                text: chunkText,
                langCode,
                voiceId: voiceId || undefined,
                rate,
                pitch: pitchVal,
                format: 'mp3',
              }),
            });

            if (!res.ok) {
              const errJson = (await res.json().catch(() => ({}))) as {
                error?: string;
                retryable?: boolean;
              };
              const isTransientStatus =
                res.status === 500 ||
                res.status === 502 ||
                res.status === 503 ||
                res.status === 504;
              const isRetryable =
                Boolean(errJson.retryable) || isTransientStatus;
              throw new TtsFetchError(
                errJson.error || `Audio request failed (HTTP ${res.status})`,
                res.status,
                isRetryable
              );
            }

            const blob = await res.blob();
            if (!blob || blob.size < 128) {
              throw new TtsFetchError(
                'Received empty or truncated audio stream from server.',
                502,
                true
              );
            }
            return blob;
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              throw err;
            }
            const isNetworkError = err instanceof TypeError;
            const retryable =
              err instanceof TtsFetchError ? err.retryable : isNetworkError;
            lastError =
              err instanceof Error ? err : new Error('Network error during audio synthesis.');

            if (!retryable || attempt >= maxAttempts) {
              throw lastError;
            }
          }
        }
        throw lastError;
      })();

      return reqPromise;
    },
    []
  );

  // Continuous chunk queue runner for Browser Web Speech (supports mixed-language switching + translated mode)
  const runBrowserChunk = useCallback(
    (
      chunks: SpeechChunk[],
      chunkIdx: number,
      sessionId: number,
      langCfg: LanguageConfig,
      browserVoiceURI: string,
      rate: number,
      pitchVal: number,
      preferredGender: GenderFilter,
      trackOriginalHighlight: boolean
    ) => {
      if (playbackSessionIdRef.current !== sessionId) return;
      if (chunkIdx >= chunks.length) {
        setPlaybackStatus('idle');
        setActiveDocSpan(null);
        setSpokenWordInSpan(null);
        setChunkProgress(null);
        setActiveChunkLangName(null);
        setAudioTimeFraction(0);
        return;
      }

      if (!('speechSynthesis' in window)) {
        setPlaybackError('Your browser does not support the Web Speech API.');
        setPlaybackStatus('idle');
        return;
      }

      const chunk = chunks[chunkIdx];
      const chunkLangCode = chunk.langCode || langCfg.code;
      const chunkLangCfg =
        chunkLangCode === langCfg.code ? langCfg : getLanguageByCode(chunkLangCode);

      setActiveDocSpan(
        trackOriginalHighlight ? { start: chunk.docStart, end: chunk.docEnd } : null
      );
      setChunkProgress({ current: chunkIdx + 1, total: chunks.length });
      setActiveChunkLangName(chunkLangCfg.name);
      setSpokenWordInSpan(null);
      setAudioTimeFraction(0);
      if (trackOriginalHighlight) {
        persistSessionProgress();
      }

      const utterance = new SpeechSynthesisUtterance(chunk.text);
      const voicesForChunk = matchBrowserVoices(browserVoices, chunkLangCfg);
      const chosenVoice =
        chunkLangCode === langCfg.code
          ? voicesForChunk.find((v) => v.voiceURI === browserVoiceURI) || voicesForChunk[0]
          : (preferredGender !== 'all'
              ? voicesForChunk.find((v) => inferVoiceGender(v.name) === preferredGender)
              : undefined) || voicesForChunk[0];

      if (chosenVoice) {
        utterance.voice = chosenVoice;
        utterance.lang = chosenVoice.lang;
      } else {
        utterance.lang = chunkLangCfg.bcp47;
      }
      utterance.rate = rate;
      utterance.pitch = pitchVal;

      utterance.onboundary = (event) => {
        if (playbackSessionIdRef.current !== sessionId) return;
        if (typeof event.charIndex === 'number') {
          if (chunk.text.length > 0) {
            setAudioTimeFraction(Math.min(0.98, event.charIndex / chunk.text.length));
          }
          if (!trackOriginalHighlight) return;

          const rest = chunk.text.slice(event.charIndex);
          const match = rest.match(/^\S+/);
          const word = match ? match[0] : '';
          if (word) {
            const slice = activeTextRef.current.slice(chunk.docStart, chunk.docEnd);
            const ratio = chunk.text.length > 0 ? event.charIndex / chunk.text.length : 0;
            const approxPos = Math.max(0, Math.floor(ratio * slice.length) - 25);
            let foundIdx = slice.indexOf(word, approxPos);
            let matchedLen = event.charLength || word.length;
            if (foundIdx === -1) {
              const stripped = word.replace(/[।.!?؟۔,;:]+$/, '');
              if (stripped.length >= 2) {
                foundIdx = slice.indexOf(stripped, approxPos);
                if (foundIdx === -1) foundIdx = slice.indexOf(stripped);
                matchedLen = stripped.length;
              }
            }
            if (foundIdx >= 0) {
              setSpokenWordInSpan({
                start: chunk.docStart + foundIdx,
                length: Math.min(matchedLen, slice.length - foundIdx),
              });
            }
          }
        }
      };

      utterance.onend = () => {
        if (playbackSessionIdRef.current !== sessionId) return;
        setSpokenWordInSpan(null);
        const nextIdx = chunkIdx + 1;
        if (nextIdx >= chunks.length) {
          setPlaybackStatus('idle');
          setActiveDocSpan(null);
          setChunkProgress(null);
          setActiveChunkLangName(null);
          setAudioTimeFraction(0);
          return;
        }

        const nextContext = {
          sessionId,
          engine: 'browser' as const,
          chunks,
          nextIndex: nextIdx,
          langCfg,
          browserVoiceURI,
          serverVoiceId: '',
          rate,
          pitchVal,
          preferredGender,
        };

        if (isPausedRef.current) {
          pendingNextChunkRef.current = nextContext;
          return;
        }

        const delayMs = chunk.pauseAfterMs;
        if (delayMs > 0) {
          pendingNextChunkRef.current = nextContext;
          pauseTimerRef.current = window.setTimeout(() => {
            pauseTimerRef.current = null;
            if (playbackSessionIdRef.current !== sessionId || isPausedRef.current) return;
            pendingNextChunkRef.current = null;
            runBrowserChunk(
              chunks,
              nextIdx,
              sessionId,
              langCfg,
              browserVoiceURI,
              rate,
              pitchVal,
              preferredGender,
              trackOriginalHighlight
            );
          }, delayMs);
        } else {
          runBrowserChunk(
            chunks,
            nextIdx,
            sessionId,
            langCfg,
            browserVoiceURI,
            rate,
            pitchVal,
            preferredGender,
            trackOriginalHighlight
          );
        }
      };

      utterance.onerror = (event) => {
        if (playbackSessionIdRef.current !== sessionId) return;
        if (event.error === 'interrupted' || event.error === 'canceled') return;
        setPlaybackError(
          `Browser speech playback error (${event.error}). If this device lacks a voice for ${chunkLangCfg.name}, switch to Neural Stream.`
        );
        setPlaybackStatus('idle');
      };

      setPlaybackStatus('playing');
      window.speechSynthesis.speak(utterance);
    },
    [browserVoices, persistSessionProgress]
  );

  // Continuous chunk queue runner for Neural Stream TTS (supports mixed-language voices, prefetch & live time progress)
  const runServerChunk = useCallback(
    async (
      chunks: SpeechChunk[],
      chunkIdx: number,
      sessionId: number,
      langCfg: LanguageConfig,
      serverVoiceId: string,
      rate: number,
      pitchVal: number,
      preferredGender: GenderFilter,
      trackOriginalHighlight: boolean
    ) => {
      if (playbackSessionIdRef.current !== sessionId) return;
      if (chunkIdx >= chunks.length) {
        setPlaybackStatus('idle');
        setActiveDocSpan(null);
        setSpokenWordInSpan(null);
        setChunkProgress(null);
        setActiveChunkLangName(null);
        setAudioTimeFraction(0);
        setAudioElapsedSec(0);
        setAudioDurationSec(0);
        return;
      }

      const chunk = chunks[chunkIdx];
      const chunkLangCode = chunk.langCode || langCfg.code;
      const chunkHasServerVoice = serverVoices.some((v) => v.langCode === chunkLangCode);
      const effectiveLangCode = chunkHasServerVoice ? chunkLangCode : langCfg.code;
      const effectiveLangName = getLanguageByCode(effectiveLangCode).name;
      const effectiveVoiceId = resolveServerVoiceForChunk(
        effectiveLangCode,
        langCfg.code,
        serverVoiceId,
        preferredGender
      );

      setActiveDocSpan(
        trackOriginalHighlight ? { start: chunk.docStart, end: chunk.docEnd } : null
      );
      setChunkProgress({ current: chunkIdx + 1, total: chunks.length });
      setActiveChunkLangName(effectiveLangName);
      setSpokenWordInSpan(null);
      setAudioTimeFraction(0);
      setAudioElapsedSec(0);
      setAudioDurationSec(0);
      setPlaybackStatus('loading');
      if (trackOriginalHighlight) {
        persistSessionProgress();
      }

      if (!fetchAbortRef.current) {
        fetchAbortRef.current = new AbortController();
      }
      const signal = fetchAbortRef.current.signal;
      const cacheKey = `${sessionId}:${chunkIdx}:${effectiveLangCode}:${effectiveVoiceId}`;

      const attemptBrowserFallbackFromChunk = (reason: string): boolean => {
        if (
          playbackSessionIdRef.current !== sessionId ||
          typeof window === 'undefined' ||
          !('speechSynthesis' in window)
        ) {
          return false;
        }
        const fallbackVoices = matchBrowserVoices(browserVoices, langCfg);
        if (fallbackVoices.length === 0) return false;

        const remainingBrowserChunks = splitRemainingChunksForBrowser(
          chunks.slice(chunkIdx),
          240
        );
        if (remainingBrowserChunks.length === 0) return false;

        const preferredVoice =
          (preferredGender !== 'all'
            ? fallbackVoices.find((v) => inferVoiceGender(v.name) === preferredGender)
            : undefined) || fallbackVoices[0];

        setRetryAttemptNote(null);
        setPlaybackError(null);
        setCanRetryPlayback(false);
        setPlaybackNotice(
          `${reason} Continuing seamlessly with your browser voice (${preferredVoice.name}).`
        );
        runBrowserChunk(
          remainingBrowserChunks,
          0,
          sessionId,
          langCfg,
          preferredVoice.voiceURI,
          rate,
          pitchVal,
          preferredGender,
          trackOriginalHighlight
        );
        return true;
      };

      try {
        const blob = await fetchNeuralChunkBlob(
          chunk.text,
          effectiveLangCode,
          effectiveVoiceId,
          rate,
          pitchVal,
          cacheKey,
          signal,
          (attempt, maxAttempts) => {
            if (playbackSessionIdRef.current === sessionId) {
              setRetryAttemptNote(
                `Retrying neural audio synthesis (attempt ${attempt}/${maxAttempts})...`
              );
            }
          }
        );

        if (playbackSessionIdRef.current !== sessionId) return;
        setRetryAttemptNote(null);

        // Prefetch the next chunk immediately for smooth continuous narration
        const nextIdx = chunkIdx + 1;
        if (nextIdx < chunks.length) {
          const nextChunk = chunks[nextIdx];
          const rawNextLang = nextChunk.langCode || langCfg.code;
          const nextEffectiveLang = serverVoices.some((v) => v.langCode === rawNextLang)
            ? rawNextLang
            : langCfg.code;
          const nextVoiceId = resolveServerVoiceForChunk(
            nextEffectiveLang,
            langCfg.code,
            serverVoiceId,
            preferredGender
          );
          const nextKey = `${sessionId}:${nextIdx}:${nextEffectiveLang}:${nextVoiceId}`;
          if (!prefetchCacheRef.current.has(nextKey)) {
            const p = fetchNeuralChunkBlob(
              nextChunk.text,
              nextEffectiveLang,
              nextVoiceId,
              rate,
              pitchVal,
              nextKey,
              signal
            );
            p.catch(() => {
              // Ignore prefetch failures; retried cleanly if reached
            });
            prefetchCacheRef.current.set(nextKey, p);
          }
        }

        const objectUrl = URL.createObjectURL(blob);
        const audio = new Audio(objectUrl);
        streamAudioRef.current = audio;

        audio.onloadedmetadata = () => {
          if (playbackSessionIdRef.current !== sessionId) return;
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            setAudioDurationSec(audio.duration);
          }
        };

        audio.ontimeupdate = () => {
          if (playbackSessionIdRef.current !== sessionId) return;
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            setAudioTimeFraction(Math.min(1, audio.currentTime / audio.duration));
            setAudioElapsedSec(audio.currentTime);
            setAudioDurationSec(audio.duration);
          }
        };

        audio.onended = () => {
          URL.revokeObjectURL(objectUrl);
          if (playbackSessionIdRef.current !== sessionId) return;

          if (nextIdx >= chunks.length) {
            setPlaybackStatus('idle');
            setActiveDocSpan(null);
            setChunkProgress(null);
            setActiveChunkLangName(null);
            setAudioTimeFraction(0);
            setAudioElapsedSec(0);
            setAudioDurationSec(0);
            setPlaybackNotice(null);
            return;
          }

          const nextContext = {
            sessionId,
            engine: 'server' as const,
            chunks,
            nextIndex: nextIdx,
            langCfg,
            browserVoiceURI: '',
            serverVoiceId,
            rate,
            pitchVal,
            preferredGender,
          };

          if (isPausedRef.current) {
            pendingNextChunkRef.current = nextContext;
            return;
          }

          const delayMs = chunk.pauseAfterMs;
          if (delayMs > 0) {
            pendingNextChunkRef.current = nextContext;
            pauseTimerRef.current = window.setTimeout(() => {
              pauseTimerRef.current = null;
              if (playbackSessionIdRef.current !== sessionId || isPausedRef.current) return;
              pendingNextChunkRef.current = null;
              void runServerChunk(
                chunks,
                nextIdx,
                sessionId,
                langCfg,
                serverVoiceId,
                rate,
                pitchVal,
                preferredGender,
                trackOriginalHighlight
              );
            }, delayMs);
          } else {
            void runServerChunk(
              chunks,
              nextIdx,
              sessionId,
              langCfg,
              serverVoiceId,
              rate,
              pitchVal,
              preferredGender,
              trackOriginalHighlight
            );
          }
        };

        audio.onerror = () => {
          URL.revokeObjectURL(objectUrl);
          if (playbackSessionIdRef.current !== sessionId) return;
          if (attemptBrowserFallbackFromChunk('Browser could not decode the neural stream chunk.')) {
            return;
          }
          setPlaybackError('Audio stream playback failed in browser. Click Retry Audio to try again.');
          setCanRetryPlayback(true);
          setPlaybackStatus('idle');
        };

        if (!isPausedRef.current) {
          setPlaybackStatus('playing');
          await audio.play();
        } else {
          setPlaybackStatus('paused');
        }
      } catch (err) {
        if (playbackSessionIdRef.current !== sessionId) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setRetryAttemptNote(null);

        const isAutoplayBlocked =
          err instanceof DOMException && err.name === 'NotAllowedError';
        if (isAutoplayBlocked) {
          setPlaybackError('Browser blocked automatic audio start. Click Retry Audio to play.');
          setCanRetryPlayback(true);
          setPlaybackStatus('idle');
          return;
        }

        const msg =
          err instanceof Error ? err.message : 'Unable to stream speech audio.';
        if (attemptBrowserFallbackFromChunk('Online neural stream was unavailable.')) {
          return;
        }

        setPlaybackError(msg);
        setCanRetryPlayback(true);
        setPlaybackStatus('idle');
      }
    },
    [
      serverVoices,
      browserVoices,
      resolveServerVoiceForChunk,
      fetchNeuralChunkBlob,
      persistSessionProgress,
      runBrowserChunk,
    ]
  );

  // Start ONE continuous audiobook-style playback for the complete page in ORIGINAL source language
  const startOriginalPagePlayback = useCallback(() => {
    if (isAutoCorrectingRef.current) {
      setPlaybackError('Please wait for page auto-correction to finish before starting audio.');
      setCanRetryPlayback(true);
      return;
    }

    const latestPageText = activeTextRef.current || activeText;
    if (!latestPageText.trim()) {
      setPlaybackError('Please upload a document or enter some text first.');
      setCanRetryPlayback(false);
      return;
    }

    stopPlayback();
    setPlaybackError(null);
    setPlaybackNotice(null);
    setCanRetryPlayback(false);
    setReadingMode('original');
    setActivePlaybackMode('original');
    retryActionRef.current = () => startOriginalPagePlayback();

    let effectiveEngine = playbackEngine;
    if (effectiveEngine === 'browser' && matchingBrowserVoices.length === 0) {
      if (matchingServerVoices.length > 0) {
        effectiveEngine = 'server';
        setPlaybackEngine('server');
      } else {
        setPlaybackError(
          `No speech voice is installed on this device or free server for ${selectedLang.name}. Please choose another language or check your device voice settings.`
        );
        return;
      }
    } else if (effectiveEngine === 'server' && matchingServerVoices.length === 0) {
      if (matchingBrowserVoices.length > 0) {
        effectiveEngine = 'browser';
        setPlaybackEngine('browser');
      } else {
        setPlaybackError(
          `Free online neural speech is not available for ${selectedLang.name}. No browser voice is installed either.`
        );
        return;
      }
    }

    const maxChars = effectiveEngine === 'browser' ? 240 : 900;
    const mixedOpts =
      mixedVoiceSwitchEnabled && detection?.isMixedLanguage && detection.secondaryLanguage
        ? {
            primaryLangCode: selectedLang.code,
            secondaryLangCode: detection.secondaryLanguage.code,
          }
        : undefined;

    // Pass full untouched latestPageText so docStart/docEnd align 1:1 with visual Display Text
    const { chunks } = buildPageSpeechChunks(latestPageText, maxChars, mixedOpts);
    if (chunks.length === 0) {
      setPlaybackError('Please upload a document or enter some text first.');
      return;
    }

    const newSessionId = playbackSessionIdRef.current + 1;
    playbackSessionIdRef.current = newSessionId;
    fetchAbortRef.current = new AbortController();

    if (effectiveEngine === 'browser') {
      runBrowserChunk(
        chunks,
        0,
        newSessionId,
        selectedLang,
        selectedBrowserVoiceURI,
        speed,
        pitch,
        originalGenderFilter,
        true
      );
    } else {
      void runServerChunk(
        chunks,
        0,
        newSessionId,
        selectedLang,
        selectedServerVoiceId,
        speed,
        pitch,
        originalGenderFilter,
        true
      );
    }
  }, [
    activeText,
    stopPlayback,
    playbackEngine,
    matchingBrowserVoices.length,
    matchingServerVoices.length,
    selectedLang,
    mixedVoiceSwitchEnabled,
    detection,
    selectedBrowserVoiceURI,
    selectedServerVoiceId,
    speed,
    pitch,
    originalGenderFilter,
    runBrowserChunk,
    runServerChunk,
  ]);

  // Start ONE continuous audiobook-style playback for the complete page in TRANSLATED target language
  const startTranslatedPagePlayback = useCallback(() => {
    if (isAutoCorrectingRef.current) {
      setPlaybackError('Please wait for page auto-correction to finish before starting audio.');
      setCanRetryPlayback(true);
      return;
    }

    if (!currentTranslatedText.trim()) {
      setPlaybackError(
        `No translated text is ready for this page yet. Click "Translate Page" to translate into ${targetLang.name}.`
      );
      setCanRetryPlayback(false);
      return;
    }

    stopPlayback();
    setPlaybackError(null);
    setPlaybackNotice(null);
    setCanRetryPlayback(false);
    setReadingMode('translated');
    setActivePlaybackMode('translated');
    retryActionRef.current = () => startTranslatedPagePlayback();

    let effectiveEngine = targetEngine;
    if (effectiveEngine === 'browser' && matchingTargetBrowserVoices.length === 0) {
      if (matchingTargetServerVoices.length > 0) {
        effectiveEngine = 'server';
        setTargetEngine('server');
      } else {
        setPlaybackError(
          `No browser or server voice is available for ${targetLang.name}. Please choose a target language with speech support (such as Hindi, Marathi, English, Gujarati, Bengali, Tamil, Telugu, Kannada, Malayalam, Punjabi, or Urdu).`
        );
        return;
      }
    } else if (effectiveEngine === 'server' && matchingTargetServerVoices.length === 0) {
      if (matchingTargetBrowserVoices.length > 0) {
        effectiveEngine = 'browser';
        setTargetEngine('browser');
      } else {
        setPlaybackError(
          `Free online neural speech is unavailable for ${targetLang.name}. Please choose another target language or install a browser voice pack.`
        );
        return;
      }
    }

    const maxChars = effectiveEngine === 'browser' ? 240 : 900;
    const { chunks } = buildPageSpeechChunks(currentTranslatedText, maxChars);
    if (chunks.length === 0) return;

    const newSessionId = playbackSessionIdRef.current + 1;
    playbackSessionIdRef.current = newSessionId;
    fetchAbortRef.current = new AbortController();

    if (effectiveEngine === 'browser') {
      runBrowserChunk(
        chunks,
        0,
        newSessionId,
        targetLang,
        targetBrowserVoiceURI,
        speed,
        pitch,
        targetGenderFilter,
        false
      );
    } else {
      void runServerChunk(
        chunks,
        0,
        newSessionId,
        targetLang,
        targetServerVoiceId,
        speed,
        pitch,
        targetGenderFilter,
        false
      );
    }
  }, [
    currentTranslatedText,
    targetLang,
    stopPlayback,
    targetEngine,
    matchingTargetBrowserVoices.length,
    matchingTargetServerVoices.length,
    targetBrowserVoiceURI,
    targetServerVoiceId,
    speed,
    pitch,
    targetGenderFilter,
    runBrowserChunk,
    runServerChunk,
  ]);

  // Unified "Play Complete Page" button respects current Reading Language toggle
  const startActiveModePlayback = useCallback(() => {
    if (readingMode === 'translated') {
      startTranslatedPagePlayback();
    } else {
      startOriginalPagePlayback();
    }
  }, [readingMode, startTranslatedPagePlayback, startOriginalPagePlayback]);

  const handleRetryAudio = useCallback(() => {
    setPlaybackError(null);
    setPlaybackNotice(null);
    setCanRetryPlayback(false);
    if (retryActionRef.current) {
      retryActionRef.current();
    } else {
      startActiveModePlayback();
    }
  }, [startActiveModePlayback]);

  const handlePauseOrResume = () => {
    if (playbackStatus === 'playing') {
      isPausedRef.current = true;
      if (pauseTimerRef.current !== null) {
        window.clearTimeout(pauseTimerRef.current);
        pauseTimerRef.current = null;
      }
      if (
        (activePlaybackMode === 'original' ? playbackEngine : targetEngine) === 'browser'
      ) {
        window.speechSynthesis.pause();
      } else if (streamAudioRef.current) {
        streamAudioRef.current.pause();
      }
      setPlaybackStatus('paused');
    } else if (playbackStatus === 'paused') {
      isPausedRef.current = false;

      if (pendingNextChunkRef.current) {
        const ctx = pendingNextChunkRef.current;
        pendingNextChunkRef.current = null;
        if (playbackSessionIdRef.current === ctx.sessionId) {
          const trackOrig = activePlaybackMode === 'original';
          if (ctx.engine === 'browser') {
            runBrowserChunk(
              ctx.chunks,
              ctx.nextIndex,
              ctx.sessionId,
              ctx.langCfg,
              ctx.browserVoiceURI,
              ctx.rate,
              ctx.pitchVal,
              ctx.preferredGender,
              trackOrig
            );
          } else {
            void runServerChunk(
              ctx.chunks,
              ctx.nextIndex,
              ctx.sessionId,
              ctx.langCfg,
              ctx.serverVoiceId,
              ctx.rate,
              ctx.pitchVal,
              ctx.preferredGender,
              trackOrig
            );
          }
          return;
        }
      }

      if (
        (activePlaybackMode === 'original' ? playbackEngine : targetEngine) === 'browser'
      ) {
        window.speechSynthesis.resume();
      } else if (streamAudioRef.current) {
        void streamAudioRef.current.play();
      }
      setPlaybackStatus('playing');
    }
  };

  // Feature 2: Auto-Correct Single Page via Server API
  const requestAutoCorrectForText = async (
    page: ExtractedPage
  ): Promise<{
    correctedText: string;
    uncertainWords: string[];
    changesSummary: string;
  }> => {
    const pageDetect = detectIndianLanguage(page.text);
    const targetLangCfg =
      pageDetect.confidence === 'High' ? pageDetect.language : selectedLang;

    const res = await fetch('/api/ocr-autocorrect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: page.text,
        languageName: targetLangCfg.name,
        languageCode: targetLangCfg.code,
        lowConfidenceWords: page.lowConfidenceWords,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as {
      correctedText?: string;
      uncertainWords?: string[];
      changesSummary?: string;
      error?: string;
    };

    if (!res.ok || !data.correctedText) {
      throw new Error(
        data.error || `OCR auto-correction failed (HTTP ${res.status}). Original text retained.`
      );
    }

    return {
      correctedText: data.correctedText,
      uncertainWords: Array.isArray(data.uncertainWords) ? data.uncertainWords : [],
      changesSummary:
        data.changesSummary ||
        'OCR spelling, spacing, and punctuation corrected while preserving original meaning.',
    };
  };

  const handleAutoCorrectCurrentPage = async () => {
    setAutoCorrectError(null);
    setAutoCorrectSuccess(null);

    if (activePageIdx === -1) {
      setAutoCorrectError(
        'Please select a specific page tab (Page 1, Page 2, etc.) to auto-correct that page, or use Correct All Pages.'
      );
      return;
    }

    const targetPage = pages[activePageIdx];
    if (!targetPage || !targetPage.text.trim()) {
      setAutoCorrectError('Please upload or enter text on this page before auto-correcting.');
      return;
    }

    stopPlayback();
    setPlaybackError(null);
    setCanRetryPlayback(false);
    isAutoCorrectingRef.current = true;
    setIsAutoCorrecting(true);
    setAutoCorrectProgressNote(`Auto-correcting ${targetPage.label}...`);

    const targetIdx = activePageIdx;

    try {
      const result = await requestAutoCorrectForText(targetPage);
      const mergedUncertain = Array.from(
        new Set([...targetPage.lowConfidenceWords, ...result.uncertainWords])
      ).slice(0, 40);

      if (activePageIdxRef.current === targetIdx) {
        activeTextRef.current = result.correctedText;
      }

      setPages((prev) =>
        prev.map((p, idx) => {
          if (idx !== targetIdx) return p;
          return {
            ...p,
            text: result.correctedText,
            undoHistory: [...p.undoHistory, p.text].slice(-MAX_UNDO_HISTORY),
            uncertainWords: mergedUncertain,
            correctionSummary: result.changesSummary,
          };
        })
      );

      setDetection(detectIndianLanguage(result.correctedText));
      setAutoCorrectSuccess(
        mergedUncertain.length > 0
          ? `${result.changesSummary} ${mergedUncertain.length} uncertain word(s) are highlighted in amber for your review.`
          : result.changesSummary
      );
    } catch (err) {
      setAutoCorrectError(
        err instanceof Error
          ? err.message
          : 'Auto-correction service unavailable. Your original extracted text has been retained.'
      );
    } finally {
      isAutoCorrectingRef.current = false;
      setIsAutoCorrecting(false);
      setAutoCorrectProgressNote('');
    }
  };

  const handleConfirmCorrectAllPages = async () => {
    setShowConfirmCorrectAll(false);
    setAutoCorrectError(null);
    setAutoCorrectSuccess(null);
    setPlaybackError(null);
    setCanRetryPlayback(false);
    stopPlayback();
    isAutoCorrectingRef.current = true;
    setIsAutoCorrecting(true);

    let correctedCount = 0;
    try {
      const correctedTexts = pages.map((p) => p.text);
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        if (!p.text.trim()) continue;
        setAutoCorrectProgressNote(`Auto-correcting ${p.label} (${i + 1} of ${pages.length})...`);
        const result = await requestAutoCorrectForText(p);
        correctedTexts[i] = result.correctedText;
        const mergedUncertain = Array.from(
          new Set([...p.lowConfidenceWords, ...result.uncertainWords])
        ).slice(0, 40);

        if (activePageIdxRef.current === i) {
          activeTextRef.current = result.correctedText;
        } else if (activePageIdxRef.current === -1) {
          activeTextRef.current = correctedTexts.join('\n\n\n');
        }

        setPages((prev) =>
          prev.map((item, idx) =>
            idx === i
              ? {
                  ...item,
                  text: result.correctedText,
                  undoHistory: [...item.undoHistory, item.text].slice(-MAX_UNDO_HISTORY),
                  uncertainWords: mergedUncertain,
                  correctionSummary: result.changesSummary,
                }
              : item
          )
        );
        correctedCount += 1;
      }
      setAutoCorrectSuccess(
        `Completed auto-correction for ${correctedCount} of ${pages.length} pages. Original text remains available via Undo or Restore Original.`
      );
    } catch (err) {
      setAutoCorrectError(
        err instanceof Error
          ? `${err.message} (${correctedCount} page(s) corrected before stopping).`
          : 'Auto-correction stopped due to a service error.'
      );
    } finally {
      isAutoCorrectingRef.current = false;
      setIsAutoCorrecting(false);
      setAutoCorrectProgressNote('');
    }
  };

  const handleUndoCorrection = () => {
    if (!currentPage || currentPage.undoHistory.length === 0) return;
    stopPlayback();
    setPlaybackError(null);
    setCanRetryPlayback(false);
    setAutoCorrectError(null);
    const previousText = currentPage.undoHistory[currentPage.undoHistory.length - 1];
    activeTextRef.current = previousText;
    setPages((prev) =>
      prev.map((p, idx) => {
        if (idx !== activePageIdx || p.undoHistory.length === 0) return p;
        return {
          ...p,
          text: p.undoHistory[p.undoHistory.length - 1],
          undoHistory: p.undoHistory.slice(0, -1),
        };
      })
    );
    setAutoCorrectSuccess('Reverted to the previous version of this page.');
  };

  const handleRestoreOriginal = () => {
    if (!currentPage || currentPage.text === currentPage.originalText) return;
    stopPlayback();
    setPlaybackError(null);
    setCanRetryPlayback(false);
    setAutoCorrectError(null);
    activeTextRef.current = currentPage.originalText;
    setPages((prev) =>
      prev.map((p, idx) => {
        if (idx !== activePageIdx) return p;
        return {
          ...p,
          text: p.originalText,
          undoHistory: [...p.undoHistory, p.text].slice(-MAX_UNDO_HISTORY),
          uncertainWords: p.lowConfidenceWords,
          correctionSummary: undefined,
        };
      })
    );
    setAutoCorrectSuccess('Restored the original extracted text for this page.');
  };

  // Feature 3 Translation Handlers (Page-Level & Full-Document, keeping original text untouched)
  const translateSingleTextBlock = async (
    rawText: string,
    srcCode: string,
    tgtCode: string
  ): Promise<{ translatedText: string; provider: string }> => {
    const res = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: rawText,
        sourceLang: srcCode,
        targetLang: tgtCode,
      }),
    });
    const data = (await res.json()) as {
      translatedText?: string;
      provider?: string;
      error?: string;
    };
    if (!res.ok || !data.translatedText) {
      throw new Error(data.error || 'Translation failed.');
    }
    return {
      translatedText: data.translatedText,
      provider: data.provider || '',
    };
  };

  const handleTranslateActivePage = async () => {
    const textToTranslate = activeText.trim();
    if (!textToTranslate) {
      setTranslationError('Please add or upload text before translating.');
      return;
    }

    const srcCode = selectedLang.translationCode;
    const tgtCode = targetLang.translationCode;
    if (!srcCode || !supportedTranslationCodes.includes(srcCode)) {
      setTranslationError(
        `Free translation from ${selectedLang.name} is not supported by the translation service.`
      );
      return;
    }
    if (!tgtCode || !supportedTranslationCodes.includes(tgtCode)) {
      setTranslationError(
        `Free translation into ${targetLang.name} is not supported by the translation service.`
      );
      return;
    }

    setIsTranslating(true);
    setTranslationError(null);
    setTranslateProgressNote(
      activePageIdx === -1
        ? `Translating combined text to ${targetLang.name}...`
        : `Translating ${currentPage?.label || 'Page'} to ${targetLang.name}...`
    );

    try {
      const result = await translateSingleTextBlock(textToTranslate, srcCode, tgtCode);
      setTranslatedPages((prev) => ({
        ...prev,
        [activePageIdx]: result.translatedText,
      }));
      setTranslationProviderNote(result.provider);
    } catch (err) {
      setTranslationError(err instanceof Error ? err.message : 'Translation request failed.');
    } finally {
      setIsTranslating(false);
      setTranslateProgressNote('');
    }
  };

  const handleConfirmTranslateAllPages = async () => {
    setShowConfirmTranslateAll(false);
    const srcCode = selectedLang.translationCode;
    const tgtCode = targetLang.translationCode;

    if (!srcCode || !tgtCode) {
      setTranslationError(
        `Translation pair (${selectedLang.name} → ${targetLang.name}) is not supported by the translation service.`
      );
      return;
    }

    setIsTranslating(true);
    setTranslationError(null);
    let completed = 0;

    try {
      const updates: Record<number, string> = {};
      for (let i = 0; i < pages.length; i++) {
        const pageText = pages[i].text.trim();
        if (!pageText) continue;
        setTranslateProgressNote(
          `Translating ${pages[i].label} (${i + 1} of ${pages.length}) to ${targetLang.name}...`
        );
        const result = await translateSingleTextBlock(pageText, srcCode, tgtCode);
        updates[i] = result.translatedText;
        setTranslationProviderNote(result.provider);
        completed += 1;
      }
      setTranslatedPages((prev) => ({ ...prev, ...updates }));
    } catch (err) {
      setTranslationError(
        err instanceof Error
          ? `${err.message} (${completed} page(s) translated before stopping).`
          : 'Document translation stopped due to a service error.'
      );
    } finally {
      setIsTranslating(false);
      setTranslateProgressNote('');
    }
  };

  const applyPresetTranslation = (from: string, to: string) => {
    stopPlayback();
    onSelectLangCode(from);
    setManualSourceOverride(true);
    setLowConfidenceConfirmed(true);
    setTargetLangCode(to);
    setTranslationError(null);
  };

  // Real Audio Generation & Download (Original Page, Complete Original Document, Translated Page, Complete Translated Document)
  const handleGenerateAudioDownload = async (overrideScope?: ExportScope) => {
    if (isAutoCorrectingRef.current) {
      setExportError('Please wait for page auto-correction to complete before exporting audio.');
      return;
    }

    setExportError(null);
    setShareFeedback(null);

    const effectiveScope = overrideScope || exportScope;
    let rawTextToExport = '';
    let exportLangCode = selectedLang.code;
    let exportVoiceId = selectedServerVoiceId;

    if (effectiveScope === 'translated-page') {
      rawTextToExport = currentTranslatedText.trim();
      exportLangCode = targetLang.code;
      exportVoiceId = targetServerVoiceId;
      if (!rawTextToExport) {
        setExportError(
          `No translated text is available for ${currentPage?.label || 'this page'} yet. Click "Translate Page" first.`
        );
        return;
      }
    } else if (effectiveScope === 'translated-document') {
      rawTextToExport = fullTranslatedDocumentText;
      exportLangCode = targetLang.code;
      exportVoiceId = targetServerVoiceId;
      if (!rawTextToExport) {
        setExportError(
          'Please translate one or more pages ("Translate Page" or "Translate All Pages") before downloading translated document audio.'
        );
        return;
      }
    } else if (effectiveScope === 'original-document') {
      rawTextToExport = pages.map((p) => p.text).join('\n\n\n').trim();
      if (!rawTextToExport) {
        setExportError('Please enter or upload document text to generate downloadable audio.');
        return;
      }
    } else {
      rawTextToExport = (activeTextRef.current || activeText).trim();
      if (!rawTextToExport) {
        setExportError('Please enter or upload text to generate downloadable audio.');
        return;
      }
    }

    // Generate clean continuous narration text (strips decorative symbols & blank lines while leaving Display Text untouched)
    const cleanAudioText = buildAudioReadingText(rawTextToExport);
    if (!cleanAudioText.trim()) {
      setExportError('No readable words found to generate downloadable audio.');
      return;
    }

    const availableVoices = serverVoices.filter((v) => v.langCode === exportLangCode);
    if (availableVoices.length === 0) {
      const langName = getLanguageByCode(exportLangCode).name;
      setExportError(
        `Free MP3/WAV audio generation is not supported for ${langName}. Supported export languages: Hindi, Marathi, Bengali, Gujarati, Punjabi, Tamil, Telugu, Kannada, Malayalam, Urdu, Nepali, and Indian English.`
      );
      return;
    }

    setIsExporting(true);
    try {
      const requestBody = JSON.stringify({
        text: cleanAudioText,
        langCode: exportLangCode,
        voiceId:
          availableVoices.some((v) => v.id === exportVoiceId)
            ? exportVoiceId
            : availableVoices[0].id,
        rate: speed,
        pitch,
        format: exportFormat,
        filename: exportFilename,
      });

      let blob: Blob | null = null;
      let lastError: Error = new Error('Audio export failed.');
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (attempt > 1) {
          await sleepAbortable(450);
        }
        try {
          const res = await fetch('/api/tts/synthesize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: requestBody,
          });

          if (!res.ok) {
            const errData = (await res.json().catch(() => ({}))) as {
              error?: string;
              retryable?: boolean;
            };
            const isTransient =
              Boolean(errData.retryable) ||
              res.status === 500 ||
              res.status === 502 ||
              res.status === 503 ||
              res.status === 504;
            throw new TtsFetchError(
              errData.error || `Audio export failed (HTTP ${res.status})`,
              res.status,
              isTransient
            );
          }

          const candidate = await res.blob();
          if (!candidate || candidate.size < 128) {
            throw new TtsFetchError(
              'Audio export returned an empty or truncated audio file.',
              502,
              true
            );
          }
          blob = candidate;
          break;
        } catch (err) {
          const isRetryable =
            err instanceof TtsFetchError ? err.retryable : err instanceof TypeError;
          lastError = err instanceof Error ? err : new Error('Failed to export audio.');
          if (!isRetryable || attempt >= 2) {
            throw lastError;
          }
        }
      }

      if (!blob) throw lastError;

      if (savedAudioUrl) URL.revokeObjectURL(savedAudioUrl);
      const url = URL.createObjectURL(blob);
      const cleanName = (exportFilename.trim() || 'narration').replace(/[^a-zA-Z0-9_-]+/g, '-');
      const finalFileName = `${cleanName}.${exportFormat}`;

      setSavedAudioUrl(url);
      setSavedAudioBlob(blob);
      setSavedAudioFilename(finalFileName);

      const a = document.createElement('a');
      a.href = url;
      a.download = finalFileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
      if (savedAudioUrl) {
        URL.revokeObjectURL(savedAudioUrl);
      }
      setSavedAudioUrl(null);
      setSavedAudioBlob(null);
      setSavedAudioFilename('');
      setExportError(err instanceof Error ? err.message : 'Failed to export audio.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleShareSavedAudio = async () => {
    if (!savedAudioBlob || !savedAudioFilename) return;
    setShareFeedback(null);

    const file = new File([savedAudioBlob], savedAudioFilename, {
      type: exportFormat === 'wav' ? 'audio/wav' : 'audio/mpeg',
    });

    if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          title: savedAudioFilename,
          text: `Audio narration created on TEXT TO SPEECH (${activePlaybackMode === 'translated' ? targetLang.name : selectedLang.name})`,
          files: [file],
        });
        setShareFeedback('Audio shared successfully.');
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }

    setShareFeedback(
      'Direct file sharing is not supported by this desktop browser. Your audio file has been saved locally and can be attached directly in email or messaging apps.'
    );
  };

  const progressPercent = useMemo(() => {
    if (playbackStatus === 'idle' || !chunkProgress || chunkProgress.total <= 0) {
      return 0;
    }
    const completedChunks = chunkProgress.current - 1;
    const raw = ((completedChunks + audioTimeFraction) / chunkProgress.total) * 100;
    return Math.max(0, Math.min(100, Math.round(raw)));
  }, [playbackStatus, chunkProgress, audioTimeFraction]);

  const canGoPrevPage = pages.length > 1 && activePageIdx > 0;
  const canGoNextPage =
    pages.length > 1 && activePageIdx >= 0 && activePageIdx < pages.length - 1;
  const isPageModified = Boolean(currentPage && currentPage.text !== currentPage.originalText);

  const readerTextClass = easyReading ? 'text-lg md:text-xl leading-relaxed' : 'text-base leading-relaxed';
  const buttonSizeClass = easyReading ? 'min-h-[48px] text-base' : 'min-h-[44px] text-sm';

  // Active engine & voices shown in main right-hand playback panel (follows readingMode)
  const panelLang = readingMode === 'translated' ? targetLang : selectedLang;
  const panelEngine = readingMode === 'translated' ? targetEngine : playbackEngine;
  const panelGenderFilter =
    readingMode === 'translated' ? targetGenderFilter : originalGenderFilter;
  const panelAllBrowserVoices =
    readingMode === 'translated' ? allTargetBrowserVoices : allOriginalBrowserVoices;
  const panelAllServerVoices =
    readingMode === 'translated' ? allTargetServerVoices : allOriginalServerVoices;
  const panelBrowserVoices =
    readingMode === 'translated' ? matchingTargetBrowserVoices : matchingBrowserVoices;
  const panelServerVoices =
    readingMode === 'translated' ? matchingTargetServerVoices : matchingServerVoices;
  const panelBrowserVoiceURI =
    readingMode === 'translated' ? targetBrowserVoiceURI : selectedBrowserVoiceURI;
  const panelServerVoiceId =
    readingMode === 'translated' ? targetServerVoiceId : selectedServerVoiceId;

  const panelHasGenderChoice = useMemo(() => {
    const list = panelEngine === 'browser' ? panelAllBrowserVoices : panelAllServerVoices;
    const genders = new Set(
      list.map((v) => ('gender' in v ? v.gender : inferVoiceGender(v.name)))
    );
    return genders.has('Female') && genders.has('Male');
  }, [panelEngine, panelAllBrowserVoices, panelAllServerVoices]);

  const targetHasGenderChoice = useMemo(() => {
    const list = targetEngine === 'browser' ? allTargetBrowserVoices : allTargetServerVoices;
    const genders = new Set(
      list.map((v) => ('gender' in v ? v.gender : inferVoiceGender(v.name)))
    );
    return genders.has('Female') && genders.has('Male');
  }, [targetEngine, allTargetBrowserVoices, allTargetServerVoices]);

  const detectedSummaryLabel = useMemo(() => {
    if (!detection) return `${selectedLang.nativeName} — ${selectedLang.name}`;
    if (detection.isMixedLanguage && detection.secondaryLanguage) {
      const b0 = detection.languageBreakdown[0];
      const b1 = detection.languageBreakdown[1];
      return `${detection.language.name} (${detection.language.nativeName}) + ${detection.secondaryLanguage.name} · Mixed Document (${b0?.percentage ?? ''}% / ${b1?.percentage ?? ''}%)`;
    }
    return `${detection.language.name} (${detection.language.nativeName}) · ${detection.confidence} confidence`;
  }, [detection, selectedLang]);

  return (
    <section
      id="studio"
      className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8"
      aria-label="Document and Speech Studio"
    >
      {/* Hidden File Inputs */}
      <input
        ref={pdfInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={wordInputRef}
        type="file"
        accept=".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept=".jpg,.jpeg,.png,image/jpeg,image/png"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Studio Shell */}
      <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {/* Workspace Toolbar: Accessibility & Theme Toggles */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
            <span className="font-semibold text-slate-900 dark:text-white">
              Document &amp; Speech Studio
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span>{sourceFileName}</span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="tabular-nums">
              {currentPage ? `${currentPage.label} of ${pages.length}` : `All ${pages.length} Pages`}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="tabular-nums">{activeText.length.toLocaleString()} chars</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {savedSession && (
              <button
                type="button"
                onClick={() => {
                  stopPlayback();
                  setPages([createPage(1, 'Resumed Document', savedSession.text, 'manual')]);
                  setActivePageIdx(0);
                  onSelectLangCode(savedSession.langCode);
                  setSourceFileName('Resumed Local Session');
                  setTranslatedPages({});
                  setReadingMode('original');
                }}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100 whitespace-nowrap shrink-0 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Resume Last Document</span>
              </button>
            )}

            <button
              type="button"
              onClick={onToggleEasyReading}
              aria-pressed={easyReading}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                easyReading
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Type className="h-3.5 w-3.5" />
              <span>Large Text</span>
            </button>

            <button
              type="button"
              onClick={onToggleDarkMode}
              aria-label={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span>{darkMode ? 'Light Mode' : 'Dark Mode'}</span>
            </button>
          </div>
        </div>

        {/* Top Studio Actions + Camera Upload + Play Complete Page */}
        <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-5 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
            <button
              type="button"
              onClick={() => pdfInputRef.current?.click()}
              className={`inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 font-medium text-slate-800 transition-colors hover:border-blue-400 hover:text-blue-700 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-blue-500 dark:hover:text-blue-300 ${buttonSizeClass}`}
            >
              <FileText className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Upload PDF</span>
            </button>

            <button
              type="button"
              onClick={() => wordInputRef.current?.click()}
              className={`inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 font-medium text-slate-800 transition-colors hover:border-blue-400 hover:text-blue-700 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-blue-500 dark:hover:text-blue-300 ${buttonSizeClass}`}
            >
              <FileType className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Upload Word</span>
            </button>

            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              className={`inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 font-medium text-slate-800 transition-colors hover:border-blue-400 hover:text-blue-700 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-blue-500 dark:hover:text-blue-300 ${buttonSizeClass}`}
            >
              <FileImage className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Upload Image</span>
            </button>

            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className={`inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 font-medium text-slate-800 transition-colors hover:border-blue-400 hover:text-blue-700 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-blue-500 dark:hover:text-blue-300 ${buttonSizeClass}`}
            >
              <Camera className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Camera</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setEditorMode('edit');
                setTimeout(() => textAreaRef.current?.focus(), 50);
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 font-medium text-slate-800 transition-colors hover:border-blue-400 hover:text-blue-700 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-blue-500 dark:hover:text-blue-300 ${buttonSizeClass}`}
            >
              <Edit3 className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Paste Text</span>
            </button>

            <button
              type="button"
              onClick={openLanguageDropdownAndFocusSearch}
              className={`inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 font-medium text-slate-800 transition-colors hover:border-blue-400 hover:text-blue-700 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-blue-500 dark:hover:text-blue-300 ${buttonSizeClass}`}
            >
              <Globe className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Select Language</span>
            </button>

            <button
              type="button"
              onClick={startActiveModePlayback}
              disabled={isAutoCorrecting}
              className={`col-span-2 sm:col-span-3 lg:col-span-1 inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap dark:bg-blue-600 dark:hover:bg-blue-500 ${buttonSizeClass}`}
            >
              <Volume2 className="h-4 w-4 shrink-0" />
              <span>Play Complete Page</span>
            </button>
          </div>

          {/* Drag & Drop + OCR Options Row */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                void handleFilesSelected(e.dataTransfer.files);
              }
            }}
            className={`mt-4 flex flex-col gap-3 rounded-lg border border-dashed px-4 py-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between ${
              isDragging
                ? 'border-blue-600 bg-blue-50 dark:border-blue-400 dark:bg-blue-950/40'
                : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-950/50'
            }`}
          >
            <div className="flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
              <Upload className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>
                Drag and drop PDF, Scanned PDF, DOC, DOCX, JPG, JPEG, or multiple PNG files here (max 15 MB).
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300 shrink-0">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={forcePdfOcr}
                  onChange={(e) => setForcePdfOcr(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Force OCR on Scanned PDF</span>
              </label>

              <label className="inline-flex items-center gap-2">
                <span>OCR Script:</span>
                <select
                  value={ocrLanguageChoice}
                  onChange={(e) => setOcrLanguageChoice(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="auto">Auto ({selectedLang.name} + English)</option>
                  <option value="hin">Devanagari (Hindi / Marathi / Sanskrit)</option>
                  <option value="ben">Bengali / Assamese</option>
                  <option value="guj">Gujarati</option>
                  <option value="pan">Gurmukhi (Punjabi)</option>
                  <option value="tam">Tamil</option>
                  <option value="tel">Telugu</option>
                  <option value="kan">Kannada</option>
                  <option value="mal">Malayalam</option>
                  <option value="ori">Odia</option>
                  <option value="urd">Urdu</option>
                  <option value="eng">English Only</option>
                </select>
              </label>
            </div>
          </div>

          {/* Extraction Progress or Errors */}
          {extractionProgress && (
            <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 dark:border-blue-900 dark:bg-blue-950/40">
              <div className="flex items-center justify-between text-xs font-medium text-blue-800 dark:text-blue-200">
                <span className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {extractionProgress.stage}
                </span>
                <span className="font-mono-tabular">{extractionProgress.percent}%</span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-blue-200 dark:bg-blue-900">
                <div
                  className="h-full bg-blue-600 transition-all duration-200"
                  style={{ width: `${extractionProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {extractionError && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <span>{extractionError}</span>
            </div>
          )}
        </div>

        {/* Main Two-Column Studio Body */}
        <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
          {/* Left 7 Columns: Page-by-Page Document Viewer / Editable Text / OCR Auto-Correction */}
          <div className="p-5 lg:col-span-7 space-y-4">
            {/* Page Navigation + View Mode Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {pages.length > 1 && (
                  <>
                    <button
                      type="button"
                      disabled={!canGoPrevPage}
                      onClick={() => goToPage(Math.max(0, activePageIdx - 1))}
                      aria-label="Previous Page"
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                      <span>Previous Page</span>
                    </button>

                    {pages.map((p, idx) => (
                      <button
                        key={p.pageNumber}
                        type="button"
                        onClick={() => goToPage(idx)}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors tabular-nums whitespace-nowrap ${
                          activePageIdx === idx
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}

                    <button
                      type="button"
                      disabled={!canGoNextPage}
                      onClick={() =>
                        goToPage(
                          activePageIdx === -1
                            ? 0
                            : Math.min(pages.length - 1, activePageIdx + 1)
                        )
                      }
                      aria-label="Next Page"
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <span>Next Page</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => goToPage(-1)}
                      className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        activePageIdx === -1
                          ? 'bg-slate-900 text-white dark:bg-slate-200 dark:text-slate-900'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      All Pages ({pages.length})
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setEditorMode('reader')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    editorMode === 'reader'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>Reader &amp; Highlight</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditorMode('edit')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    editorMode === 'edit'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>Edit / Correct Text</span>
                </button>
              </div>
            </div>

            {/* Automatic Detected Source Language Banner + Low-Confidence Confirmation + Mixed Language Option */}
            {detection && (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      Detected Source Language:{' '}
                    </span>
                    <strong className="text-blue-700 dark:text-blue-300">
                      {detectedSummaryLabel}
                    </strong>
                    {manualSourceOverride && (
                      <span className="text-slate-500 dark:text-slate-400">
                        {' '}
                        · Using manual selection ({selectedLang.name})
                      </span>
                    )}
                  </div>

                  {!manualSourceOverride && detection.language.code !== selectedLang.code && (
                    <button
                      type="button"
                      onClick={() => {
                        stopPlayback();
                        onSelectLangCode(detection.language.code);
                        setLowConfidenceConfirmed(true);
                      }}
                      className="font-semibold text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap"
                    >
                      Use Detected ({detection.language.name})
                    </button>
                  )}
                </div>

                {detection.isMixedLanguage && detection.secondaryLanguage && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 dark:border-slate-700">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={mixedVoiceSwitchEnabled}
                        onChange={(e) => setMixedVoiceSwitchEnabled(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>
                        Mixed-language document: automatically read {detection.language.name} and{' '}
                        {detection.secondaryLanguage.name} sections in their matching voices (keeps original text unchanged)
                      </span>
                    </label>
                  </div>
                )}

                {detection.confidence === 'Low' && !lowConfidenceConfirmed && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
                    <span>
                      Language detection confidence is low. Please confirm the source language:
                    </span>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label="Confirm document source language"
                        value={selectedLangCode}
                        onChange={(e) => {
                          stopPlayback();
                          onSelectLangCode(e.target.value);
                          setManualSourceOverride(true);
                        }}
                        className="rounded border border-amber-400 bg-white px-2 py-1 text-xs text-slate-900 dark:border-amber-700 dark:bg-slate-900 dark:text-white"
                      >
                        {INDIAN_LANGUAGES.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.nativeName} — {l.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setLowConfidenceConfirmed(true)}
                        className="rounded bg-amber-700 px-2.5 py-1 font-semibold text-white hover:bg-amber-800"
                      >
                        Confirm
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* OCR Auto-Correction & Page Controls Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/50">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleAutoCorrectCurrentPage()}
                  disabled={isAutoCorrecting || !activeText.trim()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  {isAutoCorrecting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {isAutoCorrecting ? 'Correcting...' : 'Auto Correct Page Text'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={startOriginalPagePlayback}
                  disabled={isAutoCorrecting || !activeText.trim()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap dark:bg-blue-700 dark:hover:bg-blue-600"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Play Original Voice</span>
                </button>

                {pages.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setShowConfirmCorrectAll((prev) => !prev)}
                    disabled={isAutoCorrecting}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <span>Correct All Pages</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {currentPage && currentPage.undoHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={handleUndoCorrection}
                    disabled={isAutoCorrecting}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                    <span>Undo Correction</span>
                  </button>
                )}

                {isPageModified && (
                  <>
                    <button
                      type="button"
                      onClick={handleRestoreOriginal}
                      disabled={isAutoCorrecting}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Restore Original</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowCompareOriginal((prev) => !prev)}
                      aria-pressed={showCompareOriginal}
                      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        showCompareOriginal
                          ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      <Columns2 className="h-3.5 w-3.5" />
                      <span>{showCompareOriginal ? 'Hide Comparison' : 'Compare Original'}</span>
                    </button>
                  </>
                )}

                {editorMode === 'reader' && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditorMode('edit');
                      setTimeout(() => textAreaRef.current?.focus(), 40);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>Edit Text</span>
                  </button>
                )}
              </div>
            </div>

            {/* In-UI Confirmation Banner for Multi-Page Auto-Correction */}
            {showConfirmCorrectAll && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
                <span>
                  Auto-correct all {pages.length} pages sequentially? Each page&rsquo;s previous text will be kept in its Undo history so you can revert any page.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleConfirmCorrectAllPages()}
                    className="rounded-md bg-amber-700 px-3 py-1.5 font-semibold text-white hover:bg-amber-800"
                  >
                    Confirm Correct All Pages
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowConfirmCorrectAll(false)}
                    className="rounded-md border border-amber-400 px-3 py-1.5 font-medium text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-100 dark:hover:bg-amber-900/50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Auto-Correction Progress / Success / Error Feedback */}
            {isAutoCorrecting && autoCorrectProgressNote && (
              <div className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs font-medium text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                <span>{autoCorrectProgressNote}</span>
              </div>
            )}

            {autoCorrectSuccess && (
              <div className="flex items-start justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                <div className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{autoCorrectSuccess}</span>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss message"
                  onClick={() => setAutoCorrectSuccess(null)}
                  className="text-emerald-700 hover:text-emerald-900 dark:text-emerald-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {autoCorrectError && (
              <div
                role="alert"
                className="flex items-start justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                  <span>{autoCorrectError}</span>
                </div>
                <button
                  type="button"
                  aria-label="Dismiss error"
                  onClick={() => setAutoCorrectError(null)}
                  className="text-red-700 hover:text-red-900 dark:text-red-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Compare Original vs Corrected View */}
            {showCompareOriginal && currentPage && (
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-2 dark:border-slate-800 dark:bg-slate-950/50">
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400">
                    Original Extracted Text ({currentPage.label})
                  </div>
                  <div
                    dir={selectedLang.rtl ? 'rtl' : 'ltr'}
                    className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
                  >
                    {currentPage.originalText}
                  </div>
                </div>
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-blue-700 dark:text-blue-400">
                    Current / Corrected Text ({currentPage.label})
                  </div>
                  <div
                    dir={selectedLang.rtl ? 'rtl' : 'ltr'}
                    className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md border border-blue-200 bg-white p-3 text-xs leading-relaxed text-slate-900 dark:border-blue-900/60 dark:bg-slate-900 dark:text-slate-100"
                  >
                    {currentPage.text}
                  </div>
                </div>
              </div>
            )}

            {/* Low-Confidence / Unclear OCR Words Notice */}
            {activeUncertainWords.length > 0 && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3.5 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <span className="font-semibold">Words flagged for manual verification: </span>
                  <span>{activeUncertainWords.slice(0, 12).join(', ')}</span>
                  {activeUncertainWords.length > 12 && (
                    <span> (+{activeUncertainWords.length - 12} more highlighted below)</span>
                  )}
                </div>
              </div>
            )}

            {/* Reader View (Original Document Formatting Preserved + Unified Continuous Page Audiobook Highlight) */}
            {editorMode === 'reader' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    Original document spacing, headings, blank lines, and layout are preserved below. Use Play Complete Page for continuous storybook reading.
                  </span>
                </div>

                {!activeText.trim() ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
                    <p>No text loaded yet. Upload a PDF, Word, or Image file, or switch to Edit Text to paste content.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setPages([createPage(1, 'Sample', selectedLang.sampleText, 'manual')]);
                        setActivePageIdx(0);
                      }}
                      className="mt-3 inline-flex items-center gap-1.5 font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Load {selectedLang.name} sample text
                    </button>
                  </div>
                ) : (
                  <div
                    dir={selectedLang.rtl ? 'rtl' : 'ltr'}
                    aria-label={`Formatted document text for ${currentPage?.label || 'All Pages'}`}
                    className={`max-h-[480px] overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 sm:p-6 whitespace-pre-wrap break-words text-slate-900 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-100 ${readerTextClass}`}
                    style={{ tabSize: 4 }}
                  >
                    {renderFormattedDocumentDisplay(
                      activeText,
                      activeUncertainWords,
                      playbackStatus !== 'idle' && activePlaybackMode === 'original'
                        ? activeDocSpan
                        : null,
                      playbackStatus !== 'idle' && activePlaybackMode === 'original'
                        ? spokenWordInSpan
                        : null,
                      activeSectionRef
                    )}
                  </div>
                )}
              </div>
            ) : (
              /* Edit / Correct Text View */
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Edit or refine original page text below. Playback and audio download immediately use your latest edits:
                  </span>
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => handleEditCurrentText(selectedLang.sampleText, true)}
                      className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Insert {selectedLang.name} Sample
                    </button>
                    <button
                      type="button"
                      onClick={() => handleEditCurrentText('', true)}
                      className="font-medium text-slate-600 hover:underline dark:text-slate-300"
                    >
                      Clear Text
                    </button>
                  </div>
                </div>
                <textarea
                  ref={textAreaRef}
                  rows={12}
                  dir={selectedLang.rtl ? 'rtl' : 'ltr'}
                  value={activeText}
                  onChange={(e) => handleEditCurrentText(e.target.value)}
                  placeholder="Paste your text here or upload a PDF, Word, or Image document above..."
                  className={`w-full rounded-lg border border-slate-300 bg-white p-4 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 ${readerTextClass}`}
                />
              </div>
            )}
          </div>

          {/* Right 5 Columns: Reading Language, Independent Voice & Gender, Speed, Progress & Transport */}
          <div className="flex flex-col justify-between p-5 lg:col-span-5 space-y-6">
            <div className="space-y-5">
              {/* Reading Language Switcher (Original vs Translated) */}
              <div>
                <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Reading Language
                </span>
                <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => handleSwitchReadingMode('original')}
                    className={`rounded-md px-2.5 py-2 text-xs font-semibold transition-colors truncate ${
                      readingMode === 'original'
                        ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-300'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                    }`}
                  >
                    Original ({selectedLang.name})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchReadingMode('translated')}
                    className={`rounded-md px-2.5 py-2 text-xs font-semibold transition-colors truncate ${
                      readingMode === 'translated'
                        ? 'bg-white text-blue-700 shadow-sm dark:bg-slate-900 dark:text-blue-300'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                    }`}
                  >
                    Translated ({targetLang.name})
                  </button>
                </div>
              </div>

              {/* Searchable Source Language Selector (or Target Selector when in Translated mode) */}
              {readingMode === 'original' ? (
                <div ref={languageDropdownRef} className="relative">
                  <label
                    htmlFor="studio-language-trigger"
                    className="mb-1.5 block text-sm font-semibold text-slate-900 dark:text-white"
                  >
                    Source Language (Auto-Detected or Manual)
                  </label>

                  <button
                    id="studio-language-trigger"
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={langDropdownOpen}
                    onClick={() => {
                      if (langDropdownOpen) {
                        setLangDropdownOpen(false);
                      } else {
                        openLanguageDropdownAndFocusSearch();
                      }
                    }}
                    className="flex w-full min-h-[44px] items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-left text-sm font-medium text-slate-900 transition-colors hover:border-blue-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    <span className="truncate">
                      {selectedLang.nativeName} — {selectedLang.name}
                    </span>
                    <Search className="h-4 w-4 text-slate-400 shrink-0" />
                  </button>

                  {langDropdownOpen && (
                    <div
                      role="dialog"
                      aria-label="Search and select language"
                      className="absolute left-0 right-0 z-30 mt-1.5 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900"
                    >
                      <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-800">
                        <Search className="h-4 w-4 text-slate-400 shrink-0" />
                        <input
                          ref={languageSearchInputRef}
                          type="text"
                          value={langSearchQuery}
                          onChange={(e) => setLangSearchQuery(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && filteredDropdownLanguages.length > 0) {
                              e.preventDefault();
                              stopPlayback();
                              onSelectLangCode(filteredDropdownLanguages[0].code);
                              setManualSourceOverride(true);
                              setLowConfidenceConfirmed(true);
                              setLangDropdownOpen(false);
                            }
                          }}
                          placeholder="Search Hindi, मराठी, Tamil, Urdu, script..."
                          aria-label="Search languages in real time"
                          className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-white dark:placeholder:text-slate-500"
                        />
                        {langSearchQuery && (
                          <button
                            type="button"
                            aria-label="Clear language search"
                            onClick={() => {
                              setLangSearchQuery('');
                              languageSearchInputRef.current?.focus();
                            }}
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <ul
                        role="listbox"
                        aria-label="Languages list"
                        className="max-h-64 overflow-y-auto py-1"
                      >
                        {filteredDropdownLanguages.length === 0 ? (
                          <li className="px-3.5 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                            No matching language found for &ldquo;{langSearchQuery}&rdquo;.
                          </li>
                        ) : (
                          filteredDropdownLanguages.map((lang) => {
                            const isCurrent = lang.code === selectedLangCode;
                            const browserCount = matchBrowserVoices(browserVoices, lang).length;
                            const serverCount = serverVoices.filter((v) => v.langCode === lang.code).length;
                            return (
                              <li key={lang.code} role="option" aria-selected={isCurrent}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    stopPlayback();
                                    onSelectLangCode(lang.code);
                                    setManualSourceOverride(true);
                                    setLowConfidenceConfirmed(true);
                                    setLangDropdownOpen(false);
                                  }}
                                  className={`flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-sm transition-colors ${
                                    isCurrent
                                      ? 'bg-blue-50 text-blue-700 font-semibold dark:bg-blue-950/60 dark:text-blue-300'
                                      : 'text-slate-800 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/70'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="truncate">
                                      <span>{lang.nativeName}</span>
                                      <span className="text-slate-500 dark:text-slate-400">
                                        {' — '}
                                        {lang.name}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                      {lang.script}
                                      {' · '}
                                      {browserCount > 0 || serverCount > 0
                                        ? `${browserCount} device / ${serverCount} neural`
                                        : 'Check device voice'}
                                    </div>
                                  </div>
                                  {isCurrent && <Check className="h-4 w-4 text-blue-600 shrink-0 dark:text-blue-400" />}
                                </button>
                              </li>
                            );
                          })
                        )}
                      </ul>
                    </div>
                  )}

                  {selectedLang.notes && (
                    <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">
                      {selectedLang.notes}
                    </p>
                  )}
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="panel-target-lang"
                    className="mb-1.5 block text-sm font-semibold text-slate-900 dark:text-white"
                  >
                    Active Target Language
                  </label>
                  <select
                    id="panel-target-lang"
                    value={targetLangCode}
                    onChange={(e) => {
                      stopPlayback();
                      setTargetLangCode(e.target.value);
                    }}
                    className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {translatableLanguages.map((l) => (
                      <option key={l.code} value={l.translationCode!}>
                        {l.nativeName} — {l.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Engine, Gender Filter & Voice Selection */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    {readingMode === 'translated' ? 'Translated Voice' : 'Original Voice'}
                  </span>

                  {panelHasGenderChoice && (
                    <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5 text-[11px] dark:bg-slate-800">
                      {(['all', 'Female', 'Male'] as GenderFilter[]).map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => {
                            if (readingMode === 'translated') setTargetGenderFilter(g);
                            else setOriginalGenderFilter(g);
                          }}
                          className={`rounded px-2 py-1 font-medium transition-colors ${
                            panelGenderFilter === g
                              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                          }`}
                        >
                          {g === 'all' ? 'All' : g}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      stopPlayback();
                      if (readingMode === 'translated') setTargetEngine('browser');
                      else setPlaybackEngine('browser');
                    }}
                    className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      panelEngine === 'browser'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                    }`}
                  >
                    Browser Voice ({panelAllBrowserVoices.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopPlayback();
                      if (readingMode === 'translated') setTargetEngine('server');
                      else setPlaybackEngine('server');
                    }}
                    className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      panelEngine === 'server'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                    }`}
                  >
                    Neural Stream ({panelAllServerVoices.length})
                  </button>
                </div>

                {panelEngine === 'browser' ? (
                  panelBrowserVoices.length > 0 ? (
                    <select
                      aria-label="Select browser voice"
                      value={panelBrowserVoiceURI}
                      onChange={(e) => {
                        if (readingMode === 'translated') setTargetBrowserVoiceURI(e.target.value);
                        else setSelectedBrowserVoiceURI(e.target.value);
                      }}
                      className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    >
                      {panelBrowserVoices.map((voice) => {
                        const gender = inferVoiceGender(voice.name);
                        return (
                          <option key={voice.voiceURI} value={voice.voiceURI}>
                            {voice.name} ({voice.lang}
                            {gender !== 'Unspecified' ? ` · ${gender}` : ''})
                          </option>
                        );
                      })}
                    </select>
                  ) : (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                      <p className="font-medium">
                        No local browser voice installed for {panelLang.name}.
                      </p>
                      <p className="mt-1">
                        {panelAllServerVoices.length > 0
                          ? 'Use the Neural Stream tab above to listen right away in natural Indian voices.'
                          : 'Your browser and OS have not installed a voice pack for this language.'}
                      </p>
                    </div>
                  )
                ) : panelServerVoices.length > 0 ? (
                  <select
                    aria-label="Select neural voice"
                    value={panelServerVoiceId}
                    onChange={(e) => {
                      if (readingMode === 'translated') setTargetServerVoiceId(e.target.value);
                      else setSelectedServerVoiceId(e.target.value);
                    }}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {panelServerVoices.map((voice) => (
                      <option key={voice.id} value={voice.id}>
                        {voice.name} · {voice.gender}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                    Free online neural speech is currently unavailable for {panelLang.name}. Switch to Browser Voice if your device has an installed voice pack, or select another supported language.
                  </div>
                )}
              </div>

              {/* Speed & Pitch Sliders */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                    <label htmlFor="speech-speed">Reading Speed</label>
                    <span className="font-mono-tabular">{speed.toFixed(1)}x</span>
                  </div>
                  <input
                    id="speech-speed"
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.1}
                    value={speed}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                  <div className="mt-0.5 flex justify-between text-[11px] text-slate-400 tabular-nums">
                    <span>0.5x</span>
                    <span>1.0x</span>
                    <span>2.0x</span>
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                    <label htmlFor="speech-pitch">Pitch</label>
                    <span className="font-mono-tabular">{pitch.toFixed(1)}</span>
                  </div>
                  <input
                    id="speech-pitch"
                    type="range"
                    min={0.5}
                    max={2.0}
                    step={0.1}
                    value={pitch}
                    onChange={(e) => setPitch(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                  <div className="mt-0.5 flex justify-between text-[11px] text-slate-400 tabular-nums">
                    <span>Low</span>
                    <span>Normal</span>
                    <span>High</span>
                  </div>
                </div>
              </div>

              {/* Reading Progress Bar */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/50">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span>
                    {playbackStatus === 'loading'
                      ? 'Preparing complete page audio...'
                      : playbackStatus === 'playing'
                        ? `Speaking ${activePlaybackMode === 'translated' ? 'Translated' : 'Original'} Page${
                            activeChunkLangName ? ` (${activeChunkLangName})` : ''
                          }`
                        : playbackStatus === 'paused'
                          ? 'Paused'
                          : `Ready (${currentPage?.label || 'All Pages'})`}
                    {audioDurationSec > 0 && (
                      <>
                        {' · '}
                        <span className="font-mono-tabular">
                          {formatDurationClock(audioElapsedSec)} / {formatDurationClock(audioDurationSec)}
                        </span>
                      </>
                    )}
                    {chunkProgress && chunkProgress.total > 1 && (
                      <>
                        {' · '}
                        <span className="tabular-nums">
                          Part {chunkProgress.current}/{chunkProgress.total}
                        </span>
                      </>
                    )}
                  </span>
                  <span className="font-mono-tabular">{progressPercent}%</span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div
                    className="h-full bg-blue-600 transition-all duration-200"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>

              {retryAttemptNote && (
                <div className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  <span>{retryAttemptNote}</span>
                </div>
              )}

              {playbackNotice && (
                <div className="flex items-start justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                  <span>{playbackNotice}</span>
                  <button
                    type="button"
                    aria-label="Dismiss playback notice"
                    onClick={() => setPlaybackNotice(null)}
                    className="text-amber-700 hover:text-amber-900 dark:text-amber-300"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {playbackError && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                    <span>{playbackError}</span>
                  </div>
                  {canRetryPlayback && (
                    <button
                      type="button"
                      onClick={handleRetryAudio}
                      disabled={isAutoCorrecting}
                      className="inline-flex items-center gap-1.5 rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-800 disabled:opacity-50 shrink-0"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Retry Audio</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Complete Page Transport & Page-by-Page Controls */}
            <div className="space-y-2.5">
              <div className="grid grid-cols-3 gap-2.5">
                {playbackStatus === 'idle' ? (
                  <button
                    type="button"
                    onClick={startActiveModePlayback}
                    disabled={
                      isAutoCorrecting ||
                      (readingMode === 'translated'
                        ? !currentTranslatedText.trim()
                        : !activeText.trim())
                    }
                    className={`col-span-2 inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap ${buttonSizeClass}`}
                  >
                    <Play className="h-4 w-4 shrink-0" />
                    <span>
                      {readingMode === 'translated'
                        ? 'Play Translated Page'
                        : 'Play Complete Page'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handlePauseOrResume}
                    disabled={playbackStatus === 'loading'}
                    className={`col-span-2 inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap ${buttonSizeClass}`}
                  >
                    {playbackStatus === 'loading' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : playbackStatus === 'paused' ? (
                      <Play className="h-4 w-4" />
                    ) : (
                      <Pause className="h-4 w-4" />
                    )}
                    <span>
                      {playbackStatus === 'loading'
                        ? 'Loading'
                        : playbackStatus === 'paused'
                          ? 'Resume'
                          : 'Pause'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={stopPlayback}
                  disabled={playbackStatus === 'idle'}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 ${buttonSizeClass}`}
                >
                  <Square className="h-4 w-4" />
                  <span>Stop</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={!canGoPrevPage}
                  onClick={() => goToPage(Math.max(0, activePageIdx - 1))}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 ${buttonSizeClass}`}
                >
                  <ChevronLeft className="h-4 w-4 shrink-0" />
                  <span>Previous Page</span>
                </button>

                <button
                  type="button"
                  disabled={!canGoNextPage}
                  onClick={() =>
                    goToPage(
                      activePageIdx === -1
                        ? 0
                        : Math.min(pages.length - 1, activePageIdx + 1)
                    )
                  }
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 ${buttonSizeClass}`}
                >
                  <span>Next Page</span>
                  <ChevronRight className="h-4 w-4 shrink-0" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Dedicated "Translate Text & Change Voice" Section Right Near the Document Reader */}
        <div className="border-t border-slate-200 p-5 space-y-5 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Languages className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Translate Text &amp; Change Voice
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => applyPresetTranslation('mr', 'hi')}
                className="rounded-md border border-slate-200 px-2.5 py-1 font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 dark:border-slate-700 dark:text-slate-300 dark:hover:border-blue-500"
              >
                Marathi → Hindi
              </button>
              <button
                type="button"
                onClick={() => applyPresetTranslation('hi', 'mr')}
                className="rounded-md border border-slate-200 px-2.5 py-1 font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 dark:border-slate-700 dark:text-slate-300 dark:hover:border-blue-500"
              >
                Hindi → Marathi
              </button>
              <button
                type="button"
                onClick={() => applyPresetTranslation('en', 'mr')}
                className="rounded-md border border-slate-200 px-2.5 py-1 font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 dark:border-slate-700 dark:text-slate-300 dark:hover:border-blue-500"
              >
                English → Marathi
              </button>
            </div>
          </div>

          {/* Structured Status & Selection Bar */}
          <div className="grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 md:grid-cols-12 dark:border-slate-800 dark:bg-slate-950/50">
            {/* Detected Source Language + Manual Override */}
            <div className="md:col-span-4 space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Detected Source Language
              </div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                {detectedSummaryLabel}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <label
                  htmlFor="manual-source-select"
                  className="text-xs text-slate-500 dark:text-slate-400 shrink-0"
                >
                  Source:
                </label>
                <select
                  id="manual-source-select"
                  value={selectedLangCode}
                  onChange={(e) => {
                    stopPlayback();
                    onSelectLangCode(e.target.value);
                    setManualSourceOverride(true);
                    setLowConfidenceConfirmed(true);
                  }}
                  className="w-full min-h-[38px] rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {INDIAN_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.nativeName} — {l.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Target Language Dropdown (only supported translation languages) */}
            <div className="md:col-span-4 space-y-1.5">
              <label
                htmlFor="translate-target-select"
                className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
              >
                Target Language
              </label>
              <div className="flex items-center gap-2">
                <select
                  id="translate-target-select"
                  value={targetLangCode}
                  onChange={(e) => {
                    stopPlayback();
                    setTargetLangCode(e.target.value);
                    setTranslationError(null);
                  }}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {translatableLanguages.map((l) => (
                    <option key={l.code} value={l.translationCode!}>
                      {l.nativeName} ({l.name})
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  aria-label="Swap source and target languages"
                  onClick={() => {
                    if (!selectedLang.translationCode || !supportedTranslationCodes.includes(selectedLang.translationCode)) {
                      return;
                    }
                    stopPlayback();
                    const prevTarget = targetLangCode;
                    onSelectLangCode(prevTarget);
                    setTargetLangCode(selectedLang.translationCode);
                    setManualSourceOverride(true);
                  }}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-lg border border-slate-300 bg-white px-2.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  <ArrowLeftRight className="h-4 w-4" />
                </button>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Reading Mode:{' '}
                <button
                  type="button"
                  onClick={() => handleSwitchReadingMode('original')}
                  className={`font-semibold ${
                    readingMode === 'original'
                      ? 'text-blue-600 underline dark:text-blue-400'
                      : 'hover:underline'
                  }`}
                >
                  Original Language
                </button>
                {' / '}
                <button
                  type="button"
                  onClick={() => handleSwitchReadingMode('translated')}
                  className={`font-semibold ${
                    readingMode === 'translated'
                      ? 'text-blue-600 underline dark:text-blue-400'
                      : 'hover:underline'
                  }`}
                >
                  Translated Language
                </button>
              </div>
            </div>

            {/* Independent Target Voice & Gender Controls */}
            <div className="md:col-span-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="target-voice-select"
                  className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
                >
                  Voice ({targetLang.name})
                </label>

                {targetHasGenderChoice && (
                  <div className="flex items-center gap-1 text-[11px]">
                    {(['all', 'Female', 'Male'] as GenderFilter[]).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setTargetGenderFilter(g)}
                        className={`rounded px-1.5 py-0.5 font-medium ${
                          targetGenderFilter === g
                            ? 'bg-blue-600 text-white'
                            : 'bg-white text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                        }`}
                      >
                        {g === 'all' ? 'All' : g}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {targetEngine === 'server' && matchingTargetServerVoices.length > 0 ? (
                <select
                  id="target-voice-select"
                  value={targetServerVoiceId}
                  onChange={(e) => setTargetServerVoiceId(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {matchingTargetServerVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} · {v.gender}
                    </option>
                  ))}
                </select>
              ) : matchingTargetBrowserVoices.length > 0 ? (
                <select
                  id="target-voice-select"
                  value={targetBrowserVoiceURI}
                  onChange={(e) => setTargetBrowserVoiceURI(e.target.value)}
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  {matchingTargetBrowserVoices.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
              ) : (
                <div
                  id="target-voice-select"
                  className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  No speech voice is available for {targetLang.name} on this device or neural server. Text translation still works; choose Hindi, Marathi, English, Bengali, Gujarati, Punjabi, Tamil, Telugu, Kannada, Malayalam, Urdu, or Nepali for voice playback.
                </div>
              )}
            </div>
          </div>

          {/* Primary Action Buttons Row */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleTranslateActivePage()}
              disabled={isTranslating || !activeText.trim()}
              className={`inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap dark:bg-blue-600 dark:hover:bg-blue-500 ${buttonSizeClass}`}
            >
              {isTranslating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Languages className="h-4 w-4" />
              )}
              <span>{isTranslating ? 'Translating...' : 'Translate Page'}</span>
            </button>

            {pages.length > 1 && (
              <button
                type="button"
                onClick={() => setShowConfirmTranslateAll((prev) => !prev)}
                disabled={isTranslating}
                className={`inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 ${buttonSizeClass}`}
              >
                <span>Translate All Pages ({pages.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={startOriginalPagePlayback}
              disabled={isAutoCorrecting || !activeText.trim()}
              className={`inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 font-semibold text-blue-800 transition-colors hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-200 dark:hover:bg-blue-900/60 ${buttonSizeClass}`}
            >
              <Play className="h-4 w-4" />
              <span>Play Original Voice</span>
            </button>

            <button
              type="button"
              onClick={startTranslatedPagePlayback}
              disabled={isAutoCorrecting || !currentTranslatedText.trim()}
              className={`inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap ${buttonSizeClass}`}
            >
              <Volume2 className="h-4 w-4" />
              <span>Play Translated Voice</span>
            </button>

            <button
              type="button"
              onClick={() =>
                void handleGenerateAudioDownload(
                  readingMode === 'translated' ? 'translated-page' : 'original-page'
                )
              }
              disabled={isExporting || isAutoCorrecting}
              className={`inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 ${buttonSizeClass}`}
            >
              <Download className="h-4 w-4" />
              <span>Download Audio</span>
            </button>

            {playbackStatus !== 'idle' && (
              <>
                <button
                  type="button"
                  onClick={handlePauseOrResume}
                  className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 ${buttonSizeClass}`}
                >
                  {playbackStatus === 'paused' ? (
                    <Play className="h-4 w-4" />
                  ) : (
                    <Pause className="h-4 w-4" />
                  )}
                  <span>{playbackStatus === 'paused' ? 'Resume' : 'Pause'}</span>
                </button>
                <button
                  type="button"
                  onClick={stopPlayback}
                  className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 ${buttonSizeClass}`}
                >
                  <Square className="h-4 w-4" />
                  <span>Stop</span>
                </button>
              </>
            )}
          </div>

          {/* Inline Confirmation for Translate All Pages */}
          {showConfirmTranslateAll && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-950 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-100">
              <span>
                Translate all {pages.length} pages from {selectedLang.name} into {targetLang.name}? Original document pages will remain untouched. (Subject to MyMemory free API quota of ~5,000 characters/day.)
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleConfirmTranslateAllPages()}
                  className="rounded-md bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-700"
                >
                  Confirm Translate All
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfirmTranslateAll(false)}
                  className="rounded-md border border-blue-300 px-3 py-1.5 font-medium text-blue-900 hover:bg-blue-100 dark:border-blue-800 dark:text-blue-100"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {isTranslating && translateProgressNote && (
            <div className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs font-medium text-blue-800 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              <span>{translateProgressNote}</span>
            </div>
          )}

          {translationError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
            >
              {translationError}
            </div>
          )}

          {/* Side-by-Side Separate Original Text vs Editable Translated Text */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/40">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-400">
                <span>
                  Original Text ({selectedLang.name} · {currentPage ? currentPage.label : 'All Pages'})
                </span>
                <span className="tabular-nums">{activeText.trim().length.toLocaleString()} chars</span>
              </div>
              <div
                dir={selectedLang.rtl ? 'rtl' : 'ltr'}
                className="max-h-56 min-h-[140px] overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-200"
              >
                {activeText.trim() || 'No source text loaded.'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-blue-700 dark:text-blue-400">
                <span>
                  Translated Text ({targetLang.name} · Editable before playback)
                </span>
                <span className="tabular-nums">
                  {currentTranslatedText.trim().length.toLocaleString()} chars
                </span>
              </div>
              <textarea
                aria-label={`Editable translated text in ${targetLang.name}`}
                rows={6}
                dir={targetLang.rtl ? 'rtl' : 'ltr'}
                value={currentTranslatedText}
                onChange={(e) => {
                  const updated = e.target.value;
                  setTranslatedPages((prev) => ({
                    ...prev,
                    [activePageIdx]: updated,
                  }));
                }}
                placeholder={`Click "Translate Page" to translate this page into ${targetLang.name}, or type/edit translated text here...`}
                className="w-full rounded-md border border-slate-200 bg-slate-50/50 p-2.5 text-sm leading-relaxed text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            {translationProviderNote
              ? `Source: ${translationProviderNote}. Original document text is preserved separately.`
              : 'Free translation is powered by MyMemory Public API (no API key required, ~5,000 characters/day anonymous limit; up to 5,000 characters per request). Original document text always remains unchanged.'}
          </p>
        </div>

        {/* Lower Section: Complete Audio Download (Original Page, Translated Page & Full Document) */}
        <div className="border-t border-slate-200 bg-slate-50/40 p-5 space-y-4 dark:border-slate-800 dark:bg-slate-900/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileAudio className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Download Audio (Original or Translated · MP3 / WAV)
              </h3>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Up to 25,000 characters per download via free neural audio synthesizer
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <label
                htmlFor="export-filename"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Custom Filename
              </label>
              <input
                id="export-filename"
                type="text"
                value={exportFilename}
                onChange={(e) => setExportFilename(e.target.value)}
                placeholder="my-narration"
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="export-scope"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Audio Content &amp; Language
              </label>
              <select
                id="export-scope"
                value={exportScope}
                onChange={(e) => setExportScope(e.target.value as ExportScope)}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="original-page">
                  Original-Language Page Audio ({currentPage?.label || 'All Pages'} · {selectedLang.name})
                </option>
                {pages.length > 1 && (
                  <option value="original-document">
                    Complete Original Document Audio ({pages.length} Pages · {selectedLang.name})
                  </option>
                )}
                <option value="translated-page">
                  Translated-Language Page Audio ({currentPage?.label || 'All Pages'} · {targetLang.name})
                </option>
                {pages.length > 1 && (
                  <option value="translated-document">
                    Complete Translated Document Audio ({pages.length} Pages · {targetLang.name})
                  </option>
                )}
              </select>
            </div>

            <div>
              <label
                htmlFor="export-format"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Audio Format
              </label>
              <select
                id="export-format"
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as 'mp3' | 'wav')}
                className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="mp3">MP3 Audio (.mp3)</option>
                {supportedExportFormats.includes('wav') && (
                  <option value="wav">WAV PCM (.wav)</option>
                )}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleGenerateAudioDownload()}
              disabled={isExporting || isAutoCorrecting}
              className={`inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap ${buttonSizeClass}`}
            >
              {isExporting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              <span>
                {isExporting
                  ? `Encoding ${exportFormat.toUpperCase()}...`
                  : `Download Audio (${exportFormat.toUpperCase()})`}
              </span>
            </button>
          </div>

          {exportError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
            >
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
                <span>{exportError}</span>
              </div>
              <button
                type="button"
                onClick={() => void handleGenerateAudioDownload()}
                disabled={isExporting || isAutoCorrecting}
                className="inline-flex items-center gap-1.5 rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-800 disabled:opacity-50 shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry Audio</span>
              </button>
            </div>
          )}

          {/* Saved Audio Player & Share */}
          {savedAudioUrl && (
            <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3 dark:border-slate-800 dark:bg-slate-950/50">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                <span className="flex items-center gap-1.5">
                  <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  Saved Audio Ready: {savedAudioFilename}
                </span>
                <div className="flex items-center gap-3">
                  <a
                    href={savedAudioUrl}
                    download={savedAudioFilename}
                    className="font-semibold text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Download Again
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleShareSavedAudio()}
                    className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:underline dark:text-slate-200"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    <span>Share Audio</span>
                  </button>
                </div>
              </div>
              <audio controls src={savedAudioUrl} className="w-full h-10" />
              {shareFeedback && (
                <p className="text-xs text-slate-600 dark:text-slate-400">{shareFeedback}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
