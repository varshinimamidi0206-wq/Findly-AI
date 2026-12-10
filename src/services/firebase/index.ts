export {
  ADMIN_EMAIL,
  OperationType,
  auth,
  db,
  handleFirestoreError,
  isFirebaseReady,
  storage,
  type FirestoreErrorInfo,
} from './client';
export {
  logoutFirebase,
  mapFirebaseUserToProfile,
  sendResetPassword,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
  syncUserProfileToFirestore,
} from './authService';
export {
  fetchCampusReportsFromFirestore,
  fetchCampusReportsPageFromFirestore,
  markNotificationReadInFirestore,
  persistMatchToFirestore,
  persistNotificationToFirestore,
  persistReportToFirestore,
} from './reportRepository';
export { uploadItemImageToCloudStorage } from './storageService';
