import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CourseSelectStep } from './components/CourseSelectStep';
import { ManualBuilderStep } from './components/ManualBuilderStep';
import { PdfUploadStep } from './components/PdfUploadStep';
import { PreferencesStep } from './components/PreferencesStep';
import { RoutineResultsStep } from './components/RoutineResultsStep';
import { StepperNav } from './components/StepperNav';
import { formatRoutineAsText, generateRoutineIcs } from './engine/exporters';
import {
  extractFromSections,
  extractSelectedCourses,
  indexFromSections,
  indexPdfCatalog,
} from './engine/pdfParser';
import {
  SAMPLE_DATASETS,
  generateSamplePdfBytes,
  getSampleSections,
  type SampleDatasetId,
} from './engine/sampleDatasets';
import {
  rebuildTradeoffAlternatives,
  sectionsConflict,
  solveSchedules,
} from './engine/scheduler';
import { detectClassTimeBlocks, rerankRoutines } from './engine/scoring';
import {
  clearPersistedSession,
  getPathForStep,
  getTitleForStep,
  hasPersistedSessionFlag,
  isPageReload,
  loadPersistedSession,
  parsePathname,
  resolveHydratedSession,
  saveSessionState,
  saveSourceBlob,
  type PersistedSessionState,
  type PersistedSource,
} from './engine/sessionPersistence';
import { normalizeCourseCode } from './engine/timeAndDays';
import type {
  AdvisingPreferences,
  DayConvention,
  PdfIndexResult,
  PriorityMode,
  ScheduleWeights,
  ScoredRoutine,
  Section,
  SelectedCoursesExtraction,
  SolverResult,
} from './types/advising';

type ActiveSource =
  | { kind: 'file'; file: File }
  | { kind: 'sample-pdf'; sampleId: SampleDatasetId; fileName: string; bytes: Uint8Array }
  | { kind: 'sample-direct'; sampleId: SampleDatasetId; fileName: string; convention: DayConvention };

