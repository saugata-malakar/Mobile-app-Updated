import { createAuthClient } from '@neon/auth';
import { BetterAuthReactAdapter } from '@neon/auth/react/adapters';

export const NEON_AUTH_URL = String(import.meta.env.VITE_NEON_AUTH_URL || '').trim();

export const neonAuthClient = NEON_AUTH_URL
  ? createAuthClient(NEON_AUTH_URL, {
      adapter: BetterAuthReactAdapter(),
    })
  : null;

export function isNeonAuthEnabled() {
  return Boolean(neonAuthClient);
}

function extractAuthError(error, fallback) {
  if (!error) return fallback;
  if (typeof error === 'string') return error;
  return error.message || error.statusText || error.code || fallback;
}

export async function neonSignUpEmail({ name, email, password }) {
  if (!neonAuthClient) {
    throw new Error('Neon Auth is not configured (missing VITE_NEON_AUTH_URL).');
  }
  const res = await neonAuthClient.signUp.email({
    name: String(name || '').trim(),
    email: String(email || '').trim().toLowerCase(),
    password: String(password || ''),
  });
  if (res?.error) {
    throw new Error(extractAuthError(res.error, 'Neon Auth sign-up failed.'));
  }
  return res?.data || res;
}

export async function neonSignInEmail({ email, password }) {
  if (!neonAuthClient) {
    throw new Error('Neon Auth is not configured (missing VITE_NEON_AUTH_URL).');
  }
  const res = await neonAuthClient.signIn.email({
    email: String(email || '').trim().toLowerCase(),
    password: String(password || ''),
  });
  if (res?.error) {
    throw new Error(extractAuthError(res.error, 'Invalid email or password.'));
  }
  return res?.data || res;
}

export async function neonGetSession() {
  if (!neonAuthClient) return null;
  const res = await neonAuthClient.getSession();
  if (res?.error) return null;
  return res?.data || null;
}

export async function neonGetToken() {
  if (!neonAuthClient) return null;
  const res = await neonAuthClient.token();
  if (res?.error) return null;
  return res?.data?.token || null;
}

export async function neonSignOut() {
  if (!neonAuthClient) return;
  await neonAuthClient.signOut();
}

export async function neonSignInWithGoogle({ callbackURL } = {}) {
  if (!neonAuthClient) {
    throw new Error('Neon Auth is not configured (missing VITE_NEON_AUTH_URL).');
  }
  const targetCallback =
    callbackURL ||
    (typeof window !== 'undefined' ? `${window.location.origin}/login?google_cb=1` : '/login?google_cb=1');
  const res = await neonAuthClient.signIn.social({
    provider: 'google',
    callbackURL: targetCallback,
  });
  if (res?.error) {
    throw new Error(extractAuthError(res.error, 'Google authentication failed.'));
  }
  if (res?.data?.url && typeof window !== 'undefined') {
    window.location.assign(res.data.url);
  }
  return res?.data || res;
}
