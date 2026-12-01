import type {
  AdvisingPreferences,
  DayConvention,
  PdfIndexResult,
  Section,
  SelectedCoursesExtraction,
} from '../types/advising';
import type { SampleDatasetId } from './sampleDatasets';

export type RouteStepId = 'upload' | 'courses' | 'preferences' | 'routines' | 'build';

export type PersistedSource =
  | { kind: 'file'; fileName: string; mimeType: string; bytes: ArrayBuffer }
  | { kind: 'sample-pdf'; sampleId: SampleDatasetId; fileName: string; bytes: ArrayBuffer }
  | { kind: 'sample-direct'; sampleId: SampleDatasetId; fileName: string; convention: DayConvention };

export interface PersistedSessionState {
  version: 1;
  appMode: 'auto' | 'manual';
  currentStep: 1 | 2 | 3 | 4;
  maxReachedStep: 1 | 2 | 3 | 4;
  convention: DayConvention;
  baseIndexResult: PdfIndexResult | null;
  manualSections: Section[];
  selectedCodes: string[];
  extraction: SelectedCoursesExtraction | null;
  preferences: AdvisingPreferences;
  pinnedSectionByCourse: Record<string, string>;
  excludedSectionIds: string[];
  manualCatalogByCourse: Record<string, Section[]>;
  manualSelectedSections: Section[];
  manualFullSectionIds: string[];
}

export interface HydrationResolution {
  action: 'fresh' | 'restore';
  session: PersistedSessionState | null;
  shouldRewriteStorage: boolean;
}

const SESSION_FLAG_KEY = 'routine-studio:has-session';
const DB_NAME = 'routine-studio-db';
const DB_VERSION = 1;
const STORE_NAME = 'kv';
const SESSION_KEY = 'session';
const SOURCE_BLOB_KEY = 'source-blob';

let writeQueue: Promise<void> = Promise.resolve();

function enqueueWrite(task: () => Promise<void>): Promise<void> {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => {});
  return next;
}

function clonePreferences(prefs: AdvisingPreferences): AdvisingPreferences {
  return {
    ...prefs,
    avoidDays: [...prefs.avoidDays],
    preferredFacultiesByCourse: { ...prefs.preferredFacultiesByCourse },
    avoidedFacultiesByCourse: { ...prefs.avoidedFacultiesByCourse },
    globalPreferredFaculties: [...prefs.globalPreferredFaculties],
    preferredTimeWindows: [...prefs.preferredTimeWindows],
    preferredTimeRanges: prefs.preferredTimeRanges ? [...prefs.preferredTimeRanges] : undefined,
    avoidedTimeWindows: prefs.avoidedTimeWindows ? [...prefs.avoidedTimeWindows] : undefined,
    avoidedTimeRanges: prefs.avoidedTimeRanges ? [...prefs.avoidedTimeRanges] : undefined,
    customWeights: prefs.customWeights ? { ...prefs.customWeights } : undefined,
  };
}

export function getPathForStep(mode: 'auto' | 'manual', step: 1 | 2 | 3 | 4): string {
  if (step === 1) return '/';
  if (mode === 'manual') return '/build';
  if (step === 2) return '/courses';
  if (step === 3) return '/preferences';
  return '/routines';
}

export function getTitleForStep(mode: 'auto' | 'manual', step: 1 | 2 | 3 | 4): string {
  if (step === 1) return 'Upload | Routine Studio';
  if (mode === 'manual') return 'Build routine | Routine Studio';
  if (step === 2) return 'Select courses | Routine Studio';
  if (step === 3) return 'Preferences | Routine Studio';
  return 'Routines | Routine Studio';
}

export function parsePathname(pathname: string): RouteStepId {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  switch (normalized) {
    case '/courses':
      return 'courses';
    case '/preferences':
      return 'preferences';
    case '/routines':
      return 'routines';
    case '/build':
      return 'build';
    default:
      return 'upload';
  }
}

