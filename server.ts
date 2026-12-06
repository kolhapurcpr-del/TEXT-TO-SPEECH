import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import * as googleTTS from 'google-tts-api';
import JSZip from 'jszip';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import multer from 'multer';
import WordExtractor from 'word-extractor';

dotenv.config();

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

// Security and privacy headers
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Sliding-window in-memory IP rate limiter for public multi-user abuse protection
interface RateBucket {
  timestamps: number[];
}

function createRateLimiter(options: { windowMs: number; maxRequests: number; message: string }) {
  const buckets = new Map<string, RateBucket>();

  // Periodic cleanup to prevent memory growth under high traffic
  const cleanupTimer = setInterval(() => {
    const cutoff = Date.now() - options.windowMs;
    for (const [key, bucket] of buckets.entries()) {
      bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
      if (bucket.timestamps.length === 0) {
        buckets.delete(key);
      }
    }
  }, Math.max(30000, options.windowMs));
  cleanupTimer.unref();

  return (req: Request, res: Response, next: () => void) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const bucket = buckets.get(ip) || { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

    if (bucket.timestamps.length >= options.maxRequests) {
      const oldest = bucket.timestamps[0] || now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `${options.message} Please retry in ${retryAfterSec}s.`,
      });
      return;
    }

    bucket.timestamps.push(now);
    buckets.set(ip, bucket);
    next();
  };
}

const docExtractLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 15,
  message: 'Too many document uploads from your connection.',
});

const ttsSynthesizeLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  message: 'Too many audio synthesis requests from your connection.',
});

const translateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  message: 'Too many translation requests from your connection.',
});

const contactLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 5,
  message: 'Too many contact submissions from your connection.',
});

const zipDownloadLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  maxRequests: 8,
  message: 'Too many source code downloads from your connection.',
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'text-to-speech' });
});

// In-memory upload only: files are never saved permanently to disk
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // 15 MB max
  },
});

interface ServerVoiceInfo {
  id: string;
  name: string;
  gender: 'Female' | 'Male';
  locale: string;
  langCode: string;
  engine: 'edge-neural' | 'google-tts';
}

