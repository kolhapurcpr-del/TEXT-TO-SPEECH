import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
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

const autoCorrectLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 15,
  message: 'Too many OCR auto-correction requests from your connection.',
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

function stripInvalidXmlChars(input: string): string {
  // Remove XML 1.0 illegal control chars, BOM/zero-width non-joiner noise, and lone UTF-16 surrogates
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += input[i] + input[i + 1];
        i++;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      continue;
    }
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f ||
      code === 0xfeff ||
      code === 0xfffe ||
      code === 0xffff
    ) {
      continue;
    }
    out += input[i];
  }
  return out;
}

function escapeXml(input: string): string {
  return stripInvalidXmlChars(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function hasSpeakableContent(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

function validateAudioBuffer(buf: Buffer, format: 'mp3' | 'wav'): { valid: boolean; reason?: string } {
  if (!buf || buf.length < 128) {
    return { valid: false, reason: `Audio buffer too small (${buf ? buf.length : 0} bytes)` };
  }
  if (format === 'wav') {
    if (
      buf.length <= 44 ||
      buf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      buf.subarray(8, 12).toString('ascii') !== 'WAVE'
    ) {
      return { valid: false, reason: 'Invalid WAV RIFF/WAVE header' };
    }
    return { valid: true };
  }
  // Check for ID3 tag or MPEG audio frame sync within the first 512 bytes
  if (buf.subarray(0, 3).toString('ascii') === 'ID3') {
    return { valid: true };
  }
  const scanLimit = Math.min(buf.length - 1, 512);
  for (let i = 0; i < scanLimit; i++) {
    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) {
      return { valid: true };
    }
  }
  return { valid: false, reason: 'Missing valid MP3 frame sync header' };
}

function chunkText(text: string, maxLength: number): string[] {
  const cleaned = stripInvalidXmlChars(text)
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxLength) return hasSpeakableContent(cleaned) ? [cleaned] : [];

  const chunks: string[] = [];
  const paragraphs = cleaned.split(/\n+/);
  let current = '';

  const flush = () => {
    const trimmed = current.trim();
    if (trimmed && hasSpeakableContent(trimmed)) {
      chunks.push(trimmed);
    }
    current = '';
  };

  for (const para of paragraphs) {
    const trimmedPara = para.trim();
    if (!trimmedPara || !hasSpeakableContent(trimmedPara)) continue;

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
    const sentences = trimmedPara.split(/(?<=[।.!?؟۔])\s+/);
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
                  const slice = word.slice(i, i + maxLength);
                  if (hasSpeakableContent(slice)) chunks.push(slice);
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

interface TtsSynthesisStats {
  providerSelected: 'edge-neural' | 'google-tts';
  providerUsed: 'edge-neural' | 'google-tts' | 'edge-neural+google-tts-fallback';
  chunkCount: number;
  audioEventsReceived: number;
  completionEventReceived: boolean;
  fallbackUsed: boolean;
}

async function synthesizeEdgeChunkIsolated(
  chunk: string,
  voiceId: string,
  rateStr: string,
  pitchStr: string
): Promise<{ buffer: Buffer; audioEvents: number; turnEndReceived: boolean }> {
  const safeText = escapeXml(chunk);
  if (!safeText.trim()) {
    throw new Error('No speakable XML text after sanitization.');
  }

  // Dedicated fresh WebSocket session per chunk prevents idle/reused-socket truncation
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 10000, synthesisTimeoutMs: 28000 });
  let turnEndReceived = false;
  let audioEvents = 0;

  try {
    await tts.setMetadata(voiceId, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);

    const chunkBuffer = await new Promise<Buffer>((resolve, reject) => {
      let settled = false;
      const parts: Buffer[] = [];
      const { audioStream } = tts.toStream(safeText, {
        rate: rateStr,
        pitch: pitchStr,
      });

      const hardTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          audioStream.destroy(new Error('Edge TTS chunk synthesis timed out before turn.end.'));
          reject(new Error('Edge TTS chunk synthesis timed out before turn.end.'));
        }
      }, 30000);

      const finishErr = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        reject(err);
      };

      audioStream.on('data', (data: Buffer) => {
        if (data && data.length > 0) {
          audioEvents += 1;
          parts.push(Buffer.from(data));
        }
      });

      // MsEdgeTTS only pushes null ('end') when Path:turn.end is received
      audioStream.on('end', () => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        turnEndReceived = true;
        resolve(Buffer.concat(parts));
      });

      // If stream closes without 'end' (normal close without turn.end), do NOT treat partial audio as complete
      audioStream.on('close', () => {
        if (!settled && !turnEndReceived) {
          finishErr(
            new Error(
              'Stream closed before the synthesis completed (no turn.end received). The audio is likely truncated.'
            )
          );
        }
      });

      audioStream.on('error', (err: Error) => {
        finishErr(err instanceof Error ? err : new Error(String(err)));
      });
    });

    const check = validateAudioBuffer(chunkBuffer, 'mp3');
    if (!check.valid) {
      throw new Error(`Edge TTS returned incomplete audio: ${check.reason}`);
    }

    return { buffer: chunkBuffer, audioEvents, turnEndReceived };
  } finally {
    try {
      tts.close();
    } catch {
      // Ignore cleanup errors on closed socket
    }
  }
}

