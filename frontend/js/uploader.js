/**
 * Daylight Photo Coach + Drag-and-Drop File Uploader with On-Device Image Compression.
 * Keeps up to 5 attachments (JPG, PNG, WEBP, PDF) well within the 25 MB Cloudflare Worker /
 * Resend budget while preserving PDF lab reports untouched.
 */

import { CONCIERGE_CONFIG } from '../config.js';
import { escapeHtml, formatBytes } from './dossier.js';

const { maxFiles, maxTotalBytes, maxImageDimensionPx, jpegQuality, allowedMimeTypes } =
  CONCIERGE_CONFIG.UPLOAD_LIMITS;

function isAllowedFile(file) {
  if (allowedMimeTypes.includes(file.type)) return true;
  const lower = (file.name || '').toLowerCase();
  return /\.(jpe?g|png|webp|pdf)$/.test(lower);
}

/**
 * Compresses oversized images client-side via <canvas>; leaves PDFs and small images untouched.
 */
async function optimizeFileIfImage(file) {
  if (!file.type || file.type === 'application/pdf' || !file.type.startsWith('image/')) {
    return { file, originalSize: file.size, optimized: false };
  }
  // Skip tiny images (< 450 KB)
  if (file.size < 450 * 1024) {
    return { file, originalSize: file.size, optimized: false };
  }

  try {
    const bitmap = await createImageBitmap(file);
    let { width, height } = bitmap;
    const maxDim = maxImageDimensionPx || 2048;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const outType = file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, outType, jpegQuality || 0.84));
    if (!blob || blob.size >= file.size) {
      return { file, originalSize: file.size, optimized: false };
    }

    const baseName = file.name.replace(/\.[^.]+$/, '');
    const ext = outType === 'image/webp' ? '.webp' : '.jpg';
    const optimizedFile = new File([blob], `${baseName}${ext}`, {
      type: outType,
      lastModified: Date.now(),
    });
    return { file: optimizedFile, originalSize: file.size, optimized: true };
  } catch {
    return { file, originalSize: file.size, optimized: false };
  }
}

function looksLikeReferenceDocument(file) {
  if (!file) return false;
  if (file.type === 'application/pdf') return true;
  const lower = String(file.name || '').toLowerCase();
  return /\.(pdf)$/.test(lower) || /(appraisal|invoice|receipt|schedule|estate|probate|policy|statement|report|cert|gia|agl|grs|ssef|gubelin|bill)/i.test(lower);
}

export function renderUploaderHtml(
  state,
  {
    label = 'Photos, Hallmarks & Lab Reports',
    referenceDocsSupported = false,
    defaultReferenceDoc = false,
    referenceNotice = '',
  } = {}
) {
  const totalBytes = state.attachments.reduce((acc, a) => acc + a.size, 0);
  const refCount = state.attachments.filter((a) => a.isReferenceDoc).length;

  return `
    <div class="field span-2">
      <div class="field-label-row">
        <label>${escapeHtml(label)}</label>
        <span class="field-hint">Up to ${maxFiles} files · JPG, PNG, WEBP, PDF · Max 25 MB total</span>
      </div>

      ${
        referenceDocsSupported
          ? `<div class="ref-doc-notice" role="note">
              <strong>Client-Supplied Reference Documents (Unverified):</strong>
              <span>${escapeHtml(
                referenceNotice ||
                  'You may upload prior third-party appraisals, purchase invoices, estate schedules, or supporting PDFs/images. All uploaded paperwork is logged strictly as unverified client-supplied reference material—never as Rayan Gems Inc. verified findings.'
              )}</span>
            </div>`
          : ''
      }

      <div class="photo-coach" aria-label="Daylight Photo Capture Guide">
        <div class="photo-tip">
          <span class="photo-tip-num">01 · LIGHTING</span>
          <strong>Indirect Daylight Only</strong>
          <p>Shoot near a bright window without camera flash so stone color and metal tone read naturally.</p>
        </div>
        <div class="photo-tip">
          <span class="photo-tip-num">02 · SCALE &amp; ANGLES</span>
          <strong>Top, Profile &amp; Scale</strong>
          <p>Place on plain white paper; include a coin or ruler nearby so proportions are immediately clear.</p>
        </div>
        <div class="photo-tip">
          <span class="photo-tip-num">03 · PROVENANCE</span>
          <strong>Hallmarks &amp; Prior Docs</strong>
          <p>Snap inside stamps/signatures or attach prior appraisals, invoices, or lab certificates as PDF/images.</p>
        </div>
      </div>

      <div
        class="dropzone"
        id="fileDropzone"
        data-ref-supported="${referenceDocsSupported ? '1' : '0'}"
        data-default-ref="${defaultReferenceDoc ? '1' : '0'}"
        tabindex="0"
        role="button"
        aria-label="Upload photos or reference documents"
      >
        <div class="dropzone-title">Drag &amp; drop photos, prior appraisals, invoices, or PDFs here, or tap to browse</div>
        <div class="dropzone-sub">
          Large mobile photos are automatically optimized on your device. Files are never stored publicly.
        </div>
        <input
          type="file"
          id="fileInputHidden"
          accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
          multiple
          hidden
        />
      </div>

      <div class="upload-meter">
        <span>${state.attachments.length} / ${maxFiles} files attached${
          referenceDocsSupported && refCount ? ` · ${refCount} unverified reference doc${refCount === 1 ? '' : 's'}` : ''
        }</span>
        <span>${formatBytes(totalBytes)} / 25 MB</span>
      </div>

      ${
        state.attachments.length
          ? `<ul class="file-list">
              ${state.attachments
                .map(
                  (att, idx) => `
                    <li class="file-row">
                      <div class="file-row-left">
                        ${
                          att.previewUrl
                            ? `<img class="file-thumb" src="${att.previewUrl}" alt="" />`
                            : `<div class="file-thumb">PDF</div>`
                        }
                        <div class="file-meta">
                          <div class="file-name">${escapeHtml(att.name)}</div>
                          <div class="file-size">
                            ${formatBytes(att.size)}${
                              att.optimized ? ` · optimized from ${formatBytes(att.originalSize)}` : ''
                            }${
                              att.isReferenceDoc ? ' · client_supplied_unverified reference doc' : ''
                            }
                          </div>
                        </div>
                      </div>
                      <div class="file-row-actions">
                        ${
                          referenceDocsSupported
                            ? `<button
                                type="button"
                                class="btn btn-sm ${att.isReferenceDoc ? 'btn-outline-gold' : 'btn-ghost'}"
                                data-toggle-ref-doc="${idx}"
                                title="Toggle whether this file is a prior appraisal, invoice, estate schedule, or supporting reference document"
                              >
                                ${att.isReferenceDoc ? '✓ Reference Doc (Unverified)' : 'Mark as Reference Doc'}
                              </button>`
                            : ''
                        }
                        <button type="button" class="btn btn-ghost btn-sm" data-remove-file="${idx}" aria-label="Remove file">Remove</button>
                      </div>
                    </li>
                  `
                )
                .join('')}
            </ul>`
          : ''
      }
    </div>
  `;
}

