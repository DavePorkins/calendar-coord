import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { useEffect, useState } from 'react';
import { auth, googleProvider } from '../lib/firebase';
import { ensureUserProfile, subscribeUserProfile } from '../lib/firestoreApi';
import type { UserProfile } from '../lib/types';

const allowedHostEmail = import.meta.env.VITE_ALLOWED_HOST_EMAIL?.trim().toLowerCase() || '';

export function isAllowedHostEmail(email: string | null | undefined): boolean {
  return !allowedHostEmail || email?.trim().toLowerCase() === allowedHostEmail;
}

function asError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason));
}

export function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(Boolean(auth));
  const [error, setError] = useState<Error | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);

  useEffect(() => {
    if (!auth) return;
    let generation = 0;
    let unsubscribeProfile: (() => void) | undefined;

    function fail(reason: unknown) {
      setError(asError(reason));
      setLoading(false);
    }

    const firebaseAuth = auth;
    const unsubscribeAuth = onAuthStateChanged(firebaseAuth, nextUser => {
      const current = ++generation;
      unsubscribeProfile?.();
      setProfile(null);
      setError(null);
      if (nextUser && !isAllowedHostEmail(nextUser.email)) {
        setUser(null);
        setAccessDenied(true);
        setLoading(false);
        void signOut(firebaseAuth).catch(reason => {
          if (generation === current) fail(reason);
        });
        return;
      }
      setUser(nextUser);
      setLoading(Boolean(nextUser));
      if (!nextUser) return;
      setAccessDenied(false);

      void ensureUserProfile(nextUser).then(nextProfile => {
        if (generation !== current) return;
        setProfile(nextProfile);
        setLoading(false);
        unsubscribeProfile = subscribeUserProfile(nextUser.uid, setProfile, fail);
      }).catch(reason => {
        if (generation === current) fail(reason);
      });
    }, fail);

    return () => {
      ++generation;
      unsubscribeAuth();
      unsubscribeProfile?.();
    };
  }, []);

  async function signInWithGoogle() {
    setError(null);
    try {
      if (!auth) throw new Error('Firebase ist nicht konfiguriert.');
      await signInWithPopup(auth, googleProvider);
    } catch (reason) {
      setError(asError(reason));
    }
  }

  async function signOutUser() {
    setError(null);
    try {
      if (auth) await signOut(auth);
    } catch (reason) {
      setError(asError(reason));
    }
  }

  return { user, profile, loading, signInWithGoogle, signOutUser, error, accessDenied };
}
