import { useEffect, useRef } from 'react';

// Cloudflare Turnstile bot check. Renders only when VITE_TURNSTILE_SITE_KEY is set; the token is
// verified SERVER-side (the widget alone proves nothing). Script is loaded once, on demand.
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY;
const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loader = null;

function loadScript() {
  if (window.turnstile) return Promise.resolve();
  if (!loader) {
    loader = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SRC; s.async = true; s.defer = true;
      s.onload = resolve;
      s.onerror = () => { loader = null; reject(new Error('Could not load the human check')); };
      document.head.appendChild(s);
    });
  }
  return loader;
}

export const turnstileEnabled = Boolean(SITE_KEY);

/** onToken(token|null) is called when the check passes, expires or errors. `resetKey` re-runs it. */
export default function Turnstile({ onToken, resetKey = 0 }) {
  const box = useRef(null);
  const widget = useRef(null);

  useEffect(() => {
    if (!SITE_KEY) return undefined;
    let cancelled = false;
    loadScript().then(() => {
      if (cancelled || !box.current) return;
      widget.current = window.turnstile.render(box.current, {
        sitekey: SITE_KEY,
        theme: 'light',
        callback: (t) => onToken(t),
        'expired-callback': () => onToken(null),
        'error-callback': () => onToken(null),
      });
    }).catch(() => onToken(null));
    return () => {
      cancelled = true;
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [onToken, resetKey]);

  if (!SITE_KEY) return null;
  return <div ref={box} className="min-h-[65px]" />;
}
