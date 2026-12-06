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
  originalText: string;
  undoHistory: string[];
  lowConfidenceWords: string[];
  uncertainWords: string[];
  correctionSummary?: string;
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

interface OcrOutput {
  text: string;
  lowConfidenceWords: string[];
}

async function runOcrOnImageSource(
  source: HTMLCanvasElement | File | Blob,
  ocrLangs: string,
  onProgress?: (pct: number) => void
): Promise<OcrOutput> {
  const worker = await createWorker(ocrLangs, 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number' && onProgress) {
        onProgress(Math.round(m.progress * 100));
      }
    },
  });

  try {
    const result = await worker.recognize(source, {}, { text: true, blocks: true });
    const lowSet = new Set<string>();

    if (result.data.blocks) {
      for (const block of result.data.blocks) {
        for (const para of block.paragraphs || []) {
          for (const line of para.lines || []) {
            for (const word of line.words || []) {
              const clean = (word.text || '').trim();
              if (clean.length >= 2 && word.confidence < 72) {
                lowSet.add(clean);
              }
            }
          }
        }
      }
    }

    // Preserve original line breaks and blank-line spacing from OCR output
    const rawText = (result.data.text || '').replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');
    return {
      text: rawText,
      lowConfidenceWords: Array.from(lowSet).slice(0, 40),
    };
  } finally {
    await worker.terminate();
  }
}

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  hasEOL: boolean;
}

interface VisualLine {
  y: number;
  minX: number;
  height: number;
  text: string;
}

/**
 * Reconstructs a PDF page while faithfully preserving original reading order,
 * indentation/heading positions, horizontal column spacing, line breaks, and
 * blank-line spacing between paragraphs.
 */
