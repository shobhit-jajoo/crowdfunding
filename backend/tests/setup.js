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