const DEFAULT_PREFERENCES: AdvisingPreferences = {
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

function mergeManualIntoIndex(
  base: PdfIndexResult,
  manualSections: Section[],
): PdfIndexResult {
  if (manualSections.length === 0) return base;

  const manualIndex = indexFromSections(manualSections, base.fileName, base.detectedConvention);
  const byCode = new Map(base.courses.map((c) => [c.code, { ...c, faculties: [...c.faculties] }]));

  for (const mc of manualIndex.courses) {
    const existing = byCode.get(mc.code);
    if (!existing) {
      byCode.set(mc.code, mc);
    } else {
      const mergedFaculties = new Set([...existing.faculties, ...mc.faculties]);
      existing.sectionCount += mc.sectionCount;
      existing.faculties = [...mergedFaculties].sort((a, b) => a.localeCompare(b));
      existing.hasFacultyData = existing.hasFacultyData || mc.hasFacultyData;
    }
  }

  const courses = [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
  const hasFacultyData = courses.some((c) => c.hasFacultyData);

  return {
    ...base,
    totalSectionsScanned: base.totalSectionsScanned + manualSections.length,
    courses,
    hasFacultyData,
    sampleRows: [...manualIndex.sampleRows, ...base.sampleRows].slice(0, 15),
  };
}

function restoreActiveSource(saved: PersistedSource): ActiveSource {
  if (saved.kind === 'file') {
    return {
      kind: 'file',
      file: new File([saved.bytes], saved.fileName, {
        type: saved.mimeType || 'application/pdf',
      }),
    };
  }
  if (saved.kind === 'sample-pdf') {
    return {
      kind: 'sample-pdf',
      sampleId: saved.sampleId,
      fileName: saved.fileName,
      bytes: new Uint8Array(saved.bytes),
    };
  }
  return {
    kind: 'sample-direct',
    sampleId: saved.sampleId,
    fileName: saved.fileName,
    convention: saved.convention,
  };
}

async function serializeActiveSource(active: ActiveSource): Promise<PersistedSource> {
  if (active.kind === 'file') {
    const bytes = await active.file.arrayBuffer();
    return {
      kind: 'file',
      fileName: active.file.name,
      mimeType: active.file.type || 'application/pdf',
      bytes,
    };
  }
  if (active.kind === 'sample-pdf') {
    return {
      kind: 'sample-pdf',
      sampleId: active.sampleId,
      fileName: active.fileName,
      bytes: active.bytes.slice().buffer,
    };
  }
  return {
    kind: 'sample-direct',
    sampleId: active.sampleId,
    fileName: active.fileName,
    convention: active.convention,
  };
}

async function extractCatalogSections(
  activeSource: ActiveSource | null,
  codes: string[],
  conv: DayConvention,
  extraManualSections: Section[],
): Promise<SelectedCoursesExtraction> {
  let baseExtraction: SelectedCoursesExtraction = {
    sectionsByCourse: {},
    retainedSectionCount: 0,
    discardedSectionCount: 0,
    hasFacultyData: false,
  };

  if (activeSource?.kind === 'file') {
    baseExtraction = await extractSelectedCourses(activeSource.file, codes, conv);
  } else if (activeSource?.kind === 'sample-pdf') {
    baseExtraction = await extractSelectedCourses(activeSource.bytes, codes, conv);
  } else if (activeSource?.kind === 'sample-direct') {
    const tempSections = getSampleSections(activeSource.sampleId);
    baseExtraction = extractFromSections(tempSections, codes);
  }

  if (extraManualSections.length > 0) {
    const manualExt = extractFromSections(extraManualSections, codes);
    for (const code of Object.keys(manualExt.sectionsByCourse)) {
      const list = manualExt.sectionsByCourse[code] ?? [];
      if (!baseExtraction.sectionsByCourse[code]) {
        baseExtraction.sectionsByCourse[code] = [];
      }
      baseExtraction.sectionsByCourse[code].push(...list);
    }
    baseExtraction.retainedSectionCount += manualExt.retainedSectionCount;
    baseExtraction.discardedSectionCount += manualExt.discardedSectionCount;
    baseExtraction.hasFacultyData =
      baseExtraction.hasFacultyData || manualExt.hasFacultyData;
  }

  return baseExtraction;
}

function isPageReloadOnUpload(): boolean {
  if (typeof window === 'undefined') return false;
  return isPageReload() && parsePathname(window.location.pathname) === 'upload';
}

export function App() {
  const [isHydrating, setIsHydrating] = useState<boolean>(
    () => !isPageReloadOnUpload() && hasPersistedSessionFlag(),
  );
  const hasHydratedRef = useRef(false);
  const lastSavedSourceRef = useRef<ActiveSource | null>(null);

  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4>(1);
  const [maxReachedStep, setMaxReachedStep] = useState<1 | 2 | 3 | 4>(1);
  const [appMode, setAppMode] = useState<'auto' | 'manual'>('auto');

  const [convention, setConvention] = useState<DayConvention>('auto');
  const [source, setSource] = useState<ActiveSource | null>(null);
  const [baseIndexResult, setBaseIndexResult] = useState<PdfIndexResult | null>(null);
  const [manualSections, setManualSections] = useState<Section[]>([]);
  const [manualCatalogByCourse, setManualCatalogByCourse] = useState<Record<string, Section[]>>({});
  const [manualSelectedSections, setManualSelectedSections] = useState<Section[]>([]);
  const [manualFullSectionIds, setManualFullSectionIds] = useState<string[]>([]);
  const [isLoadingManual, setIsLoadingManual] = useState(false);

  const [isParsing, setIsParsing] = useState(false);
  const [parseProgress, setParseProgress] = useState<{ currentPage: number; totalPages: number } | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);

  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [extraction, setExtraction] = useState<SelectedCoursesExtraction | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);

  const [preferences, setPreferences] = useState<AdvisingPreferences>(DEFAULT_PREFERENCES);
  const [pinnedSectionByCourse, setPinnedSectionByCourse] = useState<Record<string, string>>({});
  const [excludedSectionIds, setExcludedSectionIds] = useState<string[]>([]);
  const [lastSeatUpdate, setLastSeatUpdate] = useState<{
    sectionId: string;
    courseCode: string;
    removedLabel: string;
    replacementLabel: string | null;
  } | null>(null);
  const [solverResult, setSolverResult] = useState<SolverResult | null>(null);

  const indexResult = useMemo(() => {
    if (!baseIndexResult) return null;
    return mergeManualIntoIndex(baseIndexResult, manualSections);
  }, [baseIndexResult, manualSections]);

  const selectedCourseItems = useMemo(() => {
    if (!indexResult) return [];
    const selectedSet = new Set(selectedCodes);
    return indexResult.courses.filter((c) => selectedSet.has(c.code));
  }, [indexResult, selectedCodes]);

  const effectiveHasFacultyData = useMemo(() => {
    if (extraction) return extraction.hasFacultyData;
    return indexResult?.hasFacultyData ?? false;
  }, [extraction, indexResult]);

  const availableTimeBlocks = useMemo(
    () => (extraction ? detectClassTimeBlocks(extraction.sectionsByCourse) : []),
    [extraction],
  );

  const navigateToStep = useCallback(
    (
      nextMode: 'auto' | 'manual',
      nextStep: 1 | 2 | 3 | 4,
      historyMode: 'push' | 'replace' | 'none' = 'push',
    ) => {
      setAppMode(nextMode);
      setCurrentStep(nextStep);
      if (typeof window !== 'undefined' && historyMode !== 'none') {
        const targetPath = getPathForStep(nextMode, nextStep);
        if (window.location.pathname !== targetPath) {
          if (historyMode === 'push') {
            window.history.pushState(null, '', targetPath);
          } else {
            window.history.replaceState(null, '', targetPath);
          }
        }
      }
    },
    [],
  );

  // Sync document title with current workflow step
  useEffect(() => {
    if (typeof document === 'undefined' || isHydrating) return;
    document.title = getTitleForStep(appMode, currentStep);
  }, [appMode, currentStep, isHydrating]);

  // Hydrate persisted session & apply per-step reload behavior on startup
  useEffect(() => {
    let cancelled = false;

    async function hydrate() {
      if (typeof window === 'undefined') {
        hasHydratedRef.current = true;
        setIsHydrating(false);
        return;
      }

      const reload = isPageReload();
      const pathname = window.location.pathname;

      if (reload && parsePathname(pathname) === 'upload') {
        await clearPersistedSession();
        if (cancelled) return;
        if (window.location.pathname !== '/') {
          window.history.replaceState(null, '', '/');
        }
        hasHydratedRef.current = true;
        setIsHydrating(false);
        return;
      }

      if (!hasPersistedSessionFlag()) {
        if (pathname !== '/') {
          window.history.replaceState(null, '', '/');
        }
        hasHydratedRef.current = true;
        setIsHydrating(false);
        return;
      }

      const loaded = await loadPersistedSession();
      if (cancelled) return;

      const resolved = resolveHydratedSession(
        loaded.session,
        pathname,
        reload,
        DEFAULT_PREFERENCES,
      );

      if (resolved.action === 'fresh' || !resolved.session) {
        if (resolved.shouldRewriteStorage) {
          await clearPersistedSession();
          if (cancelled) return;
        }
        if (window.location.pathname !== '/') {
          window.history.replaceState(null, '', '/');
        }
        hasHydratedRef.current = true;
        setIsHydrating(false);
        return;
      }

      const nextSession = resolved.session;
      const restoredSource = loaded.source ? restoreActiveSource(loaded.source) : null;
      lastSavedSourceRef.current = restoredSource;

      let nextExtraction = nextSession.extraction;
      if (
        nextSession.appMode === 'auto' &&
        nextSession.currentStep >= 3 &&
        !nextExtraction &&
        nextSession.selectedCodes.length > 0 &&
        (restoredSource || nextSession.manualSections.length > 0)
      ) {
        nextExtraction = await extractCatalogSections(
          restoredSource,
          nextSession.selectedCodes,
          nextSession.convention,
          nextSession.manualSections,
        );
        if (cancelled) return;
      }

      let nextManualCatalog = nextSession.manualCatalogByCourse;
      if (
        nextSession.appMode === 'manual' &&
        nextSession.currentStep === 2 &&
        Object.keys(nextManualCatalog).length === 0 &&
        nextSession.baseIndexResult &&
        (restoredSource || nextSession.manualSections.length > 0)
      ) {
        const mergedIndex = mergeManualIntoIndex(
          nextSession.baseIndexResult,
          nextSession.manualSections,
        );
        const allCodes = mergedIndex.courses.map((c) => c.code);
        const manualExt = await extractCatalogSections(
          restoredSource,
          allCodes,
          nextSession.convention,
          nextSession.manualSections,
        );
        if (cancelled) return;
        nextManualCatalog = manualExt.sectionsByCourse;
      }

      let nextSolverResult: SolverResult | null = null;
      if (
        nextSession.appMode === 'auto' &&
        nextSession.currentStep === 4 &&
        nextExtraction
      ) {
        nextSolverResult = solveSchedules(
          nextExtraction.sectionsByCourse,
          nextSession.preferences,
          nextExtraction.hasFacultyData,
          nextSession.pinnedSectionByCourse,
          nextSession.excludedSectionIds,
        );
      }

      setConvention(nextSession.convention);
      setSource(restoredSource);
      setBaseIndexResult(nextSession.baseIndexResult);
      setManualSections(nextSession.manualSections);
      setSelectedCodes(nextSession.selectedCodes);
      setExtraction(nextExtraction);
      setPreferences(nextSession.preferences);
      setPinnedSectionByCourse(nextSession.pinnedSectionByCourse);
      setExcludedSectionIds(nextSession.excludedSectionIds);
      setManualCatalogByCourse(nextManualCatalog);
      setManualSelectedSections(nextSession.manualSelectedSections);
      setManualFullSectionIds(nextSession.manualFullSectionIds);
      setSolverResult(nextSolverResult);
      setAppMode(nextSession.appMode);
      setCurrentStep(nextSession.currentStep);
      setMaxReachedStep(nextSession.maxReachedStep);

      const targetPath = getPathForStep(nextSession.appMode, nextSession.currentStep);
      if (window.location.pathname !== targetPath) {
        window.history.replaceState(null, '', targetPath);
      }

      if (resolved.shouldRewriteStorage) {
        await saveSessionState({
          ...nextSession,
          extraction: nextExtraction,
          manualCatalogByCourse: nextManualCatalog,
        });
        if (cancelled) return;
      }

      hasHydratedRef.current = true;
      setIsHydrating(false);
    }

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist source binary/metadata separately from lightweight workflow state
  useEffect(() => {
    if (!hasHydratedRef.current || isHydrating) return;
    if (source === lastSavedSourceRef.current) return;
    lastSavedSourceRef.current = source;

    if (!source) {
      void saveSourceBlob(null);
      return;
    }

    let cancelled = false;
    void serializeActiveSource(source).then((serialized) => {
      if (!cancelled) {
        return saveSourceBlob(serialized);
      }
      return undefined;
    });

    return () => {
      cancelled = true;
    };
  }, [isHydrating, source]);

  // Persist workflow state whenever any step/selection changes
  useEffect(() => {
    if (!hasHydratedRef.current || isHydrating || !baseIndexResult) return;

    const snapshot: PersistedSessionState = {
      version: 1,
      appMode,
      currentStep,
      maxReachedStep,
      convention,
      baseIndexResult,
      manualSections,
      selectedCodes,
      extraction,
      preferences,
      pinnedSectionByCourse,
      excludedSectionIds,
      manualCatalogByCourse,
      manualSelectedSections,
      manualFullSectionIds,
    };
    void saveSessionState(snapshot);
  }, [
    appMode,
    baseIndexResult,
    convention,
    currentStep,
    excludedSectionIds,
    extraction,
    isHydrating,
    manualCatalogByCourse,
    manualFullSectionIds,
    manualSections,
    manualSelectedSections,
    maxReachedStep,
    pinnedSectionByCourse,
    preferences,
    selectedCodes,
  ]);

  const latestNavStateRef = useRef({
    appMode,
    currentStep,
    maxReachedStep,
    indexResult,
    source,
    convention,
    manualSections,
    selectedCodes,
    extraction,
    preferences,
    pinnedSectionByCourse,
    excludedSectionIds,
    manualCatalogByCourse,
    solverResult,
  });

  latestNavStateRef.current = {
    appMode,
    currentStep,
    maxReachedStep,
    indexResult,
    source,
    convention,
    manualSections,
    selectedCodes,
    extraction,
    preferences,
    pinnedSectionByCourse,
    excludedSectionIds,
    manualCatalogByCourse,
    solverResult,
  };

  // Handle browser Back / Forward buttons cleanly across steps
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onPopState = () => {
      if (!hasHydratedRef.current) return;
      const s = latestNavStateRef.current;
      const targetRoute = parsePathname(window.location.pathname);

      if (targetRoute === 'upload') {
        navigateToStep(s.appMode, 1, 'none');
        return;
      }

      if (!s.indexResult) {
        window.history.replaceState(null, '', getPathForStep(s.appMode, s.currentStep));
        return;
      }

      if (targetRoute === 'courses') {
        setMaxReachedStep((prev) => (prev < 2 ? 2 : prev));
        navigateToStep('auto', 2, 'none');
        return;
      }

      if (targetRoute === 'build') {
        if (Object.keys(s.manualCatalogByCourse).length === 0) {
          const allCodes = s.indexResult.courses.map((c) => c.code);
          void extractCatalogSections(
            s.source,
            allCodes,
            s.convention,
            s.manualSections,
          ).then((ext) => {
            setManualCatalogByCourse(ext.sectionsByCourse);
            setMaxReachedStep(2);
            navigateToStep('manual', 2, 'none');
          });
        } else {
          setMaxReachedStep(2);
          navigateToStep('manual', 2, 'none');
        }
        return;
      }

      if (targetRoute === 'preferences') {
        if (s.selectedCodes.length === 0) {
          window.history.replaceState(null, '', '/courses');
          setMaxReachedStep(2);
          navigateToStep('auto', 2, 'none');
          return;
        }
        if (!s.extraction) {
          void extractCatalogSections(
            s.source,
            s.selectedCodes,
            s.convention,
            s.manualSections,
          ).then((ext) => {
            setExtraction(ext);
            setMaxReachedStep((prev) => (prev < 3 ? 3 : prev));
            navigateToStep('auto', 3, 'none');
          });
        } else {
          setMaxReachedStep((prev) => (prev < 3 ? 3 : prev));
          navigateToStep('auto', 3, 'none');
        }
        return;
      }

      // targetRoute === 'routines'
      if (s.selectedCodes.length === 0) {
        window.history.replaceState(null, '', '/courses');
        setMaxReachedStep(2);
        navigateToStep('auto', 2, 'none');
        return;
      }

      if (!s.extraction) {
        void extractCatalogSections(
          s.source,
          s.selectedCodes,
          s.convention,
          s.manualSections,
        ).then((ext) => {
          setExtraction(ext);
          const res = solveSchedules(
            ext.sectionsByCourse,
            s.preferences,
            ext.hasFacultyData,
            s.pinnedSectionByCourse,
            s.excludedSectionIds,
          );
          setSolverResult(res);
          setMaxReachedStep(4);
          navigateToStep('auto', 4, 'none');
        });
        return;
      }

      if (!s.solverResult) {
        const res = solveSchedules(
          s.extraction.sectionsByCourse,
          s.preferences,
          s.extraction.hasFacultyData,
          s.pinnedSectionByCourse,
          s.excludedSectionIds,
        );
        setSolverResult(res);
      }
      setMaxReachedStep(4);
      navigateToStep('auto', 4, 'none');
    };

    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, [navigateToStep]);

  const resetDownstreamFromSource = useCallback(() => {
    setAppMode('auto');
    setSelectedCodes([]);
    setExtraction(null);
    setPinnedSectionByCourse({});
    setExcludedSectionIds([]);
    setLastSeatUpdate(null);
    setSolverResult(null);
    setManualCatalogByCourse({});
    setManualSelectedSections([]);
    setManualFullSectionIds([]);
    setPreferences(DEFAULT_PREFERENCES);
    setMaxReachedStep(1);
  }, []);

  const handleUploadFile = useCallback(
    async (file: File) => {
      setIsParsing(true);
      setParseProgress(null);
      setParseError(null);
      try {
        const result = await indexPdfCatalog(file, file.name, convention, {
          onProgress: (currentPage, totalPages) => {
            setParseProgress({ currentPage, totalPages });
          },
        });
        setSource({ kind: 'file', file });
        setBaseIndexResult(result);
        setManualSections([]);
        resetDownstreamFromSource();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to read this PDF file.';
        setParseError(msg);
      } finally {
        setIsParsing(false);
        setParseProgress(null);
      }
    },
    [convention, resetDownstreamFromSource],
  );

  const handleChangeConvention = useCallback(
    async (nextConvention: DayConvention) => {
      setConvention(nextConvention);
      if (!source) return;

      setIsParsing(true);
      setParseProgress(null);
      setParseError(null);
      try {
        if (source.kind === 'file') {
          const result = await indexPdfCatalog(source.file, source.file.name, nextConvention, {
            onProgress: (currentPage, totalPages) => {
              setParseProgress({ currentPage, totalPages });
            },
          });
          setBaseIndexResult(result);
        } else if (source.kind === 'sample-pdf') {
          const result = await indexPdfCatalog(source.bytes, source.fileName, nextConvention, {
            onProgress: (currentPage, totalPages) => {
              setParseProgress({ currentPage, totalPages });
            },
          });
          setBaseIndexResult(result);
        } else {
          const sampleSections = getSampleSections(source.sampleId);
          const result = indexFromSections(
            sampleSections,
            source.fileName,
            nextConvention === 'auto' ? source.convention : nextConvention,
          );
          setBaseIndexResult(result);
        }
        setExtraction(null);
        setSolverResult(null);
        setManualCatalogByCourse({});
        setManualSelectedSections([]);
        setManualFullSectionIds([]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to re-parse with selected convention.';
        setParseError(msg);
      } finally {
        setIsParsing(false);
        setParseProgress(null);
      }
    },
    [source],
  );

  const handleLoadSample = useCallback(
    async (sampleId: SampleDatasetId, asRealPdf = false) => {
      const meta = SAMPLE_DATASETS.find((m) => m.id === sampleId);
      const label = meta?.title ?? sampleId;

      setIsParsing(true);
      setParseError(null);
      try {
        let loadedResult: PdfIndexResult;
        if (asRealPdf) {
          const bytes = await generateSamplePdfBytes(sampleId);
          const fileName = `${sampleId}.pdf`;
          loadedResult = await indexPdfCatalog(bytes, fileName, convention);
          setSource({ kind: 'sample-pdf', sampleId, fileName, bytes });
          setBaseIndexResult(loadedResult);
        } else {
          const sections = getSampleSections(sampleId);
          const effectiveConv = convention === 'auto' ? meta?.convention ?? 'south-asian' : convention;
          loadedResult = indexFromSections(sections, `${label} (Sample)`, effectiveConv);
          setSource({
            kind: 'sample-direct',
            sampleId,
            fileName: `${label} (Sample)`,
            convention: meta?.convention ?? 'south-asian',
          });
          setBaseIndexResult(loadedResult);
        }
        setManualSections([]);
        resetDownstreamFromSource();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load sample catalog.';
        setParseError(msg);
      } finally {
        setIsParsing(false);
      }
    },
    [convention, resetDownstreamFromSource],
  );

  const handleAddManualSection = useCallback((partial: Omit<Section, 'id'>) => {
    const code = normalizeCourseCode(partial.courseCode);
    const id = `${code}-${partial.sectionCode}-manual-${Date.now()}`;
    const section: Section = {
      ...partial,
      id,
      courseCode: code,
      courseTitle: partial.courseTitle.trim() || code,
      sectionCode: partial.sectionCode.trim() || '01',
    };
    setManualSections((prev) => [...prev, section]);
    setManualCatalogByCourse({});
    setBaseIndexResult((prev) => {
      if (prev) return prev;
      return {
        fileName: 'Manual Entry',
        pageCount: 1,
        totalSectionsScanned: 0,
        courses: [],
        hasFacultyData: Boolean(section.faculty),
        detectedConvention: 'south-asian',
        warnings: [],
        sampleRows: [],
      };
    });
  }, []);

  const runExtractionForSelection = useCallback(
    async (codes: string[]): Promise<SelectedCoursesExtraction | null> => {
      if (codes.length === 0) {
        setExtraction(null);
        return null;
      }

      setIsExtracting(true);
      try {
        const nextExtraction = await extractCatalogSections(
          source,
          codes,
          convention,
          manualSections,
        );
        setExtraction(nextExtraction);
        return nextExtraction;
      } finally {
        setIsExtracting(false);
      }
    },
    [convention, manualSections, source],
  );

  const handleToggleCourse = useCallback((code: string) => {
    setSelectedCodes((prev) => {
      if (prev.includes(code)) {
        return prev.filter((item) => item !== code);
      }
      if (prev.length >= 7) {
        return prev;
      }
      return [...prev, code];
    });
    setExtraction(null);
    setPinnedSectionByCourse({});
    setExcludedSectionIds([]);
    setLastSeatUpdate(null);
    setSolverResult(null);
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedCodes([]);
    setExtraction(null);
    setPinnedSectionByCourse({});
    setExcludedSectionIds([]);
    setLastSeatUpdate(null);
    setSolverResult(null);
  }, []);

  const handleProceedToPreferences = useCallback(async () => {
    const ext = await runExtractionForSelection(selectedCodes);
    if (!ext) return;

    // Prune stale faculty preferences and time blocks for courses no longer selected
    const selectedSet = new Set(selectedCodes);
    const nextBlockIds = new Set(
      detectClassTimeBlocks(ext.sectionsByCourse).map((b) => b.id),
    );
    setPreferences((prev) => {
      const nextPrefByCourse: Record<string, string[]> = {};
      const nextAvoidByCourse: Record<string, string[]> = {};
      for (const code of Object.keys(prev.preferredFacultiesByCourse)) {
        if (selectedSet.has(code)) {
          nextPrefByCourse[code] = prev.preferredFacultiesByCourse[code];
        }
      }
      for (const code of Object.keys(prev.avoidedFacultiesByCourse)) {
        if (selectedSet.has(code)) {
          nextAvoidByCourse[code] = prev.avoidedFacultiesByCourse[code];
        }
      }
      const nextTimeRanges = (prev.preferredTimeRanges ?? []).filter((r) =>
        nextBlockIds.has(r.id),
      );
      const nextAvoidedTimeRanges = (prev.avoidedTimeRanges ?? []).filter((r) =>
        nextBlockIds.has(r.id),
      );
      return {
        ...prev,
        preferredFacultiesByCourse: nextPrefByCourse,
        avoidedFacultiesByCourse: nextAvoidByCourse,
        preferredTimeRanges: nextTimeRanges,
        avoidedTimeRanges: nextAvoidedTimeRanges,
      };
    });

    setMaxReachedStep((prev) => (prev < 3 ? 3 : prev));
    navigateToStep('auto', 3, 'push');
  }, [navigateToStep, runExtractionForSelection, selectedCodes]);

  const handleGenerateRoutines = useCallback(async () => {
    const activeExtraction =
      extraction ?? (await runExtractionForSelection(selectedCodes));
    if (!activeExtraction) return;

    const result = solveSchedules(
      activeExtraction.sectionsByCourse,
      preferences,
      activeExtraction.hasFacultyData,
      pinnedSectionByCourse,
      excludedSectionIds,
    );
    setSolverResult(result);
    setMaxReachedStep(4);
    navigateToStep('auto', 4, 'push');
  }, [
    excludedSectionIds,
    extraction,
    navigateToStep,
    pinnedSectionByCourse,
    preferences,
    runExtractionForSelection,
    selectedCodes,
  ]);

  const handleChangePriorityMode = useCallback(
    (mode: PriorityMode, customWeights?: ScheduleWeights) => {
      const nextPrefs: AdvisingPreferences = {
        ...preferences,
        priorityMode: mode,
        customWeights: mode === 'custom' ? customWeights ?? preferences.customWeights : preferences.customWeights,
      };
      setPreferences(nextPrefs);

      setSolverResult((prev) => {
        if (!prev) return prev;
        const reranked = rerankRoutines(prev.allRoutines, nextPrefs, effectiveHasFacultyData);
        const { bestOverall, alternatives } = rebuildTradeoffAlternatives(
          reranked,
          nextPrefs,
          effectiveHasFacultyData,
        );
        return {
          ...prev,
          bestOverall,
          alternatives,
          allRoutines: reranked,
        };
      });
    },
    [effectiveHasFacultyData, preferences],
  );

  const handleTogglePinSection = useCallback(
    (courseCode: string, sectionId: string) => {
      if (!extraction) return;
      const nextPins = { ...pinnedSectionByCourse };
      if (nextPins[courseCode] === sectionId) {
        delete nextPins[courseCode];
      } else {
        nextPins[courseCode] = sectionId;
      }
      setPinnedSectionByCourse(nextPins);
      setLastSeatUpdate(null);

      const nextResult = solveSchedules(
        extraction.sectionsByCourse,
        preferences,
        extraction.hasFacultyData,
        nextPins,
        excludedSectionIds,
      );
      setSolverResult(nextResult);
    },
    [excludedSectionIds, extraction, pinnedSectionByCourse, preferences],
  );

  const handleClearPins = useCallback(() => {
    if (!extraction) return;
    setPinnedSectionByCourse({});
    setLastSeatUpdate(null);
    const nextResult = solveSchedules(
      extraction.sectionsByCourse,
      preferences,
      extraction.hasFacultyData,
      {},
      excludedSectionIds,
    );
    setSolverResult(nextResult);
  }, [excludedSectionIds, extraction, preferences]);

  const handleMarkSectionFull = useCallback(
    (courseCode: string, sectionId: string) => {
      if (!extraction || excludedSectionIds.includes(sectionId)) return;

      const courseSections = extraction.sectionsByCourse[courseCode] ?? [];
      const removedSec = courseSections.find((s) => s.id === sectionId);
      const removedLabel = removedSec ? `${courseCode}.${removedSec.sectionCode}` : courseCode;

      const nextExcluded = [...excludedSectionIds, sectionId];
      const nextPins = { ...pinnedSectionByCourse };
      if (nextPins[courseCode] === sectionId) {
        delete nextPins[courseCode];
      }

      const nextResult = solveSchedules(
        extraction.sectionsByCourse,
        preferences,
        extraction.hasFacultyData,
        nextPins,
        nextExcluded,
      );

      const replacementSec = nextResult.bestOverall?.sections.find(
        (s) => s.courseCode === courseCode,
      );
      const replacementLabel = replacementSec
        ? `${courseCode}.${replacementSec.sectionCode}`
        : null;

      setExcludedSectionIds(nextExcluded);
      setPinnedSectionByCourse(nextPins);
      setSolverResult(nextResult);
      setLastSeatUpdate({
        sectionId,
        courseCode,
        removedLabel,
        replacementLabel,
      });
    },
    [excludedSectionIds, extraction, pinnedSectionByCourse, preferences],
  );

  const handleRestoreExcludedSection = useCallback(
    (sectionId: string) => {
      if (!extraction) return;
      const nextExcluded = excludedSectionIds.filter((id) => id !== sectionId);
      setExcludedSectionIds(nextExcluded);
      setLastSeatUpdate(null);

      const nextResult = solveSchedules(
        extraction.sectionsByCourse,
        preferences,
        extraction.hasFacultyData,
        pinnedSectionByCourse,
        nextExcluded,
      );
      setSolverResult(nextResult);
    },
    [excludedSectionIds, extraction, pinnedSectionByCourse, preferences],
  );

  const handleClearExcluded = useCallback(() => {
    if (!extraction) return;
    setExcludedSectionIds([]);
    setLastSeatUpdate(null);

    const nextResult = solveSchedules(
      extraction.sectionsByCourse,
      preferences,
      extraction.hasFacultyData,
      pinnedSectionByCourse,
      [],
    );
    setSolverResult(nextResult);
  }, [extraction, pinnedSectionByCourse, preferences]);

  const excludedSectionsInfo = useMemo(() => {
    if (!extraction || excludedSectionIds.length === 0) return [];
    const lookup = new Map<string, { id: string; courseCode: string; sectionCode: string }>();
    for (const [courseCode, list] of Object.entries(extraction.sectionsByCourse)) {
      for (const sec of list) {
        lookup.set(sec.id, { id: sec.id, courseCode, sectionCode: sec.sectionCode });
      }
    }
    return excludedSectionIds
      .map((id) => lookup.get(id))
      .filter((item): item is { id: string; courseCode: string; sectionCode: string } => Boolean(item));
  }, [excludedSectionIds, extraction]);

  const handleCopyText = useCallback(async (routine: ScoredRoutine) => {
    const text = formatRoutineAsText(routine);
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
  }, []);

  const handleDownloadIcs = useCallback((routine: ScoredRoutine) => {
    const ics = generateRoutineIcs(routine);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'advising-routine.ics';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, []);

  const handleStartAutoPlan = useCallback(() => {
    setMaxReachedStep((prev) => (appMode === 'manual' ? 2 : prev < 2 ? 2 : prev));
    navigateToStep('auto', 2, 'push');
  }, [appMode, navigateToStep]);

  const handleStartManualBuild = useCallback(async () => {
    if (!indexResult || indexResult.courses.length === 0) return;

    const allCodes = indexResult.courses.map((c) => c.code);
    if (Object.keys(manualCatalogByCourse).length === 0) {
      setIsLoadingManual(true);
      try {
        const baseExt = await extractCatalogSections(
          source,
          allCodes,
          convention,
          manualSections,
        );
        setManualCatalogByCourse(baseExt.sectionsByCourse);
      } finally {
        setIsLoadingManual(false);
      }
    }

    setMaxReachedStep(2);
    navigateToStep('manual', 2, 'push');
  }, [convention, indexResult, manualCatalogByCourse, manualSections, navigateToStep, source]);

  const handleToggleManualSection = useCallback(
    (section: Section) => {
      setManualSelectedSections((prev) => {
        if (prev.some((s) => s.id === section.id)) {
          return prev.filter((s) => s.id !== section.id);
        }
        if (manualFullSectionIds.includes(section.id)) {
          return prev;
        }
        for (const other of prev) {
          if (other.courseCode !== section.courseCode && sectionsConflict(section, other)) {
            return prev;
          }
        }
        return [...prev.filter((s) => s.courseCode !== section.courseCode), section].sort((a, b) =>
          a.courseCode.localeCompare(b.courseCode),
        );
      });
    },
    [manualFullSectionIds],
  );

  const handleToggleManualFullSection = useCallback((section: Section) => {
    setManualFullSectionIds((prev) =>
      prev.includes(section.id)
        ? prev.filter((id) => id !== section.id)
        : [...prev, section.id],
    );
    setManualSelectedSections((prev) =>
      prev.some((s) => s.id === section.id)
        ? prev.filter((s) => s.id !== section.id)
        : prev,
    );
  }, []);

  const handleClearManualFullSections = useCallback(() => {
    setManualFullSectionIds([]);
  }, []);

  const handleSelectStep = useCallback(
    async (step: 1 | 2 | 3 | 4) => {
      if (step > maxReachedStep) return;
      if (appMode === 'manual') {
        if (step <= 2) navigateToStep('manual', step, 'push');
        return;
      }
      let activeExt = extraction;
      if (step >= 3 && !activeExt && selectedCodes.length > 0) {
        activeExt = await runExtractionForSelection(selectedCodes);
      }
      if (step === 4 && !solverResult && activeExt) {
        const res = solveSchedules(
          activeExt.sectionsByCourse,
          preferences,
          activeExt.hasFacultyData,
          pinnedSectionByCourse,
          excludedSectionIds,
        );
        setSolverResult(res);
      }
      navigateToStep('auto', step, 'push');
    },
    [
      appMode,
      excludedSectionIds,
      extraction,
      maxReachedStep,
      navigateToStep,
      pinnedSectionByCourse,
      preferences,
      runExtractionForSelection,
      selectedCodes,
      solverResult,
    ],
  );

  return (
    <div className="app-shell">
      <StepperNav
        currentStep={currentStep}
        maxReachedStep={maxReachedStep}
        mode={appMode}
        onSelectStep={handleSelectStep}
        fileName={indexResult?.fileName}
        retainedCount={appMode === 'auto' ? extraction?.retainedSectionCount : undefined}
      />

      <main className="app-main" id="main-content">
        {!isHydrating && currentStep === 1 && (
          <PdfUploadStep
            indexResult={indexResult}
            isParsing={isParsing}
            isLoadingManual={isLoadingManual}
            parseProgress={parseProgress}
            parseError={parseError}
            convention={convention}
            onChangeConvention={handleChangeConvention}
            onUploadFile={handleUploadFile}
            onLoadSample={handleLoadSample}
            onAddManualSection={handleAddManualSection}
            onStartAutoPlan={handleStartAutoPlan}
            onStartManualBuild={handleStartManualBuild}
          />
        )}

        {!isHydrating && appMode === 'manual' && currentStep === 2 && indexResult && (
          <ManualBuilderStep
            indexResult={indexResult}
            sectionsByCourse={manualCatalogByCourse}
            selectedSections={manualSelectedSections}
            fullSectionIds={manualFullSectionIds}
            hasFacultyData={indexResult.hasFacultyData}
            onToggleSection={handleToggleManualSection}
            onToggleFullSection={handleToggleManualFullSection}
            onClearFullSections={handleClearManualFullSections}
            onClearAll={() => setManualSelectedSections([])}
            onCopyText={handleCopyText}
            onDownloadIcs={handleDownloadIcs}
          />
        )}

        {!isHydrating && appMode === 'auto' && currentStep === 2 && indexResult && (
          <CourseSelectStep
            indexResult={indexResult}
            selectedCodes={selectedCodes}
            onToggleCourse={handleToggleCourse}
            onClearSelection={handleClearSelection}
            extractionStats={
              extraction
                ? {
                    retainedSectionCount: extraction.retainedSectionCount,
                    discardedSectionCount: extraction.discardedSectionCount,
                  }
                : null
            }
            isExtracting={isExtracting}
            onBack={() => navigateToStep('auto', 1, 'push')}
            onContinue={handleProceedToPreferences}
          />
        )}

        {!isHydrating && appMode === 'auto' && currentStep === 3 && (
          <PreferencesStep
            selectedCourses={selectedCourseItems}
            hasFacultyData={effectiveHasFacultyData}
            availableTimeBlocks={availableTimeBlocks}
            preferences={preferences}
            onChangePreferences={setPreferences}
            onBack={() => navigateToStep('auto', 2, 'push')}
            onGenerate={handleGenerateRoutines}
          />
        )}

        {!isHydrating && appMode === 'auto' && currentStep === 4 && solverResult && (
          <RoutineResultsStep
            solverResult={solverResult}
            preferences={preferences}
            hasFacultyData={effectiveHasFacultyData}
            pinnedSectionByCourse={pinnedSectionByCourse}
            excludedSections={excludedSectionsInfo}
            lastSeatUpdate={lastSeatUpdate}
            onTogglePinSection={handleTogglePinSection}
            onClearPins={handleClearPins}
            onMarkSectionFull={handleMarkSectionFull}
            onRestoreExcludedSection={handleRestoreExcludedSection}
            onClearExcluded={handleClearExcluded}
            onDismissSeatUpdate={() => setLastSeatUpdate(null)}
            onChangePriorityMode={handleChangePriorityMode}
            onCopyText={handleCopyText}
            onDownloadIcs={handleDownloadIcs}
            onBackToPreferences={() => navigateToStep('auto', 3, 'push')}
            onBackToCourses={() => navigateToStep('auto', 2, 'push')}
          />
        )}
      </main>
    </div>
  );
}

export default App;
