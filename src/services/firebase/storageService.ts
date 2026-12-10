import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { auth, storage } from './client';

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
