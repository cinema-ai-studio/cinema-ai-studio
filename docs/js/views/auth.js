import { api, ApiError } from '../api.js?v=my52cvi5';
import { t, setLocale, getLocale } from '../i18n.js?v=my52cvi5';
import { esc, icons } from '../ui.js?v=my52cvi5';

export function renderAuth(appEl, rerender) {
  const hash = location.hash.replace('#', '') || '/login';
  let mode = hash.includes('register') ? 'register' : 'login';
  setLocale(getLocale());

  function drawTwoFactor(ticket, errorBox, btn) {
    appEl.querySelector('.auth-form').innerHTML = `
      <h2>${esc(t('auth.signin'))}</h2>
      <div class="field">
        <label class="label">${esc(getLocale() === 'ar' ? 'كود التحقق (٦ أرقام)' : 'Verification code (6 digits)')}</label>
        <input class="input" id="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" required />
        <span class="hint">${esc(getLocale() === 'ar' ? 'الكود من تطبيق المصادقة على تليفونك.' : 'The code from your authenticator app.')}</span>
      </div>
      <div id="auth-error"></div>
      <button class="btn primary" type="submit" style="width:100%;padding:13px">${esc(getLocale() === 'ar' ? 'دخول' : 'Sign in')}</button>`;
    const form = appEl.querySelector('.auth-form');
    form.onsubmit = async (event) => {
      event.preventDefault();
      const box = appEl.querySelector('#auth-error');
      box.innerHTML = '';
      const submit = form.querySelector('button[type=submit]');
      submit.disabled = true;
      try {
        await api.post('/api/auth/login/2fa', { ticket, code: appEl.querySelector('#otp').value.trim() });
        location.hash = '#/dashboard';
        rerender();
      } catch (err) {
        const key = `error.${err.code}`;
        const message = t(key) === key ? err.message : t(key);
        box.innerHTML = `<div class="auth-error">${esc(message)}</div>`;
      } finally {
        submit.disabled = false;
      }
    };
  }

  function draw() {
    appEl.innerHTML = `
      <div class="auth-wrap">
        <section class="auth-art">
          <div class="brand" style="padding:0">
            <div class="brand-mark">C</div>
            <div class="brand-text">CINEMA AI<br /><small>STUDIO</small></div>
          </div>
          <div>
            <h1 class="auth-title">${t('auth.welcomeTitle').split(' ').slice(0, -1).join(' ')} <span>${t('auth.welcomeTitle').split(' ').slice(-1)}</span></h1>
            <p class="auth-sub">${esc(t('auth.welcomeSub'))}</p>
            <div class="auth-bullets">
              <div><i>1</i><span>${esc(t('auth.b1'))}</span></div>
              <div><i>2</i><span>${esc(t('auth.b2'))}</span></div>
              <div><i>3</i><span>${esc(t('auth.b3'))}</span></div>
            </div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;color:var(--muted-2);font-size:11.5px">
            ${icons.film}<span>720p · 1080p · 4K · AR / EN</span>
          </div>
        </section>
        <section class="auth-panel">
          <form class="auth-form" id="auth-form">
            <h2>${mode === 'login' ? esc(t('auth.signin')) : esc(t('auth.signup'))}</h2>
            <div class="field">
              <label class="label">${esc(t('auth.email'))}</label>
              <input class="input" id="email" type="email" autocomplete="email" required />
            </div>
            ${mode === 'register' ? `<div class="field"><label class="label">${esc(t('auth.name'))}</label><input class="input" id="name" autocomplete="name" /></div>` : ''}
            <div class="field">
              <label class="label">${esc(t('auth.password'))}</label>
              <input class="input" id="password" type="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" required minlength="${mode === 'register' ? 8 : 1}" />
              ${mode === 'register' ? `<span class="hint">${esc(t('auth.passwordHint'))}</span>` : ''}
            </div>
            <div id="auth-error"></div>
            <button class="btn primary" type="submit" style="width:100%;padding:13px">${mode === 'login' ? esc(t('auth.signin')) : esc(t('auth.create'))}</button>
            <p class="switch">${mode === 'login' ? esc(t('auth.noAccount')) : esc(t('auth.haveAccount'))}
              <a href="#${mode === 'login' ? '/register' : '/login'}">${mode === 'login' ? esc(t('auth.signup')) : esc(t('auth.signin'))}</a></p>
            <button type="button" class="btn ghost sm" id="auth-lang" style="justify-self:start">${icons.globe}<span>${esc(t('common.language'))}</span></button>
          </form>
        </section>
      </div>`;

    appEl.querySelector('#auth-lang').onclick = () => {
      setLocale(getLocale() === 'ar' ? 'en' : 'ar');
      draw();
    };
    appEl.querySelector('#auth-form').onsubmit = async (event) => {
      event.preventDefault();
      const email = appEl.querySelector('#email').value.trim();
      const password = appEl.querySelector('#password').value;
      const name = appEl.querySelector('#name')?.value.trim();
      const errorBox = appEl.querySelector('#auth-error');
      errorBox.innerHTML = '';
      const btn = event.target.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const path = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
        const res = await api.post(path, { email, password, name, locale: getLocale() });
        if (res && res.twoFactorRequired) {
          // The password was right, but the account is locked behind its authenticator code.
          drawTwoFactor(res.ticket, errorBox, btn);
          return;
        }
        location.hash = '#/dashboard';
        rerender();
      } catch (err) {
        const key = `error.${err.code}`;
        const message = t(key) === key ? err.message : t(key);
        errorBox.innerHTML = `<div class="auth-error">${esc(message)}</div>`;
      } finally {
        btn.disabled = false;
      }
    };
  }
  draw();
}
