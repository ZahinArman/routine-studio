import { describe, expect, it } from 'vitest';
import type { AdvisingPreferences, PdfIndexResult, Section } from '../../types/advising';
import {
  getPathForStep,
  getTitleForStep,
  parsePathname,
  resolveHydratedSession,
  type PersistedSessionState,
} from '../sessionPersistence';

const DEFAULT_PREFS: AdvisingPreferences = {
  targetDays: 3,
  maxClassesPerDay: null,
  avoidDays: [],
  preferredFacultiesByCourse: {},
  avoidedFacultiesByCourse: {},
  globalPreferredFaculties: [],
  preferredTimeWindows: [],
  preferredTimeRanges: [],
  avoidedTimeWindows: [],
  avoidedTimeRanges: [],
  breakPreference: 'any',
  maxBreakHours: 3,
  priorityMode: 'balanced',
};

const SAMPLE_SECTION: Section = {
  id: 'CSE115-01',
  courseCode: 'CSE115',
  courseTitle: 'Programming I',
  sectionCode: '01',
  faculty: 'Dr. A',
  meetings: [{ day: 'Sun', startMin: 510, endMin: 600, room: 'NAC301', kind: 'lecture' }],
};

const SAMPLE_INDEX: PdfIndexResult = {
  fileName: 'catalog.pdf',
  pageCount: 2,
  totalSectionsScanned: 10,
  courses: [
    {
      code: 'CSE115',
      title: 'Programming I',
      sectionCount: 1,
      faculties: ['Dr. A'],
      hasFacultyData: true,
    },
  ],
  hasFacultyData: true,
  detectedConvention: 'south-asian',
  warnings: [],
  sampleRows: [],
};

function makeSavedSession(
  overrides: Partial<PersistedSessionState> = {},
): PersistedSessionState {
  return {
    version: 1,
    appMode: 'auto',
    currentStep: 4,
    maxReachedStep: 4,
    convention: 'south-asian',
    baseIndexResult: SAMPLE_INDEX,
    manualSections: [SAMPLE_SECTION],
    selectedCodes: ['CSE115', 'MAT120'],
    extraction: {
      sectionsByCourse: { CSE115: [SAMPLE_SECTION] },
      retainedSectionCount: 1,
      discardedSectionCount: 0,
      hasFacultyData: true,
    },
    preferences: {
      ...DEFAULT_PREFS,
      targetDays: 2,
      avoidDays: ['Thu'],
      priorityMode: 'faculty',
    },
    pinnedSectionByCourse: { CSE115: 'CSE115-01' },
    excludedSectionIds: ['MAT120-02'],
    manualCatalogByCourse: { CSE115: [SAMPLE_SECTION] },
    manualSelectedSections: [SAMPLE_SECTION],
    manualFullSectionIds: ['CSE115-02'],
    ...overrides,
  };
}

