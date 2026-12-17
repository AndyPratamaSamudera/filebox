import { getPublicFile, verifyPublicPassword, publicDownloadUrl } from '../api.js?v=17';
import { iconSvg, fileIconName, logoSvg } from '../icons.js?v=17';

const esc = (str) => String(str ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fmtSize(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let size = bytes;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return `${size.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function fmtDate(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

// renderPublic shows a file shared with a public link. Visitors can only
// download it; a password-protected file asks for the same password first.
export async function renderPublic(app, token, onHome) {
  document.title = 'Shared file · FileBox';
  app.innerHTML = `
    <div class="public-page">
      <header class="public-top">
        <a class="brand" href="/" data-home>${logoSvg(26)}<span>FileBox</span></a>
      </header>
      <main class="public-main"><div class="public-card card" id="public-card"><div class="viewer-loading"><span class="spinner"></span>Loading…</div></div></main>
      <footer class="public-foot">Shared with FileBox · files are encrypted at rest</footer>
    </div>`;
  app.querySelector('[data-home]').addEventListener('click', (e) => { e.preventDefault(); onHome(); });
  const card = app.querySelector('#public-card');

  let file;
  try {
    file = await getPublicFile(token);
  } catch (e) {
    card.innerHTML = `
      <div class="public-missing">
        <div class="viewer-empty-icon">${iconSvg('link', 26)}</div>
        <h1>Link not available</h1>
        <p>${esc(e.message)}</p>
        <a class="btn btn-ghost" href="/" data-home2>Go to FileBox</a>
      </div>`;
    card.querySelector('[data-home2]').addEventListener('click', (ev) => { ev.preventDefault(); onHome(); });
    return;
  }

  document.title = `${file.name} · FileBox`;
  const kind = fileIconName(file);
  card.innerHTML = `
    <div class="public-file-icon ficon ficon-${kind}">${iconSvg(kind, 34)}</div>
    <h1 class="public-name" title="${esc(file.name)}">${esc(file.name)}</h1>
    <p class="public-meta">${fmtSize(file.size)}${file.created_at ? ` · Added ${esc(fmtDate(file.created_at))}` : ''}</p>
    <form class="public-form" id="public-form" method="post" action="${esc(publicDownloadUrl(token))}">
      ${file.is_locked ? `
        <div class="public-lock">${iconSvg('lock', 15)}<span>This file is password protected.</span></div>
        <div class="field">
          <label for="public-password">Password</label>
          <input class="input" id="public-password" name="password" type="password" autocomplete="off" required placeholder="Enter the file password" />
        </div>` : ''}
      <p class="public-error hidden" id="public-error" role="alert"></p>
      <button class="btn btn-primary btn-block" id="public-download" type="submit">${iconSvg('download', 17)} Download</button>
    </form>
    <p class="public-note">You can download this file only. Nothing else in the owner's FileBox is visible.</p>`;

  const form = card.querySelector('#public-form');
  const errorEl = card.querySelector('#public-error');
  const button = card.querySelector('#public-download');
  form.addEventListener('submit', async (e) => {
    if (!file.is_locked) {
      e.preventDefault();
      const a = document.createElement('a');
      a.href = publicDownloadUrl(token);
      a.download = file.name;
      document.body.append(a);
      a.click();
      a.remove();
      return;
    }
    // Check the password first so a wrong one shows a message here instead
    // of navigating to an error page; then let the form post download it.
    if (form.dataset.verified === '1') { form.dataset.verified = ''; return; }
    e.preventDefault();
    errorEl.classList.add('hidden');
    button.disabled = true;
    try {
      await verifyPublicPassword(token, form.password.value);
      form.dataset.verified = '1';
      form.requestSubmit();
      setTimeout(() => { form.password.value = ''; }, 500);
    } catch (err) {
      errorEl.textContent = err.message.charAt(0).toUpperCase() + err.message.slice(1);
      errorEl.classList.remove('hidden');
      form.password.focus();
    } finally {
      button.disabled = false;
    }
  });
}
