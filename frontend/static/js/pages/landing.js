import { iconSvg, logoSvg } from '../icons.js?v=17';

const fileRow = (kind, name, meta, extra = '') => `
  <div class="mk-row">
    <span class="ficon ficon-${kind}">${iconSvg(kind === 'folder' ? 'folder' : kind, 15)}</span>
    <span class="mk-name">${name}${extra}</span>
    <span class="mk-meta">${meta}</span>
  </div>`;

export function renderLanding(container, onLogin, onRegister) {
  container.innerHTML = `
    <div class="landing-page">
      <header class="landing-nav">
        <a class="landing-brand" href="/" data-link aria-label="FileBox home">${logoSvg(30)}<span>FileBox</span></a>
        <nav class="landing-links" aria-label="Main navigation">
          <a href="#features">Features</a>
          <a href="#setup">How it runs</a>
          <a href="#api">API</a>
        </nav>
        <div class="landing-actions">
          <button class="btn btn-ghost" id="landing-login">Sign in</button>
          <button class="btn btn-primary" id="landing-register">Get started</button>
        </div>
      </header>

      <main>
        <section class="landing-hero">
          <div class="hero-copy">
            <p class="kicker">Self-hosted cloud storage</p>
            <h1>Your files, on your<br />own hardware.</h1>
            <p class="hero-lead">FileBox is a small private cloud for your home network. One Go binary, encrypted at rest, and light enough for a Raspberry Pi or a mini PC.</p>
            <div class="hero-actions">
              <button class="btn btn-primary btn-large" id="hero-register">Create an account</button>
              <button class="btn btn-ghost btn-large" id="hero-login">Sign in</button>
            </div>
            <ul class="hero-facts">
              <li>${iconSvg('check', 14)} Single binary</li>
              <li>${iconSvg('check', 14)} AES-256-GCM at rest</li>
              <li>${iconSvg('check', 14)} No Docker needed</li>
            </ul>
          </div>

          <div class="hero-visual" aria-label="Preview of the FileBox file manager">
            <div class="mock">
              <div class="mock-bar"><span class="mock-dots"><i></i><i></i><i></i></span><span class="mock-url">filebox.local / My files</span></div>
              <div class="mock-body">
                <aside class="mock-side">
                  <div class="mock-brand">${logoSvg(18)}<b>FileBox</b></div>
                  <div class="mock-nav on">${iconSvg('home', 14)} My files</div>
                  <div class="mock-nav">${iconSvg('heart', 14)} Favorites</div>
                  <div class="mock-nav">${iconSvg('share', 14)} Shared with me</div>
                  <div class="mock-nav">${iconSvg('users', 14)} Friends</div>
                  <div class="mock-storage"><small>Storage</small><div class="mock-track"><span></span></div><small>34.6 GB of 100 GB</small></div>
                </aside>
                <div class="mock-main">
                  <div class="mock-head">
                    <div><b>My files</b><small>10 items</small></div>
                    <span class="mock-btn">${iconSvg('upload', 13)} Upload</span>
                  </div>
                  <div class="mock-list">
                    ${fileRow('folder', 'Projects', '—')}
                    ${fileRow('folder', 'Photos 2026', '—')}
                    ${fileRow('pdf', 'quarterly-report.pdf', '840 KB', `<em class="mk-tag">${iconSvg('share', 11)} 2</em>`)}
                    ${fileRow('image', 'mountain-trip.jpg', '4.2 MB')}
                    ${fileRow('video', 'demo-recording.mp4', '312 MB', `<em class="mk-tag">${iconSvg('lock', 11)}</em>`)}
                    <div class="mk-row mk-uploading">
                      <span class="ficon ficon-archive">${iconSvg('archive', 15)}</span>
                      <span class="mk-name">backup-2026-12.tar.gz<span class="mk-progress"><span></span></span></span>
                      <span class="mk-meta">Uploading</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section class="landing-section" id="features">
          <div class="section-intro">
            <p class="kicker">Features</p>
            <h2>Everything a home cloud needs, nothing it doesn't.</h2>
            <p>Upload, organise, preview and share — with the files staying on a disk you own.</p>
          </div>
          <div class="bento">
            <article class="tile tile-wide">
              <div class="tile-text">
                <h3>Encrypted before it touches the disk</h3>
                <p>Every file is sealed with AES-256-GCM using your server key, and stored under a random name. The original name and type live only in the database.</p>
              </div>
              <div class="viz viz-encrypt" aria-hidden="true">
                <div class="viz-file"><span class="ficon ficon-pdf">${iconSvg('pdf', 16)}</span>quarterly-report.pdf</div>
                <span class="viz-arrow">${iconSvg('lock', 14)}</span>
                <code class="viz-cipher">9f3a…c71e.item<br /><span>a4 0e 7b 19 d2 5c 88 f1 3a 6e</span></code>
              </div>
            </article>
            <article class="tile">
              <h3>Large files, in pieces</h3>
              <p>Big uploads are split into chunks and put back together on the server, so a slow connection doesn't start over.</p>
              <div class="viz viz-chunks" aria-hidden="true"><i class="done"></i><i class="done"></i><i class="done"></i><i class="done"></i><i class="now"></i><i></i><i></i><i></i></div>
            </article>
            <article class="tile">
              <h3>A password on any file</h3>
              <p>Lock a single file. Previews and downloads ask for its password first.</p>
              <div class="viz viz-lock" aria-hidden="true"><span>${iconSvg('lock', 14)}</span><span class="viz-dots">••••••••</span></div>
            </article>
            <article class="tile">
              <h3>Share with people you trust</h3>
              <p>Add friends by email, or turn on a public link that lets anyone download one file — and nothing else.</p>
              <div class="viz viz-people" aria-hidden="true"><span class="av">R</span><span class="av">B</span><span class="av">S</span><small>Shared with 3 friends</small></div>
            </article>
            <article class="tile">
              <h3>Open it in the browser</h3>
              <p>Stream video with instant seeking, play music, flip through photos, read PDFs and Office files, and edit text and code in place.</p>
              <div class="viz viz-player" aria-hidden="true"><span>${iconSvg('play', 12)}</span><span class="viz-seek"><span></span></span><small>1:24 / 4:10</small></div>
            </article>
            <article class="tile tile-wide tile-full" id="api">
              <div class="tile-text">
                <h3>Script it with API keys</h3>
                <p>Back up a laptop or sync a phone from a script. Create a key in your profile and call the same REST API the app uses.</p>
              </div>
              <pre class="viz viz-code" aria-hidden="true"><span class="c">$</span> curl -H "X-API-Key: fbx_••••" \\
    https://filebox.local/api/v1/item/list
<span class="c">{ "success": true, "data": [ … ] }</span></pre>
            </article>
          </div>
        </section>

        <section class="landing-section" id="setup">
          <div class="section-intro">
            <p class="kicker">How it runs</p>
            <h2>Three steps from clone to cloud.</h2>
          </div>
          <ol class="steps">
            <li><span class="step-n">1</span><h3>Build one binary</h3><p>The web app is embedded in the Go server, so there is a single file to copy.</p><code>make build</code></li>
            <li><span class="step-n">2</span><h3>Point it at MariaDB</h3><p>Set the database, JWT secrets and encryption key in one <b>.env</b> file.</p><code>cp .env.example .env</code></li>
            <li><span class="step-n">3</span><h3>Run it as a service</h3><p>A systemd unit keeps FileBox running on your mini PC, NUC or Pi.</p><code>systemctl enable --now filebox</code></li>
          </ol>
        </section>

        <section class="landing-cta">
          <div>
            <h2>Keep your files where you can see them.</h2>
            <p>Create an account on this FileBox and upload your first file in a minute.</p>
          </div>
          <button class="btn btn-primary btn-large" id="bottom-register">Create an account</button>
        </section>
      </main>

      <footer class="landing-footer">
        <span class="landing-brand small-brand">${logoSvg(22)}<span>FileBox</span></span>
        <span>Private storage for your own hardware.</span>
        <span>© 2026 FileBox</span>
      </footer>
    </div>
  `;
  container.querySelectorAll('#landing-login, #hero-login').forEach((el) => el.addEventListener('click', onLogin));
  container.querySelectorAll('#landing-register, #hero-register, #bottom-register').forEach((el) => el.addEventListener('click', onRegister));
  const mock = container.querySelector('.mock');
  if (mock && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(([entry]) => {
      if (!mock.isConnected) { io.disconnect(); return; }
      mock.classList.toggle('paused', !entry.isIntersecting);
    });
    io.observe(mock);
  }
  container.querySelectorAll('.landing-links a[href^="#"]').forEach((a) => a.addEventListener('click', (e) => {
    const target = container.querySelector(a.getAttribute('href'));
    if (!target) return;
    e.preventDefault();
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}