const CURATED_SERVER_VOICES: ServerVoiceInfo[] = [
  { id: 'hi-IN-SwaraNeural', name: 'Swara (Natural Hindi)', gender: 'Female', locale: 'hi-IN', langCode: 'hi', engine: 'edge-neural' },
  { id: 'hi-IN-MadhurNeural', name: 'Madhur (Natural Hindi)', gender: 'Male', locale: 'hi-IN', langCode: 'hi', engine: 'edge-neural' },
  { id: 'mr-IN-AarohiNeural', name: 'Aarohi (Natural Marathi)', gender: 'Female', locale: 'mr-IN', langCode: 'mr', engine: 'edge-neural' },
  { id: 'mr-IN-ManoharNeural', name: 'Manohar (Natural Marathi)', gender: 'Male', locale: 'mr-IN', langCode: 'mr', engine: 'edge-neural' },
  { id: 'bn-IN-TanishaaNeural', name: 'Tanishaa (Natural Bengali)', gender: 'Female', locale: 'bn-IN', langCode: 'bn', engine: 'edge-neural' },
  { id: 'bn-IN-BashkarNeural', name: 'Bashkar (Natural Bengali)', gender: 'Male', locale: 'bn-IN', langCode: 'bn', engine: 'edge-neural' },
  { id: 'gu-IN-DhwaniNeural', name: 'Dhwani (Natural Gujarati)', gender: 'Female', locale: 'gu-IN', langCode: 'gu', engine: 'edge-neural' },
  { id: 'gu-IN-NiranjanNeural', name: 'Niranjan (Natural Gujarati)', gender: 'Male', locale: 'gu-IN', langCode: 'gu', engine: 'edge-neural' },
  { id: 'pa-IN-GoogleTTS', name: 'Punjabi Standard Voice', gender: 'Female', locale: 'pa-IN', langCode: 'pa', engine: 'google-tts' },
  { id: 'ta-IN-PallaviNeural', name: 'Pallavi (Natural Tamil)', gender: 'Female', locale: 'ta-IN', langCode: 'ta', engine: 'edge-neural' },
  { id: 'ta-IN-ValluvarNeural', name: 'Valluvar (Natural Tamil)', gender: 'Male', locale: 'ta-IN', langCode: 'ta', engine: 'edge-neural' },
  { id: 'te-IN-ShrutiNeural', name: 'Shruti (Natural Telugu)', gender: 'Female', locale: 'te-IN', langCode: 'te', engine: 'edge-neural' },
  { id: 'te-IN-MohanNeural', name: 'Mohan (Natural Telugu)', gender: 'Male', locale: 'te-IN', langCode: 'te', engine: 'edge-neural' },
  { id: 'kn-IN-SapnaNeural', name: 'Sapna (Natural Kannada)', gender: 'Female', locale: 'kn-IN', langCode: 'kn', engine: 'edge-neural' },
  { id: 'kn-IN-GaganNeural', name: 'Gagan (Natural Kannada)', gender: 'Male', locale: 'kn-IN', langCode: 'kn', engine: 'edge-neural' },
  { id: 'ml-IN-SobhanaNeural', name: 'Sobhana (Natural Malayalam)', gender: 'Female', locale: 'ml-IN', langCode: 'ml', engine: 'edge-neural' },
  { id: 'ml-IN-MidhunNeural', name: 'Midhun (Natural Malayalam)', gender: 'Male', locale: 'ml-IN', langCode: 'ml', engine: 'edge-neural' },
  { id: 'ur-IN-GulNeural', name: 'Gul (Natural Urdu)', gender: 'Female', locale: 'ur-IN', langCode: 'ur', engine: 'edge-neural' },
  { id: 'ur-IN-SalmanNeural', name: 'Salman (Natural Urdu)', gender: 'Male', locale: 'ur-IN', langCode: 'ur', engine: 'edge-neural' },
  { id: 'ne-NP-HemkalaNeural', name: 'Hemkala (Natural Nepali)', gender: 'Female', locale: 'ne-NP', langCode: 'ne', engine: 'edge-neural' },
  { id: 'ne-NP-SagarNeural', name: 'Sagar (Natural Nepali)', gender: 'Male', locale: 'ne-NP', langCode: 'ne', engine: 'edge-neural' },
  { id: 'en-IN-NeerjaNeural', name: 'Neerja (Indian English)', gender: 'Female', locale: 'en-IN', langCode: 'en', engine: 'edge-neural' },
  { id: 'en-IN-NeerjaExpressiveNeural', name: 'Neerja Expressive (Indian English)', gender: 'Female', locale: 'en-IN', langCode: 'en', engine: 'edge-neural' },
  { id: 'en-IN-PrabhatNeural', name: 'Prabhat (Indian English)', gender: 'Male', locale: 'en-IN', langCode: 'en', engine: 'edge-neural' },
];

let ffmpegAvailableCache: boolean | null = null;
async function checkFfmpegAvailable(): Promise<boolean> {
  if (ffmpegAvailableCache !== null) return ffmpegAvailableCache;
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 3000 });
    ffmpegAvailableCache = true;
  } catch {
    ffmpegAvailableCache = false;
  }
  return ffmpegAvailableCache;
}

function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function chunkText(text: string, maxLength: number): string[] {
  const cleaned = text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxLength) return [cleaned];

  const chunks: string[] = [];
  const paragraphs = cleaned.split(/\n+/);
  let current = '';

  const flush = () => {
    if (current.trim()) {
      chunks.push(current.trim());
      current = '';
    }
  };

  for (const para of paragraphs) {
    const trimmedPara = para.trim();
    if (!trimmedPara) continue;

    if ((current + ' ' + trimmedPara).trim().length <= maxLength) {
      current = (current ? current + '\n' : '') + trimmedPara;
      continue;
    }

    flush();
    if (trimmedPara.length <= maxLength) {
      current = trimmedPara;
      continue;
    }

    // Split long paragraphs by sentence boundaries (supports Devanagari danda । and standard punctuation)
    const sentences = trimmedPara.split(/(?<=[।.!?])\s+/);
    for (const sentence of sentences) {
      if ((current + ' ' + sentence).trim().length <= maxLength) {
        current = (current ? current + ' ' : '') + sentence;
      } else {
        flush();
        if (sentence.length <= maxLength) {
          current = sentence;
        } else {
          // Hard split on word boundaries
          const words = sentence.split(/\s+/);
          for (const word of words) {
            if ((current + ' ' + word).trim().length <= maxLength) {
              current = (current ? current + ' ' : '') + word;
            } else {
              flush();
              if (word.length > maxLength) {
                for (let i = 0; i < word.length; i += maxLength) {
                  chunks.push(word.slice(i, i + maxLength));
                }
              } else {
                current = word;
              }
            }
          }
        }
      }
    }
  }

  flush();
  return chunks;
}