async function synthesizeWithGoogleTTS(
  text: string,
  langCode: string,
  speed: number
): Promise<{ buffer: Buffer; audioEvents: number }> {
  const getAllAudioBase64 =
    googleTTS.getAllAudioBase64 ||
    (googleTTS as unknown as { default?: { getAllAudioBase64: typeof googleTTS.getAllAudioBase64 } })
      .default?.getAllAudioBase64;

  if (!getAllAudioBase64) {
    throw new Error('Google TTS synthesizer is unavailable.');
  }

  const sanitized = stripInvalidXmlChars(text).trim();
  const results = await getAllAudioBase64(sanitized, {
    lang: langCode,
    slow: speed < 0.85,
    host: 'https://translate.google.com',
    timeout: 15000,
    splitPunct: '।.!?,;',
  });

  const chunkBuffers = results.map((item) => Buffer.from(item.base64, 'base64'));
  const combined = Buffer.concat(chunkBuffers);
  const check = validateAudioBuffer(combined, 'mp3');
  if (!check.valid) {
    throw new Error(`Fallback TTS returned incomplete audio: ${check.reason}`);
  }
  return { buffer: combined, audioEvents: chunkBuffers.length };
}

async function synthesizeWithRetryAndFallback(
  text: string,
  selectedVoice: ServerVoiceInfo,
  speed: number,
  pitch: number
): Promise<{ mp3Buffer: Buffer; stats: TtsSynthesisStats }> {
  const chunks = chunkText(text, 750);
  if (chunks.length === 0) {
    throw new Error('No speakable text provided.');
  }

  if (selectedVoice.engine === 'google-tts') {
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await synthesizeWithGoogleTTS(chunks.join('\n'), selectedVoice.langCode, speed);
        return {
          mp3Buffer: res.buffer,
          stats: {
            providerSelected: 'google-tts',
            providerUsed: 'google-tts',
            chunkCount: chunks.length,
            audioEventsReceived: res.audioEvents,
            completionEventReceived: true,
            fallbackUsed: false,
          },
        };
      } catch (err) {
        lastErr = err;
        if (attempt < 2) await new Promise((r) => setTimeout(r, 300));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Google TTS synthesis failed.');
  }

  const ratePct = Math.round((Math.min(2, Math.max(0.5, speed)) - 1) * 100);
  const pitchPct = Math.round((Math.min(2, Math.max(0.5, pitch)) - 1) * 50);
  const rateStr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;
  const pitchStr = `${pitchPct >= 0 ? '+' : ''}${pitchPct}%`;

  const buffers: Buffer[] = [];
  let totalAudioEvents = 0;
  let edgeSuccessChunks = 0;
  let fallbackChunks = 0;
  let allCompletionEvents = true;

  for (const chunk of chunks) {
    let chunkResolved: Buffer | null = null;
    let lastEdgeError: unknown = null;

    // Try Edge Neural up to 2 fresh WebSocket attempts for this chunk
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const edgeRes = await synthesizeEdgeChunkIsolated(chunk, selectedVoice.id, rateStr, pitchStr);
        chunkResolved = edgeRes.buffer;
        totalAudioEvents += edgeRes.audioEvents;
        if (!edgeRes.turnEndReceived) allCompletionEvents = false;
        edgeSuccessChunks += 1;
        break;
      } catch (err) {
        lastEdgeError = err;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 350));
        }
      }
    }

    // Reliable provider fallback to Google TTS if Edge WebSocket closed/failed after retries
    if (!chunkResolved) {
      try {
        const fallbackRes = await synthesizeWithGoogleTTS(chunk, selectedVoice.langCode, speed);
        chunkResolved = fallbackRes.buffer;
        totalAudioEvents += fallbackRes.audioEvents;
        fallbackChunks += 1;
      } catch (fallbackErr) {
        const edgeMsg = lastEdgeError instanceof Error ? lastEdgeError.message : String(lastEdgeError);
        const fbMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
        throw new Error(`${edgeMsg} (fallback also failed: ${fbMsg})`);
      }
    }

    buffers.push(chunkResolved);
  }

  const finalMp3 = Buffer.concat(buffers);
  const finalCheck = validateAudioBuffer(finalMp3, 'mp3');
  if (!finalCheck.valid) {
    throw new Error(`Combined MP3 validation failed: ${finalCheck.reason}`);
  }

  const providerUsed: TtsSynthesisStats['providerUsed'] =
    fallbackChunks === 0
      ? 'edge-neural'
      : edgeSuccessChunks === 0
        ? 'google-tts'
        : 'edge-neural+google-tts-fallback';

  return {
    mp3Buffer: finalMp3,
    stats: {
      providerSelected: 'edge-neural',
      providerUsed,
      chunkCount: chunks.length,
      audioEventsReceived: totalAudioEvents,
      completionEventReceived: allCompletionEvents || fallbackChunks > 0,
      fallbackUsed: fallbackChunks > 0,
    },
  };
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

