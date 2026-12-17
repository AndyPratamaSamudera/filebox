import { iconSvg, fileIconName } from './icons.js?v=17';
import { renderOffice, officeKinds } from './office.js?v=17';

// Keep in sync with editableExts in backend/internal/service/item_service.go.
export const EDITABLE_EXTS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'log', 'xml', 'yaml', 'yml', 'toml', 'ini', 'conf', 'cfg', 'env',
  'properties', 'sql', 'html', 'htm', 'css', 'scss', 'less', 'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'vue', 'svelte',
  'go', 'py', 'rb', 'php', 'java', 'kt', 'swift', 'dart', 'c', 'h', 'cpp', 'hpp', 'cs', 'rs', 'lua', 'r', 'pl', 'sh',
  'bash', 'zsh', 'bat', 'ps1', 'srt', 'vtt', 'tex', 'rst', 'adoc', 'gitignore', 'dockerfile',
]);
const MAX_TEXT = 5 * 1024 * 1024;
const MAX_OFFICE = 50 * 1024 * 1024;

const esc = (str) => String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function fileExt(item) {
  const name = item?.name || item?.item_name || '';
  return name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
}

export function viewerKind(item) {
  const mime = String(item?.mime || item?.item_mime || '').toLowerCase();
  const ext = fileExt(item);
  if (mime.startsWith('video/') || ['mp4', 'webm', 'ogv', 'mov', 'm4v', 'mkv'].includes(ext)) return 'video';
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac', 'weba'].includes(ext)) return 'audio';
  if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'].includes(ext)) return 'image';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (officeKinds[ext]) return 'office';
  if (EDITABLE_EXTS.has(ext) || mime.startsWith('text/')) return 'text';
  return '';
}

export function isEditable(item) {
  return EDITABLE_EXTS.has(fileExt(item));
}

