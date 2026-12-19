// Cloudflare Turnstile token helper, shared by submitLead() so none of the
// 4 lead forms need their own widget markup. Renders one widget (lazily)
// and re-renders it fresh on every call so each submission gets its own
// unexpired token.
//
// The container must stay on-screen (small, bottom-right corner) rather
// than positioned off-screen: with `appearance: 'interaction-only'` it
// takes no visible space for a normal visitor, but if Cloudflare's
// "Managed" mode (our widget's configured mode) decides a visit needs a
// checkbox challenge, it renders into this exact container — an
// off-screen container can never be seen or clicked, so that challenge
// silently times out and every submission fails. (Found 2026-12-19: the
// first live test failed this way, with no server-side evidence at all
// since /api/lead just saw an empty token and rejected it.)

declare global {
  interface Window {
    turnstile?: {
      render: (container: string | HTMLElement, options: Record<string, unknown>) => string;
      remove: (widgetId: string) => void;
    };
  }
}

const SITE_KEY = import.meta.env.PUBLIC_TURNSTILE_SITE_KEY as string | undefined;

let widgetId: string | null = null;
let containerEl: HTMLElement | null = null;

function ensureContainer(): HTMLElement {
  if (!containerEl) {
    containerEl = document.createElement('div');
    containerEl.style.position = 'fixed';
    containerEl.style.bottom = '12px';
    containerEl.style.right = '12px';
    containerEl.style.zIndex = '2147483647';
    document.body.appendChild(containerEl);
  }
  return containerEl;
}

function waitForTurnstile(timeoutMs: number): Promise<boolean> {
  if (window.turnstile) return Promise.resolve(true);
  return new Promise((resolve) => {
    const start = Date.now();
    const check = () => {
      if (window.turnstile) return resolve(true);
      if (Date.now() - start > timeoutMs) return resolve(false);
      setTimeout(check, 100);
    };
    check();
  });
}

/**
 * Returns a fresh Turnstile token, or '' if Turnstile isn't configured
 * (no site key — e.g. local dev) or doesn't respond in time (script
 * blocked, network issue). An empty token is a normal, expected value
 * here — /api/lead.ts decides what to do with it server-side.
 */
export async function getTurnstileToken(): Promise<string> {
  if (!SITE_KEY) return '';

  const ready = await waitForTurnstile(8000);
  if (!ready) {
    console.warn('[turnstile] api.js never loaded (script blocked or network issue)');
    return '';
  }

  const container = ensureContainer();
  if (widgetId !== null) {
    try {
      window.turnstile!.remove(widgetId);
    } catch (err) {
      console.warn('[turnstile] remove() on previous widget threw', err);
    }
    widgetId = null;
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (token: string) => {
      if (settled) return;
      settled = true;
      resolve(token);
    };
    try {
      widgetId = window.turnstile!.render(container, {
        sitekey: SITE_KEY,
        appearance: 'interaction-only',
        callback: (token: string) => finish(token),
        'error-callback': (code: unknown) => {
          console.warn('[turnstile] error-callback fired', code);
          finish('');
        },
        'expired-callback': () => {
          console.warn('[turnstile] expired-callback fired');
          finish('');
        },
      });
    } catch (err) {
      console.warn('[turnstile] render() threw', err);
      finish('');
      return;
    }
    // Longer than the script-load wait: leaves room for a visitor to
    // actually see and click a challenge if one appears, rather than
    // just for the API script to load.
    setTimeout(() => {
      if (!settled) console.warn('[turnstile] timed out waiting for a token after 15s');
      finish('');
    }, 15000);
  });
}
