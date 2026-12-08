// Google sign-in via Firebase Authentication.
// Firebase is used ONLY to run Google's OAuth popup and hand us a signed ID token. We sign out of
// Firebase immediately: the FundTrace session (server-side, with MFA/lockout/single-session rules)
// is the only session that matters. The Firebase SDK is loaded on demand to keep the main bundle small.
const cfg = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const googleEnabled = Boolean(cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);

let authPromise = null;
async function firebaseAuth() {
  if (!authPromise) {
    authPromise = (async () => {
      const [{ initializeApp }, auth] = await Promise.all([import('@firebase/app'), import('@firebase/auth')]);
      const app = initializeApp(cfg);
      const a = auth.getAuth(app);
      await auth.setPersistence(a, auth.inMemoryPersistence); // keep nothing in localStorage/IndexedDB
      return { a, auth };
    })();
  }
  return authPromise;
}

/** Opens Google's account chooser and returns a fresh Firebase ID token. */
export async function getGoogleIdToken() {
  if (!googleEnabled) throw new Error('Google sign-in is not configured');
  const { a, auth } = await firebaseAuth();
  const provider = new auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await auth.signInWithPopup(a, provider);
    return await cred.user.getIdToken(/* forceRefresh */ true);
  } catch (e) {
    if (e?.code === 'auth/popup-closed-by-user' || e?.code === 'auth/cancelled-popup-request') {
      const err = new Error('Google sign-in was cancelled'); err.cancelled = true; throw err;
    }
    if (e?.code === 'auth/popup-blocked') throw new Error('Your browser blocked the Google pop-up. Allow pop-ups for this site and try again.');
    if (e?.code === 'auth/operation-not-allowed') throw new Error('Google sign-in is not enabled for this Firebase project yet.');
    if (e?.code === 'auth/unauthorized-domain') throw new Error('This domain is not authorised for Google sign-in in Firebase.');
    throw new Error('Google sign-in failed. Please try again.');
  } finally {
    auth.signOut(a).catch(() => {});
  }
}