describe('sessionPersistence routing and hydration', () => {
  it('maps step routes, titles, and pathnames including trailing slashes and unknown paths', () => {
    expect(getPathForStep('auto', 1)).toBe('/');
    expect(getPathForStep('manual', 1)).toBe('/');
    expect(getPathForStep('auto', 2)).toBe('/courses');
    expect(getPathForStep('auto', 3)).toBe('/preferences');
    expect(getPathForStep('auto', 4)).toBe('/routines');
    expect(getPathForStep('manual', 2)).toBe('/build');

    expect(getTitleForStep('auto', 1)).toBe('Upload | Routine Studio');
    expect(getTitleForStep('auto', 2)).toBe('Select courses | Routine Studio');
    expect(getTitleForStep('auto', 3)).toBe('Preferences | Routine Studio');
    expect(getTitleForStep('auto', 4)).toBe('Routines | Routine Studio');
    expect(getTitleForStep('manual', 2)).toBe('Build routine | Routine Studio');

    expect(parsePathname('/')).toBe('upload');
    expect(parsePathname('/upload/')).toBe('upload');
    expect(parsePathname('/courses')).toBe('courses');
    expect(parsePathname('/courses/')).toBe('courses');
    expect(parsePathname('/preferences')).toBe('preferences');
    expect(parsePathname('/routines/')).toBe('routines');
    expect(parsePathname('/build')).toBe('build');
    expect(parsePathname('/unknown-route')).toBe('upload');
  });

  it('starts completely fresh when reloading on Step 1 (/)', () => {
    const saved = makeSavedSession();
    const res = resolveHydratedSession(saved, '/', true, DEFAULT_PREFS);

    expect(res.action).toBe('fresh');
    expect(res.session).toBeNull();
    expect(res.shouldRewriteStorage).toBe(true);
  });

  it('resets only course selections when reloading on /courses while keeping the PDF and manual sections', () => {
    const saved = makeSavedSession();
    const res = resolveHydratedSession(saved, '/courses', true, DEFAULT_PREFS);

    expect(res.action).toBe('restore');
    expect(res.shouldRewriteStorage).toBe(true);
    expect(res.session?.appMode).toBe('auto');
    expect(res.session?.currentStep).toBe(2);
    expect(res.session?.maxReachedStep).toBe(2);
    expect(res.session?.baseIndexResult).toEqual(SAMPLE_INDEX);
    expect(res.session?.manualSections).toEqual([SAMPLE_SECTION]);
    expect(res.session?.selectedCodes).toEqual([]);
    expect(res.session?.extraction).toBeNull();
    expect(res.session?.pinnedSectionByCourse).toEqual({});
    expect(res.session?.excludedSectionIds).toEqual([]);
  });

  it('keeps PDF and selected courses when reloading on /preferences and resets preferences + downstream locks', () => {
    const saved = makeSavedSession();
    const res = resolveHydratedSession(saved, '/preferences', true, DEFAULT_PREFS);

    expect(res.action).toBe('restore');
    expect(res.shouldRewriteStorage).toBe(true);
    expect(res.session?.appMode).toBe('auto');
    expect(res.session?.currentStep).toBe(3);
    expect(res.session?.maxReachedStep).toBe(3);
    expect(res.session?.selectedCodes).toEqual(['CSE115', 'MAT120']);
    expect(res.session?.extraction).toEqual(saved.extraction);
    expect(res.session?.preferences).toEqual(DEFAULT_PREFS);
    expect(res.session?.pinnedSectionByCourse).toEqual({});
    expect(res.session?.excludedSectionIds).toEqual([]);
  });

  it('keeps PDF, courses, and preferences when reloading on /routines and resets Step 4 pins and full marks', () => {
    const saved = makeSavedSession();
    const res = resolveHydratedSession(saved, '/routines', true, DEFAULT_PREFS);

    expect(res.action).toBe('restore');
    expect(res.shouldRewriteStorage).toBe(true);
    expect(res.session?.appMode).toBe('auto');
    expect(res.session?.currentStep).toBe(4);
    expect(res.session?.maxReachedStep).toBe(4);
    expect(res.session?.selectedCodes).toEqual(['CSE115', 'MAT120']);
    expect(res.session?.preferences).toEqual(saved.preferences);
    expect(res.session?.pinnedSectionByCourse).toEqual({});
    expect(res.session?.excludedSectionIds).toEqual([]);
  });

  it('keeps PDF and manual catalog when reloading on /build and resets added classes and full marks', () => {
    const saved = makeSavedSession({ appMode: 'manual', currentStep: 2, maxReachedStep: 2 });
    const res = resolveHydratedSession(saved, '/build', true, DEFAULT_PREFS);

    expect(res.action).toBe('restore');
    expect(res.shouldRewriteStorage).toBe(true);
    expect(res.session?.appMode).toBe('manual');
    expect(res.session?.currentStep).toBe(2);
    expect(res.session?.maxReachedStep).toBe(2);
    expect(res.session?.baseIndexResult).toEqual(SAMPLE_INDEX);
    expect(res.session?.manualCatalogByCourse).toEqual(saved.manualCatalogByCourse);
    expect(res.session?.manualSelectedSections).toEqual([]);
    expect(res.session?.manualFullSectionIds).toEqual([]);
  });

  it('resumes saved step and selections intact on non-reload return to /', () => {
    const saved = makeSavedSession({ appMode: 'manual', currentStep: 2, maxReachedStep: 2 });
    const res = resolveHydratedSession(saved, '/', false, DEFAULT_PREFS);

    expect(res.action).toBe('restore');
    expect(res.shouldRewriteStorage).toBe(false);
    expect(res.session?.appMode).toBe('manual');
    expect(res.session?.currentStep).toBe(2);
    expect(res.session?.manualSelectedSections).toEqual([SAMPLE_SECTION]);
    expect(res.session?.manualFullSectionIds).toEqual(['CSE115-02']);

    const autoSaved = makeSavedSession({ appMode: 'auto', currentStep: 3, maxReachedStep: 4 });
    const autoRes = resolveHydratedSession(autoSaved, '/', false, DEFAULT_PREFS);
    expect(autoRes.action).toBe('restore');
    expect(autoRes.session?.appMode).toBe('auto');
    expect(autoRes.session?.currentStep).toBe(3);
    expect(autoRes.session?.preferences).toEqual(autoSaved.preferences);
  });

  it('clamps /preferences and /routines to /courses when no courses are selected', () => {
    const saved = makeSavedSession({ selectedCodes: [], extraction: null, currentStep: 2 });

    const prefRes = resolveHydratedSession(saved, '/preferences', false, DEFAULT_PREFS);
    expect(prefRes.action).toBe('restore');
    expect(prefRes.session?.currentStep).toBe(2);
    expect(prefRes.session?.appMode).toBe('auto');

    const routineRes = resolveHydratedSession(saved, '/routines', false, DEFAULT_PREFS);
    expect(routineRes.action).toBe('restore');
    expect(routineRes.session?.currentStep).toBe(2);
    expect(routineRes.session?.appMode).toBe('auto');
  });
});
