import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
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
  RotateCcw,
  Search,
  Share2,
  Square,
  Sun,
  Type,
  Upload,
  Volume2,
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
  darkMode: boolean;
  onToggleDarkMode: () => void;
  easyReading: boolean;
  onToggleEasyReading: () => void;
  triggerLoadSampleSignal?: { code: string; ts: number } | null;
}

interface SavedSession {
  text: string;
  langCode: string;
  paragraphIndex: number;
  pageIndex: number;
  updatedAt: string;
}

const SESSION_STORAGE_KEY = 'tts_india_last_session_v1';

export const SpeechStudio: React.FC<SpeechStudioProps> = ({
  selectedLangCode,
  onSelectLangCode,
  browserVoices,
  serverVoices,
  supportedExportFormats,
  darkMode,
  onToggleDarkMode,
  easyReading,
  onToggleEasyReading,
  triggerLoadSampleSignal,
}) => {
  const selectedLang: LanguageConfig = useMemo(
    () => getLanguageByCode(selectedLangCode),
    [selectedLangCode]
  );

  // Document & Editor state
  const [pages, setPages] = useState<ExtractedPage[]>([
    {
      pageNumber: 1,
      label: 'Document',
      text: INDIAN_LANGUAGES[0].sampleText,
      method: 'manual',
    },
  ]);
  const [activePageIdx, setActivePageIdx] = useState<number>(0); // -1 means All Pages
  const [sourceFileName, setSourceFileName] = useState<string>('Sample Hindi Document');
  const [editorMode, setEditorMode] = useState<'reader' | 'edit'>('reader');
  const [forcePdfOcr, setForcePdfOcr] = useState<boolean>(false);
  const [ocrLanguageChoice, setOcrLanguageChoice] = useState<string>('auto');
  const [extractionProgress, setExtractionProgress] = useState<ExtractionProgress | null>(null);
  const [extractionError, setExtractionError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  // Language detection
  const [detection, setDetection] = useState<DetectionResult | null>(null);

  // Speech & Voice state
  const matchingBrowserVoices = useMemo(
    () => matchBrowserVoices(browserVoices, selectedLang),
    [browserVoices, selectedLang]
  );
  const matchingServerVoices = useMemo(
    () => serverVoices.filter((v) => v.langCode === selectedLang.code),
    [serverVoices, selectedLang.code]
  );

  const [playbackEngine, setPlaybackEngine] = useState<'browser' | 'server'>('browser');
  const [selectedBrowserVoiceURI, setSelectedBrowserVoiceURI] = useState<string>('');
  const [selectedServerVoiceId, setSelectedServerVoiceId] = useState<string>('');
  const [speed, setSpeed] = useState<number>(1.0);
  const [pitch, setPitch] = useState<number>(1.0);

  // Playback runtime state
  const [playbackStatus, setPlaybackStatus] = useState<'idle' | 'playing' | 'paused' | 'loading'>('idle');
  const [activeParagraphIdx, setActiveParagraphIdx] = useState<number>(0);
  const [spokenCharRange, setSpokenCharRange] = useState<{ start: number; length: number } | null>(null);
  const [selectedParagraphIndices, setSelectedParagraphIndices] = useState<Set<number>>(new Set());
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [savedSession, setSavedSession] = useState<SavedSession | null>(null);

  // Translation state
  const [translateSourceCode, setTranslateSourceCode] = useState<string>('en');
  const [translateTargetCode, setTranslateTargetCode] = useState<string>('mr');
  const [translatedText, setTranslatedText] = useState<string>('');
  const [translationProviderNote, setTranslationProviderNote] = useState<string>('');
  const [isTranslating, setIsTranslating] = useState<boolean>(false);
  const [translationError, setTranslationError] = useState<string | null>(null);

  // Audio Download & Saved Audio state
  const [exportFilename, setExportFilename] = useState<string>('indian-tts-narration');
  const [exportFormat, setExportFormat] = useState<'mp3' | 'wav'>('mp3');
  const [exportScope, setExportScope] = useState<'full' | 'selected' | 'translated'>('full');
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [savedAudioUrl, setSavedAudioUrl] = useState<string | null>(null);
  const [savedAudioFilename, setSavedAudioFilename] = useState<string>('');
  const [savedAudioBlob, setSavedAudioBlob] = useState<Blob | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  // Searchable Language Dropdown state
  const [langDropdownOpen, setLangDropdownOpen] = useState<boolean>(false);
  const [langSearchQuery, setLangSearchQuery] = useState<string>('');

  // File input refs
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const wordInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const languageDropdownRef = useRef<HTMLDivElement | null>(null);
  const languageSearchInputRef = useRef<HTMLInputElement | null>(null);

  // Audio element & abort refs for cancellation
  const streamAudioRef = useRef<HTMLAudioElement | null>(null);
  const playbackSessionIdRef = useRef<number>(0);
  const isPausedRef = useRef<boolean>(false);

  // Active text computed from current page or all pages
  const activeText = useMemo(() => {
    if (activePageIdx === -1) {
      return pages.map((p) => p.text).join('\n\n');
    }
    return pages[activePageIdx]?.text ?? '';
  }, [pages, activePageIdx]);

  const paragraphs = useMemo(() => {
    return activeText
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
  }, [activeText]);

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

  // Respond when user clicks a language card in Supported Languages section
  useEffect(() => {
    if (!triggerLoadSampleSignal) return;
    const lang = getLanguageByCode(triggerLoadSampleSignal.code);
    stopPlayback();
    setPages([
      {
        pageNumber: 1,
        label: 'Sample',
        text: lang.sampleText,
        method: 'manual',
      },
    ]);
    setActivePageIdx(0);
    setSourceFileName(`${lang.name} Sample`);
    setActiveParagraphIdx(0);
    setSelectedParagraphIndices(new Set());
  }, [triggerLoadSampleSignal]);

  // Auto-select appropriate voice & engine when language or voices update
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

    // Automatically switch to available playback engine when browser has no voice for this Indian language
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

  // Auto-detect language whenever activeText changes significantly
  useEffect(() => {
    if (activeText.trim().length < 12) {
      setDetection(null);
      return;
    }
    const result = detectIndianLanguage(activeText);
    setDetection(result);
    if (result.language.translationCode) {
      setTranslateSourceCode(result.language.translationCode);
    }
  }, [activeText]);

  // Persist reading position locally (privacy-safe: browser-only)
  const persistSessionProgress = useCallback(
    (paraIdx: number) => {
      if (!activeText.trim()) return;
      const session: SavedSession = {
        text: activeText.slice(0, 15000),
        langCode: selectedLangCode,
        paragraphIndex: paraIdx,
        pageIndex: activePageIdx,
        updatedAt: new Date().toISOString(),
      };
      try {
        localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
        setSavedSession(session);
      } catch {
        // Ignore quota errors
      }
    },
    [activeText, selectedLangCode, activePageIdx]
  );

  // Stop playback helper
  const stopPlayback = useCallback(() => {
    playbackSessionIdRef.current += 1;
    isPausedRef.current = false;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (streamAudioRef.current) {
      streamAudioRef.current.pause();
      streamAudioRef.current.src = '';
      streamAudioRef.current = null;
    }
    setPlaybackStatus('idle');
    setSpokenCharRange(null);
  }, []);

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

  // Unified File Ingestion Handler
  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    stopPlayback();
    setExtractionError(null);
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
        // One or multiple images (JPG, JPEG, PNG)
        result = await extractImagesWithOcr(files, ocrLangs, setExtractionProgress);
      }

      setPages(result.pages);
      setActivePageIdx(result.pages.length > 1 ? 0 : 0);
      setSourceFileName(result.fileName);
      setActiveParagraphIdx(0);
      setSelectedParagraphIndices(new Set());
      setEditorMode('reader');

      // Auto-switch selected language when detection is confident
      const detected = detectIndianLanguage(result.fullText);
      if (detected.confidence === 'High') {
        onSelectLangCode(detected.language.code);
      }
    } catch (err) {
      setExtractionError(err instanceof Error ? err.message : 'Failed to read the uploaded file.');
    } finally {
      setExtractionProgress(null);
    }
  };

  // Update text for current page in editor
  const handleEditCurrentText = (newText: string) => {
    if (activePageIdx === -1) {
      setPages([{ pageNumber: 1, label: 'Document', text: newText, method: 'manual' }]);
      setActivePageIdx(0);
    } else {
      setPages((prev) =>
        prev.map((p, idx) => (idx === activePageIdx ? { ...p, text: newText } : p))
      );
    }
  };

  // Play paragraph using Browser Web Speech API
  const playParagraphWithBrowser = useCallback(
    (paraList: string[], index: number, sessionId: number) => {
      if (playbackSessionIdRef.current !== sessionId) return;
      if (index >= paraList.length) {
        setPlaybackStatus('idle');
        setSpokenCharRange(null);
        setActiveParagraphIdx(0);
        return;
      }

      if (!('speechSynthesis' in window)) {
        setPlaybackError('Your browser does not support the Web Speech API.');
        setPlaybackStatus('idle');
        return;
      }

      const paragraphText = paraList[index];
      setActiveParagraphIdx(index);
      setSpokenCharRange(null);
      persistSessionProgress(index);

      const utterance = new SpeechSynthesisUtterance(paragraphText);
      const chosenVoice = matchingBrowserVoices.find(
        (v) => v.voiceURI === selectedBrowserVoiceURI
      );
      if (chosenVoice) {
        utterance.voice = chosenVoice;
        utterance.lang = chosenVoice.lang;
      } else {
        utterance.lang = selectedLang.bcp47;
      }
      utterance.rate = speed;
      utterance.pitch = pitch;

      utterance.onboundary = (event) => {
        if (playbackSessionIdRef.current !== sessionId) return;
        if (typeof event.charIndex === 'number') {
          const rest = paragraphText.slice(event.charIndex);
          const match = rest.match(/^\S+/);
          const len = event.charLength || (match ? match[0].length : 1);
          setSpokenCharRange({ start: event.charIndex, length: len });
        }
      };

      utterance.onend = () => {
        if (playbackSessionIdRef.current !== sessionId) return;
        setSpokenCharRange(null);
        playParagraphWithBrowser(paraList, index + 1, sessionId);
      };

      utterance.onerror = (event) => {
        if (playbackSessionIdRef.current !== sessionId) return;
        if (event.error === 'interrupted' || event.error === 'canceled') return;
        setPlaybackError(
          `Browser speech playback error (${event.error}). If this device lacks a voice for ${selectedLang.name}, switch to Free Neural Audio.`
        );
        setPlaybackStatus('idle');
      };

      setPlaybackStatus('playing');
      window.speechSynthesis.speak(utterance);
    },
    [
      matchingBrowserVoices,
      selectedBrowserVoiceURI,
      selectedLang.bcp47,
      selectedLang.name,
      speed,
      pitch,
      persistSessionProgress,
    ]
  );

  // Play paragraph using Free Server Neural TTS stream
  const playParagraphWithServer = useCallback(
    async (paraList: string[], index: number, sessionId: number) => {
      if (playbackSessionIdRef.current !== sessionId) return;
      if (index >= paraList.length) {
        setPlaybackStatus('idle');
        setSpokenCharRange(null);
        setActiveParagraphIdx(0);
        return;
      }

      const paragraphText = paraList[index];
      setActiveParagraphIdx(index);
      setSpokenCharRange(null);
      setPlaybackStatus('loading');
      persistSessionProgress(index);

      try {
        const res = await fetch('/api/tts/synthesize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: paragraphText,
            langCode: selectedLang.code,
            voiceId: selectedServerVoiceId || undefined,
            rate: speed,
            pitch,
            format: 'mp3',
          }),
        });

        if (playbackSessionIdRef.current !== sessionId) return;

        if (!res.ok) {
          const errJson = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errJson.error || `Audio request failed (HTTP ${res.status})`);
        }

        const blob = await res.blob();
        if (playbackSessionIdRef.current !== sessionId) return;

        const objectUrl = URL.createObjectURL(blob);
        const audio = new Audio(objectUrl);
        streamAudioRef.current = audio;

        audio.onended = () => {
          URL.revokeObjectURL(objectUrl);
          if (playbackSessionIdRef.current !== sessionId) return;
          playParagraphWithServer(paraList, index + 1, sessionId);
        };

        audio.onerror = () => {
          URL.revokeObjectURL(objectUrl);
          if (playbackSessionIdRef.current !== sessionId) return;
          setPlaybackError('Audio stream playback failed in browser.');
          setPlaybackStatus('idle');
        };

        if (!isPausedRef.current) {
          setPlaybackStatus('playing');
          await audio.play();
        }
      } catch (err) {
        if (playbackSessionIdRef.current !== sessionId) return;
        setPlaybackError(err instanceof Error ? err.message : 'Unable to stream speech audio.');
        setPlaybackStatus('idle');
      }
    },
    [selectedLang.code, selectedServerVoiceId, speed, pitch, persistSessionProgress]
  );

  // Main Start Playback handler
  const startPlaybackFrom = useCallback(
    (startIndex: number, customTextList?: string[]) => {
      const targetList = customTextList || paragraphs;
      if (targetList.length === 0) {
        setPlaybackError('Please upload a document or enter some text first.');
        return;
      }

      stopPlayback();
      setPlaybackError(null);

      const safeIdx = Math.max(0, Math.min(startIndex, targetList.length - 1));
      const newSessionId = playbackSessionIdRef.current + 1;
      playbackSessionIdRef.current = newSessionId;

      if (playbackEngine === 'browser') {
        if (matchingBrowserVoices.length === 0) {
          if (matchingServerVoices.length > 0) {
            setPlaybackEngine('server');
            playParagraphWithServer(targetList, safeIdx, newSessionId);
            return;
          }
          setPlaybackError(
            `No browser speech voice is installed on this device for ${selectedLang.name}. Please select a device voice or try another supported language.`
          );
          return;
        }
        playParagraphWithBrowser(targetList, safeIdx, newSessionId);
      } else {
        if (matchingServerVoices.length === 0) {
          setPlaybackError(
            `Free online neural speech is not available for ${selectedLang.name}.`
          );
          return;
        }
        playParagraphWithServer(targetList, safeIdx, newSessionId);
      }
    },
    [
      paragraphs,
      stopPlayback,
      playbackEngine,
      matchingBrowserVoices.length,
      matchingServerVoices.length,
      selectedLang.name,
      playParagraphWithBrowser,
      playParagraphWithServer,
    ]
  );

  const handlePauseOrResume = () => {
    if (playbackStatus === 'playing') {
      isPausedRef.current = true;
      if (playbackEngine === 'browser') {
        window.speechSynthesis.pause();
      } else if (streamAudioRef.current) {
        streamAudioRef.current.pause();
      }
      setPlaybackStatus('paused');
    } else if (playbackStatus === 'paused') {
      isPausedRef.current = false;
      if (playbackEngine === 'browser') {
        window.speechSynthesis.resume();
      } else if (streamAudioRef.current) {
        void streamAudioRef.current.play();
      }
      setPlaybackStatus('playing');
    }
  };

  // Translation handler
  const handleTranslate = async () => {
    const textToTranslate = activeText.trim();
    if (!textToTranslate) {
      setTranslationError('Please add or upload text before translating.');
      return;
    }

    setIsTranslating(true);
    setTranslationError(null);

    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: textToTranslate,
          sourceLang: translateSourceCode,
          targetLang: translateTargetCode,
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
      setTranslatedText(data.translatedText);
      setTranslationProviderNote(data.provider || '');
    } catch (err) {
      setTranslationError(err instanceof Error ? err.message : 'Translation request failed.');
    } finally {
      setIsTranslating(false);
    }
  };

  const applyPresetTranslation = (from: string, to: string) => {
    setTranslateSourceCode(from);
    setTranslateTargetCode(to);
  };

  // Listen to translated text directly
  const handleListenTranslation = () => {
    if (!translatedText.trim()) return;
    onSelectLangCode(translateTargetCode);
    const translatedParas = translatedText
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);

    stopPlayback();
    setPlaybackError(null);
    const targetLangCfg = getLanguageByCode(translateTargetCode);
    const targetServerVoices = serverVoices.filter((v) => v.langCode === targetLangCfg.code);
    const targetBrowserVoices = matchBrowserVoices(browserVoices, targetLangCfg);

    const newSessionId = playbackSessionIdRef.current + 1;
    playbackSessionIdRef.current = newSessionId;

    if (targetServerVoices.length > 0) {
      setPlaybackEngine('server');
      // Play first paragraph via server directly with targetLangCfg
      const playTranslated = async () => {
        setPlaybackStatus('loading');
        try {
          const res = await fetch('/api/tts/synthesize', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: translatedParas.join('\n'),
              langCode: targetLangCfg.code,
              voiceId: targetServerVoices[0].id,
              rate: speed,
              pitch,
              format: 'mp3',
            }),
          });
          if (!res.ok) throw new Error('Could not synthesize translated speech.');
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          streamAudioRef.current = audio;
          audio.onended = () => {
            URL.revokeObjectURL(url);
            setPlaybackStatus('idle');
          };
          setPlaybackStatus('playing');
          await audio.play();
        } catch (err) {
          setPlaybackError(err instanceof Error ? err.message : 'Speech playback failed.');
          setPlaybackStatus('idle');
        }
      };
      void playTranslated();
    } else if (targetBrowserVoices.length > 0) {
      setPlaybackEngine('browser');
      const utterance = new SpeechSynthesisUtterance(translatedText);
      utterance.voice = targetBrowserVoices[0];
      utterance.lang = targetBrowserVoices[0].lang;
      utterance.rate = speed;
      utterance.pitch = pitch;
      utterance.onend = () => setPlaybackStatus('idle');
      setPlaybackStatus('playing');
      window.speechSynthesis.speak(utterance);
    } else {
      setPlaybackError(`No speech voice is available for ${targetLangCfg.name}.`);
    }
  };

  // Real Audio Generation & Download (MP3 / WAV)
  const handleGenerateAudioDownload = async () => {
    setExportError(null);
    setShareFeedback(null);

    let textToExport = '';
    let exportLangCode = selectedLang.code;
    let exportVoiceId = selectedServerVoiceId;

    if (exportScope === 'translated') {
      textToExport = translatedText.trim();
      exportLangCode = translateTargetCode;
      const matchVoice = serverVoices.find((v) => v.langCode === translateTargetCode);
      exportVoiceId = matchVoice?.id || '';
    } else if (exportScope === 'selected') {
      const selectedList = Array.from(selectedParagraphIndices)
        .sort((a, b) => a - b)
        .map((i) => paragraphs[i])
        .filter(Boolean);
      textToExport = selectedList.join('\n\n').trim();
    } else {
      textToExport = activeText.trim();
    }

    if (!textToExport) {
      setExportError(
        exportScope === 'selected'
          ? 'Please check one or more paragraphs in the Reader view first.'
          : exportScope === 'translated'
            ? 'Please translate some text first before exporting translated audio.'
            : 'Please enter or upload text to generate downloadable audio.'
      );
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
      const res = await fetch('/api/tts/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: textToExport,
          langCode: exportLangCode,
          voiceId: exportVoiceId || availableVoices[0].id,
          rate: speed,
          pitch,
          format: exportFormat,
          filename: exportFilename,
        }),
      });

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `Audio export failed (HTTP ${res.status})`);
      }

      const blob = await res.blob();
      if (savedAudioUrl) URL.revokeObjectURL(savedAudioUrl);
      const url = URL.createObjectURL(blob);
      const cleanName = (exportFilename.trim() || 'narration').replace(/[^a-zA-Z0-9_-]+/g, '-');
      const finalFileName = `${cleanName}.${exportFormat}`;

      setSavedAudioUrl(url);
      setSavedAudioBlob(blob);
      setSavedAudioFilename(finalFileName);

      // Trigger immediate download
      const a = document.createElement('a');
      a.href = url;
      a.download = finalFileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err) {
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
          text: `Audio narration created on TEXT TO SPEECH (${selectedLang.name})`,
          files: [file],
        });
        setShareFeedback('Audio shared successfully.');
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }

    // Fallback when file sharing isn't available on desktop browsers
    setShareFeedback(
      'Direct file sharing is not supported by this desktop browser. Your audio file has been saved locally and can be attached directly in email or messaging apps.'
    );
  };

  const toggleParagraphSelection = (idx: number) => {
    setSelectedParagraphIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const progressPercent =
    paragraphs.length > 0
      ? playbackStatus === 'idle' && activeParagraphIdx === 0
        ? 0
        : Math.round(((activeParagraphIdx + 1) / paragraphs.length) * 100)
      : 0;

  const readerTextClass = easyReading ? 'text-lg md:text-xl leading-relaxed' : 'text-base leading-relaxed';
  const buttonSizeClass = easyReading ? 'min-h-[48px] text-base' : 'min-h-[44px] text-sm';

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
              Document & Speech Studio
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span>{sourceFileName}</span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="tabular-nums">{activeText.length.toLocaleString()} chars</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {savedSession && (
              <button
                type="button"
                onClick={() => {
                  stopPlayback();
                  setPages([
                    {
                      pageNumber: 1,
                      label: 'Resumed Session',
                      text: savedSession.text,
                      method: 'manual',
                    },
                  ]);
                  setActivePageIdx(0);
                  onSelectLangCode(savedSession.langCode);
                  setActiveParagraphIdx(savedSession.paragraphIndex);
                  setSourceFileName('Resumed Local Session');
                }}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-100 whitespace-nowrap shrink-0 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Continue Last Position (Para {savedSession.paragraphIndex + 1})</span>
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

        {/* 6 Main Requested Buttons + Camera Upload */}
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
              onClick={() => startPlaybackFrom(activeParagraphIdx)}
              className={`col-span-2 sm:col-span-3 lg:col-span-1 inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap dark:bg-blue-600 dark:hover:bg-blue-500 ${buttonSizeClass}`}
            >
              <Volume2 className="h-4 w-4 shrink-0" />
              <span>Convert to Speech</span>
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
          {/* Left 7 Columns: Page-by-Page Document Viewer / Editable Text */}
          <div className="p-5 lg:col-span-7">
            {/* Page Navigation + View Mode Tabs */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {pages.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        stopPlayback();
                        setActivePageIdx(-1);
                        setActiveParagraphIdx(0);
                      }}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        activePageIdx === -1
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      All Pages ({pages.length})
                    </button>
                    {pages.map((p, idx) => (
                      <button
                        key={p.pageNumber}
                        type="button"
                        onClick={() => {
                          stopPlayback();
                          setActivePageIdx(idx);
                          setActiveParagraphIdx(0);
                        }}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors tabular-nums whitespace-nowrap ${
                          activePageIdx === idx
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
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
                  <span>Reader & Highlight</span>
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

            {/* Auto-Detected Language Prompt */}
            {detection && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-200">
                <div>
                  <span>Detected Script: </span>
                  <strong className="font-semibold">{detection.scriptDetected}</strong>
                  <span aria-hidden="true"> · </span>
                  <span>
                    Likely Language: <strong>{detection.language.name}</strong> ({detection.language.nativeName})
                  </span>
                  <span aria-hidden="true"> · </span>
                  <span>{detection.confidence} confidence</span>
                </div>
                {detection.language.code !== selectedLang.code && (
                  <button
                    type="button"
                    onClick={() => onSelectLangCode(detection.language.code)}
                    className="font-semibold text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap"
                  >
                    Switch voice to {detection.language.name}
                  </button>
                )}
              </div>
            )}

            {/* Reader View (Paragraph-by-Paragraph Highlighting + Selection) */}
            {editorMode === 'reader' ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>
                    Click any paragraph to play from there. Checkboxes mark paragraphs for audio download.
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedParagraphIndices(new Set(paragraphs.map((_, idx) => idx)))
                      }
                      className="text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedParagraphIndices(new Set())}
                      className="text-slate-600 hover:underline dark:text-slate-300"
                    >
                      Clear selection
                    </button>
                  </div>
                </div>

                {paragraphs.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
                    <p>No text loaded yet. Upload a PDF, Word, or Image file, or switch to Edit Text to paste content.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setPages([
                          {
                            pageNumber: 1,
                            label: 'Sample',
                            text: selectedLang.sampleText,
                            method: 'manual',
                          },
                        ]);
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
                    className="max-h-[440px] space-y-2.5 overflow-y-auto pr-1"
                  >
                    {paragraphs.map((para, idx) => {
                      const isActive =
                        playbackStatus !== 'idle' && activeParagraphIdx === idx;
                      const isChecked = selectedParagraphIndices.has(idx);

                      return (
                        <div
                          key={`${idx}-${para.slice(0, 16)}`}
                          className={`group flex items-start gap-3 rounded-lg border p-3.5 transition-colors ${
                            isActive
                              ? 'border-blue-500 bg-blue-50/90 dark:border-blue-500 dark:bg-blue-950/50'
                              : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/40 dark:hover:border-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleParagraphSelection(idx)}
                            aria-label={`Select paragraph ${idx + 1} for export`}
                            className="mt-1.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 shrink-0"
                          />
                          <button
                            type="button"
                            onClick={() => startPlaybackFrom(idx)}
                            className={`flex-1 text-left text-slate-800 dark:text-slate-100 ${readerTextClass}`}
                          >
                            {isActive && spokenCharRange ? (
                              <>
                                <span>{para.slice(0, spokenCharRange.start)}</span>
                                <mark className="rounded bg-blue-600 px-1 text-white">
                                  {para.slice(
                                    spokenCharRange.start,
                                    spokenCharRange.start + spokenCharRange.length
                                  )}
                                </mark>
                                <span>
                                  {para.slice(spokenCharRange.start + spokenCharRange.length)}
                                </span>
                              </>
                            ) : (
                              para
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => startPlaybackFrom(idx)}
                            aria-label={`Play paragraph ${idx + 1}`}
                            className="mt-0.5 rounded-md p-1.5 text-slate-400 transition-colors hover:bg-blue-100 hover:text-blue-700 dark:hover:bg-blue-900 dark:hover:text-blue-300 shrink-0"
                          >
                            <Play className="h-4 w-4" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              /* Edit / Correct Text View */
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Correct any OCR errors or paste new text below:
                  </span>
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => handleEditCurrentText(selectedLang.sampleText)}
                      className="font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      Insert {selectedLang.name} Sample
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        stopPlayback();
                        handleEditCurrentText('');
                      }}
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

          {/* Right 5 Columns: Language, Voice, Playback & Speed Controls */}
          <div className="flex flex-col justify-between p-5 lg:col-span-5 space-y-6">
            <div className="space-y-5">
              {/* Searchable Language Selector */}
              <div ref={languageDropdownRef} className="relative">
                <label
                  htmlFor="studio-language-trigger"
                  className="mb-1.5 block text-sm font-semibold text-slate-900 dark:text-white"
                >
                  Reading Language (22 Scheduled Indian + English)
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
                    {/* Real-Time Search Input Bar */}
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

                    {/* Filtered Language Options */}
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

              {/* Engine & Voice Selection */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    Speech Engine & Voice
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      stopPlayback();
                      setPlaybackEngine('browser');
                    }}
                    className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      playbackEngine === 'browser'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                    }`}
                  >
                    Browser Voice ({matchingBrowserVoices.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopPlayback();
                      setPlaybackEngine('server');
                    }}
                    className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      playbackEngine === 'server'
                        ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                    }`}
                  >
                    Neural Stream ({matchingServerVoices.length})
                  </button>
                </div>

                {playbackEngine === 'browser' ? (
                  matchingBrowserVoices.length > 0 ? (
                    <select
                      aria-label="Select browser voice"
                      value={selectedBrowserVoiceURI}
                      onChange={(e) => setSelectedBrowserVoiceURI(e.target.value)}
                      className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    >
                      {matchingBrowserVoices.map((voice) => {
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
                        No local browser voice installed for {selectedLang.name}.
                      </p>
                      <p className="mt-1">
                        {matchingServerVoices.length > 0
                          ? 'Use the Neural Stream tab above to listen right away in high-quality Indian voices.'
                          : 'Your browser and operating system have not installed a voice pack for this language.'}
                      </p>
                    </div>
                  )
                ) : matchingServerVoices.length > 0 ? (
                  <select
                    aria-label="Select neural voice"
                    value={selectedServerVoiceId}
                    onChange={(e) => setSelectedServerVoiceId(e.target.value)}
                    className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {matchingServerVoices.map((voice) => (
                      <option key={voice.id} value={voice.id}>
                        {voice.name} · {voice.gender}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                    Free online neural speech is currently unavailable for {selectedLang.name}. Switch to Browser Voice if your device has an installed voice pack.
                  </div>
                )}
              </div>

              {/* Speed & Pitch Sliders */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                    <label htmlFor="speech-speed">Speed</label>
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
                <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span>
                    {playbackStatus === 'loading'
                      ? 'Preparing audio...'
                      : playbackStatus === 'playing'
                        ? 'Speaking'
                        : playbackStatus === 'paused'
                          ? 'Paused'
                          : 'Ready'}
                    {paragraphs.length > 0 && (
                      <>
                        {' · '}
                        <span className="tabular-nums">
                          Paragraph {Math.min(activeParagraphIdx + 1, paragraphs.length)} of{' '}
                          {paragraphs.length}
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

              {playbackError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{playbackError}</span>
                </div>
              )}
            </div>

            {/* Transport Action Buttons */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {playbackStatus === 'idle' ? (
                <button
                  type="button"
                  onClick={() => startPlaybackFrom(activeParagraphIdx)}
                  className={`col-span-2 inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap ${buttonSizeClass}`}
                >
                  <Play className="h-4 w-4" />
                  <span>Play</span>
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

              <div className="flex gap-1.5">
                <button
                  type="button"
                  aria-label="Previous paragraph"
                  disabled={activeParagraphIdx <= 0}
                  onClick={() => startPlaybackFrom(Math.max(0, activeParagraphIdx - 1))}
                  className={`flex-1 inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 ${buttonSizeClass}`}
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Next paragraph"
                  disabled={activeParagraphIdx >= paragraphs.length - 1}
                  onClick={() =>
                    startPlaybackFrom(Math.min(paragraphs.length - 1, activeParagraphIdx + 1))
                  }
                  className={`flex-1 inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 ${buttonSizeClass}`}
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Lower Studio Section: Translation & Genuine Audio Download */}
        <div className="grid grid-cols-1 divide-y divide-slate-200 border-t border-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800">
          {/* Translation Workspace (6 cols) */}
          <div className="p-5 lg:col-span-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Languages className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Translate Between Indian Languages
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

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
              <select
                aria-label="Translate from language"
                value={translateSourceCode}
                onChange={(e) => setTranslateSourceCode(e.target.value)}
                className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {INDIAN_LANGUAGES.filter((l) => l.translationCode).map((l) => (
                  <option key={l.code} value={l.translationCode!}>
                    From: {l.nativeName} ({l.name})
                  </option>
                ))}
              </select>

              <button
                type="button"
                aria-label="Swap translation languages"
                onClick={() => {
                  setTranslateSourceCode(translateTargetCode);
                  setTranslateTargetCode(translateSourceCode);
                }}
                className="inline-flex min-h-[42px] items-center justify-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
              >
                <ArrowLeftRight className="h-4 w-4" />
              </button>

              <select
                aria-label="Translate to language"
                value={translateTargetCode}
                onChange={(e) => setTranslateTargetCode(e.target.value)}
                className="min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                {INDIAN_LANGUAGES.filter((l) => l.translationCode).map((l) => (
                  <option key={l.code} value={l.translationCode!}>
                    To: {l.nativeName} ({l.name})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => void handleTranslate()}
                disabled={isTranslating}
                className={`inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap dark:bg-blue-600 dark:hover:bg-blue-500 ${buttonSizeClass}`}
              >
                {isTranslating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Languages className="h-4 w-4" />
                )}
                <span>{isTranslating ? 'Translating...' : 'Translate Document Text'}</span>
              </button>

              {translatedText && (
                <button
                  type="button"
                  onClick={handleListenTranslation}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
                >
                  <Volume2 className="h-4 w-4" />
                  <span>Listen to Translation</span>
                </button>
              )}
            </div>

            {translationError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
              >
                {translationError}
              </div>
            )}

            {/* Side-by-Side / Separate Original & Translated Text */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/40">
                <div className="mb-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400">
                  Original Text
                </div>
                <p className="max-h-36 overflow-y-auto whitespace-pre-wrap text-sm text-slate-800 dark:text-slate-200">
                  {activeText.trim() || 'No source text loaded.'}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="mb-1.5 text-xs font-semibold text-blue-700 dark:text-blue-400">
                  Translated Text ({getLanguageByCode(translateTargetCode).name})
                </div>
                <p
                  dir={getLanguageByCode(translateTargetCode).rtl ? 'rtl' : 'ltr'}
                  className="max-h-36 overflow-y-auto whitespace-pre-wrap text-sm text-slate-900 dark:text-slate-100"
                >
                  {translatedText || 'Translated text will appear separately here.'}
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              {translationProviderNote
                ? `Source: ${translationProviderNote}.`
                : 'Free translation is powered by MyMemory Public API (no API key required, ~5,000 characters/day anonymous limit; up to 5,000 characters per request).'}
            </p>
          </div>

          {/* Genuine Audio Export & Saved Audio Player (6 cols) */}
          <div className="p-5 lg:col-span-6 space-y-4">
            <div className="flex items-center gap-2">
              <FileAudio className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Download Audio (MP3 / WAV)
              </h3>
            </div>

            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Standard browser Web Speech playback cannot record raw audio files due to browser security rules. To export genuine MP3 or WAV files, this tool uses our free server-side neural audio synthesizer (up to 12,000 characters per download).
            </p>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-1">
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

              <div>
                <label
                  htmlFor="export-scope"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Content Scope
                </label>
                <select
                  id="export-scope"
                  value={exportScope}
                  onChange={(e) =>
                    setExportScope(e.target.value as 'full' | 'selected' | 'translated')
                  }
                  className="w-full min-h-[42px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="full">Full Narration</option>
                  <option value="selected">
                    Selected Paragraphs ({selectedParagraphIndices.size})
                  </option>
                  <option value="translated">Translated Text</option>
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
                disabled={isExporting}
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
                    : `Generate & Download ${exportFormat.toUpperCase()}`}
                </span>
              </button>
            </div>

            {exportError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
              >
                {exportError}
              </div>
            )}

            {/* Saved Audio Player & Share */}
            {savedAudioUrl && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3 dark:border-slate-800 dark:bg-slate-950/50">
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
      </div>
    </section>
  );
};
