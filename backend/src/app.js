// Express application wiring (separated from server bootstrap for testability).
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { config, isAllowedOrigin } from './config/env.js';
import { notFound, errorHandler } from './middleware/error.js';
import apiRouter from './routes/index.js';
import { localRoot, CACHE_CONTROL } from './media/storage.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIST = path.resolve(HERE, '../../frontend/dist');

// CSP for the web app (only used when the backend serves the built frontend, i.e. production).
// Third parties are limited to exactly what we use: Razorpay Checkout, Cloudflare Turnstile, Google Fonts,
// and the media CDN origin for campaign images.
function webCsp() {
  const base = config.media.publicBaseUrl;
  // Google sign-in via Firebase: popup on <project>.firebaseapp.com + Google identity APIs.
  const firebase = config.google.projectId ? [`https://${config.google.projectId}.firebaseapp.com`] : [];
  const media = base.startsWith('https://') || base.startsWith('http://') ? [new URL(base).origin] : [];
  return {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://checkout.razorpay.com', 'https://challenges.cloudflare.com', 'https://apis.google.com'],
      styleSrc: ["'self'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:', ...media],
      connectSrc: ["'self'", 'https://api.razorpay.com', 'https://lumberjack.razorpay.com',
        'https://identitytoolkit.googleapis.com', 'https://securetoken.googleapis.com', 'https://www.googleapis.com'],
      frameSrc: ['https://api.razorpay.com', 'https://checkout.razorpay.com', 'https://challenges.cloudflare.com', ...firebase],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: [],
    },
  };
}

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  // Trust X-Forwarded-For only for the configured number of proxy hops (0 = Node is reached directly).
  app.set('trust proxy', config.security.trustProxyHops || false);

  // HTTPS everywhere: behind the TLS-terminating proxy, redirect plain HTTP (GET) or refuse it.
  if (config.security.forceHttps) {
    app.use((req, res, next) => {
      if (req.secure) return next();
      if (req.method === 'GET' || req.method === 'HEAD') return res.redirect(308, `https://${req.hostname}${req.originalUrl}`);
      return res.status(403).json({ error: 'HTTPS is required' });
    });
  }

  // Security headers. The API only ever returns JSON, so its CSP denies everything.
  app.use(
    helmet({
      contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true, preload: true },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginResourcePolicy: { policy: 'same-site' },
      // Popups (Google sign-in, Razorpay) must be able to post back to the opener.
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    }),
  );
  app.use((_req, res, next) => {
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(self "https://checkout.razorpay.com")');
    next();
  });
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }); // never cache API data

  app.use(cors({ origin: (origin, cb) => cb(null, !origin || isAllowedOrigin(origin)), credentials: true }));
  // Keep the exact request bytes for the payment webhook: its HMAC is computed over the raw body.
  app.use(
    express.json({
      limit: '100kb',
      verify: (req, _res, buf) => {
        if (req.originalUrl.startsWith('/api/payments/webhook')) req.rawBody = Buffer.from(buf);
      },
    }),
  );
  app.use(cookieParser());
  if (config.env !== 'test') app.use(morgan(config.isProd ? 'combined' : 'dev'));

  // Baseline per-IP limit on the whole API surface (tighter limits per route).
  app.use(
    '/api',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 1000,
      standardHeaders: true,
      legacyHeaders: false,
      skip: () => config.env === 'test',
    }),
  );

  app.use('/api', apiRouter);

  // Dev-only media serving (production serves media from the CDN, never from the app).
  if (config.media.driver === 'local') {
    app.use('/media', (_req, res, next) => {
      res.set('Content-Security-Policy', "default-src 'none'; sandbox");
      res.set('Cross-Origin-Resource-Policy', 'cross-origin');
      next();
    }, express.static(localRoot(), {
      index: false, dotfiles: 'deny', fallthrough: false, redirect: false,
      setHeaders: (res) => { res.set('Cache-Control', CACHE_CONTROL); res.type('image/webp'); },
    }));
  }

  // Production: serve the built SPA from the same origin under a strict CSP.
  if (config.security.serveFrontend && fs.existsSync(FRONTEND_DIST)) {
    const web = express.Router();
    web.use(helmet.contentSecurityPolicy(webCsp()));
    web.use('/assets', express.static(path.join(FRONTEND_DIST, 'assets'), { immutable: true, maxAge: '1y', index: false }));
    web.use(express.static(FRONTEND_DIST, { index: false, maxAge: 0 }));
    web.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(FRONTEND_DIST, 'index.html')));
    app.use(web);
  }

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
