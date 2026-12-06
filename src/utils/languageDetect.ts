import { INDIAN_LANGUAGES, type LanguageConfig } from '../data/languages';

export interface LanguageShare {
  code: string;
  name: string;
  nativeName: string;
  percentage: number;
}

export interface DetectionResult {
  language: LanguageConfig;
  confidence: 'High' | 'Medium' | 'Low';
  scriptDetected: string;
  isMixedLanguage: boolean;
  secondaryLanguage?: LanguageConfig;
  languageBreakdown: LanguageShare[];
}

const MARATHI_MARKERS = [
  'आहे', 'आहेत', 'नाही', 'नाहीत', 'आणि', 'मध्ये', 'च्या', 'ची', 'चे',
  'केले', 'केला', 'केली', 'होते', 'होता', 'होती', 'करून', 'तुम्ही', 'मराठी',
  'साठी', 'पण', 'त्यांना', 'यांनी', 'सर्व', 'म्हणून', 'दस्तऐवज', 'मजकूर',
  'पाने', 'पृष्ठ', 'माहिती', 'कृपया', 'येथे', 'पासून', 'पर्यंत', 'असून',
  'झाले', 'झाला', 'शकता', 'लागते', 'किंवा', 'असे', 'त्याच', 'याच', 'वर',
];

const HINDI_MARKERS = [
  'है', 'हैं', 'था', 'थी', 'थे', 'और', 'में', 'के', 'का', 'की', 'को', 'से',
  'नहीं', 'किया', 'लिए', 'यह', 'वह', 'हिन्दी', 'हिंदी', 'आप', 'हम', 'वे',
  'इस', 'उस', 'पर', 'भी', 'करना', 'होता', 'होती', 'दस्तावेज़', 'जानकारी',
  'कृपया', 'यहाँ', 'द्वारा', 'सभी', 'अपने', 'जाता', 'सकते', 'तथा', 'एवं',
];

const NEPALI_MARKERS = [
  'छ', 'छन्', 'छु', 'र', 'मा', 'हो', 'गर्न', 'तपाईं', 'नेपाली', 'लागि',
  'बाट', 'छैन', 'पनि', 'भने', 'सक्नुहुन्छ', 'गरेको', 'थियो', 'कागजात',
];

const SANSKRIT_MARKERS = [
  'अस्ति', 'सन्ति', 'च', 'तथा', 'एव', 'भवति', 'इति', 'संस्कृतम्', 'शक्नोति',
  'नमस्कारः', 'वर्तते', 'अत्र', 'भवान्', 'निःशुल्का', 'श्रोतुं', 'तस्य',
];

const BENGALI_MARKERS = [
  'এবং', 'করে', 'হয়', 'জন্য', 'আপনি', 'বাংলা', 'এই', 'একটি', 'নমস্কার',
  'থেকে', 'পারে', 'করা', 'হবে', 'হয়েছে', 'সাথে', 'সব',
];

const ASSAMESE_MARKERS = [
  'আৰু', 'কৰে', 'হয়', 'বাবে', 'আপুনি', 'অসমীয়া', 'এইটো', 'এটা',
  'নমস্কাৰ', 'পাৰে', 'কৰা', 'হৈছে', 'লগত', 'সকলো', 'ৰ', 'ৱ',
];

function countWords(text: string, markers: string[]): number {
  let score = 0;
  for (const m of markers) {
    const regex = new RegExp(`(^|[\\s।.,!?;:()\\[\\]"'«»])${m}($|[\\s।.,!?;:()\\[\\]"'«»])`, 'g');
    const matches = text.match(regex);
    if (matches) score += matches.length;
  }
  return score;
}

function pickLanguage(code: string): LanguageConfig {
  return INDIAN_LANGUAGES.find((l) => l.code === code) || INDIAN_LANGUAGES[0];
}

