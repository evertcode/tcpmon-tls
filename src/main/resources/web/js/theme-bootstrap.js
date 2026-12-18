// Applies the saved theme before the stylesheet paints to avoid a light/dark flash.
// Lives in its own asset so the Content-Security-Policy can forbid inline scripts.
(function () {
  var storageKey = 'tcpmon-theme-preference';
  var preference = 'system';
  try {
    preference = localStorage.getItem(storageKey) || 'system';
  } catch (_) {}
  var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  var effective = preference === 'system' ? (prefersDark ? 'dark' : 'light') : preference;
  document.documentElement.dataset.theme = effective;
  document.documentElement.dataset.themePreference = preference;
}());
