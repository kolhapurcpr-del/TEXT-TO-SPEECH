export interface LanguageConfig {
  code: string;
  name: string;
  nativeName: string;
  script: string;
  bcp47: string;
  bcp47Aliases: string[];
  tesseractCode: string | null;
  translationCode: string | null;
  rtl?: boolean;
  scheduledOrder: number | null; // 1-22 for 8th Schedule Indian languages, null for Indian English
  sampleText: string;
  notes?: string;
}

export const INDIAN_LANGUAGES: LanguageConfig[] = [
  {
    code: 'hi',
    name: 'Hindi',
    nativeName: 'हिन्दी',
    script: 'Devanagari',
    bcp47: 'hi-IN',
    bcp47Aliases: ['hi-IN', 'hi'],
    tesseractCode: 'hin',
    translationCode: 'hi',
    scheduledOrder: 1,
    sampleText: 'नमस्ते। यह एक निःशुल्क दस्तावेज़ वाचक वेबसाइट है। आप पीडीएफ, वर्ड और छवियों को आसानी से सुन सकते हैं।',
  },
  {
    code: 'mr',
    name: 'Marathi',
    nativeName: 'मराठी',
    script: 'Devanagari',
    bcp47: 'mr-IN',
    bcp47Aliases: ['mr-IN', 'mr'],
    tesseractCode: 'mar',
    translationCode: 'mr',
    scheduledOrder: 2,
    sampleText: 'नमस्कार. ही एक मोफत दस्तऐवज वाचन वेबसाइट आहे. तुम्ही पीडीएफ, वर्ड आणि छायाचित्रांतील मजकूर सहज ऐकू शकता.',
  },
  {
    code: 'bn',
    name: 'Bengali',
    nativeName: 'বাংলা',
    script: 'Bengali',
    bcp47: 'bn-IN',
    bcp47Aliases: ['bn-IN', 'bn-BD', 'bn'],
    tesseractCode: 'ben',
    translationCode: 'bn',
    scheduledOrder: 3,
    sampleText: 'নমস্কার। এটি একটি সম্পূর্ণ বিনামূল্যে নথি পাঠের ওয়েবসাইট। আপনি পিডিএফ, ওয়ার্ড এবং ছবি থেকে লেখা শুনতে পারেন।',
  },
  {
    code: 'gu',
    name: 'Gujarati',
    nativeName: 'ગુજરાતી',
    script: 'Gujarati',
    bcp47: 'gu-IN',
    bcp47Aliases: ['gu-IN', 'gu'],
    tesseractCode: 'guj',
    translationCode: 'gu',
    scheduledOrder: 4,
    sampleText: 'નમસ્તે. આ એક મફત દસ્તાવેજ વાંચન વેબસાઇટ છે. તમે પીડીએફ, વર્ડ અને છબીઓમાંથી લખાણ સરળતાથી સાંભળી શકો છો.',
  },
  {
    code: 'pa',
    name: 'Punjabi',
    nativeName: 'ਪੰਜਾਬੀ',
    script: 'Gurmukhi',
    bcp47: 'pa-IN',
    bcp47Aliases: ['pa-IN', 'pa-Guru-IN', 'pa'],
    tesseractCode: 'pan',
    translationCode: 'pa',
    scheduledOrder: 5,
    sampleText: 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ। ਇਹ ਇੱਕ ਮੁਫ਼ਤ ਦਸਤਾਵੇਜ਼ ਪੜ੍ਹਨ ਵਾਲੀ ਵੈੱਬਸਾਈਟ ਹੈ। ਤੁਸੀਂ ਪੀਡੀਐਫ ਅਤੇ ਤਸਵੀਰਾਂ ਦਾ ਪਾਠ ਸੁਣ ਸਕਦੇ ਹੋ।',
  },
  {
    code: 'ta',
    name: 'Tamil',
    nativeName: 'தமிழ்',
    script: 'Tamil',
    bcp47: 'ta-IN',
    bcp47Aliases: ['ta-IN', 'ta-LK', 'ta'],
    tesseractCode: 'tam',
    translationCode: 'ta',
    scheduledOrder: 6,
    sampleText: 'வணக்கம். இது முற்றிலும் இலவச ஆவண வாசிப்பு இணையதளம். நீங்கள் பிடிஎஃப் மற்றும் படங்களில் உள்ள உரையைக் கேட்கலாம்.',
  },
  {
    code: 'te',
    name: 'Telugu',
    nativeName: 'తెలుగు',
    script: 'Telugu',
    bcp47: 'te-IN',
    bcp47Aliases: ['te-IN', 'te'],
    tesseractCode: 'tel',
    translationCode: 'te',
    scheduledOrder: 7,
    sampleText: 'నమస్కారం. ఇది పూర్తిగా ఉచిత పత్రాల పఠన వెబ్‌సైట్. మీరు పిడిఎఫ్ మరియు చిత్రాలలోని పాఠ్యాన్ని సులభంగా వినవచ్చు.',
  },
  {
    code: 'kn',
    name: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    script: 'Kannada',
    bcp47: 'kn-IN',
    bcp47Aliases: ['kn-IN', 'kn'],
    tesseractCode: 'kan',
    translationCode: 'kn',
    scheduledOrder: 8,
    sampleText: 'ನಮಸ್ಕಾರ. ಇದು ಸಂಪೂರ್ಣವಾಗಿ ಉಚಿತ ದಾಖಲೆ ಓದುವ ವೆಬ್‌ಸೈಟ್ ಆಗಿದೆ. ನೀವು ಪಿಡಿಎಫ್ ಮತ್ತು ಚಿತ್ರಗಳ ಪಠ್ಯವನ್ನು ಕೇಳಬಹುದು.',
  },
  {
    code: 'ml',
    name: 'Malayalam',
    nativeName: 'മലയാളം',
    script: 'Malayalam',
    bcp47: 'ml-IN',
    bcp47Aliases: ['ml-IN', 'ml'],
    tesseractCode: 'mal',
    translationCode: 'ml',
    scheduledOrder: 9,
    sampleText: 'നമസ്കാരം. ഇത് തികച്ചും സൗജന്യമായ രേഖ വായനാ വെബ്‌സൈറ്റാണ്. നിങ്ങൾക്ക് പിഡിഎഫ്, ചിത്രങ്ങൾ എന്നിവയിൽ നിന്നുള്ള വാചകം കേൾക്കാം.',
  },
  {
    code: 'or',
    name: 'Odia',
    nativeName: 'ଓଡ଼ିଆ',
    script: 'Odia',
    bcp47: 'or-IN',
    bcp47Aliases: ['or-IN', 'od-IN', 'or'],
    tesseractCode: 'ori',
    translationCode: 'or',
    scheduledOrder: 10,
    sampleText: 'ନମସ୍କାର। ଏହା ଏକ ସମ୍ପୂର୍ଣ୍ଣ ମାଗଣା ଦଲିଲ ପଠନ ୱେବସାଇଟ୍। ଆପଣ ପିଡିଏଫ୍ ଏବଂ ଚିତ୍ରରୁ ଲେଖା ଶୁଣିପାରିବେ।',
    notes: 'Requires an Odia OS/browser voice if installed; free neural MP3 export is not currently available.',
  },
  {
    code: 'as',
    name: 'Assamese',
    nativeName: 'অসমীয়া',
    script: 'Bengali-Assamese',
    bcp47: 'as-IN',
    bcp47Aliases: ['as-IN', 'as'],
    tesseractCode: 'asm',
    translationCode: 'as',
    scheduledOrder: 11,
    sampleText: 'নমস্কাৰ। এইটো এটা সম্পূৰ্ণ বিনামূলীয়া নথি পঢ়া ৱেবছাইট। আপুনি পিডিএফ আৰু ছবিৰ লেখা শুনিব পাৰে।',
    notes: 'Requires an Assamese OS/browser voice if installed; free neural MP3 export is not currently available.',
  },
  {
    code: 'ur',
    name: 'Urdu',
    nativeName: 'اردو',
    script: 'Perso-Arabic (Nastaliq)',
    bcp47: 'ur-IN',
    bcp47Aliases: ['ur-IN', 'ur-PK', 'ur'],
    tesseractCode: 'urd',
    translationCode: 'ur',
    rtl: true,
    scheduledOrder: 12,
    sampleText: 'السلام علیکم۔ یہ ایک مفت دستاویز پڑھنے والی ویب سائٹ ہے۔ آپ پی ڈی ایف، ورڈ اور تصاویر کا متن سن سکتے ہیں۔',
  },
  {
    code: 'sa',
    name: 'Sanskrit',
    nativeName: 'संस्कृतम्',
    script: 'Devanagari',
    bcp47: 'sa-IN',
    bcp47Aliases: ['sa-IN', 'sa'],
    tesseractCode: 'san',
    translationCode: 'sa',
    scheduledOrder: 13,
    sampleText: 'नमस्कारः। एषा निःशुल्का लेखपठन-जालपुटिका वर्तते। अत्र भवान् लिखितं पाठं श्रोतुं शक्नोति।',
    notes: 'Requires a Sanskrit OS/browser voice if installed; free neural MP3 export is not currently available.',
  },
  {
    code: 'ks',
    name: 'Kashmiri',
    nativeName: 'कॉशुर / كٲشُر',
    script: 'Perso-Arabic / Devanagari',
    bcp47: 'ks-IN',
    bcp47Aliases: ['ks-IN', 'ks-Arab-IN', 'ks-Deva-IN', 'ks'],
    tesseractCode: 'hin',
    translationCode: null,
    rtl: true,
    scheduledOrder: 14,
    sampleText: 'آداب۔ یہ چھُ اکھ مفت دستاویز پرن وول ویب سائٹ۔',
    notes: 'Limited browser & free TTS support; relies on device speech voices where installed.',
  },
  {
    code: 'kok',
    name: 'Konkani',
    nativeName: 'कोंकणी',
    script: 'Devanagari',
    bcp47: 'kok-IN',
    bcp47Aliases: ['kok-IN', 'gom-IN', 'kok'],
    tesseractCode: 'hin',
    translationCode: null,
    scheduledOrder: 15,
    sampleText: 'नमस्कार. ही एक फुकट दस्तावेज वाचपी वेबसाइट आसा.',
    notes: 'Limited browser & free TTS support; relies on device speech voices where installed.',
  },
  {
    code: 'sd',
    name: 'Sindhi',
    nativeName: 'سنڌي / सिन्धी',
    script: 'Arabic / Devanagari',
    bcp47: 'sd-IN',
    bcp47Aliases: ['sd-IN', 'sd-PK', 'sd'],
    tesseractCode: 'snd',
    translationCode: 'sd',
    rtl: true,
    scheduledOrder: 16,
    sampleText: 'سلام. هي هڪ مفت دستاويز پڙهڻ واري ويب سائيٽ آهي.',
    notes: 'Limited browser & free TTS support; relies on device speech voices where installed.',
  },
  {
    code: 'mni',
    name: 'Manipuri',
    nativeName: 'ꯃꯩꯇꯩꯂꯣꯟ',
    script: 'Meetei Mayek / Bengali',
    bcp47: 'mni-IN',
    bcp47Aliases: ['mni-IN', 'mni-Mtei-IN', 'mni'],
    tesseractCode: 'ben',
    translationCode: null,
    scheduledOrder: 17,
    sampleText: 'ꯈꯨꯔꯨꯝꯖꯔꯤ꯫ ꯃꯁꯤ ꯃꯃꯜ ꯂꯩꯇꯕ ꯗꯣꯀꯨꯃꯦꯟꯠ ꯄꯥꯕꯒꯤ ꯋꯦꯕꯁꯥꯏꯠ ꯑꯃꯅꯤ꯫',
    notes: 'Limited browser & free TTS support; relies on device speech voices where installed.',
  },
  {
    code: 'brx',
    name: 'Bodo',
    nativeName: 'बड़ो',
    script: 'Devanagari',
    bcp47: 'brx-IN',
    bcp47Aliases: ['brx-IN', 'brx'],
    tesseractCode: 'hin',
    translationCode: null,
    scheduledOrder: 18,
    sampleText: 'खुलुमबाय। बेयो मोनसे बेसेन नाङै फोरमानलाइ फरायनाय वेबसाइट।',
    notes: 'Limited browser & free TTS support; relies on device speech voices where installed.',
  },
  {
    code: 'doi',
    name: 'Dogri',
    nativeName: 'डोगरी',
    script: 'Devanagari',
    bcp47: 'doi-IN',
    bcp47Aliases: ['doi-IN', 'doi'],
    tesseractCode: 'hin',
    translationCode: null,
    scheduledOrder: 19,
    sampleText: 'नमस्ते। एह् इक मुफ्त दस्तावेज़ पढ़ने आह्ली वेबसाइट ऐ।',
    notes: 'Limited browser & free TTS support; relies on device speech voices where installed.',
  },
  {
    code: 'sat',
    name: 'Santali',
    nativeName: 'ᱥᱟᱱᱛᱟᱲᱤ',
    script: 'Ol Chiki',
    bcp47: 'sat-IN',
    bcp47Aliases: ['sat-IN', 'sat-Olck-IN', 'sat'],
    tesseractCode: null,
    translationCode: null,
    scheduledOrder: 20,
    sampleText: 'ᱡᱚᱦᱟᱨ᱾ ᱱᱚᱣᱟ ᱫᱚ ᱢᱤᱫ ᱯᱷᱨᱤ ᱚᱞ ᱯᱟᱲᱦᱟᱣ ᱣᱮᱵᱽᱥᱟᱭᱤᱴ ᱠᱟᱱᱟ᱾',
    notes: 'Limited browser, OCR & free TTS support; relies on device speech voices where installed.',
  },
  {
    code: 'mai',
    name: 'Maithili',
    nativeName: 'मैथिली',
    script: 'Devanagari',
    bcp47: 'mai-IN',
    bcp47Aliases: ['mai-IN', 'mai'],
    tesseractCode: 'hin',
    translationCode: null,
    scheduledOrder: 21,
    sampleText: 'प्रणाम। ई एकटा निःशुल्क दस्तावेज पढ़बाक वेबसाइट अछि।',
    notes: 'Limited browser & free TTS support; relies on device speech voices where installed.',
  },
  {
    code: 'ne',
    name: 'Nepali',
    nativeName: 'नेपाली',
    script: 'Devanagari',
    bcp47: 'ne-NP',
    bcp47Aliases: ['ne-NP', 'ne-IN', 'ne'],
    tesseractCode: 'nep',
    translationCode: 'ne',
    scheduledOrder: 22,
    sampleText: 'नमस्ते। यो एक निःशुल्क कागजात पढ्ने वेबसाइट हो। तपाईं पीडीएफ, वर्ड र तस्बिरहरूबाट पाठ सुन्न सक्नुहुन्छ।',
  },
  {
    code: 'en',
    name: 'Indian English',
    nativeName: 'English (India)',
    script: 'Latin',
    bcp47: 'en-IN',
    bcp47Aliases: ['en-IN', 'en-GB', 'en-US', 'en'],
    tesseractCode: 'eng',
    translationCode: 'en',
    scheduledOrder: null,
    sampleText: 'Welcome to Text to Speech. Upload any PDF, Word document, or image and listen clearly in your preferred Indian language.',
  },
];

