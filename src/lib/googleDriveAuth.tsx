import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserPopupRedirectResolver,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User as FirebaseUser,
} from 'firebase/auth';
import React, { useEffect, useState } from 'react';
import firebaseConfig from '../../firebase-applet-config.json';

export interface GoogleDriveAuthState {
  accessToken: string | null;
  googleEmail: string | null;
  googleDisplayName: string | null;
  ready: boolean;
}

// Keep Google OAuth access token strictly in JS memory (never localStorage/sessionStorage)
let memoryGoogleAccessToken: string | null = null;
let memoryGoogleEmail: string | null = null;
let memoryGoogleDisplayName: string | null = null;
let authReady = false;
let initialized = false;

const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function getFirebaseAppInstance(): FirebaseApp {
  return getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
}

function getAuthInstance(): Auth {
  return getAuth(getFirebaseAppInstance());
}

export function initGoogleDriveAuth(): void {
  if (initialized) return;
  initialized = true;
  try {
    const auth = getAuthInstance();
    onAuthStateChanged(auth, (fbUser: FirebaseUser | null) => {
      authReady = true;
      if (!fbUser) {
        memoryGoogleAccessToken = null;
        memoryGoogleEmail = null;
        memoryGoogleDisplayName = null;
      } else {
        memoryGoogleEmail = fbUser.email || null;
        memoryGoogleDisplayName = fbUser.displayName || null;
      }
      notifyListeners();
    });
  } catch {
    authReady = true;
    notifyListeners();
  }
}

export function getGoogleDriveAccessToken(): string | null {
  return memoryGoogleAccessToken;
}

export function clearGoogleDriveAccessToken(): void {
  memoryGoogleAccessToken = null;
  notifyListeners();
}

export async function signInWithGoogleDrive(): Promise<GoogleDriveAuthState> {
  initGoogleDriveAuth();
  const auth = getAuthInstance();
  const provider = new GoogleAuthProvider();
  provider.addScope('https://www.googleapis.com/auth/drive');
  provider.setCustomParameters({
    prompt: 'consent select_account',
  });

  const result = await signInWithPopup(auth, provider, browserPopupRedirectResolver);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const token = credential?.accessToken || null;
  if (!token) {
    throw new Error('Google Drive authorization token was not granted. Please try again.');
  }

  memoryGoogleAccessToken = token;
  memoryGoogleEmail = result.user.email || null;
  memoryGoogleDisplayName = result.user.displayName || null;
  authReady = true;
  notifyListeners();

  return {
    accessToken: memoryGoogleAccessToken,
    googleEmail: memoryGoogleEmail,
    googleDisplayName: memoryGoogleDisplayName,
    ready: authReady,
  };
}

export async function signOutGoogleDrive(): Promise<void> {
  memoryGoogleAccessToken = null;
  memoryGoogleEmail = null;
  memoryGoogleDisplayName = null;
  try {
    const auth = getAuthInstance();
    await signOut(auth);
  } catch {
    // Ignore sign-out errors if Firebase Auth wasn't signed in
  }
  notifyListeners();
}

export function useGoogleDriveAuth(): GoogleDriveAuthState {
  const [, setTick] = useState(0);

  useEffect(() => {
    initGoogleDriveAuth();
    const handler = () => setTick((n) => n + 1);
    listeners.add(handler);
    return () => {
      listeners.delete(handler);
    };
  }, []);

  return {
    accessToken: memoryGoogleAccessToken,
    googleEmail: memoryGoogleEmail,
    googleDisplayName: memoryGoogleDisplayName,
    ready: authReady,
  };
}

interface GoogleSignInButtonProps {
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}

export function GoogleSignInButton({
  onClick,
  disabled = false,
  label = 'Sign in with Google',
}: GoogleSignInButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-10 items-center gap-2.5 rounded border border-[#747775] bg-white px-3.5 text-[14px] font-medium text-[#1F1F1F] shadow-xs transition hover:bg-[#F8F9FA] disabled:cursor-not-allowed disabled:opacity-60"
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 18 18"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path
          fill="#EA4335"
          d="M9 3.48c1.69 0 2.83.73 3.48 1.34l2.54-2.48C13.46.89 11.43 0 9 0 5.48 0 2.44 2.02.96 4.96l2.91 2.26C4.6 5.05 6.62 3.48 9 3.48z"
        />
        <path
          fill="#4285F4"
          d="M17.64 9.2c0-.74-.06-1.28-.19-1.84H9v3.34h4.96c-.1.83-.64 2.08-1.84 2.92l2.84 2.2c1.7-1.57 2.68-3.88 2.68-6.62z"
        />
        <path
          fill="#FBBC05"
          d="M3.88 10.78A5.54 5.54 0 0 1 3.58 9c0-.62.11-1.22.29-1.78L.96 4.96A9.008 9.008 0 0 0 0 9c0 1.45.35 2.82.96 4.04l2.92-2.26z"
        />
        <path
          fill="#34A853"
          d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.84-2.2c-.76.53-1.78.9-3.12.9-2.38 0-4.4-1.57-5.12-3.74L.97 13.04C2.45 15.98 5.48 18 9 18z"
        />
      </svg>
      <span>{label}</span>
    </button>
  );
}
