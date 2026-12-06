# TEXT TO SPEECH

**Tagline:** *Every Document. Every Indian Language. Every Voice.*

A 100% free, no-login, privacy-first multilingual Text-to-Speech web application supporting document upload (PDF, DOC, DOCX, JPG, JPEG, PNG, scanned PDFs, and multiple images), OCR, Indian language translation, browser speech playback, and genuine MP3/WAV audio export.

---

## Features

- **100% Free Public Access**: No login, no account creation, no subscription, and no locked features.
- **Multi-Format Document Reader**:
  - **PDF**: Client-side text extraction and page-by-page navigation via `pdfjs-dist`. Scanned image-only PDF pages automatically render to canvas for OCR.
  - **Word (`.docx` & `.doc`)**: `.docx` extracted locally in the browser via `mammoth`; legacy binary `.doc` extracted in memory on the server via `word-extractor` with zero disk retention.
  - **Images & Camera Capture (`.jpg`, `.jpeg`, `.png`)**: Client-side OCR via `tesseract.js` supporting multi-image batch processing and live camera capture.
- **22 Scheduled Indian Languages + Indian English**:
  - Hindi, Marathi, Bengali, Gujarati, Punjabi, Tamil, Telugu, Kannada, Malayalam, Odia, Assamese, Urdu, Sanskrit, Kashmiri, Konkani, Sindhi, Manipuri, Bodo, Dogri, Santali, Maithili, Nepali, plus Indian English.
  - Displays each language in its native script and checks real browser `speechSynthesis` voice availability and server neural audio availability.
- **Text-to-Speech Controls**:
  - Play, Pause, Resume, Stop, Previous/Next paragraph, speed (`0.5x`–`2.0x`), pitch (`0.5`–`2.0`), live word/sentence/paragraph highlighting, page-by-page reading, reading progress bar, and local resume memory.
- **Translation Between Indian Languages**:
  - Supports Marathi ↔ Hindi, English → Marathi, and other supported language pairs via the free public MyMemory API (clearly disclosing the anonymous ~5,000 characters/day limit).
- **Genuine Audio Download (MP3 & WAV)**:
  - Generates real MP3 audio via Microsoft Edge Read Aloud neural voices and Google TTS (for Punjabi), with optional PCM WAV conversion via `ffmpeg`. Supports custom filenames, full narration or selected paragraphs, inline playback, and Web Share API sharing.

---

## Local Development

### Prerequisites
- **Node.js 20+** (Node 22 recommended)
- **ffmpeg** (optional on system PATH — enables `.wav` audio export alongside `.mp3`)

### Setup & Run

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

### Production Build

```bash
npm run build
NODE_ENV=production npm start
```

---

## Publishing the Website

Because this website includes both a React/Vite frontend and a Node.js Express backend (for `.doc` extraction, free server-side MP3/WAV audio generation, translation proxying, and source ZIP download), deploy it to any Node.js hosting provider with HTTPS enabled:

1. **Google Cloud Run (Public Unauthenticated HTTPS)**
   - A production `Dockerfile` (with Node.js 22 and `ffmpeg` pre-installed) and `/api/health` endpoint are included in the root directory.
   - Deploy from Google Cloud Shell or any authenticated terminal with:
     ```bash
     gcloud run deploy text-to-speech --source . --region asia-southeast1 --allow-unauthenticated
     ```
   - Cloud Run provisions a permanent public HTTPS `*.run.app` URL accessible without login.
2. **Render / Railway / Fly.io**
   - Connect your repository, set **Build Command** to `npm install && npm run build`, and **Start Command** to `NODE_ENV=production npm start`.
   - HTTPS is provisioned automatically.
3. **Ubuntu / Debian VPS with Nginx**
   - Install Node.js 22 and `ffmpeg`.
   - Run `npm ci && npm run build` and supervise `NODE_ENV=production PORT=3000 npm start` with `pm2` or `systemd`.
   - Put Nginx in front with a Let's Encrypt TLS certificate (`certbot`) to serve over HTTPS.

---

## Privacy & Security

- PDF, DOCX, and image OCR processing execute locally inside the user's browser whenever possible.
- Legacy `.doc` uploads and audio synthesis requests are processed strictly in memory (with temporary WAV conversion files immediately unlinked after streaming).
- No user documents or audio files are stored permanently on the server.