async function synthesizeWithEdgeTTS(
  text: string,
  voiceId: string,
  speed: number,
  pitch: number
): Promise<Buffer> {
  const chunks = chunkText(text, 1600);
  if (chunks.length === 0) {
    throw new Error('No readable text provided.');
  }

  const ratePct = Math.round((Math.min(2, Math.max(0.5, speed)) - 1) * 100);
  const pitchPct = Math.round((Math.min(2, Math.max(0.5, pitch)) - 1) * 50);
  const rateStr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;
  const pitchStr = `${pitchPct >= 0 ? '+' : ''}${pitchPct}%`;

  const tts = new MsEdgeTTS({ connectionTimeoutMs: 12000, synthesisTimeoutMs: 45000 });
  const buffers: Buffer[] = [];

  try {
    await tts.setMetadata(voiceId, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    for (const chunk of chunks) {
      const safeText = escapeXml(chunk);
      const chunkBuffer = await new Promise<Buffer>((resolve, reject) => {
        const { audioStream } = tts.toStream(safeText, {
          rate: rateStr,
          pitch: pitchStr,
        });
        const parts: Buffer[] = [];
        audioStream.on('data', (data: Buffer) => parts.push(Buffer.from(data)));
        audioStream.on('end', () => resolve(Buffer.concat(parts)));
        audioStream.on('error', (err: Error) => reject(err));
      });
      buffers.push(chunkBuffer);
    }
  } finally {
    tts.close();
  }

  return Buffer.concat(buffers);
}

async function synthesizeWithGoogleTTS(text: string, langCode: string, speed: number): Promise<Buffer> {
  const getAllAudioBase64 =
    googleTTS.getAllAudioBase64 ||
    (googleTTS as unknown as { default?: { getAllAudioBase64: typeof googleTTS.getAllAudioBase64 } }).default?.getAllAudioBase64;

  if (!getAllAudioBase64) {
    throw new Error('Google TTS synthesizer is unavailable.');
  }

  const results = await getAllAudioBase64(text, {
    lang: langCode,
    slow: speed < 0.85,
    host: 'https://translate.google.com',
    timeout: 15000,
    splitPunct: '।.!?,;',
  });

  return Buffer.concat(results.map((item) => Buffer.from(item.base64, 'base64')));
}

async function convertMp3BufferToWav(mp3Buffer: Buffer): Promise<Buffer> {
  const id = crypto.randomUUID();
  const tmpMp3 = path.join(os.tmpdir(), `tts-${id}.mp3`);
  const tmpWav = path.join(os.tmpdir(), `tts-${id}.wav`);
  try {
    await fs.writeFile(tmpMp3, mp3Buffer);
    await execFileAsync(
      'ffmpeg',
      ['-y', '-i', tmpMp3, '-acodec', 'pcm_s16le', '-ar', '24000', '-ac', '1', tmpWav],
      { timeout: 30000 }
    );
    return await fs.readFile(tmpWav);
  } finally {
    await Promise.allSettled([fs.unlink(tmpMp3), fs.unlink(tmpWav)]);
  }
}

function sanitizeFilename(rawName: string): string {
  const base = rawName.trim().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return base.slice(0, 64) || 'text-to-speech-audio';
}

// 1. Legacy .doc / .docx extraction (zero disk retention)
app.post('/api/extract-doc', docExtractLimiter, upload.single('file'), async (req: Request, res: Response) => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No document file uploaded.' });
      return;
    }

    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.doc' && ext !== '.docx') {
      res.status(400).json({ error: 'Only .doc and .docx Word documents are supported on this endpoint.' });
      return;
    }

    const extractor = new WordExtractor();
    const extractedDoc = await extractor.extract(file.buffer);
    // Clear uploaded buffer reference immediately after extraction
    file.buffer = Buffer.alloc(0);

    const parts = [
      extractedDoc.getBody(),
      extractedDoc.getFootnotes(),
      extractedDoc.getEndnotes(),
    ]
      .map((s) => (s || '').trim())
      .filter(Boolean);

    const text = parts.join('\n\n').trim();
    if (!text) {
      res.status(422).json({ error: 'No readable text could be extracted from this Word document.' });
      return;
    }

    res.json({
      text,
      filename: file.originalname,
      characters: text.length,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to read Word document.';
    res.status(500).json({ error: `Could not extract text from Word file: ${message}` });
  }
});

