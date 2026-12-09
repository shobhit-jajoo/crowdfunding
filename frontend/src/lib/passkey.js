// Passkeys (WebAuthn). The browser and the device do the cryptography: the private key never leaves the
// device (or the user's synced password manager) and is only usable on this site. The server keeps
// the public key and checks every signature.
import { startRegistration, startAuthentication, browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { api } from './api.js';

export const passkeysSupported = () => typeof window !== 'undefined' && browserSupportsWebAuthn();

// The user closing the system prompt is not an error worth showing.
function friendly(err) {
  if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
    const e = new Error('Cancelled'); e.cancelled = true; return e;
  }
  if (err?.name === 'InvalidStateError') return new Error('This device already has a passkey for your account.');
  if (err?.name === 'SecurityError') return new Error('Passkeys need a secure site address (https or localhost).');
  return err;
}

async function run(optionsPath, verifyPath, ceremony, extra = {}) {
  const { challenge_id, options } = await api.post(optionsPath);
  let response;
  try {
    response = await ceremony({ optionsJSON: options });
  } catch (err) {
    throw friendly(err);
  }
  return api.post(verifyPath, { challenge_id, response, ...extra });
}

/** Add a passkey to the signed-in account (the server asks for a fresh re-authentication first). */
export const registerPasskey = (name) => run('/auth/passkeys/register/options', '/auth/passkeys/register/verify', startRegistration, { name });

/** Username-less sign-in: the browser lists this site's passkeys. Returns { user, accessToken }. */
export const signInWithPasskey = () => run('/auth/passkeys/login/options', '/auth/passkeys/login/verify', startAuthentication);

/** Step-up re-authentication with one of the account's passkeys. */
export const reauthWithPasskey = () => run('/auth/passkeys/reauth/options', '/auth/passkeys/reauth/verify', startAuthentication);
