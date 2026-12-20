import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import { getFirestore, doc, getDoc } from 'firebase/firestore';

// Matches SHIORI_app/src/admin.js Firebase project configuration
export const firebaseConfig = {
  apiKey: 'AIzaSyCOh5MtRbplm-46FETshOQAGHqyQ4fD4tA',
  authDomain: 'shikoku-drive.firebaseapp.com',
  projectId: 'shikoku-drive',
  storageBucket: 'shikoku-drive.firebasestorage.app',
  messagingSenderId: '100077385758',
  appId: '1:100077385758:web:dd63588317da1edc9b560f',
  measurementId: 'G-VV9YHYW85C',
};

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export interface AdminAccessCheck {
  authorized: boolean;
  uid: string;
  email: string;
  name: string;
  role: 'owner' | 'editor';
}

export async function signInWithGoogle(): Promise<User> {
  const credential = await signInWithPopup(auth, googleProvider);
  return credential.user;
}

export async function signOutAdmin(): Promise<void> {
  await signOut(auth);
}

export function subscribeAuthState(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}

export async function checkAdminAccess(user: User): Promise<AdminAccessCheck> {
  const snap = await getDoc(doc(db, 'admins', user.uid));
  if (!snap.exists()) {
    return {
      authorized: false,
      uid: user.uid,
      email: user.email || '',
      name: user.displayName || user.email || 'Admin',
      role: 'editor',
    };
  }
  const data = snap.data() || {};
  const active = data.active === true;
  const role: 'owner' | 'editor' = data.role === 'owner' ? 'owner' : 'editor';
  return {
    authorized: active,
    uid: user.uid,
    email: user.email || '',
    name: String(data.name || user.displayName || user.email || 'Admin'),
    role,
  };
}