export function reconstructOrderedPdfPageText(items: unknown[]): string {
  const positioned: PositionedTextItem[] = [];
  const charWidths: number[] = [];

  for (const item of items) {
    if (item && typeof item === 'object' && 'str' in item) {
      const typed = item as {
        str: string;
        transform?: number[];
        width?: number;
        height?: number;
        hasEOL?: boolean;
      };
      const text = typed.str;
      if (!text && !typed.hasEOL) continue;
      const x = typed.transform ? typed.transform[4] : 0;
      const y = typed.transform ? typed.transform[5] : 0;
      const h = typed.height && typed.height > 0 ? typed.height : 11;
      const w = typeof typed.width === 'number' && typed.width > 0 ? typed.width : text.length * h * 0.48;
      if (text.trim().length > 0 && w > 0) {
        charWidths.push(w / Math.max(1, text.length));
      }
      positioned.push({ str: text, x, y, width: w, height: h, hasEOL: Boolean(typed.hasEOL) });
    }
  }

  if (positioned.length === 0) return '';

  charWidths.sort((a, b) => a - b);
  const avgCharWidth =
    charWidths.length > 0 ? Math.max(3.5, charWidths[Math.floor(charWidths.length / 2)]) : 5.5;

  // Sort strictly top-to-bottom (higher Y first in PDF coordinates), then left-to-right
  positioned.sort((a, b) => {
    const lineTolerance = Math.max(a.height, b.height) * 0.45;
    if (Math.abs(a.y - b.y) > lineTolerance) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  // Group into visual lines
  const lines: VisualLine[] = [];
  let currentLineItems: PositionedTextItem[] = [];
  let currentY = positioned[0].y;
  let currentHeight = positioned[0].height;

  const flushLine = () => {
    if (currentLineItems.length === 0) return;
    currentLineItems.sort((a, b) => a.x - b.x);

    let lineText = '';
    let prevEndX: number | null = null;
    let firstX = currentLineItems[0].x;

    for (const it of currentLineItems) {
      if (!it.str) continue;
      if (prevEndX === null) {
        lineText = it.str;
        firstX = it.x;
        prevEndX = it.x + it.width;
      } else {
        const gap = it.x - prevEndX;
        const alreadySpaced = /\s$/.test(lineText) || /^\s/.test(it.str);
        if (gap > avgCharWidth * 2.6) {
          const padCount = Math.min(12, Math.max(2, Math.round(gap / avgCharWidth)));
          lineText += ' '.repeat(padCount) + it.str.trimStart();
        } else if (!alreadySpaced && gap > avgCharWidth * 0.22) {
          lineText += ' ' + it.str;
        } else {
          lineText += it.str;
        }
        prevEndX = Math.max(prevEndX, it.x + it.width);
      }
    }

    const trimmedEnd = lineText.replace(/\s+$/, '');
    if (trimmedEnd.trim()) {
      lines.push({
        y: currentY,
        minX: firstX,
        height: currentHeight,
        text: trimmedEnd.trimStart(),
      });
    }
    currentLineItems = [];
  };

  for (const item of positioned) {
    const lineTol = Math.max(currentHeight, item.height) * 0.5;
    if (Math.abs(item.y - currentY) > lineTol) {
      flushLine();
      currentY = item.y;
      currentHeight = item.height;
    }
    if (item.str.trim()) {
      currentLineItems.push(item);
    }
  }
  flushLine();

  if (lines.length === 0) return '';

  // Estimate body left margin (prefer substantial lines so outliers don't skew indentation)
  const substantialX = lines
    .filter((l) => l.text.length >= 12)
    .map((l) => l.minX);
  const marginCandidates = substantialX.length > 0 ? substantialX : lines.map((l) => l.minX);
  const leftMarginX = Math.min(...marginCandidates);

  // Estimate typical single-line vertical step across the page
  const positiveSteps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const step = lines[i - 1].y - lines[i].y;
    if (step > 2 && step < Math.max(lines[i - 1].height, lines[i].height) * 2.2) {
      positiveSteps.push(step);
    }
  }
  positiveSteps.sort((a, b) => a - b);
  const typicalStep =
    positiveSteps.length > 0
      ? positiveSteps[Math.floor(positiveSteps.length * 0.4)]
      : lines[0].height * 1.35;

  // Assemble Display Text preserving visual indentation, line breaks, and blank-line spacing
  const outputChunks: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const indentPx = Math.max(0, line.minX - leftMarginX);
    const rawSpaces = Math.round(indentPx / avgCharWidth);
    const indentPrefix = rawSpaces >= 2 ? ' '.repeat(Math.min(28, rawSpaces)) : '';

    if (i > 0) {
      const prev = lines[i - 1];
      const verticalGap = prev.y - line.y;
      if (verticalGap > typicalStep * 2.2) {
        outputChunks.push('\n\n\n');
      } else if (verticalGap > typicalStep * 1.32) {
        outputChunks.push('\n\n');
      } else {
        outputChunks.push('\n');
      }
    }

    outputChunks.push(`${indentPrefix}${line.text}`);
  }

  return outputChunks.join('').replace(/^\n+|\n+$/g, '');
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
    let lowConfidenceWords: string[] = [];
    let method: 'pdf-text' | 'pdf-ocr' = 'pdf-text';

    if (!forceOcr) {
      const content = await page.getTextContent();
      pageText = reconstructOrderedPdfPageText(content.items);
    }

    // Automatic OCR fallback for scanned PDF pages (fewer than 20 selectable chars)
    if (forceOcr || pageText.trim().length < 20) {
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
        const ocrOut = await runOcrOnImageSource(canvas, ocrLangs, (pct) => {
          onProgress?.({
            stage: `OCR on page ${i}/${pdf.numPages} (${pct}%)`,
            percent: Math.round(((i - 1 + pct / 100) / pdf.numPages) * 100),
          });
        });
        if (ocrOut.text.length > pageText.length) {
          pageText = ocrOut.text;
          lowConfidenceWords = ocrOut.lowConfidenceWords;
        }
      }
    }

    const finalText = pageText || `[No readable text detected on page ${i}]`;
    pages.push({
      pageNumber: i,
      label: `Page ${i}`,
      text: finalText,
      originalText: finalText,
      undoHistory: [],
      lowConfidenceWords,
      uncertainWords: lowConfidenceWords,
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
    // Preserve original paragraph & blank-line spacing from Word document
    const text = (result.value || '').replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');
    if (!text.trim()) {
      throw new Error('This DOCX file contains no readable text.');
    }
    onProgress?.({ stage: 'Word document extracted', percent: 100 });
    return {
      fileName: file.name,
      fileType: 'word',
      pages: [
        {
          pageNumber: 1,
          label: 'Document',
          text,
          originalText: text,
          undoHistory: [],
          lowConfidenceWords: [],
          uncertainWords: [],
          method: 'word',
        },
      ],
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
    pages: [
      {
        pageNumber: 1,
        label: 'Document',
        text: payload.text,
        originalText: payload.text,
        undoHistory: [],
        lowConfidenceWords: [],
        uncertainWords: [],
        method: 'word',
      },
    ],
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

    const ocrOut = await runOcrOnImageSource(file, ocrLangs, (pct) => {
      onProgress?.({
        stage: `Recognizing text in ${file.name} (${pct}%)`,
        percent: Math.round(((i + pct / 100) / files.length) * 100),
      });
    });

    const finalText = ocrOut.text || `[No readable text detected in ${file.name}]`;
    pages.push({
      pageNumber: i + 1,
      label: files.length > 1 ? `Image ${i + 1}` : 'Image',
      text: finalText,
      originalText: finalText,
      undoHistory: [],
      lowConfidenceWords: ocrOut.lowConfidenceWords,
      uncertainWords: ocrOut.lowConfidenceWords,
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
