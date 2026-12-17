// Read-only previews for Office Open XML files (docx, xlsx, pptx) without any
// third-party library: a tiny ZIP reader (using the browser's built-in
// DecompressionStream) plus renderers that build DOM nodes from the XML.
// All file text is inserted with textContent, never as HTML.

const MAX_ROWS = 1000;
const MAX_COLS = 60;

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// readZip returns a Map of entry name -> async () => Uint8Array.
export function readZip(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This file is not a valid Office document.');
  const count = view.getUint16(eocd + 10, true);
  let ptr = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    entries.set(name, async () => {
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localNameLen + localExtraLen;
      const data = bytes.subarray(start, start + compSize);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      throw new Error('Unsupported compression in document.');
    });
    ptr += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function readXml(zip, name) {
  const get = zip.get(name);
  if (!get) return null;
  const text = new TextDecoder().decode(await get());
  return new DOMParser().parseFromString(text, 'application/xml');
}

const byLocal = (node, local) => Array.from(node.getElementsByTagNameNS('*', local));
const childrenByLocal = (node, local) => Array.from(node.children).filter((c) => c.localName === local);
const attr = (node, local) => {
  if (!node) return null;
  for (const a of node.attributes) if (a.localName === local) return a.value;
  return null;
};
// relId returns the r:id attribute (relationship namespace), which can sit next
// to a plain "id" attribute on the same element.
const relId = (node) => {
  for (const a of node.attributes) if (a.localName === 'id' && (a.namespaceURI || '').includes('relationships')) return a.value;
  return null;
};
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

function resolvePath(base, target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

async function relsMap(zip, relsPath, basePath) {
  const doc = await readXml(zip, relsPath);
  const map = new Map();
  if (!doc) return map;
  for (const r of byLocal(doc, 'Relationship')) map.set(r.getAttribute('Id'), resolvePath(basePath, r.getAttribute('Target') || ''));
  return map;
}

/* ───────── Word ───────── */

function renderRuns(p, target) {
  for (const node of p.children) {
    if (node.localName === 'r') {
      const props = childrenByLocal(node, 'rPr')[0];
      const has = (n) => props && childrenByLocal(props, n).some((x) => attr(x, 'val') !== 'false' && attr(x, 'val') !== '0');
      for (const part of node.children) {
        if (part.localName === 't') {
          let span = el('span', null, part.textContent);
          if (has('b')) { const b = el('strong'); b.append(span); span = b; }
          if (has('i')) { const i = el('em'); i.append(span); span = i; }
          if (has('u')) { const u = el('u'); u.append(span); span = u; }
          if (has('strike')) { const s = el('s'); s.append(span); span = s; }
          target.append(span);
        } else if (part.localName === 'tab') target.append('\t');
        else if (part.localName === 'br' || part.localName === 'cr') target.append(el('br'));
        else if (part.localName === 'drawing' || part.localName === 'pict') target.append(el('span', 'doc-image', '[image]'));
      }
    } else if (node.localName === 'hyperlink' || node.localName === 'ins' || node.localName === 'smartTag') {
      renderRuns(node, target);
    }
  }
}

function renderParagraph(p) {
  const pPr = childrenByLocal(p, 'pPr')[0];
  const style = (attr(pPr && childrenByLocal(pPr, 'pStyle')[0], 'val') || '').toLowerCase();
  const isList = pPr && childrenByLocal(pPr, 'numPr').length > 0;
  const align = attr(pPr && childrenByLocal(pPr, 'jc')[0], 'val');
  let tag = 'p';
  const heading = style.match(/^heading\s?(\d)$/) || style.match(/^(title)$/);
  if (heading) tag = heading[1] === 'title' ? 'h1' : `h${Math.min(6, Number(heading[1]) + 1)}`;
  const node = el(isList ? 'li' : tag);
  if (align === 'center' || align === 'right') node.style.textAlign = align;
  renderRuns(p, node);
  if (!node.textContent.trim() && !node.querySelector('br')) node.append(el('br'));
  return node;
}

function renderBlocks(container, parent) {
  let list = null;
  for (const child of parent.children) {
    if (child.localName === 'p') {
      const node = renderParagraph(child);
      if (node.tagName === 'LI') {
        if (!list) { list = el('ul'); container.append(list); }
        list.append(node);
        continue;
      }
      list = null;
      container.append(node);
    } else if (child.localName === 'tbl') {
      list = null;
      const table = el('table', 'doc-table');
      for (const tr of childrenByLocal(child, 'tr')) {
        const row = el('tr');
        for (const tc of childrenByLocal(tr, 'tc')) {
          const cell = el('td');
          renderBlocks(cell, tc);
          row.append(cell);
        }
        table.append(row);
      }
      const wrap = el('div', 'doc-table-wrap');
      wrap.append(table);
      container.append(wrap);
    } else if (child.localName === 'sdt') {
      const content = childrenByLocal(child, 'sdtContent')[0];
      if (content) renderBlocks(container, content);
    }
  }
}

async function renderDocx(zip) {
  const doc = await readXml(zip, 'word/document.xml');
  if (!doc) throw new Error('This document has no readable content.');
  const body = byLocal(doc, 'body')[0];
  const page = el('article', 'doc-page');
  renderBlocks(page, body);
  const root = el('div', 'office-doc');
  root.append(page);
  return root;
}

/* ───────── Excel ───────── */

function colIndex(ref) {
  const letters = (ref.match(/^[A-Z]+/) || ['A'])[0];
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
function colName(i) {
  let s = '';
  for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}

async function renderXlsx(zip) {
  const wb = await readXml(zip, 'xl/workbook.xml');
  if (!wb) throw new Error('This workbook has no readable sheets.');
  const rels = await relsMap(zip, 'xl/_rels/workbook.xml.rels', 'xl/workbook.xml');
  const sharedDoc = await readXml(zip, 'xl/sharedStrings.xml');
  const shared = sharedDoc ? byLocal(sharedDoc, 'si').map((si) => byLocal(si, 't').map((t) => t.textContent).join('')) : [];
  const sheets = byLocal(wb, 'sheet').map((s) => ({ name: s.getAttribute('name') || 'Sheet', path: rels.get(relId(s)) }));

  const root = el('div', 'office-sheet');
  const tabs = el('div', 'sheet-tabs');
  const stage = el('div', 'sheet-stage');
  root.append(stage, tabs);

  const show = async (index) => {
    tabs.querySelectorAll('button').forEach((b, i) => b.classList.toggle('active', i === index));
    stage.textContent = '';
    const sheet = sheets[index];
    const doc = sheet?.path ? await readXml(zip, sheet.path) : null;
    if (!doc) { stage.append(el('p', 'muted', 'This sheet is empty.')); return; }
    const grid = [];
    let maxCol = 0;
    let truncated = false;
    for (const row of byLocal(doc, 'row')) {
      const r = Number(row.getAttribute('r') || grid.length + 1) - 1;
      if (r >= MAX_ROWS) { truncated = true; break; }
      for (const c of childrenByLocal(row, 'c')) {
        const ci = colIndex(c.getAttribute('r') || 'A');
        if (ci >= MAX_COLS) { truncated = true; continue; }
        const type = c.getAttribute('t');
        const v = childrenByLocal(c, 'v')[0]?.textContent ?? '';
        let value = v;
        if (type === 's') value = shared[Number(v)] ?? '';
        else if (type === 'inlineStr') value = byLocal(c, 't').map((t) => t.textContent).join('');
        else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
        (grid[r] ||= [])[ci] = value;
        if (value !== '' && ci + 1 > maxCol) maxCol = ci + 1;
      }
    }
    if (!grid.length || !maxCol) { stage.append(el('p', 'muted', 'This sheet is empty.')); return; }
    const table = el('table', 'sheet-table');
    const head = el('tr');
    head.append(el('th', 'corner', ''));
    for (let c = 0; c < maxCol; c++) head.append(el('th', null, colName(c)));
    table.append(head);
    for (let r = 0; r < grid.length; r++) {
      const tr = el('tr');
      tr.append(el('th', null, String(r + 1)));
      for (let c = 0; c < maxCol; c++) {
        const value = grid[r]?.[c] ?? '';
        const td = el('td', null, value);
        if (value !== '' && !Number.isNaN(Number(value))) td.className = 'num';
        tr.append(td);
      }
      table.append(tr);
    }
    stage.append(table);
    if (truncated) stage.append(el('p', 'muted small sheet-note', `Showing the first ${MAX_ROWS} rows and ${MAX_COLS} columns. Download the file to see everything.`));
  };

  sheets.forEach((s, i) => {
    const b = el('button', null, s.name);
    b.type = 'button';
    b.addEventListener('click', () => show(i));
    tabs.append(b);
  });
  if (sheets.length <= 1) tabs.classList.add('single');
  await show(0);
  return root;
}

/* ───────── PowerPoint ───────── */

async function renderPptx(zip) {
  const pres = await readXml(zip, 'ppt/presentation.xml');
  if (!pres) throw new Error('This presentation has no readable slides.');
  const rels = await relsMap(zip, 'ppt/_rels/presentation.xml.rels', 'ppt/presentation.xml');
  const ids = byLocal(pres, 'sldId').map((s) => rels.get(relId(s))).filter(Boolean);
  const root = el('div', 'office-slides');
  for (let i = 0; i < ids.length; i++) {
    const doc = await readXml(zip, ids[i]);
    const slide = el('section', 'slide');
    slide.append(el('span', 'slide-n', String(i + 1)));
    const body = el('div', 'slide-body');
    if (doc) {
      for (const sp of byLocal(doc, 'sp')) {
        const isTitle = byLocal(sp, 'ph').some((ph) => ['title', 'ctrTitle'].includes(ph.getAttribute('type')));
        for (const p of byLocal(sp, 'p')) {
          const text = byLocal(p, 't').map((t) => t.textContent).join('');
          if (!text.trim()) continue;
          body.append(el(isTitle ? 'h3' : 'p', null, text));
        }
      }
      if (byLocal(doc, 'pic').length) body.append(el('span', 'doc-image', `[${byLocal(doc, 'pic').length} image${byLocal(doc, 'pic').length > 1 ? 's' : ''}]`));
    }
    if (!body.childNodes.length) body.append(el('p', 'muted', 'No text on this slide.'));
    slide.append(body);
    root.append(slide);
  }
  if (!ids.length) root.append(el('p', 'muted', 'This presentation has no slides.'));
  return root;
}

export const officeKinds = { docx: renderDocx, docm: renderDocx, xlsx: renderXlsx, xlsm: renderXlsx, pptx: renderPptx, pptm: renderPptx };

// renderOffice builds a preview element for the given file extension.
export async function renderOffice(ext, buffer) {
  if (typeof DecompressionStream === 'undefined') throw new Error('Your browser is too old to preview this document. Download it instead.');
  const render = officeKinds[ext];
  if (!render) throw new Error('Preview is not available for this format.');
  return render(readZip(buffer));
}
