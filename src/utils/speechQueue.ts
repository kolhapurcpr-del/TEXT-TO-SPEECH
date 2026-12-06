import { isSubstantialEnglishSegment, isSubstantialIndicSegment } from './languageDetect';

export interface SpeechChunk {
  index: number;
  text: string;
  paragraphIndex: number;
  /** Character offset in the clean audio block text */
  startInParagraph: number;
  /** Exact inclusive start character index in the original untouched Display Text */
  docStart: number;
  /** Exact exclusive end character index in the original untouched Display Text */
  docEnd: number;
  pauseAfterMs: number;
  langCode?: string;
}

export interface MixedLanguageChunkOptions {
  primaryLangCode: string;
  secondaryLangCode?: string;
}

interface CleanBlock {
  paragraphIndex: number;
  cleanText: string;
  docStart: number;
  docEnd: number;
  isHeading: boolean;
}

/**
 * Strips decorative formatting symbols (horizontal rules, markdown headers,
 * bullet glyphs, repeated punctuation dividers) so the audio engine never
 * reads formatting characters aloud, while keeping every real word intact.
 */
export function cleanLineForAudio(line: string): string {
  let cleaned = line.trim();
  if (!cleaned) return '';

  // Skip pure divider/ornament lines (e.g. "---", "===", "***", "___", "•••")
  if (/^[-=*_~•·.|/\\]{2,}$/.test(cleaned)) {
    return '';
  }

  // Strip leading markdown headings (#) and bullet markers (•, ▪, ◦, *, -)
  cleaned = cleaned
    .replace(/^#{1,6}\s+/, '')
    .replace(/^[•▪◦●○■□❖➤➢►]+\s*/, '')
    .replace(/^[-*]\s+(?=\S)/, '')
    .replace(/\|+/g, ' ')
    .replace(/[_~]{2,}/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return cleaned;
}

function isLikelyHeadingBlock(rawBlock: string, cleanText: string): boolean {
  if (!cleanText || cleanText.length > 85) return false;
  if (/[।.!?؟۔,]$/.test(cleanText)) return false;
  const lineCount = rawBlock.split('\n').filter((l) => l.trim()).length;
  if (lineCount > 2) return false;
  const wordCount = cleanText.split(/\s+/).filter(Boolean).length;
  return wordCount <= 10;
}

/**
 * Converts untouched Display Text (which preserves blank lines, line breaks, and
 * indentation) into clean Audio Reading Blocks with natural storybook wrapping,
 * while tracking exact [docStart, docEnd) offsets back into Display Text.
 */
export function extractAudioBlocks(displayText: string): CleanBlock[] {
  const normalized = displayText.replace(/\r\n/g, '\n');
  if (!normalized.trim()) return [];

  const blocks: CleanBlock[] = [];
  // Split visual blocks on blank lines (1 or more blank lines), tracking exact character indices
  const separatorRegex = /\n[ \t]*(?:\n[ \t]*)+/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  const processSlice = (rawSlice: string, sliceStart: number) => {
    const trimmedLeading = rawSlice.length - rawSlice.trimStart().length;
    const trimmedTrailing = rawSlice.length - rawSlice.trimEnd().length;
    const coreStart = sliceStart + trimmedLeading;
    const coreEnd = sliceStart + rawSlice.length - trimmedTrailing;
    if (coreEnd <= coreStart) return;

    const rawLines = rawSlice.trim().split('\n');
    const cleanLines: string[] = [];

    for (const rl of rawLines) {
      const cl = cleanLineForAudio(rl);
      if (cl) cleanLines.push(cl);
    }

    if (cleanLines.length === 0) return;

    // Join soft-wrapped visual lines inside the same paragraph cleanly
    let combined = cleanLines[0];
    for (let i = 1; i < cleanLines.length; i++) {
      const next = cleanLines[i];
      if (combined.endsWith('-') && !combined.endsWith(' -')) {
        combined = combined.slice(0, -1) + next;
      } else {
        combined = `${combined} ${next}`;
      }
    }

    const cleanText = combined.replace(/\s{2,}/g, ' ').trim();
    if (!cleanText) return;

    blocks.push({
      paragraphIndex: blocks.length,
      cleanText,
      docStart: coreStart,
      docEnd: coreEnd,
      isHeading: isLikelyHeadingBlock(rawSlice.trim(), cleanText),
    });
  };

  while ((match = separatorRegex.exec(normalized)) !== null) {
    processSlice(normalized.slice(lastIdx, match.index), lastIdx);
    lastIdx = match.index + match[0].length;
  }
  processSlice(normalized.slice(lastIdx), lastIdx);

  return blocks;
}

/**
 * Produces a single continuous Audio Reading Text string (clean, natural storybook
 * narration without formatting artifacts or blank-line gaps) from Display Text.
 */
export function buildAudioReadingText(displayText: string): string {
  const blocks = extractAudioBlocks(displayText);
  return blocks.map((b) => b.cleanText).join('\n\n');
}

function resolveSegmentLang(
  text: string,
  options?: MixedLanguageChunkOptions
): string | undefined {
  if (!options) return undefined;
  const { primaryLangCode, secondaryLangCode } = options;
  if (!secondaryLangCode || secondaryLangCode === primaryLangCode) {
    return primaryLangCode;
  }

  if (primaryLangCode !== 'en' && secondaryLangCode === 'en') {
    if (isSubstantialEnglishSegment(text)) {
      return 'en';
    }
    return primaryLangCode;
  }

  if (primaryLangCode === 'en' && secondaryLangCode !== 'en') {
    if (isSubstantialIndicSegment(text)) {
      return secondaryLangCode;
    }
    return 'en';
  }

  return primaryLangCode;
}

/**
 * Builds one unified continuous audiobook reading queue for a complete page.
 * - Preserves original sentence and paragraph order without skipping or repeating.
 * - Reads cleanly across consecutive paragraphs inside safe engine chunk limits so
 *   short/medium pages play as a single unbroken audio stream and long pages
 *   continue automatically across internal sentence-aware chunks.
 * - Adds natural pauses: ~85ms sentence chunk, ~220ms paragraph, ~380ms heading.
 */
export function buildPageSpeechChunks(
  displayText: string,
  maxChunkChars: number,
  mixedOptions?: MixedLanguageChunkOptions
): { paragraphs: string[]; chunks: SpeechChunk[] } {
  const blocks = extractAudioBlocks(displayText);
  if (blocks.length === 0) {
    return { paragraphs: [], chunks: [] };
  }

  const paragraphs = blocks.map((b) => b.cleanText);
  const chunks: SpeechChunk[] = [];
  const isBilingual = Boolean(
    mixedOptions?.secondaryLangCode &&
      mixedOptions.secondaryLangCode !== mixedOptions.primaryLangCode
  );

  // For single-language pages (especially Neural Stream with larger chunk limits),
  // pack consecutive non-heading paragraphs together up to maxChunkChars so the
  // entire page plays smoothly in as few audio requests as possible—even 1 stream!
  if (!isBilingual && maxChunkChars >= 600) {
    let groupedText = '';
    let groupDocStart = blocks[0].docStart;
    let groupDocEnd = blocks[0].docEnd;
    let groupParaIdx = 0;

    const flushGroup = (isLastBlock: boolean, lastBlockWasHeading: boolean) => {
      if (!groupedText.trim()) return;
      chunks.push({
        index: chunks.length,
        text: groupedText.trim(),
        paragraphIndex: groupParaIdx,
        startInParagraph: 0,
        docStart: groupDocStart,
        docEnd: groupDocEnd,
        pauseAfterMs: isLastBlock ? 0 : lastBlockWasHeading ? 380 : 220,
        langCode: mixedOptions?.primaryLangCode,
      });
      groupedText = '';
    };

    for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
      const block = blocks[bIdx];
      // Ensure headings end cleanly so the TTS engine gives a natural breath after headings
      const spokenBlock =
        block.isHeading && !/[।.!?؟۔:,]$/.test(block.cleanText)
          ? `${block.cleanText}.`
          : block.cleanText;

      const candidate = groupedText ? `${groupedText}\n\n${spokenBlock}` : spokenBlock;

      if (candidate.length <= maxChunkChars) {
        if (!groupedText) {
          groupDocStart = block.docStart;
          groupParaIdx = block.paragraphIndex;
        }
        groupedText = candidate;
        groupDocEnd = block.docEnd;
        continue;
      }

      if (groupedText) {
        flushGroup(false, blocks[bIdx - 1].isHeading);
      }

      if (spokenBlock.length <= maxChunkChars) {
        groupedText = spokenBlock;
        groupDocStart = block.docStart;
        groupDocEnd = block.docEnd;
        groupParaIdx = block.paragraphIndex;
        continue;
      }

      // Single block exceeds maxChunkChars: split on sentence boundaries cleanly
      const sentenceRegex = /[^।.!?؟۔]+(?:[।.!?؟۔]+|$)/g;
      const rawSentences = block.cleanText.match(sentenceRegex) || [block.cleanText];
      let sentBuf = '';
      for (const seg of rawSentences) {
        const s = seg.trim();
        if (!s) continue;
        if ((sentBuf ? `${sentBuf} ${s}` : s).length <= maxChunkChars) {
          sentBuf = sentBuf ? `${sentBuf} ${s}` : s;
        } else {
          if (sentBuf) {
            chunks.push({
              index: chunks.length,
              text: sentBuf,
              paragraphIndex: block.paragraphIndex,
              startInParagraph: 0,
              docStart: block.docStart,
              docEnd: block.docEnd,
              pauseAfterMs: 85,
              langCode: mixedOptions?.primaryLangCode,
            });
          }
          if (s.length <= maxChunkChars) {
            sentBuf = s;
          } else {
            const words = s.split(/\s+/);
            let wBuf = '';
            for (const w of words) {
              if ((wBuf ? `${wBuf} ${w}` : w).length <= maxChunkChars) {
                wBuf = wBuf ? `${wBuf} ${w}` : w;
              } else {
                if (wBuf) {
                  chunks.push({
                    index: chunks.length,
                    text: wBuf,
                    paragraphIndex: block.paragraphIndex,
                    startInParagraph: 0,
                    docStart: block.docStart,
                    docEnd: block.docEnd,
                    pauseAfterMs: 50,
                    langCode: mixedOptions?.primaryLangCode,
                  });
                }
                wBuf = w;
              }
            }
            sentBuf = wBuf;
          }
        }
      }
      if (sentBuf) {
        chunks.push({
          index: chunks.length,
          text: sentBuf,
          paragraphIndex: block.paragraphIndex,
          startInParagraph: 0,
          docStart: block.docStart,
          docEnd: block.docEnd,
          pauseAfterMs: bIdx < blocks.length - 1 ? (block.isHeading ? 380 : 220) : 0,
          langCode: mixedOptions?.primaryLangCode,
        });
      }
    }

    if (groupedText) {
      flushGroup(true, blocks[blocks.length - 1].isHeading);
    } else if (chunks.length > 0) {
      chunks[chunks.length - 1].pauseAfterMs = 0;
    }

    return { paragraphs, chunks };
  }

  // Fine-grained sentence/paragraph chunks (for Browser Web Speech ~250 char limit or mixed-language pages)
  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx];
    const para = block.cleanText;
    const isLastBlock = bIdx === blocks.length - 1;
    const blockEndPause = isLastBlock ? 0 : block.isHeading ? 380 : 220;

    const hasMixedInlineSentences =
      isBilingual &&
      !isSubstantialEnglishSegment(para) &&
      /[a-zA-Z]{2,}/.test(para) &&
      /[\u0900-\u0DFF\u0600-\u06FF\uABC0-\uABFF\u1C50-\u1C7F]/.test(para);

    if (para.length <= maxChunkChars && !hasMixedInlineSentences) {
      chunks.push({
        index: chunks.length,
        text: para,
        paragraphIndex: block.paragraphIndex,
        startInParagraph: 0,
        docStart: block.docStart,
        docEnd: block.docEnd,
        pauseAfterMs: blockEndPause,
        langCode: resolveSegmentLang(para, mixedOptions),
      });
      continue;
    }

    const sentenceRegex = /[^।.!?؟۔]+(?:[।.!?؟۔]+|$)/g;
    const rawSentences = para.match(sentenceRegex) || [para];

    let buffer = '';
    let bufferStart = 0;
    let bufferLang: string | undefined = mixedOptions?.primaryLangCode;
    let cursor = 0;

    const pushBuffer = (isParagraphEnd: boolean) => {
      const trimmed = buffer.trim();
      if (!trimmed) return;
      const actualStart = para.indexOf(trimmed, bufferStart);
      chunks.push({
        index: chunks.length,
        text: trimmed,
        paragraphIndex: block.paragraphIndex,
        startInParagraph: actualStart >= 0 ? actualStart : bufferStart,
        docStart: block.docStart,
        docEnd: block.docEnd,
        pauseAfterMs: isParagraphEnd ? blockEndPause : 85,
        langCode: bufferLang,
      });
      buffer = '';
    };

    for (let sIdx = 0; sIdx < rawSentences.length; sIdx++) {
      const segment = rawSentences[sIdx];
      const trimmedSeg = segment.trim();
      const segPos = para.indexOf(trimmedSeg, cursor);
      if (segPos >= 0) {
        cursor = segPos + trimmedSeg.length;
      }
      if (!trimmedSeg) continue;

      const segLang = resolveSegmentLang(trimmedSeg, mixedOptions);
      const canMergeSameLang = !buffer || !isBilingual || segLang === bufferLang;

      if (
        canMergeSameLang &&
        (buffer ? `${buffer} ${trimmedSeg}` : trimmedSeg).length <= maxChunkChars
      ) {
        if (!buffer) {
          bufferStart = segPos >= 0 ? segPos : bufferStart;
          bufferLang = segLang;
        }
        buffer = buffer ? `${buffer} ${trimmedSeg}` : trimmedSeg;
        continue;
      }

      if (buffer) {
        pushBuffer(false);
      }

      if (trimmedSeg.length <= maxChunkChars) {
        buffer = trimmedSeg;
        bufferStart = segPos >= 0 ? segPos : 0;
        bufferLang = segLang;
        continue;
      }

      const words = trimmedSeg.split(/\s+/);
      let wordBuffer = '';
      let wordStart = segPos >= 0 ? segPos : 0;

      for (const word of words) {
        const candidate = wordBuffer ? `${wordBuffer} ${word}` : word;
        if (candidate.length <= maxChunkChars) {
          wordBuffer = candidate;
        } else {
          if (wordBuffer) {
            chunks.push({
              index: chunks.length,
              text: wordBuffer,
              paragraphIndex: block.paragraphIndex,
              startInParagraph: wordStart,
              docStart: block.docStart,
              docEnd: block.docEnd,
              pauseAfterMs: 50,
              langCode: segLang,
            });
            wordStart += wordBuffer.length + 1;
          }
          if (word.length > maxChunkChars) {
            for (let i = 0; i < word.length; i += maxChunkChars) {
              chunks.push({
                index: chunks.length,
                text: word.slice(i, i + maxChunkChars),
                paragraphIndex: block.paragraphIndex,
                startInParagraph: wordStart + i,
                docStart: block.docStart,
                docEnd: block.docEnd,
                pauseAfterMs: 35,
                langCode: segLang,
              });
            }
            wordBuffer = '';
            wordStart += word.length + 1;
          } else {
            wordBuffer = word;
          }
        }
      }

      if (wordBuffer) {
        buffer = wordBuffer;
        bufferStart = wordStart;
        bufferLang = segLang;
      }
    }

    if (buffer) {
      pushBuffer(true);
    } else if (
      chunks.length > 0 &&
      chunks[chunks.length - 1].paragraphIndex === block.paragraphIndex
    ) {
      chunks[chunks.length - 1].pauseAfterMs = blockEndPause;
    }
  }

  return { paragraphs, chunks };
}
