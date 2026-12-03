import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';

const cfg = window.__SMARTCITY_CONFIG__?.firebaseConfig;
let auth = null;
let googleProvider = null;

if (cfg && cfg.apiKey && cfg.projectId) {
  const app = initializeApp(cfg);
  auth = getAuth(app);
  googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });
}

function showAuthBanner(container, message, { variant = 'danger', includeNewTabAction = false } = {}) {
  if (!container) return;
  container.classList.remove('d-none', 'alert-danger', 'alert-warning');
  container.classList.add(variant === 'warning' ? 'alert-warning' : 'alert-danger');
  container.replaceChildren();

  const msgSpan = document.createElement('span');
  msgSpan.textContent = message;
  container.appendChild(msgSpan);

  if (includeNewTabAction) {
    const wrapper = document.createElement('div');
    wrapper.className = 'mt-2';
    const link = document.createElement('a');
    link.href = window.location.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className =
      variant === 'warning'
        ? 'btn btn-sm btn-warning fw-semibold text-dark'
        : 'btn btn-sm btn-outline-danger fw-semibold';
    link.textContent = 'Open Sign-In in New Tab';
    wrapper.appendChild(link);
    container.appendChild(wrapper);
  }
}

async function exchangeTokenAndRedirect(firebaseUser, portal, next, errBox, btn, originalHtml) {
  const idToken = await firebaseUser.getIdToken();

  const resp = await fetch('/api/auth/session', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ portal, next }),
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.ok) {
    throw new Error(data.error || 'Unable to verify Google account with portal.');
  }

  // Verify that the session cookie persisted (critical inside embedded iframes)
  const sessionCheckResp = await fetch('/api/auth/session', {
    method: 'GET',
    credentials: 'same-origin',
  });
  const sessionCheck = await sessionCheckResp.json().catch(() => ({}));
  if (!sessionCheck.authenticated) {
    showAuthBanner(
      errBox,
      'Your browser blocked session cookies inside the embedded preview. Open the portal in a new tab to finish signing in.',
      { variant: 'warning', includeNewTabAction: true }
    );
    if (btn && originalHtml !== undefined) {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
    return;
  }

  window.location.href =
    data.redirectUrl || (portal === 'authority' ? '/authority/dashboard' : '/citizen/dashboard');
}

document.addEventListener('DOMContentLoaded', async () => {
  const buttons = document.querySelectorAll('[data-google-signin]');
  const errBox = document.getElementById('google-auth-error');

  // Complete redirect-based sign-in if returning from signInWithRedirect (top-level tab fallback)
  if (auth && buttons.length > 0) {
    try {
      const redirectResult = await getRedirectResult(auth);
      if (redirectResult?.user) {
        const primaryBtn = buttons[0];
        const portal = sessionStorage.getItem('sc_auth_portal') || primaryBtn.getAttribute('data-portal') || 'citizen';
        const next = sessionStorage.getItem('sc_auth_next') || primaryBtn.getAttribute('data-next') || '';
        sessionStorage.removeItem('sc_auth_portal');
        sessionStorage.removeItem('sc_auth_next');
        const originalHtml = primaryBtn.innerHTML;
        primaryBtn.disabled = true;
        primaryBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span> Completing sign-in...';
        await exchangeTokenAndRedirect(redirectResult.user, portal, next, errBox, primaryBtn, originalHtml);
        return;
      }
    } catch (err) {
      console.warn('Redirect sign-in note:', err?.code || err?.message);
    }
  }

  buttons.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const portal = btn.getAttribute('data-portal') || 'citizen';
      const next = btn.getAttribute('data-next') || '';
      if (errBox) {
        errBox.classList.add('d-none');
        errBox.replaceChildren();
      }

      if (!auth || !googleProvider) {
        showAuthBanner(errBox, 'Google Sign-In is not configured for this workspace.');
        return;
      }

      const originalHtml = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span> Signing in with Google...';

      try {
        const result = await signInWithPopup(auth, googleProvider);
        await exchangeTokenAndRedirect(result.user, portal, next, errBox, btn, originalHtml);
      } catch (err) {
        const code = err?.code || '';
        const isEmbedded = window.self !== window.top;

        // If popups are blocked in a standalone tab, fall back to redirect sign-in automatically
        if (code === 'auth/popup-blocked' && !isEmbedded) {
          try {
            sessionStorage.setItem('sc_auth_portal', portal);
            sessionStorage.setItem('sc_auth_next', next);
            await signInWithRedirect(auth, googleProvider);
            return;
          } catch (redirectErr) {
            console.warn('Redirect sign-in fallback note:', redirectErr?.code || redirectErr?.message);
          }
        }

        let msg = err?.message || 'Google Sign-In failed. Please try again.';
        let variant = 'danger';
        let offerNewTab = false;

        if (code === 'auth/popup-closed-by-user') {
          msg = 'Sign-in window was closed before completing authentication.';
          variant = 'warning';
        } else if (code === 'auth/popup-blocked') {
          msg = isEmbedded
            ? 'Your browser blocked the Google sign-in popup inside the embedded preview. Allow popups for this site and try again, or open sign-in in a new tab.'
            : 'Sign-in popup was blocked by your browser. Please allow popups and retry.';
          variant = 'warning';
          offerNewTab = isEmbedded;
        } else if (code === 'auth/unauthorized-domain') {
          msg = `This domain (${window.location.hostname}) is not authorized in Firebase Authentication.`;
        } else if (code === 'auth/cancelled-popup-request') {
          msg = 'Another sign-in popup is already open. Please complete or close it first.';
          variant = 'warning';
        } else {
          console.error('Google Sign-In failed:', code || err);
        }

        if (variant === 'warning') {
          console.warn('Google Sign-In notice:', code || msg);
        }

        showAuthBanner(errBox, msg, { variant, includeNewTabAction: offerNewTab });
        btn.disabled = false;
        btn.innerHTML = originalHtml;
      }
    });
  });

  // Keep Firebase client auth state synchronized on logout
  document.querySelectorAll('a[href="/logout"], a[href="/authority/logout"]').forEach((link) => {
    link.addEventListener('click', async (e) => {
      if (!auth) return;
      e.preventDefault();
      const targetHref = link.getAttribute('href') || '/';
      try {
        await Promise.allSettled([
          signOut(auth),
          fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }),
        ]);
      } catch {
        // Ignore signOut error and continue clearing server session
      }
      window.location.href = targetHref;
    });
  });
});