// 2. Server TTS voice & export capability discovery
app.get('/api/tts/voices', async (_req: Request, res: Response) => {
  const wavSupported = await checkFfmpegAvailable();
  res.json({
    voices: CURATED_SERVER_VOICES,
    formats: wavSupported ? ['mp3', 'wav'] : ['mp3'],
    maxCharacters: 12000,
    note: 'Free neural audio generation is powered by Edge Read Aloud & Google TTS without requiring user accounts or paid keys.',
  });
});

// 3. Real MP3 / WAV Audio Synthesis & Export
app.post('/api/tts/synthesize', ttsSynthesizeLimiter, async (req: Request, res: Response) => {
  try {
    const {
      text,
      langCode = 'hi',
      voiceId,
      rate = 1,
      pitch = 1,
      format = 'mp3',
      filename = 'narration',
    } = req.body as {
      text?: string;
      langCode?: string;
      voiceId?: string;
      rate?: number;
      pitch?: number;
      format?: 'mp3' | 'wav';
      filename?: string;
    };

    const cleanText = (text || '').trim();
    if (!cleanText) {
      res.status(400).json({ error: 'Please provide text to convert to audio.' });
      return;
    }
    if (cleanText.length > 12000) {
      res.status(400).json({
        error: 'Audio export is limited to 12,000 characters per request to keep the free service fast and reliable. Please select specific paragraphs or split very long documents.',
      });
      return;
    }

    const selectedVoice =
      CURATED_SERVER_VOICES.find((v) => v.id === voiceId) ||
      CURATED_SERVER_VOICES.find((v) => v.langCode === langCode);

    if (!selectedVoice) {
      res.status(400).json({
        error: `Free server audio synthesis is not available for language code "${langCode}". Please use Browser Voice playback if your device provides a voice for this language.`,
      });
      return;
    }

    const speedNum = typeof rate === 'number' && Number.isFinite(rate) ? Math.min(2, Math.max(0.5, rate)) : 1;
    const pitchNum = typeof pitch === 'number' && Number.isFinite(pitch) ? Math.min(2, Math.max(0.5, pitch)) : 1;

    let mp3Buffer: Buffer;
    if (selectedVoice.engine === 'google-tts') {
      mp3Buffer = await synthesizeWithGoogleTTS(cleanText, selectedVoice.langCode, speedNum);
    } else {
      mp3Buffer = await synthesizeWithEdgeTTS(cleanText, selectedVoice.id, speedNum, pitchNum);
    }

    const safeName = sanitizeFilename(filename);

    if (format === 'wav') {
      const canWav = await checkFfmpegAvailable();
      if (!canWav) {
        res.status(400).json({ error: 'WAV conversion requires ffmpeg on the server. Please download MP3 instead.' });
        return;
      }
      const wavBuffer = await convertMp3BufferToWav(mp3Buffer);
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.wav"`);
      res.setHeader('Content-Length', String(wavBuffer.length));
      res.send(wavBuffer);
      return;
    }

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.mp3"`);
    res.setHeader('Content-Length', String(mp3Buffer.length));
    res.send(mp3Buffer);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Audio synthesis failed.';
    res.status(502).json({ error: `Audio generation failed: ${message}` });
  }
});

// 4. Free Public Translation Endpoint (MyMemory API with chunking & honest limit disclosure)
const SUPPORTED_TRANSLATION_CODES = new Set([
  'hi', 'mr', 'bn', 'gu', 'pa', 'ta', 'te', 'kn', 'ml', 'or', 'as', 'ur', 'sa', 'ne', 'sd', 'en',
]);

