/**
 * utils/updateChecker.ts
 *
 * Checks for a new app version by fetching `version.json` from GitHub.
 * To use:
 *   1. Push this repo to GitHub.
 *   2. Set GITHUB_VERSION_URL below to the raw URL of your version.json.
 *      Example: https://raw.githubusercontent.com/YourUser/YourRepo/main/version.json
 *   3. When you release a new APK, bump the version in version.json and push to GitHub.
 *   4. Set downloadUrl in version.json to your GitHub Releases page or direct APK link.
 */

import * as Application from 'expo-application';

// ─── CONFIG ────────────────────────────────────────────────────────────────────
// Replace this URL with your own GitHub raw content URL once you push to GitHub.
export const GITHUB_VERSION_URL =
  'https://raw.githubusercontent.com/MSV-Global-Tech/Newspaper-delivery-App/main/version.json';

// Play Store URL for app updates
export const PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.newspaper.deliveryapp';

// The current installed version, read straight from the device at runtime,
// so nothing is hardcoded and it can never go stale.
export const CURRENT_VERSION = Application.nativeApplicationVersion ?? null;
export const CURRENT_VERSION_CODE = Application.nativeBuildVersion
  ? Number(Application.nativeBuildVersion)
  : null;
// ───────────────────────────────────────────────────────────────────────────────

export interface RemoteVersionInfo {
  version: string;
  versionCode: number;
  mandatory: boolean;
  releaseNotes: string;
  downloadUrl: string;
  minSupportedVersionCode: number;
}

/**
 * Compares two semver strings.
 * Returns true if remote > current.
 */
function isNewerVersion(remote: string, current: string): boolean {
  const parse = (v: string) =>
    v.split('.').map((n) => parseInt(n, 10) || 0);
  const [rMaj, rMin, rPatch] = parse(remote);
  const [cMaj, cMin, cPatch] = parse(current);
  if (rMaj !== cMaj) return rMaj > cMaj;
  if (rMin !== cMin) return rMin > cMin;
  return rPatch > cPatch;
}

/**
 * Fetches version info from GitHub and returns it if an update is available.
 * Returns null if the app is already up-to-date or the check fails.
 */
export async function checkForUpdate(): Promise<RemoteVersionInfo | null> {
  try {
    // If the installed version can't be read, skip the check rather than
    // risk showing a false "update available".
    if (CURRENT_VERSION == null || CURRENT_VERSION_CODE == null) return null;

    const response = await fetch(GITHUB_VERSION_URL, {
      // Bypass any cache so we always get the latest version
      headers: { 'Cache-Control': 'no-cache' },
    });

    if (!response.ok) return null;

    const remote: RemoteVersionInfo = await response.json();

    console.log('[UpdateChecker] Current version:', CURRENT_VERSION, '(code:', CURRENT_VERSION_CODE + ')');
    console.log('[UpdateChecker] Remote version:', remote.version, '(code:', remote.versionCode + ')');

    // Only trigger update if version OR versionCode is strictly greater
    const isVersionNewer = isNewerVersion(remote.version, CURRENT_VERSION);
    const isCodeNewer = remote.versionCode > CURRENT_VERSION_CODE;
    
    console.log('[UpdateChecker] isVersionNewer:', isVersionNewer, 'isCodeNewer:', isCodeNewer);

    const updateAvailable = isVersionNewer || isCodeNewer;

    if (updateAvailable) {
      console.log('[UpdateChecker] Update available!');
    } else {
      console.log('[UpdateChecker] App is up to date');
    }

    return updateAvailable ? remote : null;
  } catch (error) {
    console.error('[UpdateChecker] Update check failed:', error);
    // Silently fail — no internet, GitHub down, etc.
    return null;
  }
}