export function bindUploaderEvents(rootEl, state, { onChange, onNotify }) {
  const dropzone = rootEl.querySelector('#fileDropzone');
  const fileInput = rootEl.querySelector('#fileInputHidden');
  if (!dropzone || !fileInput) return;

  const refSupported = dropzone.dataset.refSupported === '1';
  const defaultRefDoc = dropzone.dataset.defaultRef === '1';

  async function handleFiles(fileList) {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;

    for (const rawFile of incoming) {
      if (state.attachments.length >= maxFiles) {
        onNotify(`Maximum of ${maxFiles} attachments reached. Additional photos can be sent via WhatsApp.`);
        break;
      }
      if (!isAllowedFile(rawFile)) {
        onNotify(`Skipped "${rawFile.name}" — only JPG, PNG, WEBP, and PDF files are supported.`);
        continue;
      }

      const { file, originalSize, optimized } = await optimizeFileIfImage(rawFile);
      const currentTotal = state.attachments.reduce((acc, a) => acc + a.size, 0);
      if (currentTotal + file.size > maxTotalBytes) {
        onNotify(`"${file.name}" exceeds the 25 MB combined email attachment limit.`);
        continue;
      }

      const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
      const isReferenceDoc = refSupported && (defaultRefDoc || looksLikeReferenceDocument(file));
      state.attachments.push({
        file,
        name: file.name,
        type: file.type || 'application/octet-stream',
        size: file.size,
        originalSize,
        optimized,
        previewUrl,
        isReferenceDoc,
        documentRole: isReferenceDoc ? 'reference_document' : 'item_photo',
        provenance: 'client_supplied_unverified',
      });
    }
    onChange();
  }

  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener('change', (e) => {
    handleFiles(e.target.files);
    fileInput.value = '';
  });

  ['dragenter', 'dragover'].forEach((ev) => {
    dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    });
  });
  ['dragleave', 'drop'].forEach((ev) => {
    dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
    });
  });
  dropzone.addEventListener('drop', (e) => handleFiles(e.dataTransfer?.files));

  rootEl.querySelectorAll('[data-toggle-ref-doc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.toggleRefDoc);
      const att = state.attachments[idx];
      if (!att) return;
      att.isReferenceDoc = !att.isReferenceDoc;
      att.documentRole = att.isReferenceDoc ? 'reference_document' : 'item_photo';
      att.provenance = 'client_supplied_unverified';
      onChange();
    });
  });

  rootEl.querySelectorAll('[data-remove-file]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.removeFile);
      const removed = state.attachments.splice(idx, 1)[0];
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      onChange();
    });
  });
}