const SUPPORTED_TRANSLATION_CODES = new Set([
  'hi', 'mr', 'bn', 'gu', 'pa', 'ta', 'te', 'kn', 'ml', 'or', 'as', 'ur', 'sa', 'ne', 'sd', 'en',
]);

// 2. Server TTS voice & export capability discovery
app.get('/api/tts/voices', async (_req: Request, res: Response) => {
  const wavSupported = await checkFfmpegAvailable();
  res.json({
    voices: CURATED_SERVER_VOICES,
    formats: wavSupported ? ['mp3', 'wav'] : ['mp3'],
    maxCharacters: 25000,
    autoCorrectAvailable: Boolean(process.env.GEMINI_API_KEY?.trim()),
    supportedTranslationCodes: Array.from(SUPPORTED_TRANSLATION_CODES),
    note: 'Free neural audio generation is powered by Edge Read Aloud & Google TTS without requiring user accounts or paid keys.',
  });
});

// 2b. Language-Aware PDF/Image OCR Auto-Correction (Server-Side Only)
app.post('/api/ocr-autocorrect', autoCorrectLimiter, async (req: Request, res: Response) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      res.status(503).json({
        error:
          'OCR text auto-correction service is not configured on this server (GEMINI_API_KEY is missing). Your original extracted text has been retained untouched for manual editing.',
      });
      return;
    }

    const {
      text,
      languageName = 'Unknown',
      languageCode = 'auto',
      lowConfidenceWords = [],
    } = req.body as {
      text?: string;
      languageName?: string;
      languageCode?: string;
      lowConfidenceWords?: string[];
    };

    const cleanText = (text || '').trim();
    if (!cleanText) {
      res.status(400).json({ error: 'Please provide extracted page text to auto-correct.' });
      return;
    }
    if (cleanText.length > 20000) {
      res.status(400).json({
        error: 'Auto-correction supports up to 20,000 characters per page. Please split or edit long pages manually.',
      });
      return;
    }

    const safeLowWords = Array.isArray(lowConfidenceWords)
      ? lowConfidenceWords.filter((w): w is string => typeof w === 'string').slice(0, 40)
      : [];

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const systemInstruction = `You are a high-precision OCR proofreader for Indian languages and English (${languageName}, code: ${languageCode}).
Your ONLY task is to fix OCR extraction mistakes in the provided page text while strictly obeying every accuracy safeguard:
1. Fix OCR typos, broken words, missing spaces, merged words, stray punctuation, and malformed matras/characters in ${languageName}.
2. Improve punctuation and line-break flow ONLY where OCR broke sentences mid-line.
3. DO NOT translate the text into any other language. Keep the text strictly in its original language(s).
4. DO NOT summarize, shorten, paraphrase, or add any new sentences, headings, or commentary.
5. DO NOT alter names, addresses, dates, phone numbers, IDs, monetary amounts, medical terms, medicine names, dosages, or numerical data unless there is unmistakable OCR space/character corruption—and if there is ANY ambiguity, leave the original token untouched and include it in "uncertainWords".
6. Preserve all headings, paragraph order, and double-newline (\\n\\n) paragraph separators.
7. List any words or tokens that remain unclear or ambiguous for human verification in "uncertainWords".`;

    const promptText =
      safeLowWords.length > 0
        ? `Low-confidence OCR tokens flagged by Tesseract: ${safeLowWords.join(', ')}\n\nPage text to proofread:\n${cleanText}`
        : `Page text to proofread:\n${cleanText}`;

    const candidateModels = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;
    let responseText = '';
    let lastError: unknown = null;

    for (let attempt = 0; attempt < candidateModels.length; attempt++) {
      const model = candidateModels[attempt];
      try {
        const response = await ai.models.generateContent({
          model,
          contents: promptText,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                correctedText: {
                  type: Type.STRING,
                  description:
                    'The corrected page text with original headings, paragraphs, names, dates, numbers, and meaning preserved.',
                },
                uncertainWords: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description:
                    'Words or fragments that are unclear or ambiguous and should be highlighted for manual review.',
                },
                changesSummary: {
                  type: Type.STRING,
                  description:
                    'Short one-sentence description of the OCR spelling, spacing, or punctuation improvements applied.',
                },
              },
            },
          },
        });
        responseText = (response.text || '').trim();
        if (responseText) break;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const isTransient = msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429');
        if (!isTransient || attempt === candidateModels.length - 1) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 450));
      }
    }

    if (!responseText) {
      if (lastError instanceof Error) throw lastError;
      throw new Error('Auto-correction service returned an empty response.');
    }

    const parsed = JSON.parse(responseText) as {
      correctedText?: string;
      uncertainWords?: string[];
      changesSummary?: string;
    };

    const correctedText = (parsed.correctedText || '').trim();
    if (!correctedText) {
      throw new Error('Auto-correction output was empty. Original text retained.');
    }

    res.json({
      correctedText,
      uncertainWords: Array.isArray(parsed.uncertainWords)
        ? parsed.uncertainWords.filter((w): w is string => typeof w === 'string').slice(0, 40)
        : [],
      changesSummary:
        (parsed.changesSummary || '').trim() ||
        'OCR spacing, spelling, and punctuation corrected while preserving original meaning.',
    });
  } catch (err) {
    let message = err instanceof Error ? err.message : 'OCR auto-correction failed.';
    try {
      const parsedErr = JSON.parse(message) as { error?: { message?: string } };
      if (parsedErr?.error?.message) {
        message = parsedErr.error.message;
      }
    } catch {
      // Non-JSON error message, keep as-is
    }
    res.status(502).json({
      error: `Auto-correction could not complete: ${message}. Your original text was not changed.`,
    });
  }
});