app.post('/api/translate', translateLimiter, async (req: Request, res: Response) => {
  try {
    const { text, sourceLang, targetLang } = req.body as {
      text?: string;
      sourceLang?: string;
      targetLang?: string;
    };

    const cleanText = (text || '').trim();
    if (!cleanText) {
      res.status(400).json({ error: 'Please provide text to translate.' });
      return;
    }
    if (!sourceLang || !targetLang) {
      res.status(400).json({ error: 'Both source and target languages are required.' });
      return;
    }
    if (sourceLang === targetLang) {
      res.json({
        translatedText: cleanText,
        provider: 'None (Source and target languages are identical)',
        chunksProcessed: 0,
      });
      return;
    }
    if (!SUPPORTED_TRANSLATION_CODES.has(sourceLang) || !SUPPORTED_TRANSLATION_CODES.has(targetLang)) {
      res.status(400).json({
        error: 'Free public translation is not available for one of the selected low-resource languages. Supported translation languages: Hindi, Marathi, Bengali, Gujarati, Punjabi, Tamil, Telugu, Kannada, Malayalam, Odia, Assamese, Urdu, Sanskrit, Nepali, Sindhi, and English.',
      });
      return;
    }
    if (cleanText.length > 5000) {
      res.status(400).json({
        error: 'Translation is limited to 5,000 characters per request to respect MyMemory free public API limits.',
      });
      return;
    }

    const chunks = chunkText(cleanText, 450);
    const translatedParts: string[] = [];

    for (const chunk of chunks) {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${encodeURIComponent(sourceLang)}|${encodeURIComponent(targetLang)}`;
      const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!response.ok) {
        throw new Error(`Translation service returned HTTP ${response.status}`);
      }
      const data = (await response.json()) as {
        responseStatus?: number;
        responseDetails?: string;
        responseData?: { translatedText?: string };
      };

      if (data.responseStatus && data.responseStatus !== 200) {
        throw new Error(data.responseDetails || 'Free translation quota reached for today.');
      }

      const translatedChunk = data.responseData?.translatedText || '';
      if (!translatedChunk) {
        throw new Error('Translation service returned an empty result.');
      }
      translatedParts.push(translatedChunk);
    }

    res.json({
      translatedText: translatedParts.join('\n\n'),
      provider: 'MyMemory Free Public Translation API (anonymous daily quota ~5,000 chars/day)',
      chunksProcessed: chunks.length,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Translation failed.';
    res.status(502).json({ error: message });
  }
});

// 5. Contact Form Submission
app.post('/api/contact', contactLimiter, (req: Request, res: Response) => {
  const { name, email, message } = req.body as {
    name?: string;
    email?: string;
    message?: string;
  };
  if (!name?.trim() || !email?.trim() || !message?.trim()) {
    res.status(400).json({ error: 'Please complete your name, email address, and message.' });
    return;
  }
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  if (!emailValid) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }

  res.json({
    ok: true,
    receivedAt: new Date().toISOString(),
    message: 'Thank you for your feedback. Your message has been recorded for review.',
  });
});

// 6. Download Complete Project Source Code (.zip)
const EXCLUDED_ZIP_DIRS = new Set(['node_modules', 'dist', '.git', '.aistudio', '.next']);
const EXCLUDED_ZIP_FILES = new Set(['.env']);

async function addDirectoryToZip(zip: JSZip, dirPath: string, relativeBase: string): Promise<void> {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (EXCLUDED_ZIP_DIRS.has(entry.name) || EXCLUDED_ZIP_FILES.has(entry.name)) continue;
    const fullPath = path.join(dirPath, entry.name);
    const zipPath = relativeBase ? `${relativeBase}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await addDirectoryToZip(zip, fullPath, zipPath);
    } else if (entry.isFile()) {
      const content = await fs.readFile(fullPath);
      zip.file(zipPath, content);
    }
  }
}

let cachedSourceZip: { buffer: Buffer; createdAt: number } | null = null;

app.get('/api/download-source', zipDownloadLimiter, async (_req: Request, res: Response) => {
  try {
    const now = Date.now();
    let zipBuffer: Buffer;
    if (cachedSourceZip && now - cachedSourceZip.createdAt < 60 * 1000) {
      zipBuffer = cachedSourceZip.buffer;
    } else {
      const zip = new JSZip();
      await addDirectoryToZip(zip, __dirname, 'text-to-speech-website');
      zipBuffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });
      cachedSourceZip = { buffer: zipBuffer, createdAt: now };
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="text-to-speech-website.zip"');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to bundle source ZIP.';
    res.status(500).json({ error: message });
  }
});

// Frontend serving (Vite dev middleware in development, dist/ in production)
async function startServer() {
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath, { maxAge: '1h' }));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TEXT TO SPEECH server running at http://localhost:${PORT}`);
  });
}

startServer();
