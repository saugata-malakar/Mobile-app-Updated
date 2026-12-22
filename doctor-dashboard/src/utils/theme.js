const THEME_KEY = 'arogya_theme';

export function getTheme() {
  if (typeof window === 'undefined') return 'dark';
  try {
    return window.localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(theme) {
  const mode = theme === 'light' ? 'light' : 'dark';
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('theme-light', mode === 'light');
    root.dataset.theme = mode;
  }
  return mode;
}

export function setTheme(theme) {
  const mode = applyTheme(theme);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_KEY, mode);
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent('arogya-theme-changed', { detail: mode }));
  }
  return mode;
}

export function toggleTheme() {
  return setTheme(getTheme() === 'light' ? 'dark' : 'light');
}
