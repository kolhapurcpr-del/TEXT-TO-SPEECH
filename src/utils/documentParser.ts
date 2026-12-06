import mammoth from 'mammoth';
import * as pdfjsLib from 'pdfjs-dist';
import { createWorker } from 'tesseract.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export interface ExtractedPage {
  pageNumber: number;
  label: string;
  text: string;
  method: 'pdf-text' | 'pdf-ocr' | 'word' | 'image-ocr' | 'manual';
}

export interface DocumentExtractionResult {
  fileName: string;
  fileType: 'pdf' | 'word' | 'image';
  pages: ExtractedPage[];
  fullText: string;
  usedOcr: boolean;
}

export interface ExtractionProgress {
  stage: string;
  percent: number;
}

const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB

const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.jpg',
  '.jpeg',
  '.png',
]);

export function validateDocumentFile(file: File): void {
  const lower = file.name.toLowerCase();
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.')) : '';
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported file format "${ext || file.name}". Please upload PDF, DOC, DOCX, JPG, JPEG, or PNG.`
    );
  }
  if (file.size === 0) {
    throw new Error(`File "${file.name}" is empty.`);
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error(
      `File "${file.name}" exceeds the 15 MB safety limit (${(file.size / (1024 * 1024)).toFixed(1)} MB).`
    );
  }
}

async function runOcrOnImageSource(
  source: HTMLCanvasElement | File | Blob,
  ocrLangs: string,
  onProgress?: (pct: number) => void
): Promise<string> {
  const worker = await createWorker(ocrLangs, 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number' && onProgress) {
        onProgress(Math.round(m.progress * 100));
      }
    },
  });

  try {
    const result = await worker.recognize(source);
    return (result.data.text || '').trim();
  } finally {
    await worker.terminate();
  }
}

export async function extractPdfDocument(
  file: File,
  ocrLangs: string,
  forceOcr: boolean,
  onProgress?: (progress: ExtractionProgress) => void
): Promise<DocumentExtractionResult> {
  validateDocumentFile(file);
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const pages: ExtractedPage[] = [];
  let usedOcr = false;

  for (let i = 1; i <= pdf.numPages; i++) {
    onProgress?.({
      stage: `Reading PDF page ${i} of ${pdf.numPages}...`,
      percent: Math.round(((i - 1) / pdf.numPages) * 100),
    });

    const page = await pdf.getPage(i);
    let pageText = '';
    let method: 'pdf-text' | 'pdf-ocr' = 'pdf-text';

    if (!forceOcr) {
      const content = await page.getTextContent();
      const strings: string[] = [];
      let lastY: number | null = null;

      for (const item of content.items) {
        if ('str' in item) {
          const textItem = item as { str: string; transform?: number[] };
          const y = textItem.transform ? textItem.transform[5] : null;
          if (lastY !== null && y !== null && Math.abs(y - lastY) > 6) {
            strings.push('\n');
          }
          strings.push(textItem.str);
          if (y !== null) lastY = y;
        }
      }
      pageText = strings.join(' ').replace(/ +\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    }

    // Automatic OCR fallback for scanned PDF pages (fewer than 20 selectable chars)
    if (forceOcr || pageText.length < 20) {
      usedOcr = true;
      method = 'pdf-ocr';
      onProgress?.({
        stage: `Running OCR on scanned PDF page ${i} of ${pdf.numPages}...`,
        percent: Math.round(((i - 0.5) / pdf.numPages) * 100),
      });

      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext('2d');
      if (context) {
        await page.render({ canvasContext: context, viewport, canvas }).promise;
        const ocrText = await runOcrOnImageSource(canvas, ocrLangs, (pct) => {
          onProgress?.({
            stage: `OCR on page ${i}/${pdf.numPages} (${pct}%)`,
            percent: Math.round(((i - 1 + pct / 100) / pdf.numPages) * 100),
          });
        });
        if (ocrText.length > pageText.length) {
          pageText = ocrText;
        }
      }
    }

    pages.push({
      pageNumber: i,
      label: `Page ${i}`,
      text: pageText || `[No readable text detected on page ${i}]`,
      method,
    });
  }

  onProgress?.({ stage: 'PDF extraction complete', percent: 100 });

  return {
    fileName: file.name,
    fileType: 'pdf',
    pages,
    fullText: pages.map((p) => p.text).join('\n\n'),
    usedOcr,
  };
}

export async function extractWordDocument(
  file: File,
  onProgress?: (progress: ExtractionProgress) => void
): Promise<DocumentExtractionResult> {
  validateDocumentFile(file);
  const ext = file.name.toLowerCase().slice(file.name.lastIndexOf('.'));

  if (ext === '.docx') {
    onProgress?.({ stage: 'Extracting text from DOCX locally in your browser...', percent: 35 });
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer });
    const text = (result.value || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!text) {
      throw new Error('This DOCX file contains no readable text.');
    }
    onProgress?.({ stage: 'Word document extracted', percent: 100 });
    return {
      fileName: file.name,
      fileType: 'word',
      pages: [{ pageNumber: 1, label: 'Document', text, method: 'word' }],
      fullText: text,
      usedOcr: false,
    };
  }

  // Legacy binary .doc extraction via secure in-memory server endpoint
  onProgress?.({ stage: 'Extracting text from legacy .doc file...', percent: 45 });
  const formData = new FormData();
  formData.append('file', file);
  const response = await fetch('/api/extract-doc', {
    method: 'POST',
    body: formData,
  });

  const payload = (await response.json()) as { text?: string; error?: string };
  if (!response.ok || !payload.text) {
    throw new Error(payload.error || 'Could not extract text from .doc file.');
  }

  onProgress?.({ stage: 'Word document extracted', percent: 100 });
  return {
    fileName: file.name,
    fileType: 'word',
    pages: [{ pageNumber: 1, label: 'Document', text: payload.text, method: 'word' }],
    fullText: payload.text,
    usedOcr: false,
  };
}

export async function extractImagesWithOcr(
  files: File[],
  ocrLangs: string,
  onProgress?: (progress: ExtractionProgress) => void
): Promise<DocumentExtractionResult> {
  if (files.length === 0) {
    throw new Error('No images selected.');
  }

  const pages: ExtractedPage[] = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    validateDocumentFile(file);

    onProgress?.({
      stage: `Running OCR on image ${i + 1} of ${files.length} (${file.name})...`,
      percent: Math.round((i / files.length) * 100),
    });

    const text = await runOcrOnImageSource(file, ocrLangs, (pct) => {
      onProgress?.({
        stage: `Recognizing text in ${file.name} (${pct}%)`,
        percent: Math.round(((i + pct / 100) / files.length) * 100),
      });
    });

    pages.push({
      pageNumber: i + 1,
      label: files.length > 1 ? `Image ${i + 1}` : 'Image',
      text: text || `[No readable text detected in ${file.name}]`,
      method: 'image-ocr',
    });
  }

  onProgress?.({ stage: 'Image OCR complete', percent: 100 });

  return {
    fileName: files.length === 1 ? files[0].name : `${files.length} Images`,
    fileType: 'image',
    pages,
    fullText: pages.map((p) => p.text).join('\n\n'),
    usedOcr: true,
  };
}
