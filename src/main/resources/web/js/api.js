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

let authTokenModalResolver = null;
let authTokenModalOpenerEl = null;

function closeAuthTokenModal(result = null) {
  const modal = document.getElementById('auth-token-modal');
  if (modal) {
    modal.style.display = 'none';
    modal.setAttribute('aria-hidden', 'true');
  }
  const resolver = authTokenModalResolver;
  authTokenModalResolver = null;
  if (authTokenModalOpenerEl && typeof authTokenModalOpenerEl.focus === 'function') {
    authTokenModalOpenerEl.focus();
    authTokenModalOpenerEl = null;
  }
  if (resolver) {
    resolver(result);
  }
}

function submitAuthTokenModal() {
  const input = document.getElementById('auth-token-input');
  const token = input ? String(input.value || '').trim() : '';
  closeAuthTokenModal(token || null);
}

function cancelAuthTokenModal() {
  closeAuthTokenModal(null);
}

function requestAuthTokenModal() {
  const modal = document.getElementById('auth-token-modal');
  const input = document.getElementById('auth-token-input');
  if (!modal || !input) {
    return Promise.resolve(null);
  }
  authTokenModalOpenerEl = document.activeElement;
  input.value = '';
  modal.style.display = 'flex';
  modal.removeAttribute('aria-hidden');
  setTimeout(() => input.focus(), 50);
  return new Promise(resolve => {
    authTokenModalResolver = resolve;
  });
}

async function ensureAuthSession() {
  const authPromptInFlight = getState('authPromptInFlight');
  if (authPromptInFlight) {
    return authPromptInFlight;
  }
  const promptRequest = (async () => {
    const token = await requestAuthTokenModal();
    if (!token) {
      throw new Error('Authentication required');
    }
    const response = await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || 'Authentication failed');
    }
  })();
  setState('authPromptInFlight', promptRequest);
  try {
    await promptRequest;
  } finally {
    setState('authPromptInFlight', null);
  }
}
