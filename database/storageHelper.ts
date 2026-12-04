/**
 * Image helpers for the Firebase Spark (free) plan.
 *
 * Cloud Storage requires the Blaze plan + a billing account, so the app stays on
 * Spark and embeds images directly inside Firestore documents as base64 data
 * URLs. Every helper compresses first and refuses anything that would push a
 * document past the 1 MB Firestore limit.
 *
 * Limits:
 * - Firestore: 50K reads/day, 20K writes/day
 * - Document size: 1 MB max
 * - Max image: 500 KB after encoding (leaves headroom for the rest of the doc)
 */

import { compressImageForUpload } from '../utils/imageCompression';

// Single source of truth for the "no Cloud Storage" design.
export const USE_STORAGE = false;

function uriToBase64(uri: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.onload = () => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ''));
      reader.onerror = (e) => reject(new Error('FileReader failed: ' + (e as any)?.message));
      reader.readAsDataURL(xhr.response);
    };
    xhr.onerror = (e) => reject(new Error('uriToBase64 failed: ' + (e as any)?.message));
    xhr.responseType = 'blob';
    xhr.open('GET', uri, true);
    xhr.send(null);
  });
}

// Base64 is ~1.33x larger than the raw bytes it encodes. Cap the decoded size at
// 500 KB so the stored base64 text is ~665 KB, leaving ~350 KB headroom for the
// rest of the Firestore document (bills, payment history, name, phone, etc.).
function assertUnderDocLimit(dataUrl: string): void {
  const sizeKB = Math.round(dataUrl.length / 1.33 / 1024);
  if (sizeKB > 500) {
    throw new Error(
      `Image is too large (~${sizeKB} KB after encoding).  ` +
      'Firestore documents are limited to 1 MB.  Please choose a smaller ' +
      'image or compress it further.'
    );
  }
}

export async function uploadNewspaperLogo(
  localUri: string,
  _paperName: string,
): Promise<string> {
  if (!localUri) return '';

  const compressed = await compressImageForUpload(localUri, 300, 300, 70);
  const uriToUse = compressed.wasCompressed ? compressed.uri : localUri;
  const dataUrl = await uriToBase64(uriToUse);
  assertUnderDocLimit(dataUrl);
  return dataUrl;
}

export async function uploadImage(localUri: string, _fullStoragePath: string): Promise<string> {
  if (!localUri) return '';

  // 600x600 @ quality 50 keeps payment screenshots readable while roughly halving
  // their stored size, so more screenshots fit under the 1 MB doc limit.
  const compressed = await compressImageForUpload(localUri, 600, 600, 50);
  const uriToUse = compressed.wasCompressed ? compressed.uri : localUri;
  const dataUrl = await uriToBase64(uriToUse);
  assertUnderDocLimit(dataUrl);
  return dataUrl;
}

// Images live inline inside Firestore documents (base64), so there is no bucket
// object to delete. Kept so callers don't need to know the storage strategy.
export async function deleteImage(_pathOrUrl: string): Promise<void> {
  return;
}
