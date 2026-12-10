import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { UserProfile } from '../../types/findly';
import { ADMIN_EMAIL, auth, db } from './client';

export function mapFirebaseUserToProfile(user: User): UserProfile {
  const email = user.email ?? '';
  const isAdmin = Boolean(user.emailVerified && email.toLowerCase() === ADMIN_EMAIL);
  return {
    uid: user.uid,
    displayName: user.displayName || email.split('@')[0] || 'Campus Member',
    email,
    department: isAdmin ? 'Campus Security & Operations' : 'Campus Community',
    campusRole: isAdmin ? 'admin' : 'student',
    contactPreference: 'in_app',
    isAdmin,
    isDemoUser: false,
    emailVerified: user.emailVerified,
    createdAt: user.metadata.creationTime || new Date().toISOString(),
  };
}

export async function syncUserProfileToFirestore(profile: UserProfile): Promise<void> {
  if (!db || !auth?.currentUser || !auth.currentUser.emailVerified) return;
  try {
    await setDoc(
      doc(db, 'users', profile.uid),
      {
        uid: profile.uid,
        displayName: profile.displayName.slice(0, 100),
        department: (profile.department || 'Campus Community').slice(0, 120),
        campusRole: profile.campusRole === 'admin' ? 'staff' : profile.campusRole,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await setDoc(
      doc(db, 'users', profile.uid, 'private', 'contact'),
      {
        uid: profile.uid,
        email: profile.email.slice(0, 200),
        phone: (profile.phone || '').slice(0, 40),
        contactPreference: profile.contactPreference,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    // Existing profile document may preserve original createdAt; do not block sign-in
  }
}

export async function signInWithGoogle(): Promise<UserProfile> {
  if (!auth) throw new Error('Firebase Authentication is not configured.');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  const profile = mapFirebaseUserToProfile(cred.user);
  await syncUserProfileToFirestore(profile);
  return profile;
}

export async function signInWithEmail(email: string, password: string): Promise<UserProfile> {
  if (!auth) throw new Error('Firebase Authentication is not configured.');
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return mapFirebaseUserToProfile(cred.user);
}

export async function signUpWithEmail(
  displayName: string,
  email: string,
  password: string
): Promise<UserProfile> {
  if (!auth) throw new Error('Firebase Authentication is not configured.');
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await updateProfile(cred.user, { displayName });
  return mapFirebaseUserToProfile(cred.user);
}

export async function sendResetPassword(email: string): Promise<void> {
  if (!auth) throw new Error('Firebase Authentication is not configured.');
  await sendPasswordResetEmail(auth, email);
}

export async function logoutFirebase(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
}
