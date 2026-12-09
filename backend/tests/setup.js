// MUST be imported first in every test file (before app/config), so these win over .env
// (dotenv does not override already-set process.env vars).
import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://postgres@localhost:5432/fundtrace_test';
process.env.JWT_SECRET = 'test-secret-not-used-in-prod';
process.env.FABRIC_ENABLED = 'false';
process.env.MFA_ENCRYPTION_KEY = '7f'.repeat(32); // test-only key
// Keep tests hermetic from the developer's .env (dotenv never overrides already-set vars).
process.env.TURNSTILE_SECRET_KEY = ''; // bot check covered by its own test with a fake verifier
process.env.RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || '';
process.env.MEDIA_DRIVER = 'local';
// Synchronous on purpose: a top-level await here would let sibling imports load config first.
process.env.MEDIA_LOCAL_DIR = path.join(os.tmpdir(), `fundtrace-media-test-${process.pid}`);
process.env.FIREBASE_PROJECT_ID = ''; // Google sign-in tested in google.test.js with its own key server
process.env.DOC_ENCRYPTION_KEY = '3c'.repeat(32); // test-only, distinct from the MFA key
process.env.DOCS_DRIVER = 'local';
process.env.DOCS_LOCAL_DIR = path.join(os.tmpdir(), `fundtrace-docs-test-${process.pid}`);
process.env.RECEIPT_SIGNING_KEY = 'LS0tLS1CRUdJTiBQUklWQVRFIEtFWS0tLS0tCk1DNENBUUF3QlFZREsyVndCQ0lFSUNPaFFUWlZEUjJIQk5LVXNTMXRxemFuMVVaZy84R2FkOGFVSVZiM0JiMGgKLS0tLS1FTkQgUFJJVkFURSBLRVktLS0tLQo='; // test-only Ed25519 key
process.env.DEV_ALLOW_LAN = 'false';
process.env.WEBAUTHN_RP_ID = 'localhost';
process.env.WEBAUTHN_ORIGINS = 'http://localhost:5173';
process.env.SMTP_HOST = ''; // mail goes to the in-memory dev outbox
process.env.APP_BASE_URL = 'http://localhost:5173';
