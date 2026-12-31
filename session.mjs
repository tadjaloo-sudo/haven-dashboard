// Signing in with a code by email, through Supabase's own sign-in service.
// Nobody can create an account here (create_user: false).

const KEPT = 'haven-session';

export class SignInError extends Error {}

export function createSession({ url, key }, { fetch = globalThis.fetch.bind(globalThis), storage = globalThis.localStorage, now = Date.now } = {}) {
  let access = null; // { token, until }: in memory only
  const read = () => { try { return storage.getItem(KEPT); } catch { return null; } };
  const keep = (value) => { try { if (value) storage.setItem(KEPT, value); else storage.removeItem(KEPT); } catch { /* signed in until the page is closed */ } };
  let refresh = read();

  const post = (path, body) => fetch(`${url}/auth/v1/${path}`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const accept = async (response) => {
    const s = await response.json();
    access = { token: s.access_token, until: now() + (s.expires_in - 60) * 1000 };
    refresh = s.refresh_token;
    keep(refresh);
  };
  const forget = () => { access = null; refresh = null; keep(null); };

  return {
    signedIn: () => Boolean(refresh),
    // The person's own address, from their sign-in. It is only used for links to their Gmail.
    email() {
      try {
        const part = access.token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
        return JSON.parse(atob(part)).email || null;
      } catch { return null; }
    },
    // A number, not a name: the passkey for Money goes by it (D85).
    id() { try { return JSON.parse(atob(access.token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/'))).sub || null; } catch { return null; } },
    // The same answer whether or not the address is known.
    async sendCode(email) {
      const r = await post('otp', { email, create_user: false });
      if (r.status === 429) throw new SignInError('Too many tries. Wait a few minutes, then ask for a new code.');
      if (r.status >= 500) throw new SignInError('The code could not be sent. Try again in a minute.');
    },
    async useCode(email, token) {
      const r = await post('verify', { type: 'email', email, token });
      if (!r.ok) throw new SignInError(r.status === 429 ? 'Too many tries. Wait a few minutes.' : 'That code did not work. Check it, or ask for a new one.');
      await accept(r);
    },
    // -> a token for one request, or null if the person has to sign in again
    async token() {
      if (access && now() < access.until) return access.token;
      if (!refresh) return null;
      const r = await post('token?grant_type=refresh_token', { refresh_token: refresh });
      if (r.ok) await accept(r);
      else if (r.status < 500 && r.status !== 429) forget();
      else throw new Error('sign-in service not reachable');
      return access?.token ?? null;
    },
    async signOut() {
      const token = access?.token;
      forget();
      if (token) await fetch(`${url}/auth/v1/logout?scope=local`, { method: 'POST', headers: { apikey: key, authorization: `Bearer ${token}` } }).catch(() => {});
    },
  };
}