function fmtSize(bytes) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let size = bytes;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return `${size.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/**
 * mountViewer renders the viewer for every kind except video into `el`.
 * ctx: { item, kind, url, password, canEdit, gallery, onNavigate(item), onClose(), onDownload(), fetchBytes(), saveContent(text), onSaved(item) }
 * Returns a cleanup function.
 */
export function mountViewer(el, ctx) {
  const { item, kind } = ctx;
  const name = item.name || item.item_name || 'File';
  const size = item.size || item.item_size || 0;
  const iconKind = fileIconName(item);
  const cleanups = [];
  let dirty = false;

  const extraActions = [];
  if (kind === 'pdf') extraActions.push(`<a class="action-btn" href="${esc(ctx.url)}" target="_blank" rel="noopener" title="Open in a new tab" aria-label="Open in a new tab">${iconSvg('external', 17)}</a>`);
  el.innerHTML = `
    <div class="viewer viewer-${kind || 'none'}" role="dialog" aria-label="${esc(name)}">
      <header class="viewer-head">
        <span class="viewer-icon ficon ficon-${iconKind}">${iconSvg(iconKind, 18)}</span>
        <div class="viewer-title"><h3 title="${esc(name)}">${esc(name)}</h3><small>${esc(fmtSize(size))}<span class="viewer-status" id="viewer-status"></span></small></div>
        <div class="viewer-actions">
          <span id="viewer-tools" class="viewer-tools"></span>
          ${extraActions.join('')}
          <button class="action-btn" id="viewer-download" title="Download" aria-label="Download">${iconSvg('download', 17)}</button>
          <button class="action-btn" id="viewer-close" title="Close (Esc)" aria-label="Close">${iconSvg('close', 18)}</button>
        </div>
      </header>
      <div class="viewer-body" id="viewer-body"><div class="viewer-loading"><span class="spinner"></span>Opening…</div></div>
    </div>`;

  const body = el.querySelector('#viewer-body');
  const tools = el.querySelector('#viewer-tools');
  const status = el.querySelector('#viewer-status');
  const setStatus = (text) => { status.textContent = text ? ` · ${text}` : ''; };
  const showError = (message) => {
    body.innerHTML = `<div class="viewer-empty"><div class="viewer-empty-icon">${iconSvg('alert', 26)}</div><h4>Could not open this file</h4><p>${esc(message)}</p><button class="btn btn-primary" id="viewer-err-dl">${iconSvg('download', 16)} Download instead</button></div>`;
    body.querySelector('#viewer-err-dl').addEventListener('click', ctx.onDownload);
  };

  const requestClose = () => {
    if (dirty && !confirm('You have unsaved changes. Close without saving?')) return;
    ctx.onClose();
  };
  el.querySelector('#viewer-close').addEventListener('click', requestClose);
  el.querySelector('#viewer-download').addEventListener('click', ctx.onDownload);
  const onBackdrop = (e) => { if (e.target === el) requestClose(); };
  el.addEventListener('click', onBackdrop);
  cleanups.push(() => el.removeEventListener('click', onBackdrop));
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); requestClose(); }
  };
  document.addEventListener('keydown', onKey);
  cleanups.push(() => document.removeEventListener('keydown', onKey));

  if (kind === 'image') mountImage(body, tools, ctx, cleanups, name);
  else if (kind === 'audio') mountAudio(body, ctx, name, iconKind);
  else if (kind === 'pdf') body.innerHTML = `<iframe class="viewer-pdf" src="${esc(ctx.url)}" title="${esc(name)}"></iframe>`;
  else if (kind === 'text') {
    mountText(body, tools, ctx, cleanups, {
      setStatus,
      setDirty: (v) => { dirty = v; },
      showError,
    });
  } else if (kind === 'office') {
    if (size > MAX_OFFICE) showError('This document is too large to preview in the browser.');
    else {
      ctx.fetchBytes()
        .then((buf) => renderOffice(fileExt(item), buf))
        .then((node) => { body.textContent = ''; body.append(node); setStatus('Preview · read only'); })
        .catch((e) => showError(e.message));
    }
  } else {
    body.innerHTML = `<div class="viewer-empty"><div class="viewer-empty-icon ficon ficon-${iconKind}">${iconSvg(iconKind, 30)}</div><h4>No preview for this file type</h4><p>Download the file to open it with an app on your device.</p><button class="btn btn-primary" id="viewer-dl2">${iconSvg('download', 16)} Download</button></div>`;
    body.querySelector('#viewer-dl2').addEventListener('click', ctx.onDownload);
  }

  return () => cleanups.forEach((fn) => fn());
}

function mountImage(body, tools, ctx, cleanups, name) {
  const gallery = ctx.gallery || [];
  const index = gallery.findIndex((g) => (g.path || g.item_path) === (ctx.item.path || ctx.item.item_path));
  body.innerHTML = `
    <div class="img-stage" id="img-stage">
      <img id="img-el" src="${esc(ctx.url)}" alt="${esc(name)}" draggable="false" />
      ${gallery.length > 1 && index > -1 ? `
        <button class="img-nav prev" id="img-prev" aria-label="Previous image">${iconSvg('chevronLeft', 22)}</button>
        <button class="img-nav next" id="img-next" aria-label="Next image">${iconSvg('chevronRight', 22)}</button>
        <span class="img-count">${index + 1} / ${gallery.length}</span>` : ''}
    </div>`;
  tools.innerHTML = `
    <button class="action-btn" id="img-out" title="Zoom out" aria-label="Zoom out">${iconSvg('zoomOut', 17)}</button>
    <button class="action-btn zoom-label" id="img-fit" title="Fit to screen">100%</button>
    <button class="action-btn" id="img-in" title="Zoom in" aria-label="Zoom in">${iconSvg('zoomIn', 17)}</button>`;
  const stage = body.querySelector('#img-stage');
  const img = body.querySelector('#img-el');
  const label = tools.querySelector('#img-fit');
  let scale = 1; let x = 0; let y = 0;
  const apply = () => {
    img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    label.textContent = `${Math.round(scale * 100)}%`;
    stage.classList.toggle('zoomed', scale > 1);
  };
  const zoom = (factor) => {
    scale = Math.min(8, Math.max(1, scale * factor));
    if (scale === 1) { x = 0; y = 0; }
    apply();
  };
  img.addEventListener('error', () => {
    stage.innerHTML = `<div class="viewer-empty"><h4>This image could not be displayed</h4><p>The format may not be supported by your browser.</p></div>`;
  });
  tools.querySelector('#img-in').addEventListener('click', () => zoom(1.4));
  tools.querySelector('#img-out').addEventListener('click', () => zoom(1 / 1.4));
  label.addEventListener('click', () => { scale = 1; x = 0; y = 0; apply(); });
  stage.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
  stage.addEventListener('dblclick', () => { if (scale > 1) { scale = 1; x = 0; y = 0; apply(); } else zoom(2); });
  let drag = null;
  stage.addEventListener('pointerdown', (e) => {
    if (scale <= 1 || e.target.closest('.img-nav')) return;
    drag = { sx: e.clientX - x, sy: e.clientY - y };
    stage.setPointerCapture(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => { if (drag) { x = e.clientX - drag.sx; y = e.clientY - drag.sy; apply(); } });
  stage.addEventListener('pointerup', () => { drag = null; });
  const go = (step) => {
    if (gallery.length < 2 || index < 0) return;
    ctx.onNavigate(gallery[(index + step + gallery.length) % gallery.length]);
  };
  body.querySelector('#img-prev')?.addEventListener('click', () => go(-1));
  body.querySelector('#img-next')?.addEventListener('click', () => go(1));
  let touchX = null;
  stage.addEventListener('touchstart', (e) => { if (scale === 1 && e.touches.length === 1) touchX = e.touches[0].clientX; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1);
  });
  const onKey = (e) => {
    if (e.key === 'ArrowLeft') go(-1);
    else if (e.key === 'ArrowRight') go(1);
    else if (e.key === '+' || e.key === '=') zoom(1.4);
    else if (e.key === '-') zoom(1 / 1.4);
  };
  document.addEventListener('keydown', onKey);
  cleanups.push(() => document.removeEventListener('keydown', onKey));
}

function mountAudio(body, ctx, name, iconKind) {
  body.innerHTML = `
    <div class="audio-card">
      <div class="audio-art ficon ficon-${iconKind}">${iconSvg('music', 44)}</div>
      <h4 title="${esc(name)}">${esc(name)}</h4>
      <audio id="audio-el" controls autoplay preload="metadata" src="${esc(ctx.url)}">Your browser cannot play this audio.</audio>
      <div class="audio-speed" role="group" aria-label="Playback speed">
        ${[0.75, 1, 1.25, 1.5, 2].map((s) => `<button type="button" data-speed="${s}" class="${s === 1 ? 'active' : ''}">${s}×</button>`).join('')}
      </div>
    </div>`;
  const audio = body.querySelector('#audio-el');
  audio.addEventListener('error', () => {
    body.querySelector('.audio-card').insertAdjacentHTML('beforeend', '<p class="muted small">This audio format cannot be played in your browser. Download it instead.</p>');
  });
  body.querySelectorAll('[data-speed]').forEach((btn) => btn.addEventListener('click', () => {
    audio.playbackRate = Number(btn.dataset.speed);
    body.querySelectorAll('[data-speed]').forEach((b) => b.classList.toggle('active', b === btn));
  }));
}

function mountText(body, tools, ctx, cleanups, { setStatus, setDirty, showError }) {
  const size = ctx.item.size || ctx.item.item_size || 0;
  if (size > MAX_TEXT) { showError('This file is larger than 5 MB. Download it to open it.'); return; }
  const editable = ctx.canEdit && isEditable(ctx.item);
  ctx.fetchBytes().then((buf) => {
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      showError('This file is not plain UTF-8 text.');
      return;
    }
    body.innerHTML = `
      <div class="editor">
        <div class="editor-gutter" id="editor-gutter" aria-hidden="true"></div>
        <textarea id="editor-text" class="editor-text" spellcheck="false" ${editable ? '' : 'readonly'} aria-label="File content"></textarea>
      </div>`;
    const area = body.querySelector('#editor-text');
    const gutter = body.querySelector('#editor-gutter');
    area.value = text;
    let saved = text;
    let wrap = false;
    const lines = () => {
      const n = area.value.split('\n').length;
      if (gutter.childElementCount !== n) gutter.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
      setStatus(`${n} line${n === 1 ? '' : 's'}${editable ? (area.value !== saved ? ' · Unsaved changes' : ' · Saved') : ' · Read only'}`);
    };
    const sync = () => { gutter.scrollTop = area.scrollTop; };
    area.addEventListener('scroll', sync);
    area.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && editable) {
        e.preventDefault();
        area.setRangeText('  ', area.selectionStart, area.selectionEnd, 'end');
        area.dispatchEvent(new Event('input'));
      }
    });
    tools.innerHTML = `
      <button class="action-btn" id="editor-wrap" title="Wrap long lines" aria-label="Wrap long lines">${iconSvg('wrap', 17)}</button>
      ${editable ? `<button class="btn btn-primary btn-sm" id="editor-save" disabled>${iconSvg('save', 14)} Save</button>` : ''}`;
    const saveBtn = tools.querySelector('#editor-save');
    tools.querySelector('#editor-wrap').addEventListener('click', (e) => {
      wrap = !wrap;
      area.classList.toggle('wrap', wrap);
      gutter.classList.toggle('hidden', wrap);
      e.currentTarget.classList.toggle('active', wrap);
    });
    const markDirty = () => {
      const isDirty = area.value !== saved;
      setDirty(isDirty);
      if (saveBtn) saveBtn.disabled = !isDirty;
      lines();
    };
    area.addEventListener('input', markDirty);
    const save = async () => {
      if (!editable || area.value === saved) return;
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';
      try {
        const updated = await ctx.saveContent(area.value);
        saved = area.value;
        ctx.onSaved?.(updated);
      } catch (err) {
        alert(`Could not save: ${err.message}`);
      } finally {
        saveBtn.innerHTML = `${iconSvg('save', 14)} Save`;
        markDirty();
      }
    };
    saveBtn?.addEventListener('click', save);
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    };
    document.addEventListener('keydown', onKey);
    cleanups.push(() => document.removeEventListener('keydown', onKey));
    lines();
    if (editable) area.focus();
  }).catch((e) => showError(e.message));
}
