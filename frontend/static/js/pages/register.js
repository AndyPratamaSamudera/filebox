import { auth } from '../auth.js?v=16';
import { iconSvg, logoSvg } from '../icons.js?v=16';
import { passwordInputHtml, bindPasswordToggles } from '../ui.js?v=16';
import { authAsideHtml } from './login.js?v=16';

export function renderRegister(container, onRegistered) {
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
            <h1>Create your account</h1>
            <p>It takes a minute. You can upload right after.</p>
          </div>
          <form id="register-form" class="auth-form">
            <div class="field">
              <label class="input-label" for="register-email">Email</label>
              <input class="input" type="email" id="register-email" name="email" placeholder="you@example.com" autocomplete="email" required />
            </div>
            <div class="field">
              <label class="input-label" for="register-username">Username</label>
              <input class="input" type="text" id="register-username" name="username" placeholder="e.g. andy" autocomplete="username" required />
            </div>
            ${passwordInputHtml({ id: 'register-password', name: 'password', label: 'Password', placeholder: 'Choose a password', required: true })}
            <button class="btn btn-primary btn-block btn-large" type="submit">Create account</button>
          </form>
          <div id="register-error" class="alert alert-error hidden"></div>
          <p class="auth-footer">Already have an account? <a href="/login" data-link>Sign in</a></p>
        </div>
      </main>
    </div>
  `;

  const form = container.querySelector('#register-form');
  const errorEl = container.querySelector('#register-error');
  bindPasswordToggles(container);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.classList.add('hidden');
    const email = form.email.value.trim();
    const username = form.username.value.trim();
    const password = form.password.value;

    try {
      let res = await fetch('/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, username, password }),
      });
      const regJson = await res.json();
      if (!res.ok || !regJson.success) throw new Error(regJson.message || 'register failed');

      res = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const loginJson = await res.json();
      if (!res.ok || !loginJson.success) throw new Error(loginJson.message || 'auto login failed');
      const { access_token, refresh_token } = loginJson.data.tokens;
      auth.apply(access_token, refresh_token, loginJson.data.user);
      onRegistered();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.classList.remove('hidden');
    }
  });
}
