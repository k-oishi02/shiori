import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import { getFirestore, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import type { AdminStudioPrefs } from '../types/trip';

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

async function sha256HexLocal(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface PendingInviteHint {
  email: string;
  name: string;
  role: 'owner' | 'editor';
}

export interface AdminAccessCheck {
  authorized: boolean;
  uid: string;
  email: string;
  name: string;
  role: 'owner' | 'editor';
  studioPrefs?: AdminStudioPrefs | null;
  pendingInvite?: PendingInviteHint | null;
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
  const adminRef = doc(db, 'admins', user.uid);
  const snap = await getDoc(adminRef);
  if (snap.exists()) {
    const data = snap.data() || {};
    if (data.active !== true) {
      return {
        authorized: false,
        uid: user.uid,
        email: user.email || '',
        name: String(data.name || user.displayName || user.email || 'Admin'),
        role: data.role === 'owner' ? 'owner' : 'editor',
        pendingInvite: null,
      };
    }
    const role: 'owner' | 'editor' = data.role === 'owner' ? 'owner' : 'editor';
    let rawPrefs: Record<string, unknown> | null = null;
    try {
      const privateSnap = await getDoc(doc(db, 'admins', user.uid, 'private', 'studioPrefs'));
      if (privateSnap.exists()) {
        const pd = privateSnap.data();
        if (pd && typeof pd === 'object') rawPrefs = pd as Record<string, unknown>;
      }
    } catch {
      // Fall back to legacy admins/{uid}.studioPrefs if private subcollection rule is not deployed yet
    }
    if (!rawPrefs && data.studioPrefs && typeof data.studioPrefs === 'object') {
      rawPrefs = data.studioPrefs as Record<string, unknown>;
    }
    const studioPrefs: AdminStudioPrefs | null = rawPrefs
      ? {
          googleMapsApiKey:
            typeof rawPrefs.googleMapsApiKey === 'string' ? rawPrefs.googleMapsApiKey : undefined,
          mapStyle:
            rawPrefs.mapStyle === 'pale' || rawPrefs.mapStyle === 'roadmap' || rawPrefs.mapStyle === 'hybrid'
              ? rawPrefs.mapStyle
              : undefined,
          updatedAt: typeof rawPrefs.updatedAt === 'string' ? rawPrefs.updatedAt : undefined,
        }
      : null;
    return {
      authorized: true,
      uid: user.uid,
      email: user.email || '',
      name: String(data.name || user.displayName || user.email || 'Admin'),
      role,
      studioPrefs,
    };
  }

  // Option 4: Check if the signed-in Google account has a pending email invitation
  const email = String(user.email || '').trim().toLowerCase();
  if (email && user.emailVerified !== false) {
    try {
      const inviteDocId = await sha256HexLocal(`shiori-admin-invite-v1:${email}`);
      const inviteSnap = await getDoc(doc(db, 'accessGrants', inviteDocId));
      if (inviteSnap.exists()) {
        const invite = inviteSnap.data() || {};
        if (invite.status === 'pending') {
          const inviteRole: 'owner' | 'editor' = invite.role === 'owner' ? 'owner' : 'editor';
          const inviteName = String(invite.name || user.displayName || email);
          // Attempt self-activation if Firestore rules allow invited users to write admins/{uid}
          try {
            await setDoc(
              adminRef,
              {
                active: true,
                role: inviteRole,
                name: inviteName,
                email,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
            return {
              authorized: true,
              uid: user.uid,
              email,
              name: inviteName,
              role: inviteRole,
              studioPrefs: null,
            };
          } catch {
            // Firestore rules require owner approval; surface 1-click owner approval link in AuthScreen
            return {
              authorized: false,
              uid: user.uid,
              email,
              name: inviteName,
              role: inviteRole,
              pendingInvite: { email, name: inviteName, role: inviteRole },
            };
          }
        }
      }
    } catch {
      // Non-fatal; fall back to standard unauthorized state
    }
  }

  return {
    authorized: false,
    uid: user.uid,
    email: user.email || '',
    name: user.displayName || user.email || 'Admin',
    role: 'editor',
    pendingInvite: null,
  };
}