function detectScriptDetails(sample: string): {
  primaryLang: LanguageConfig;
  confidence: 'High' | 'Medium' | 'Low';
  scriptDetected: string;
  indicCount: number;
  latinCount: number;
} {
  const counts = {
    devanagari: (sample.match(/[\u0900-\u097F]/g) || []).length,
    bengali: (sample.match(/[\u0980-\u09FF]/g) || []).length,
    gurmukhi: (sample.match(/[\u0A00-\u0A7F]/g) || []).length,
    gujarati: (sample.match(/[\u0A80-\u0AFF]/g) || []).length,
    odia: (sample.match(/[\u0B00-\u0B7F]/g) || []).length,
    tamil: (sample.match(/[\u0B80-\u0BFF]/g) || []).length,
    telugu: (sample.match(/[\u0C00-\u0C7F]/g) || []).length,
    kannada: (sample.match(/[\u0C80-\u0CFF]/g) || []).length,
    malayalam: (sample.match(/[\u0D00-\u0D7F]/g) || []).length,
    arabic: (sample.match(/[\u0600-\u06FF]/g) || []).length,
    meetei: (sample.match(/[\uABC0-\uABFF]/g) || []).length,
    olchiki: (sample.match(/[\u1C50-\u1C7F]/g) || []).length,
    latin: (sample.match(/[a-zA-Z]/g) || []).length,
  };

  const indicCount =
    counts.devanagari +
    counts.bengali +
    counts.gurmukhi +
    counts.gujarati +
    counts.odia +
    counts.tamil +
    counts.telugu +
    counts.kannada +
    counts.malayalam +
    counts.arabic +
    counts.meetei +
    counts.olchiki;

  const entries = Object.entries(counts) as [keyof typeof counts, number][];
  entries.sort((a, b) => b[1] - a[1]);
  const [topScript, topCount] = entries[0];

  if (topCount === 0) {
    return {
      primaryLang: pickLanguage('en'),
      confidence: 'Low',
      scriptDetected: 'Unknown',
      indicCount: 0,
      latinCount: 0,
    };
  }

  // Indian scripts pack more meaning per codepoint than ASCII Latin letters;
  // when a document mixes an Indian language with substantial English sections,
  // treat the Indian language as primary unless English overwhelmingly dominates (>2x letters).
  const effectiveScript =
    topScript === 'latin' && indicCount >= 20 && counts.latin < indicCount * 2.0
      ? entries.find(([k]) => k !== 'latin')![0]
      : topScript;

  switch (effectiveScript) {
    case 'devanagari': {
      const marathiSpecificChars = (sample.match(/[ळॲऑ]/g) || []).length;
      const marathiScore = countWords(sample, MARATHI_MARKERS) * 2 + marathiSpecificChars * 3;
      const hindiScore = countWords(sample, HINDI_MARKERS) * 2 + (sample.includes('ज़') || sample.includes('फ़') ? 2 : 0);
      const nepaliScore = countWords(sample, NEPALI_MARKERS) * 2;
      const sanskritScore = countWords(sample, SANSKRIT_MARKERS) * 2 + (sample.includes('ः') ? 2 : 0);

      const scored = [
        { code: 'mr', score: marathiScore },
        { code: 'hi', score: hindiScore },
        { code: 'ne', score: nepaliScore },
        { code: 'sa', score: sanskritScore },
      ].sort((a, b) => b.score - a.score);

      const best = scored[0].score > 0 ? scored[0].code : 'hi';
      const leadMargin = scored[0].score - scored[1].score;
      const confidence: 'High' | 'Medium' | 'Low' =
        scored[0].score >= 2 && leadMargin >= 1
          ? 'High'
          : counts.devanagari >= 8
            ? 'Medium'
            : 'Low';

      return {
        primaryLang: pickLanguage(best),
        confidence,
        scriptDetected: 'Devanagari',
        indicCount,
        latinCount: counts.latin,
      };
    }
    case 'bengali': {
      const hasAssameseChars = /[\u09F0\u09F1]/.test(sample);
      const asScore = countWords(sample, ASSAMESE_MARKERS) + (hasAssameseChars ? 5 : 0);
      const bnScore = countWords(sample, BENGALI_MARKERS);
      const code = asScore > bnScore ? 'as' : 'bn';
      return {
        primaryLang: pickLanguage(code),
        confidence: counts.bengali >= 6 ? 'High' : 'Low',
        scriptDetected: code === 'as' ? 'Assamese-Bengali' : 'Bengali',
        indicCount,
        latinCount: counts.latin,
      };
    }
    case 'gurmukhi':
      return {
        primaryLang: pickLanguage('pa'),
        confidence: counts.gurmukhi >= 6 ? 'High' : 'Low',
        scriptDetected: 'Gurmukhi',
        indicCount,
        latinCount: counts.latin,
      };
    case 'gujarati':
      return {
        primaryLang: pickLanguage('gu'),
        confidence: counts.gujarati >= 6 ? 'High' : 'Low',
        scriptDetected: 'Gujarati',
        indicCount,
        latinCount: counts.latin,
      };
    case 'odia':
      return {
        primaryLang: pickLanguage('or'),
        confidence: counts.odia >= 6 ? 'High' : 'Low',
        scriptDetected: 'Odia',
        indicCount,
        latinCount: counts.latin,
      };
    case 'tamil':
      return {
        primaryLang: pickLanguage('ta'),
        confidence: counts.tamil >= 6 ? 'High' : 'Low',
        scriptDetected: 'Tamil',
        indicCount,
        latinCount: counts.latin,
      };
    case 'telugu':
      return {
        primaryLang: pickLanguage('te'),
        confidence: counts.telugu >= 6 ? 'High' : 'Low',
        scriptDetected: 'Telugu',
        indicCount,
        latinCount: counts.latin,
      };
    case 'kannada':
      return {
        primaryLang: pickLanguage('kn'),
        confidence: counts.kannada >= 6 ? 'High' : 'Low',
        scriptDetected: 'Kannada',
        indicCount,
        latinCount: counts.latin,
      };
    case 'malayalam':
      return {
        primaryLang: pickLanguage('ml'),
        confidence: counts.malayalam >= 6 ? 'High' : 'Low',
        scriptDetected: 'Malayalam',
        indicCount,
        latinCount: counts.latin,
      };
    case 'meetei':
      return {
        primaryLang: pickLanguage('mni'),
        confidence: counts.meetei >= 6 ? 'High' : 'Low',
        scriptDetected: 'Meetei Mayek',
        indicCount,
        latinCount: counts.latin,
      };
    case 'olchiki':
      return {
        primaryLang: pickLanguage('sat'),
        confidence: counts.olchiki >= 6 ? 'High' : 'Low',
        scriptDetected: 'Ol Chiki',
        indicCount,
        latinCount: counts.latin,
      };
    case 'arabic': {
      if (/[ٲۄ]/.test(sample)) {
        return {
          primaryLang: pickLanguage('ks'),
          confidence: 'Medium',
          scriptDetected: 'Perso-Arabic (Kashmiri)',
          indicCount,
          latinCount: counts.latin,
        };
      }
      if (/[۽ڀڦڄ]/.test(sample)) {
        return {
          primaryLang: pickLanguage('sd'),
          confidence: 'Medium',
          scriptDetected: 'Arabic (Sindhi)',
          indicCount,
          latinCount: counts.latin,
        };
      }
      return {
        primaryLang: pickLanguage('ur'),
        confidence: counts.arabic >= 6 ? 'High' : 'Low',
        scriptDetected: 'Perso-Arabic (Urdu)',
        indicCount,
        latinCount: counts.latin,
      };
    }
    default: {
      const latinWords = (sample.match(/\b[a-zA-Z]{2,}\b/g) || []).length;
      const confidence: 'High' | 'Medium' | 'Low' =
        counts.latin >= 18 && latinWords >= 3
          ? 'High'
          : counts.latin >= 8
            ? 'Medium'
            : 'Low';
      return {
        primaryLang: pickLanguage('en'),
        confidence,
        scriptDetected: 'Latin',
        indicCount,
        latinCount: counts.latin,
      };
    }
  }
}

