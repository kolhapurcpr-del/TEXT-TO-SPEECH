import { INDIAN_LANGUAGES, type LanguageConfig } from '../data/languages';

export interface DetectionResult {
  language: LanguageConfig;
  confidence: 'High' | 'Medium' | 'Low';
  scriptDetected: string;
}

const MARATHI_MARKERS = ['आहे', 'आहेत', 'नाही', 'नाहीत', 'आणि', 'मध्ये', 'च्या', 'ची', 'चे', 'केले', 'होते', 'करून', 'तुम्ही', 'मराठी', 'साठी'];
const HINDI_MARKERS = ['है', 'हैं', 'और', 'में', 'के', 'का', 'की', 'को', 'से', 'नहीं', 'किया', 'लिए', 'यह', 'हिन्दी', 'आप'];
const NEPALI_MARKERS = ['छ', 'छन्', 'र', 'मा', 'हो', 'गर्न', 'तपाईं', 'नेपाली', 'लागि', 'बाट', 'छैन'];
const SANSKRIT_MARKERS = ['अस्ति', 'सन्ति', 'च', 'तथा', 'एव', 'भवति', 'इति', 'संस्कृतम्', 'शक्नोति', 'नमस्कारः', 'वर्तते'];
const BENGALI_MARKERS = ['এবং', 'করে', 'হয়', 'জন্য', 'আপনি', 'বাংলা', 'এই', 'একটি'];
const ASSAMESE_MARKERS = ['আৰু', 'কৰে', 'হয়', 'বাবে', 'আপুনি', 'অসমীয়া', 'এইটো', 'এটা', 'ৰ', 'ৱ'];

function countWords(text: string, markers: string[]): number {
  let score = 0;
  for (const m of markers) {
    const regex = new RegExp(`(^|\\s|।|,)${m}($|\\s|।|,)`, 'g');
    const matches = text.match(regex);
    if (matches) score += matches.length;
  }
  return score;
}

export function detectIndianLanguage(text: string): DetectionResult {
  const sample = text.slice(0, 4000);
  if (!sample.trim()) {
    return {
      language: INDIAN_LANGUAGES.find((l) => l.code === 'en')!,
      confidence: 'Low',
      scriptDetected: 'None',
    };
  }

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

  const entries = Object.entries(counts) as [keyof typeof counts, number][];
  entries.sort((a, b) => b[1] - a[1]);
  const [topScript, topCount] = entries[0];

  if (topCount === 0) {
    return {
      language: INDIAN_LANGUAGES.find((l) => l.code === 'en')!,
      confidence: 'Low',
      scriptDetected: 'Unknown',
    };
  }

  const pick = (code: string) => INDIAN_LANGUAGES.find((l) => l.code === code)!;

  switch (topScript) {
    case 'devanagari': {
      // Disambiguate Hindi, Marathi, Nepali, Sanskrit
      const marathiScore = countWords(sample, MARATHI_MARKERS) + (sample.includes('ळ') ? 4 : 0);
      const hindiScore = countWords(sample, HINDI_MARKERS);
      const nepaliScore = countWords(sample, NEPALI_MARKERS);
      const sanskritScore = countWords(sample, SANSKRIT_MARKERS) + (sample.includes('ः') ? 2 : 0);

      const scored = [
        { code: 'mr', score: marathiScore },
        { code: 'hi', score: hindiScore },
        { code: 'ne', score: nepaliScore },
        { code: 'sa', score: sanskritScore },
      ].sort((a, b) => b.score - a.score);

      const best = scored[0].score > 0 ? scored[0].code : 'hi';
      return {
        language: pick(best),
        confidence: scored[0].score >= 2 ? 'High' : 'Medium',
        scriptDetected: 'Devanagari',
      };
    }
    case 'bengali': {
      // Assamese uses 'ৰ' (U+09F0) and 'ৱ' (U+09F1)
      const hasAssameseChars = /[\u09F0\u09F1]/.test(sample);
      const asScore = countWords(sample, ASSAMESE_MARKERS) + (hasAssameseChars ? 5 : 0);
      const bnScore = countWords(sample, BENGALI_MARKERS);
      const code = asScore > bnScore ? 'as' : 'bn';
      return {
        language: pick(code),
        confidence: 'High',
        scriptDetected: code === 'as' ? 'Assamese-Bengali' : 'Bengali',
      };
    }
    case 'gurmukhi':
      return { language: pick('pa'), confidence: 'High', scriptDetected: 'Gurmukhi' };
    case 'gujarati':
      return { language: pick('gu'), confidence: 'High', scriptDetected: 'Gujarati' };
    case 'odia':
      return { language: pick('or'), confidence: 'High', scriptDetected: 'Odia' };
    case 'tamil':
      return { language: pick('ta'), confidence: 'High', scriptDetected: 'Tamil' };
    case 'telugu':
      return { language: pick('te'), confidence: 'High', scriptDetected: 'Telugu' };
    case 'kannada':
      return { language: pick('kn'), confidence: 'High', scriptDetected: 'Kannada' };
    case 'malayalam':
      return { language: pick('ml'), confidence: 'High', scriptDetected: 'Malayalam' };
    case 'meetei':
      return { language: pick('mni'), confidence: 'High', scriptDetected: 'Meetei Mayek' };
    case 'olchiki':
      return { language: pick('sat'), confidence: 'High', scriptDetected: 'Ol Chiki' };
    case 'arabic': {
      // Sindhi often uses ۽ / سنڌي / پنهنجي; Kashmiri uses ٲ / ۄ
      if (/[ٲۄ]/.test(sample)) {
        return { language: pick('ks'), confidence: 'Medium', scriptDetected: 'Perso-Arabic (Kashmiri)' };
      }
      if (/[۽ڀڦڄ]/.test(sample)) {
        return { language: pick('sd'), confidence: 'Medium', scriptDetected: 'Arabic (Sindhi)' };
      }
      return { language: pick('ur'), confidence: 'High', scriptDetected: 'Perso-Arabic (Urdu)' };
    }
    default:
      return { language: pick('en'), confidence: 'High', scriptDetected: 'Latin' };
  }
}
