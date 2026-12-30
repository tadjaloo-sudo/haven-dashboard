// Turning nudges on or off for this one device (D70). The device's own push
// service gives an address; Haven keeps it until it is turned off here.

const bytes = (text) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

// win: the window. -> 'no' (can't), 'home' (an iPhone needs the home-screen app), 'blocked' or 'can'
export function support(win) {
  const iPhone = /iPhone|iPad/.test(win.navigator.userAgent) || (win.navigator.platform === 'MacIntel' && win.navigator.maxTouchPoints > 1);
  if (!('serviceWorker' in win.navigator) || !('PushManager' in win) || !('Notification' in win)) return iPhone ? 'home' : 'no';
  return win.Notification.permission === 'denied' ? 'blocked' : 'can';
}
const WORDS = {
  no: 'This browser can\'t show nudges.',
  home: 'To get nudges on an iPhone, open Haven from its icon on your home screen.',
  blocked: 'Notifications are switched off for Haven in the settings of this device.',
  on: 'Nudges are on for this device.',
  can: 'Get a notification when something you planned is still open an hour later.',
};

// ask(change): sends it to Haven -> the answer. key(): Haven's public key, or null while nudges are off
export function createNudges({ $, win = globalThis, ask, key, pretend = false }) {
  let on = false, busy = false, problem = null, news = null;
  const state = () => (pretend ? 'can' : support(win));
  const worker = () => win.navigator.serviceWorker.register('sw.js');
  const current = async () => (await worker()).pushManager.getSubscription();

  function draw() {
    const now = state();
    $('nudges').hidden = !key();
    $('nudges-text').textContent = [problem ?? news, on ? WORDS.on : WORDS[now]].filter(Boolean).join(' ');
    $('nudges-button').hidden = now !== 'can';
    $('nudges-button').disabled = busy;
    $('nudges-button').textContent = on ? 'Turn off' : 'Turn on nudges';
    $('nudges-test').hidden = !on || now !== 'can';
    $('nudges-test').disabled = busy;
  }
  async function change() {
    if (busy) return;
    busy = true;
    problem = news = null;
    try {
      if (pretend) on = !on;
      else if (on) {
        const old = await current();
        if (old) { await ask({ device_off: old.endpoint }); await old.unsubscribe(); }
        on = false;
      } else if (await win.Notification.requestPermission() === 'granted') { // first, right after the tap: an iPhone insists
        const found = await (await worker()).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key()) });
        const answer = await ask({ device: found.toJSON() });
        if (!answer) throw new Error('not signed in');
        on = true;
        if (!answer.sent) problem = 'The first notification could not be sent.';
      }
    } catch {
      problem = 'That did not work. Try again in a minute.';
    }
    busy = false;
    draw();
  }
  // One notification now, to see that it works
  async function test() {
    if (busy || !on) return;
    busy = true;
    problem = news = null;
    draw();
    try {
      const answer = pretend ? { sent: true } : await ask({ test_nudge: true });
      if (answer?.sent) news = 'Sent. It should arrive within a few seconds.';
      else problem = 'The test could not be sent.';
    } catch {
      problem = 'That did not work. Try again in a minute.';
    }
    busy = false;
    draw();
  }
  return {
    draw, change, test,
    async start() {
      if (pretend || state() !== 'can' || !key()) return;
      on = win.Notification.permission === 'granted' && Boolean(await current().catch(() => null));
      draw();
    },
    // Signing out also turns them off here: titles must not keep arriving.
    async stop() {
      if (pretend || !on) return;
      try { const old = await current(); if (old) { await ask({ device_off: old.endpoint }); await old.unsubscribe(); } on = false; } catch { /* the address is forgotten when it no longer works */ }
    },
  };
}