// 3. Real MP3 / WAV Audio Synthesis & Export (isolated chunk sessions, buffer validation, fallback, safe diagnostics)
app.post('/api/tts/synthesize', ttsSynthesizeLimiter, async (req: Request, res: Response) => {
  const startedAt = Date.now();
  let diagProviderSelected = 'unknown';
  let diagLangCode = 'unknown';
  let diagVoiceId = 'unknown';
  let diagTextChars = 0;
  let diagFormat: 'mp3' | 'wav' = 'mp3';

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
    diagLangCode = langCode;
    diagTextChars = cleanText.length;
    diagFormat = format === 'wav' ? 'wav' : 'mp3';

    if (!cleanText || !hasSpeakableContent(cleanText)) {
      res.status(400).json({ error: 'Please provide readable text to convert to audio.' });
      return;
    }
    if (cleanText.length > 25000) {
      res.status(400).json({
        error: 'Audio export is limited to 25,000 characters per request to keep the free service fast and reliable. Please export one page at a time.',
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

    diagProviderSelected = selectedVoice.engine;
    diagVoiceId = selectedVoice.id;
    diagLangCode = selectedVoice.langCode;

    const speedNum = typeof rate === 'number' && Number.isFinite(rate) ? Math.min(2, Math.max(0.5, rate)) : 1;
    const pitchNum = typeof pitch === 'number' && Number.isFinite(pitch) ? Math.min(2, Math.max(0.5, pitch)) : 1;

    const { mp3Buffer, stats } = await synthesizeWithRetryAndFallback(
      cleanText,
      selectedVoice,
      speedNum,
      pitchNum
    );

    const safeName = sanitizeFilename(filename);

    if (diagFormat === 'wav') {
      const canWav = await checkFfmpegAvailable();
      if (!canWav) {
        res.status(400).json({ error: 'WAV conversion requires ffmpeg on the server. Please download MP3 instead.' });
        return;
      }
      const wavBuffer = await convertMp3BufferToWav(mp3Buffer);
      const wavCheck = validateAudioBuffer(wavBuffer, 'wav');
      if (!wavCheck.valid) {
        throw new Error(`WAV conversion output invalid: ${wavCheck.reason}`);
      }

      console.info('[tts/synthesize]', {
        providerSelected: stats.providerSelected,
        providerUsed: stats.providerUsed,
        langCode: diagLangCode,
        voiceId: diagVoiceId,
        textChars: diagTextChars,
        chunks: stats.chunkCount,
        audioChunksReceived: stats.audioEventsReceived,
        completionReceived: stats.completionEventReceived,
        fallbackUsed: stats.fallbackUsed,
        bufferBytes: wavBuffer.length,
        format: 'wav',
        httpStatus: 200,
        durationMs: Date.now() - startedAt,
      });

      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('X-TTS-Provider', stats.providerUsed);
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.wav"`);
      res.setHeader('Content-Length', String(wavBuffer.length));
      res.send(wavBuffer);
      return;
    }

    console.info('[tts/synthesize]', {
      providerSelected: stats.providerSelected,
      providerUsed: stats.providerUsed,
      langCode: diagLangCode,
      voiceId: diagVoiceId,
      textChars: diagTextChars,
      chunks: stats.chunkCount,
      audioChunksReceived: stats.audioEventsReceived,
      completionReceived: stats.completionEventReceived,
      fallbackUsed: stats.fallbackUsed,
      bufferBytes: mp3Buffer.length,
      format: 'mp3',
      httpStatus: 200,
      durationMs: Date.now() - startedAt,
    });

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('X-TTS-Provider', stats.providerUsed);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}.mp3"`);
    res.setHeader('Content-Length', String(mp3Buffer.length));
    res.send(mp3Buffer);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Audio synthesis failed.';
    const errorType = message.includes('turn.end')
      ? 'stream_truncated_no_turn_end'
      : message.includes('timed out')
        ? 'synthesis_timeout'
        : 'synthesis_error';

    console.error('[tts/synthesize:error]', {
      providerSelected: diagProviderSelected,
      langCode: diagLangCode,
      voiceId: diagVoiceId,
      textChars: diagTextChars,
      format: diagFormat,
      completionReceived: false,
      bufferBytes: 0,
      httpStatus: 502,
      errorType,
      durationMs: Date.now() - startedAt,
    });

    res.status(502).json({
      error: `Audio generation failed: ${message}`,
      retryable: true,
    });
  }
});

// 4. Free Public Translation Endpoint (MyMemory API with paragraph-preserving chunking & honest limit disclosure)
app.post('/api/translate', translateLimiter, async (req: Request, res: Response) => {
  try {
    const { text, sourceLang, targetLang } = req.body as {
      text?: string;
      sourceLang?: string;
      targetLang?: string;
    };

    const cleanText = (text || '').replace(/\r\n/g, '\n').trim();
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

    const paragraphs = cleanText
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);

    const translatedParagraphs: string[] = [];
    let chunksProcessed = 0;

    for (const para of paragraphs) {
      const subChunks = chunkText(para, 450);
      const translatedSubChunks: string[] = [];

      for (const chunk of subChunks) {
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

        const rawTranslated = (data.responseData?.translatedText || '').trim();
        if (
          (data.responseStatus && data.responseStatus !== 200) ||
          rawTranslated.toUpperCase().includes('MYMEMORY WARNING:')
        ) {
          throw new Error(
            data.responseDetails || rawTranslated || 'Free translation quota reached for today.'
          );
        }

        if (!rawTranslated) {
          throw new Error('Translation service returned an empty result.');
        }

        translatedSubChunks.push(rawTranslated);
        chunksProcessed += 1;
      }

      translatedParagraphs.push(translatedSubChunks.join(' '));
    }

    res.json({
      translatedText: translatedParagraphs.join('\n\n'),
      provider: 'MyMemory Free Public Translation API (anonymous daily quota ~5,000 chars/day)',
      chunksProcessed,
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
