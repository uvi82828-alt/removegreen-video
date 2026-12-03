const DB_NAME = 'removegreen-local-drafts';
const DB_VERSION = 1;
const STORE_NAME = 'videos';
const DRAFT_KEY = 'current-video';

function openDraftDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Unable to open local video storage.'));
  });
}

function requestStore(mode) {
  return openDraftDb().then((db) => ({
    db,
    store: db.transaction(STORE_NAME, mode).objectStore(STORE_NAME),
  }));
}

export async function saveVideoDraft(file) {
  if (!file) return;
  const { db, store } = await requestStore('readwrite');
  await new Promise((resolve, reject) => {
    const request = store.put({
      blob: file,
      name: file.name || 'video',
      type: file.type || 'video/mp4',
      size: file.size,
      lastModified: file.lastModified,
      savedAt: Date.now(),
    }, DRAFT_KEY);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error || new Error('Unable to save video draft.'));
  });
  db.close();
}

export async function loadVideoDraft() {
  const { db, store } = await requestStore('readonly');
  const record = await new Promise((resolve, reject) => {
    const request = store.get(DRAFT_KEY);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error('Unable to load video draft.'));
  });
  db.close();
  if (!record?.blob) return null;
  return new File([record.blob], record.name || 'video', {
    type: record.type || record.blob.type || 'video/mp4',
    lastModified: record.lastModified || Date.now(),
  });
}

export async function clearVideoDraft() {
  try {
    const { db, store } = await requestStore('readwrite');
    await new Promise((resolve, reject) => {
      const request = store.delete(DRAFT_KEY);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
    });
    db.close();
  } catch {
    // Local persistence is best-effort; resetting the editor must still work.
  }
}
