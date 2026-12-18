async function fetchJson(url, options, allowAuthRetry = true) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && allowAuthRetry) {
    await ensureAuthSession();
    return fetchJson(url, options, false);
  }
  if (!response.ok) {
    const error = new Error(data.error || 'Request failed');
    error.payload = data;
    throw error;
  }
  return data;
}

/** Fetches a binary response (such as a file download), signing in once on 401 like {@link fetchJson}. */
async function fetchBlob(url, options, allowAuthRetry = true) {
  const response = await fetch(url, options);
  if (response.status === 401 && allowAuthRetry) {
    await ensureAuthSession();
    return fetchBlob(url, options, false);
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Request failed');
  }
  return response.blob();
}

let authTokenModalResolver = null;
let authTokenModalOpenerEl = null;
let authTokenModalOnSubmit = null;
let authTokenModalSubmitting = false;

function showAuthTokenModalError(message) {
  const el = document.getElementById('auth-token-modal-error');
  if (!el) return;
  el.textContent = message || '';
  el.style.display = message ? 'block' : 'none';
}

function setAuthTokenModalBusy(busy) {
  authTokenModalSubmitting = busy;
  const input = document.getElementById('auth-token-input');
  const submitBtn = document.getElementById('auth-token-submit-btn');
  const cancelBtn = document.getElementById('auth-token-cancel-btn');
  if (input) input.disabled = busy;
  if (cancelBtn) cancelBtn.disabled = busy;
  if (submitBtn) {
    submitBtn.disabled = busy;
    submitBtn.textContent = busy ? 'Signing in...' : 'Sign in';
    if (busy) {
      submitBtn.setAttribute('aria-busy', 'true');
    } else {
      submitBtn.removeAttribute('aria-busy');
    }
  }
}

function closeAuthTokenModal(result = null) {
  const modal = document.getElementById('auth-token-modal');
  if (modal) {
    modal.style.display = 'none';
    modal.setAttribute('aria-hidden', 'true');
  }
  setAuthTokenModalBusy(false);
  showAuthTokenModalError('');
  clearFieldInvalid(document.getElementById('auth-token-input'));
  const resolver = authTokenModalResolver;
  authTokenModalResolver = null;
  authTokenModalOnSubmit = null;
  if (authTokenModalOpenerEl && typeof authTokenModalOpenerEl.focus === 'function') {
    authTokenModalOpenerEl.focus();
    authTokenModalOpenerEl = null;
  }
  if (resolver) {
    resolver(result);
  }
}

async function submitAuthTokenModal() {
  if (authTokenModalSubmitting) return;
  const input = document.getElementById('auth-token-input');
  const token = input ? String(input.value || '').trim() : '';
  showAuthTokenModalError('');
  clearFieldInvalid(input);
  if (!token) {
    setFieldInvalid(input, 'Enter your control plane API token.');
    showAuthTokenModalError('Enter your control plane API token.');
    input?.focus?.();
    return;
  }
  if (typeof authTokenModalOnSubmit === 'function') {
    setAuthTokenModalBusy(true);
    try {
      await authTokenModalOnSubmit(token);
      closeAuthTokenModal(token);
    } catch (error) {
      setAuthTokenModalBusy(false);
      const message = error?.message || 'Authentication failed';
      setFieldInvalid(input, message);
      showAuthTokenModalError(message);
      input?.focus?.();
    }
    return;
  }
  closeAuthTokenModal(token);
}

function cancelAuthTokenModal() {
  if (authTokenModalSubmitting) return;
  closeAuthTokenModal(null);
}

function requestAuthTokenModal(options = {}) {
  const modal = document.getElementById('auth-token-modal');
  const input = document.getElementById('auth-token-input');
  if (!modal || !input) {
    return Promise.resolve(null);
  }
  authTokenModalOpenerEl = document.activeElement;
  authTokenModalOnSubmit = typeof options.onSubmit === 'function' ? options.onSubmit : null;
  input.value = '';
  input.type = 'password';
  setAuthTokenModalBusy(false);
  showAuthTokenModalError('');
  clearFieldInvalid(input);
  modal.style.display = 'flex';
  modal.removeAttribute('aria-hidden');
  setTimeout(() => input.focus(), 50);
  return new Promise(resolve => {
    authTokenModalResolver = resolve;
  });
}

async function authenticateControlPlaneToken(token) {
  const response = await fetch('/api/auth/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Authentication failed');
  }
}

async function ensureAuthSession() {
  const authPromptInFlight = getState('authPromptInFlight');
  if (authPromptInFlight) {
    return authPromptInFlight;
  }
  const promptRequest = (async () => {
    const token = await requestAuthTokenModal({
      onSubmit: authenticateControlPlaneToken
    });
    if (!token) {
      throw new Error('Authentication required');
    }
  })();
  setState('authPromptInFlight', promptRequest);
  try {
    await promptRequest;
  } finally {
    setState('authPromptInFlight', null);
  }
}
