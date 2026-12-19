// Cloudflare Turnstile token helper, shared by submitLead() so none of the
// 4 lead forms need their own widget markup. Renders one invisible widget
// (lazily, off-screen) and re-renders it fresh on every call so each
// submission gets its own unexpired token.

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
    containerEl.style.bottom = '0';
    containerEl.style.left = '-9999px';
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
  if (!ready) return '';

  const container = ensureContainer();
  if (widgetId !== null) {
    try {
      window.turnstile!.remove(widgetId);
    } catch {
      // ignore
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
    widgetId = window.turnstile!.render(container, {
      sitekey: SITE_KEY,
      callback: (token: string) => finish(token),
      'error-callback': () => finish(''),
      'expired-callback': () => finish(''),
    });
    setTimeout(() => finish(''), 8000);
  });
}
