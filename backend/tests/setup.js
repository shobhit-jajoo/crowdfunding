// MUST be imported first in every test file (before app/config), so these win over .env
// (dotenv does not override already-set process.env vars).
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://postgres@localhost:5432/fundtrace_test';
process.env.JWT_SECRET = 'test-secret-not-used-in-prod';
process.env.FABRIC_ENABLED = 'false';
