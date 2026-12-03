/**
 * database/papers.ts
 * All Firestore operations for the 'newspapers' collection.
 *
 * ⚠️ DO NOT EDIT paper names/prices/images here.
 *    Edit 👉 database/papers_catalog.ts (single source of truth)
 */
import { db, FieldValue } from './firebase';
import { PAPERS_CATALOG, PAPERS_CATALOG_WITH_IDS } from './papers_catalog';
import { setPapersVersion } from './settings';

export interface NewspaperDoc {
  id: string;
  name: string;
  language: string;
  category: 'Paper' | 'Magazine';
  priceDay: number;
  priceMonth: number;
  rating: number;
  imageSrc: string;
}

const COL = 'newspapers';

// ─────────────────────────────────────────────────────────────────────────────
// ✅ INITIAL_PAPERS IS DERIVED AUTOMATICALLY FROM THE SINGLE SOURCE CATALOG.
//    Any edit to papers_catalog.ts automatically updates the seed.
// ─────────────────────────────────────────────────────────────────────────────
export const INITIAL_PAPERS: Omit<NewspaperDoc, 'id'>[] = PAPERS_CATALOG.map((c) => ({
  name: c.name,
  language: c.language,
  category: c.category,
  priceDay: c.priceDay,
  priceMonth: c.priceMonth,
  rating: c.rating,
  imageSrc: c.image,
}));

// True when a set of catalog docs already matches the single-source catalog:
// right count, every expected name present, and every doc carrying a category.
// The admin live listener already holds these docs, so the store uses this to
// skip the read-heavy seed when the catalog actually needs no repair.
export function isCatalogComplete(docs: { name?: unknown; category?: unknown }[]): boolean {
  const names = new Set(docs.map((d) => String((d as any)?.name ?? '')));
  const hasCategory = docs.every((d) => typeof (d as any)?.category === 'string');
  const countMatches = docs.length === INITIAL_PAPERS.length;
  const allNamesPresent = INITIAL_PAPERS.every((p) => names.has(p.name));
  return hasCategory && countMatches && allNamesPresent;
}

const RETRYABLE_CODES = new Set([
  'resource-exhausted', 'unavailable', 'deadline-exceeded', 'internal',
  'permission-denied', 'failed-precondition', 'aborted',
]);

function isRetryable(e: any): boolean {
  const code = String(e?.code ?? '').toLowerCase();
  const msg = String(e?.message ?? '').toLowerCase();
  return RETRYABLE_CODES.has(code) ||
    msg.includes('rate limit') || msg.includes('quota') ||
    msg.includes('deadline') || msg.includes('unavailable') ||
    msg.includes('resource exhausted');
}

async function withRetry<T>(fn: () => Promise<T>, label = 'operation', maxRetries = 3): Promise<T> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (e: any) {
      if (attempt < maxRetries && isRetryable(e)) {
        const delay = 500 * Math.pow(2, attempt);
        console.warn(`[DB] ${label} failed (attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${delay}ms...`, e?.code || e?.message);
        await new Promise(r => setTimeout(r, delay));
        continue;
      }
      console.error(`[DB] ${label} failed after ${attempt + 1} attempts:`, e?.code || e?.message);
      throw e;
    }
  }
  throw new Error('unreachable');
}

export async function seedPapers() {
  await withRetry(async () => {
    const snap = await db.collection(COL).get();

    // ── 1) Empty collection → batch seed ──
    if (snap.empty) {
      const batch = db.batch();
      for (const p of INITIAL_PAPERS) {
        const ref = db.collection(COL).doc();
        batch.set(ref, { ...p, createdAt: FieldValue.serverTimestamp() });
      }
      await batch.commit();
      console.log(`[DB] Papers seeded (new collection, ${INITIAL_PAPERS.length} items) via batch.`);
      await publishCatalogChange();
      return;
    }

    // ── 2) Smart migration: re-seed if ANY mismatch ──
    const existingDocs = snap.docs.map((d: any) => d.data() as any);
    const needsReseed = !isCatalogComplete(existingDocs);

    if (needsReseed) {
      console.log(
        `[DB] Papers migration: re-seeding ` +
        `(FB=${snap.docs.length}/need=${INITIAL_PAPERS.length}) via batch.`
      );

      const totalOps = snap.docs.length + INITIAL_PAPERS.length;
      if (totalOps <= 500) {
        const batch = db.batch();
        snap.docs.forEach((d: any) => batch.delete(d.ref));
        for (const p of INITIAL_PAPERS) {
          const ref = db.collection(COL).doc();
          batch.set(ref, { ...p, createdAt: FieldValue.serverTimestamp() });
        }
        await batch.commit();
      } else {
        const delBatch = db.batch();
        snap.docs.forEach((d: any) => delBatch.delete(d.ref));
        await delBatch.commit();

        for (let i = 0; i < INITIAL_PAPERS.length; i += 400) {
          const chunk = INITIAL_PAPERS.slice(i, i + 400);
          const addBatch = db.batch();
          for (const p of chunk) {
            const ref = db.collection(COL).doc();
            addBatch.set(ref, { ...p, createdAt: FieldValue.serverTimestamp() });
          }
          await addBatch.commit();
          if (i + 400 < INITIAL_PAPERS.length) {
            await new Promise(r => setTimeout(r, 200));
          }
        }
      }
      console.log(`[DB] Papers re-seeded with full catalog (${INITIAL_PAPERS.length} items).`);
      await publishCatalogChange();
    } else {
      console.log(`[DB] Papers up-to-date (${INITIAL_PAPERS.length} items, no migration needed).`);
    }
  }, 'seedPapers');
}

// ── Real-time listener ───────────────────────────────────────────────────────
export function listenPapers(callback: (docs: NewspaperDoc[]) => void) {
  return db.collection(COL).onSnapshot(
    (snap: any) => {
      const items = snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as NewspaperDoc));
      callback(items);
    },
    (error: any) => {
      console.error('[DB] listenPapers error:', error?.code, error?.message);
    }
  );
}

// ── One-shot reads (avoid re-downloading the catalog on every launch) ─────────
// Server read — billed. Only call when the catalog version actually changed.
export async function fetchPapersFromServer(): Promise<NewspaperDoc[]> {
  const snap = await db.collection(COL).get();
  return snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as NewspaperDoc));
}

// Cache read — served from the device, NOT billed by Firestore.
export async function fetchPapersFromCache(): Promise<NewspaperDoc[]> {
  const snap = await db.collection(COL).get({ source: 'cache' });
  return snap.docs.map((d: any) => ({ id: d.id, ...d.data() } as NewspaperDoc));
}

// Publish a new catalog version so every device knows it must re-download once.
async function publishCatalogChange() {
  try {
    await setPapersVersion(String(Date.now()));
  } catch (e: any) {
    console.warn('[DB] Failed to publish papers version:', e?.code || e?.message);
  }
}

// ── Add a new paper ──────────────────────────────────────────────────────────
export async function addPaper(paper: Omit<NewspaperDoc, 'id'>) {
  const ref = await db.collection(COL).add({
    ...paper,
    createdAt: FieldValue.serverTimestamp(),
  });
  await publishCatalogChange();
  return ref.id;
}

// ── Update an existing paper ─────────────────────────────────────────────────
export async function updatePaper(id: string, data: Partial<Omit<NewspaperDoc, 'id'>>) {
  await db.collection(COL).doc(id).update(data);
  await publishCatalogChange();
}

// ── Delete a paper ───────────────────────────────────────────────────────────
export async function deletePaper(id: string) {
  await db.collection(COL).doc(id).delete();
  await publishCatalogChange();
}