export function isPageReload(): boolean {
  try {
    if (typeof performance === 'undefined') return false;
    if (typeof performance.getEntriesByType === 'function') {
      const entries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
      if (entries.length > 0 && entries[0]?.type) {
        return entries[0].type === 'reload';
      }
    }
    const legacyNav = (performance as Performance & { navigation?: { type?: number } }).navigation;
    if (legacyNav && typeof legacyNav.type === 'number') {
      return legacyNav.type === 1;
    }
  } catch {
    return false;
  }
  return false;
}

export function resolveHydratedSession(
  saved: PersistedSessionState | null,
  pathname: string,
  isReload: boolean,
  defaultPreferences: AdvisingPreferences,
): HydrationResolution {
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';
  const route = parsePathname(normalizedPath);

  if (isReload && route === 'upload') {
    return { action: 'fresh', session: null, shouldRewriteStorage: true };
  }

  if (!saved || !saved.baseIndexResult) {
    return { action: 'fresh', session: null, shouldRewriteStorage: false };
  }

  if (isReload) {
    if (route === 'courses') {
      return {
        action: 'restore',
        shouldRewriteStorage: true,
        session: {
          ...saved,
          appMode: 'auto',
          currentStep: 2,
          maxReachedStep: 2,
          selectedCodes: [],
          extraction: null,
          pinnedSectionByCourse: {},
          excludedSectionIds: [],
        },
      };
    }

    if (route === 'preferences') {
      if (saved.selectedCodes.length === 0) {
        return {
          action: 'restore',
          shouldRewriteStorage: true,
          session: {
            ...saved,
            appMode: 'auto',
            currentStep: 2,
            maxReachedStep: 2,
            extraction: null,
            pinnedSectionByCourse: {},
            excludedSectionIds: [],
          },
        };
      }

      return {
        action: 'restore',
        shouldRewriteStorage: true,
        session: {
          ...saved,
          appMode: 'auto',
          currentStep: 3,
          maxReachedStep: 3,
          preferences: clonePreferences(defaultPreferences),
          pinnedSectionByCourse: {},
          excludedSectionIds: [],
        },
      };
    }

    if (route === 'routines') {
      if (saved.selectedCodes.length === 0) {
        return {
          action: 'restore',
          shouldRewriteStorage: true,
          session: {
            ...saved,
            appMode: 'auto',
            currentStep: 2,
            maxReachedStep: 2,
            extraction: null,
            pinnedSectionByCourse: {},
            excludedSectionIds: [],
          },
        };
      }

      return {
        action: 'restore',
        shouldRewriteStorage: true,
        session: {
          ...saved,
          appMode: 'auto',
          currentStep: 4,
          maxReachedStep: 4,
          pinnedSectionByCourse: {},
          excludedSectionIds: [],
        },
      };
    }

    // route === 'build'
    return {
      action: 'restore',
      shouldRewriteStorage: true,
      session: {
        ...saved,
        appMode: 'manual',
        currentStep: 2,
        maxReachedStep: 2,
        manualSelectedSections: [],
        manualFullSectionIds: [],
      },
    };
  }

  // Non-reload return (reopened tab or Back/Forward entry)
  if (normalizedPath === '/') {
    let targetMode = saved.appMode;
    let targetStep = saved.currentStep;
    let targetMax = saved.maxReachedStep;

    if (targetMode === 'manual') {
      if (targetStep > 2) targetStep = 2;
      if (targetMax > 2) targetMax = 2;
    } else if (targetStep >= 3 && saved.selectedCodes.length === 0) {
      targetStep = 2;
      targetMax = 2;
    }

    return {
      action: 'restore',
      shouldRewriteStorage: false,
      session: {
        ...saved,
        appMode: targetMode,
        currentStep: targetStep,
        maxReachedStep: targetMax,
      },
    };
  }

  if (route === 'upload') {
    return {
      action: 'restore',
      shouldRewriteStorage: false,
      session: {
        ...saved,
        currentStep: 1,
      },
    };
  }

  if (route === 'build') {
    return {
      action: 'restore',
      shouldRewriteStorage: false,
      session: {
        ...saved,
        appMode: 'manual',
        currentStep: 2,
        maxReachedStep: 2,
      },
    };
  }

  if (route === 'courses') {
    const nextMax =
      saved.appMode === 'auto' ? (Math.max(saved.maxReachedStep, 2) as 1 | 2 | 3 | 4) : 2;
    return {
      action: 'restore',
      shouldRewriteStorage: false,
      session: {
        ...saved,
        appMode: 'auto',
        currentStep: 2,
        maxReachedStep: nextMax,
      },
    };
  }

  if (route === 'preferences') {
    if (saved.selectedCodes.length === 0) {
      return {
        action: 'restore',
        shouldRewriteStorage: false,
        session: {
          ...saved,
          appMode: 'auto',
          currentStep: 2,
          maxReachedStep: 2,
        },
      };
    }

    const nextMax =
      saved.appMode === 'auto' ? (Math.max(saved.maxReachedStep, 3) as 1 | 2 | 3 | 4) : 3;
    return {
      action: 'restore',
      shouldRewriteStorage: false,
      session: {
        ...saved,
        appMode: 'auto',
        currentStep: 3,
        maxReachedStep: nextMax,
      },
    };
  }

  // route === 'routines'
  if (saved.selectedCodes.length === 0) {
    return {
      action: 'restore',
      shouldRewriteStorage: false,
      session: {
        ...saved,
        appMode: 'auto',
        currentStep: 2,
        maxReachedStep: 2,
      },
    };
  }

  return {
    action: 'restore',
    shouldRewriteStorage: false,
    session: {
      ...saved,
      appMode: 'auto',
      currentStep: 4,
      maxReachedStep: 4,
    },
  };
}