export function getLanguageByCode(code: string): LanguageConfig {
  return INDIAN_LANGUAGES.find((l) => l.code === code) || INDIAN_LANGUAGES[0];
}

export function matchBrowserVoices(
  voices: SpeechSynthesisVoice[],
  lang: LanguageConfig
): SpeechSynthesisVoice[] {
  const exact: SpeechSynthesisVoice[] = [];
  const prefixMatches: SpeechSynthesisVoice[] = [];

  for (const voice of voices) {
    const vLang = voice.lang.toLowerCase().replace('_', '-');
    if (lang.bcp47Aliases.some((alias) => vLang === alias.toLowerCase())) {
      exact.push(voice);
    } else if (
      vLang.startsWith(`${lang.code.toLowerCase()}-`) ||
      vLang === lang.code.toLowerCase()
    ) {
      prefixMatches.push(voice);
    }
  }

  return [...exact, ...prefixMatches];
}

export function inferVoiceGender(voiceName: string): 'Female' | 'Male' | 'Unspecified' {
  const lower = voiceName.toLowerCase();
  const femaleHints = [
    'female', 'woman', 'swara', 'aarohi', 'tanishaa', 'dhwani', 'pallavi',
    'shruti', 'sapna', 'sobhana', 'gul', 'hemkala', 'neerja', 'kalpana',
    'lekha', 'heera', 'veena', 'raveena', 'aditi', 'kajal', 'vani', 'meera',
  ];
  const maleHints = [
    'male', 'man', 'madhur', 'manohar', 'bashkar', 'niranjan', 'valluvar',
    'mohan', 'gagan', 'midhun', 'salman', 'sagar', 'prabhat', 'ravi', 'hemant',
    'rohan', 'ananya-male', 'rishabh',
  ];
  if (femaleHints.some((h) => lower.includes(h))) return 'Female';
  if (maleHints.some((h) => lower.includes(h))) return 'Male';
  return 'Unspecified';
}
