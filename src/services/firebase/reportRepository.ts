import {
  collection,
  doc,
  DocumentData,
  getDocs,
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
import { ItemReport, MatchRecord, NotificationItem } from '../../types/findly';
import { auth, db, handleFirestoreError, OperationType } from './client';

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

export async function persistReportToFirestore(
  report: ItemReport,
  hiddenCharacteristics?: string
): Promise<void> {
  if (!db || !auth?.currentUser || !auth.currentUser.emailVerified) return;
  const reportPath = `reports/${report.id}`;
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
    handleFirestoreError(error, OperationType.CREATE, reportPath);
  }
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
  const collectionPath = 'reports';
  try {
    const constraints = cursor
      ? [
          where('visibility', '==', 'campus'),
          orderBy('createdAt', 'desc'),
          startAfter(cursor),
          limit(pageSize),
        ]
      : [where('visibility', '==', 'campus'), orderBy('createdAt', 'desc'), limit(pageSize)];
    const snap = await getDocs(query(collection(db, collectionPath), ...constraints));
    const reports = snap.docs.map(mapFirestoreDocToReport);
    const lastDoc = snap.docs.length === pageSize ? snap.docs[snap.docs.length - 1] : null;
    return { reports, nextCursor: lastDoc, hasMore: snap.docs.length === pageSize };
  } catch {
    // Fallback without orderBy if composite index is still provisioning
    const fallbackSnap = await getDocs(
      query(collection(db, collectionPath), where('visibility', '==', 'campus'), limit(pageSize))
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
  try {
    const page = await fetchCampusReportsPageFromFirestore(60);
    return page.reports;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'reports');
  }
}

export async function persistMatchToFirestore(match: MatchRecord): Promise<void> {
  if (!db || !auth?.currentUser || !auth.currentUser.emailVerified) return;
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
