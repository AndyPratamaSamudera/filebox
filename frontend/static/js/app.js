import { auth } from './auth.js?v=17';
import { renderLogin } from './pages/login.js?v=17';
import { renderRegister } from './pages/register.js?v=17';
import { renderDashboard } from './pages/dashboard.js?v=17';
import { renderLanding } from './pages/landing.js?v=17';
import { renderPublic } from './pages/public.js?v=17';

const app = document.getElementById('app');

function route(path) {
  const clean = path.replace(/\/$/, '') || '/';
  const share = clean.match(/^\/s\/([A-Za-z0-9_-]{16,64})$/);
  if (share) return renderPublic(app, share[1], () => navigate('/'));
  if (!auth.access && clean === '/') return renderLandingPage();
  if (clean === '/register') return renderRegisterPage();
  if (clean === '/login') return renderLoginPage();
  if (!auth.access) return renderLoginPage();
  return renderDashboardPage();
}

function renderLandingPage() {
  renderLanding(app, () => navigate('/login'), () => navigate('/register'));
}

function renderLoginPage() {
  renderLogin(app, () => navigate('/'));
}

function renderRegisterPage() {
  renderRegister(app, () => navigate('/'));
}

function renderDashboardPage() {
  renderDashboard(app, () => navigate('/login'));
}

function navigate(path) {
  history.pushState(null, '', path);
  route(path);
}

window.addEventListener('popstate', () => route(location.pathname));

document.addEventListener('click', (e) => {
  const link = e.target.closest('a[data-link]');
  if (!link) return;
  e.preventDefault();
  navigate(link.getAttribute('href'));
});

route(location.pathname);
