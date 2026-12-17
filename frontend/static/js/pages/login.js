import { auth } from '../auth.js?v=17';
import { iconSvg, logoSvg } from '../icons.js?v=17';
import { passwordInputHtml, bindPasswordToggles } from '../ui.js?v=17';

export function authAsideHtml() {
  return `
    <aside class="auth-aside" aria-hidden="true">
      <a class="landing-brand" href="/" data-link tabindex="-1">${logoSvg(30)}<span>FileBox</span></a>
      <div class="auth-aside-body">
      <div class="auth-aside-copy">
        <h2>Your files, on your own hardware.</h2>
        <ul>
          <li>${iconSvg('lock', 15)} Encrypted at rest with AES-256-GCM</li>
          <li>${iconSvg('upload', 15)} Chunked uploads for large files</li>
          <li>${iconSvg('users', 15)} Private sharing with friends</li>
        </ul>
      </div>
      <div class="auth-stack">
        <div class="mk-row"><span class="ficon ficon-folder">${iconSvg('folder', 15)}</span><span class="mk-name">Photos 2026</span><span class="mk-meta">128 items</span></div>
        <div class="mk-row"><span class="ficon ficon-pdf">${iconSvg('pdf', 15)}</span><span class="mk-name">quarterly-report.pdf</span><span class="mk-meta">840 KB</span></div>
        <div class="mk-row"><span class="ficon ficon-video">${iconSvg('video', 15)}</span><span class="mk-name">demo-recording.mp4</span><span class="mk-meta">312 MB</span></div>
      </div>
      </div>
      <p class="auth-aside-foot">Self-hosted · Your data stays on your server.</p>
    </aside>`;
}

export function renderLogin(container, onLogin) {
  container.innerHTML = `
    <div class="auth-page">
      ${authAsideHtml()}
      <main class="auth-main">
        <div class="auth-top">
          <a class="landing-brand auth-mobile-brand" href="/" data-link>${logoSvg(26)}<span>FileBox</span></a>
          <a class="auth-back" href="/" data-link>${iconSvg('arrowLeft', 15)} Home</a>
        </div>
        <div class="auth-card">
          <div class="auth-head">
            <h1>Sign in</h1>
            <p>Welcome back. Enter your details to open your files.</p>
          </div>
          <form id="login-form" class="auth-form">
            <div class="field">
              <label class="input-label" for="login-email">Email</label>
              <input class="input" type="email" id="login-email" name="email" placeholder="you@example.com" autocomplete="email" required />
            </div>
            ${passwordInputHtml({ id: 'login-password', name: 'password', label: 'Password', placeholder: 'Your password', required: true })}
            <button class="btn btn-primary btn-block btn-large" type="submit">Sign in</button>
          </form>
          <div id="login-error" class="alert alert-error hidden"></div>
          <p class="auth-footer">New to FileBox? <a href="/register" data-link>Create an account</a></p>
        </div>
      </main>
    </div>
  `;

  const form = container.querySelector('#login-form');
  const errorEl = container.querySelector('#login-error');
  bindPasswordToggles(container);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.classList.add('hidden');
    const email = form.email.value.trim();
    const password = form.password.value;

    try {
      const res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.message || 'login failed');
      const { access_token, refresh_token } = json.data.tokens;
      auth.apply(access_token, refresh_token, json.data.user);
      if (json.data.api_key) {
        showApiKeyModal(container, json.data.api_key, onLogin);
      } else {
        onLogin();
      }
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.classList.remove('hidden');
    }
  });
}

function showApiKeyModal(container, apiKey, onClose) {
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.innerHTML = `
    <div class="modal card api-key-modal">
      <h3>Your API key</h3>
      <p class="muted">A default API key has been generated for you. Copy it now — it won't be shown again.</p>
      <div class="api-key-box">
        <input class="input" type="text" id="api-key-value" value="${apiKey}" readonly />
        <button class="btn btn-sm btn-ghost" id="copy-api-key">Copy</button>
      </div>
      <div class="modal-actions">
        <button class="btn btn-primary" id="close-api-key">Continue</button>
      </div>
    </div>
  `;
  container.appendChild(modal);
  const input = modal.querySelector('#api-key-value');
  modal.querySelector('#copy-api-key').addEventListener('click', () => {
    input.select();
    navigator.clipboard.writeText(input.value).catch(() => {});
  });
  modal.querySelector('#close-api-key').addEventListener('click', () => {
    modal.remove();
    onClose();
  });
}