export function hasPersistedSessionFlag(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(SESSION_FLAG_KEY) === '1';
  } catch {
    return false;
  }
}

function setPersistedSessionFlag(present: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (present) {
      window.localStorage.setItem(SESSION_FLAG_KEY, '1');
    } else {
      window.localStorage.removeItem(SESSION_FLAG_KEY);
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(db: IDBDatabase, key: string): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDelete(db: IDBDatabase, key: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function saveSourceBlob(source: PersistedSource | null): Promise<void> {
  return enqueueWrite(async () => {
    const db = await openDatabase();
    if (!db) return;
    try {
      if (source === null) {
        await idbDelete(db, SOURCE_BLOB_KEY);
      } else {
        await idbPut(db, SOURCE_BLOB_KEY, source);
      }
    } finally {
      db.close();
    }
  });
}

export function saveSessionState(state: PersistedSessionState): Promise<void> {
  return enqueueWrite(async () => {
    const db = await openDatabase();
    if (!db) return;
    try {
      await idbPut(db, SESSION_KEY, state);
      setPersistedSessionFlag(true);
    } finally {
      db.close();
    }
  });
}

export async function loadPersistedSession(): Promise<{
  session: PersistedSessionState | null;
  source: PersistedSource | null;
}> {
  await writeQueue;
  const db = await openDatabase();
  if (!db) return { session: null, source: null };
  try {
    const [session, source] = await Promise.all([
      idbGet<PersistedSessionState>(db, SESSION_KEY),
      idbGet<PersistedSource>(db, SOURCE_BLOB_KEY),
    ]);
    return {
      session: session && session.version === 1 ? session : null,
      source: source ?? null,
    };
  } catch {
    return { session: null, source: null };
  } finally {
    db.close();
  }
}

export function clearPersistedSession(): Promise<void> {
  setPersistedSessionFlag(false);
  return enqueueWrite(async () => {
    const db = await openDatabase();
    if (!db) return;
    try {
      await Promise.all([idbDelete(db, SESSION_KEY), idbDelete(db, SOURCE_BLOB_KEY)]);
    } finally {
      db.close();
    }
  });
}
