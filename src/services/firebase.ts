import { initializeApp, FirebaseApp } from 'firebase/app';
import {
  Auth,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import {
  collection,
  doc,
  DocumentData,
  Firestore,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  QueryDocumentSnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getStorage, ref, uploadBytes, getDownloadURL, FirebaseStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';
import { ItemReport, MatchRecord, NotificationItem, UserProfile } from '../types/findly';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export const ADMIN_EMAIL = 'varshinimamidi0206@gmail.com';

const isConfigValid = Boolean(
  firebaseConfig &&
    firebaseConfig.projectId &&
    firebaseConfig.projectId !== 'remixed-project-id' &&
    firebaseConfig.apiKey
);

let app: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;
let storageInstance: FirebaseStorage | null = null;

if (isConfigValid) {
  app = initializeApp(firebaseConfig);
  dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  authInstance = getAuth(app);
  try {
    storageInstance = getStorage(app);
  } catch {
    storageInstance = null;
  }
}

export const db = dbInstance;
export const auth = authInstance;
export const storage = storageInstance;
export const isFirebaseReady = isConfigValid;

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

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

export async function persistReportToFirestore(
  report: ItemReport,
  hiddenCharacteristics?: string
): Promise<void> {
  if (!db || !auth?.currentUser || !auth.currentUser.emailVerified) return;
  const path = `reports/${report.id}`;
  try {
    await setDoc(doc(db, 'reports', report.id), {
      ownerId: auth.currentUser.uid,
      ownerName: report.ownerName.slice(0, 100),
      type: report.type,
      visibility: 'campus',
      itemName: report.itemName.slice(0, 140),
      category: report.category,
      description: report.description.slice(0, 2000),
      imageUrl: report.imageUrl.slice(0, 1000),
      dateOccurred: report.dateOccurred.slice(0, 32),
      timeOccurred: report.timeOccurred.slice(0, 32),
      location: report.location.slice(0, 200),
      distinguishingFeatures: report.distinguishingFeatures.slice(0, 1000),
      contactPreference: report.contactPreference.slice(0, 64),
      handoverLocation: (report.handoverLocation ?? '').slice(0, 200),
      status: report.status === 'Submitted' || report.status === 'Searching' ? report.status : 'Searching',
      flaggedSuspicious: false,
      aiVisionSummary: (report.aiVision?.summary ?? '').slice(0, 1000),
      aiKeywords: (report.aiDescription?.keywords ?? []).slice(0, 15),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (report.type === 'found' && hiddenCharacteristics && hiddenCharacteristics.trim().length >= 2) {
      await setDoc(doc(db, 'reports', report.id, 'secrets', 'verification'), {
        reportId: report.id,
        ownerId: auth.currentUser.uid,
        hiddenCharacteristics: hiddenCharacteristics.trim().slice(0, 2000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

function mapFirestoreDocToReport(d: QueryDocumentSnapshot<DocumentData>): ItemReport {
  const data = d.data();
  return {
    id: d.id,
    ownerId: String(data.ownerId ?? ''),
    ownerName: String(data.ownerName ?? 'Campus Member'),
    type: data.type === 'found' ? 'found' : 'lost',
    visibility: data.visibility === 'private' ? 'private' : 'campus',
    itemName: String(data.itemName ?? ''),
    category: data.category ?? 'Other',
    description: String(data.description ?? ''),
    imageUrl: String(data.imageUrl ?? ''),
    dateOccurred: String(data.dateOccurred ?? ''),
    timeOccurred: String(data.timeOccurred ?? ''),
    location: String(data.location ?? ''),
    distinguishingFeatures: String(data.distinguishingFeatures ?? ''),
    contactPreference: data.contactPreference ?? 'in_app',
    handoverLocation: data.handoverLocation ? String(data.handoverLocation) : undefined,
    status: data.status ?? 'Searching',
    flaggedSuspicious: Boolean(data.flaggedSuspicious),
    suspiciousReason: data.suspiciousReason ? String(data.suspiciousReason) : undefined,
    isDemoData: false,
    createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
    updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
  };
}

export async function fetchCampusReportsPageFromFirestore(
  pageSize = 25,
  cursor?: QueryDocumentSnapshot<DocumentData>
): Promise<{
  reports: ItemReport[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  if (!db || !auth?.currentUser) {
    return { reports: [], nextCursor: null, hasMore: false };
  }
  const path = 'reports';
  try {
    const constraints = cursor
      ? [
          where('visibility', '==', 'campus'),
          orderBy('createdAt', 'desc'),
          startAfter(cursor),
          limit(pageSize),
        ]
      : [where('visibility', '==', 'campus'), orderBy('createdAt', 'desc'), limit(pageSize)];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    const reports = snap.docs.map(mapFirestoreDocToReport);
    const lastDoc = snap.docs.length === pageSize ? snap.docs[snap.docs.length - 1] : null;
    return { reports, nextCursor: lastDoc, hasMore: snap.docs.length === pageSize };
  } catch {
    // Fallback without orderBy if composite index is still provisioning
    const fallbackSnap = await getDocs(
      query(collection(db, path), where('visibility', '==', 'campus'), limit(pageSize))
    );
    return {
      reports: fallbackSnap.docs.map(mapFirestoreDocToReport),
      nextCursor: null,
      hasMore: false,
    };
  }
}

export async function fetchCampusReportsFromFirestore(): Promise<ItemReport[]> {
  if (!db || !auth?.currentUser) return [];
  const path = 'reports';
  try {
    const page = await fetchCampusReportsPageFromFirestore(60);
    return page.reports;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function persistMatchToFirestore(match: MatchRecord): Promise<void> {
  if (!db || !auth?.currentUser || !auth.currentUser.emailVerified) return;
  const path = `matches/${match.id}`;
  try {
    await setDoc(doc(db, 'matches', match.id), {
      lostReportId: match.lostReportId,
      foundReportId: match.foundReportId,
      lostOwnerId: match.lostOwnerId,
      foundOwnerId: match.foundOwnerId,
      overallScore: match.overallScore,
      imageScore: match.imageScore,
      descriptionScore: match.descriptionScore,
      locationScore: match.locationScore,
      timeScore: match.timeScore,
      explanation: match.explanation.slice(0, 2000),
      status: 'Potential Match',
      flaggedSuspicious: false,
      claimantConfirmed: false,
      finderConfirmed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Match persistence is best-effort when running in local demo or offline states
  }
}

export async function persistNotificationToFirestore(notif: NotificationItem): Promise<void> {
  if (!db || !auth?.currentUser || !auth.currentUser.emailVerified) return;
  if (notif.userId !== auth.currentUser.uid) return;
  try {
    await setDoc(doc(db, 'notifications', notif.id), {
      userId: notif.userId,
      type: notif.type,
      title: notif.title.slice(0, 160),
      message: notif.message.slice(0, 800),
      relatedMatchId: notif.relatedMatchId ?? '',
      relatedReportId: notif.relatedReportId ?? '',
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking notification persistence
  }
}

export async function markNotificationReadInFirestore(notificationId: string): Promise<void> {
  if (!db || !auth?.currentUser || !auth.currentUser.emailVerified) return;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { read: true });
  } catch {
    // Non-blocking read-receipt sync
  }
}

export async function uploadItemImageToCloudStorage(
  file: File,
  uid: string
): Promise<string | null> {
  if (!storage || !auth?.currentUser) return null;
  try {
    const safeExt = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const storageRef = ref(storage, `items/${uid}/${Date.now()}.${safeExt}`);
    await uploadBytes(storageRef, file, { contentType: file.type });
    return await getDownloadURL(storageRef);
  } catch {
    return null;
  }
}
