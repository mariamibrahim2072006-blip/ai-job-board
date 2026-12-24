// Turning an uploaded CV file into plain text. PDF and DOCX go through a parser; plain text is
// read as-is. Anything else is refused rather than guessed at, and a file that yields no text
// says so instead of pretending it was read.

import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import mammoth from 'mammoth';

const MAX_BYTES = 4 * 1024 * 1024; // Vercel caps a request body at 4.5 MB; a CV is far smaller

export function kindOf(name) {
  const n = String(name || '').toLowerCase();
  if (n.endsWith('.pdf')) return 'pdf';
  if (n.endsWith('.docx')) return 'docx';
  if (n.endsWith('.doc')) return 'doc-legacy';
  if (n.endsWith('.txt') || n.endsWith('.md') || n.endsWith('.markdown')) return 'text';
  return 'unknown';
}

export async function extractText(buffer, fileName) {
  const kind = kindOf(fileName);
  if (!buffer || !buffer.length) throw new Error('The file is empty.');
  if (buffer.length > MAX_BYTES) throw new Error('The file is larger than 4 MB.');

  if (kind === 'pdf') {
    const out = await pdfParse(buffer);
    const text = tidy(out.text);
    if (!text) throw new Error('This PDF has no selectable text. If it is a scan, paste the text instead.');
    return { kind, text, pages: out.numpages || null };
  }
  if (kind === 'docx') {
    const out = await mammoth.extractRawText({ buffer });
    const text = tidy(out.value);
    if (!text) throw new Error('This DOCX has no readable text.');
    return { kind, text, pages: null };
  }
  if (kind === 'text') {
    const text = tidy(buffer.toString('utf8'));
    if (!text) throw new Error('The file has no readable text.');
    return { kind, text, pages: null };
  }
  if (kind === 'doc-legacy') {
    throw new Error('Old .doc files are not supported. Save the CV as .docx or PDF and upload it again.');
  }
  throw new Error('Unsupported file type. Upload a PDF, DOCX, .txt or .md file.');
}

function tidy(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter((l, i, all) => l || (i > 0 && all[i - 1]))
    .join('\n')
    .trim();
}
