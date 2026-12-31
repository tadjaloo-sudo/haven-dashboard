// Face ID for Money (D85). The passkey is on the person's devices; Haven's
// server checks what it signs. The same passkey also gives the key for the copy
// of Money on this device, so that it can be read without internet, but only
// after Face ID. What opens Money is kept in memory only.

const KEPT = 'haven-lock';
export const IDLE_MS = 5 * 60_000, AWAY_MS = 60_000, CHALLENGE_MS = 9 * 60_000;
const encoder = new TextEncoder();
const SALT = encoder.encode('haven money on this device');
const toText = (bytes) => btoa(Array.from(new Uint8Array(bytes), (b) => String.fromCharCode(b)).join('')).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const toBytes = (text) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

// secret: 32 bytes from the passkey ("prf"), or nothing on a device that can't do that
const keyFrom = async (secret) => crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: SALT },
  await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
export async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { sealed: toText(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(value)))), iv: toText(iv) };
}
export async function unseal(key, box) {
  try { return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toBytes(box.iv) }, key, toBytes(box.sealed)))); } catch { return null; }
}

// ask(change): sends { lock: … } to Haven -> its answer; throws 'offline', or an error with a status
// refresh(): asks for Money, so that a closed lock answers with a new challenge (met) and an open or missing one doesn't
export function createLock({ ask, refresh, personId = () => null, pretend = false, storage = globalThis.localStorage, credentials = globalThis.navigator?.credentials, now = Date.now }) {
  let id = null, token = null, key = null, challenge = null, used = 0, left = null, open = false;
  try { id = storage.getItem(KEPT); } catch { /* the server says so */ }
  const keep = (value) => { id = value; try { if (value) storage.setItem(KEPT, value); else storage.removeItem(KEPT); } catch { /* asked again next time */ } };
  const close = () => { token = null; key = null; open = false; };

  // Shows Face ID. sign: the text from Haven's server, or null to only open the copy on this device
  async function faceId(sign) {
    const answer = await credentials.get({ publicKey: { challenge: sign ? toBytes(sign) : crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: 'public-key', id: toBytes(id) }], userVerification: 'required', timeout: 60_000, extensions: { prf: { eval: { first: SALT } } } } });
    const secret = answer.getClientExtensionResults?.().prf?.results?.first;
    // The secret stays here; only the signature is sent.
    return { newKey: secret ? await keyFrom(secret) : null, proof: { id, client_data: toText(answer.response.clientDataJSON), authenticator_data: toText(answer.response.authenticatorData), signature: toText(answer.response.signature) } };
  }
  // Without internet the copy on this device can still be read.
  const openSaved = (newKey) => {
    if (!newKey) throw new Error('offline');
    key = newKey; open = true; used = now();
    return 'saved';
  };
  async function openOnline({ newKey, proof }) {
    challenge = null; // each is good for one try
    const answer = await ask({ lock: { open: proof } });
    if (!answer?.token) throw new Error('not opened');
    token = answer.token; key = newKey; open = true; used = now();
    return answer;
  }

  return {
    can: () => pretend || Boolean(credentials?.create && globalThis.PublicKeyCredential),
    isOn: () => Boolean(id),
    isLocked: () => Boolean(id) && !open,
    token: () => token,
    close,
    // Haven said that Money is locked, and with which key it opens
    met(answer) { close(); if (typeof answer?.key === 'string' && typeof answer.challenge === 'string') { keep(answer.key); challenge = { text: answer.challenge, at: now() }; } },
    // Haven showed Money without asking for a key: the lock was turned off elsewhere
    gone() { if (id && !token && !pretend) keep(null); },
    wantsChallenge: () => !pretend && Boolean(id) && !open && !(challenge && now() - challenge.at < CHALLENGE_MS),
    // -> 'online', or 'saved' if only the copy on this device can be read
    async unlock() {
      if (pretend) { open = true; used = now(); return 'online'; }
      if (this.wantsChallenge()) {
        let offline = false;
        try { await refresh(); } catch (error) { if (error.message !== 'offline') throw error; offline = true; }
        if (offline) return openSaved((await faceId(null)).newKey);
        if (!id) return 'online'; // turned off meanwhile
      }
      const seen = await faceId(challenge.text);
      try { await openOnline(seen); } catch (error) {
        if (error.message === 'offline') return openSaved(seen.newKey);
        throw error;
      }
      return 'online';
    },
    // Two steps, each with a tap of its own, because the phone wants one for each. Nothing is locked before the second worked.
    async setUp() {
      if (pretend) return;
      const person = personId();
      if (!person) throw new Error('not signed in');
      const made = await credentials.create({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { name: 'Haven' }, user: { id: encoder.encode(person), name: 'Haven Money', displayName: 'Haven Money' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' }, timeout: 60_000, extensions: { prf: {} } } });
      const answer = await ask({ lock: { add: { id: toText(made.rawId), public_key: toText(made.response.getPublicKey()) } } });
      challenge = { text: answer.challenge, at: now(), id: toText(made.rawId) };
    },
    // -> the backup code, shown once
    async turnOn() {
      if (pretend) { id = 'pretend'; open = true; used = now(); return 'ABCDE-FGHJK-LMNPQ-RSTUV'; }
      const { text, id: made } = challenge, before = id;
      id = made;
      try {
        const { backup } = await openOnline(await faceId(text));
        keep(made);
        return backup;
      } catch (error) { id = before; throw error; }
    },
    // Whether the new key can still be tried
    canTry: () => pretend || Boolean(challenge?.id),
    async turnOff() { if (!pretend) await ask({ lock: 'off' }); close(); keep(null); },
    async useBackup(text) { if (!pretend) await ask({ lock: { backup: text } }); close(); keep(null); },
    seal: async (value) => (key ? seal(key, value) : null),
    unseal: async (box) => (key && box?.sealed ? unseal(key, box) : null),
    forget() { close(); challenge = null; keep(null); },
    touched() { if (open) used = now(); },
    // Called every few seconds and when the page is shown or hidden. -> true if Money has just locked
    check(hidden) {
      const away = left !== null && now() - left >= AWAY_MS;
      left = hidden ? left ?? now() : null;
      if (!id || !open || !(away || now() - used >= IDLE_MS)) return false;
      close();
      return true;
    },
  };
}