/**
 * Checks whether a segment contains a genuine full English phrase/sentence
 * (at least 3 English alphabetic words and >= 18 Latin letters) so isolated
 * loanwords or abbreviations like "PDF", "Dr.", "500mg" do not trigger false switches.
 */
export function isSubstantialEnglishSegment(segment: string): boolean {
  const latinChars = (segment.match(/[a-zA-Z]/g) || []).length;
  const indicChars = (segment.match(/[\u0900-\u0DFF\u0600-\u06FF\uABC0-\uABFF\u1C50-\u1C7F]/g) || []).length;
  const englishWords = (segment.match(/\b[a-zA-Z]{2,}\b/g) || []).length;
  return latinChars >= 18 && englishWords >= 3 && latinChars > indicChars * 2;
}

export function isSubstantialIndicSegment(segment: string): boolean {
  const indicChars = (segment.match(/[\u0900-\u0DFF\u0600-\u06FF\uABC0-\uABFF\u1C50-\u1C7F]/g) || []).length;
  const latinChars = (segment.match(/[a-zA-Z]/g) || []).length;
  return indicChars >= 10 && indicChars >= latinChars;
}

export function detectIndianLanguage(text: string): DetectionResult {
  const sample = text.slice(0, 8000);
  if (!sample.trim()) {
    const fallback = pickLanguage('en');
    return {
      language: fallback,
      confidence: 'Low',
      scriptDetected: 'None',
      isMixedLanguage: false,
      languageBreakdown: [],
    };
  }

  const { primaryLang, confidence, scriptDetected, indicCount, latinCount } =
    detectScriptDetails(sample);

  const totalLetters = indicCount + latinCount;
  if (totalLetters === 0) {
    return {
      language: primaryLang,
      confidence: 'Low',
      scriptDetected: 'None',
      isMixedLanguage: false,
      languageBreakdown: [],
    };
  }

  const enLang = pickLanguage('en');
  const indicPct = Math.round((indicCount / totalLetters) * 100);
  const latinPct = Math.max(0, 100 - indicPct);

  // Check if there are substantial segments in BOTH an Indic language and English
  const segments = sample.split(/\n+|(?<=[।.!?؟۔])\s+/);
  const hasSubstantialEn = segments.some((s) => isSubstantialEnglishSegment(s));
  const hasSubstantialIndic = segments.some((s) => isSubstantialIndicSegment(s));

  const isBilingual =
    primaryLang.code !== 'en' &&
    indicCount >= 18 &&
    latinCount >= 18 &&
    indicPct >= 14 &&
    latinPct >= 14 &&
    hasSubstantialEn &&
    hasSubstantialIndic;

  if (isBilingual) {
    return {
      language: primaryLang,
      confidence,
      scriptDetected: `${scriptDetected} + Latin`,
      isMixedLanguage: true,
      secondaryLanguage: enLang,
      languageBreakdown: [
        {
          code: primaryLang.code,
          name: primaryLang.name,
          nativeName: primaryLang.nativeName,
          percentage: indicPct,
        },
        {
          code: enLang.code,
          name: enLang.name,
          nativeName: enLang.nativeName,
          percentage: latinPct,
        },
      ],
    };
  }

  // Also check if primary was 'en' but substantial Indic sections also exist
  if (primaryLang.code === 'en' && indicCount >= 20 && hasSubstantialIndic && hasSubstantialEn) {
    const indicOnlySample = sample.replace(/[a-zA-Z]+/g, ' ');
    const indicDetected = detectScriptDetails(indicOnlySample);
    return {
      language: enLang,
      confidence,
      scriptDetected: `Latin + ${indicDetected.scriptDetected}`,
      isMixedLanguage: true,
      secondaryLanguage: indicDetected.primaryLang,
      languageBreakdown: [
        {
          code: enLang.code,
          name: enLang.name,
          nativeName: enLang.nativeName,
          percentage: latinPct,
        },
        {
          code: indicDetected.primaryLang.code,
          name: indicDetected.primaryLang.name,
          nativeName: indicDetected.primaryLang.nativeName,
          percentage: indicPct,
        },
      ],
    };
  }

  return {
    language: primaryLang,
    confidence,
    scriptDetected,
    isMixedLanguage: false,
    languageBreakdown: [
      {
        code: primaryLang.code,
        name: primaryLang.name,
        nativeName: primaryLang.nativeName,
        percentage: 100,
      },
    ],
  };
}
