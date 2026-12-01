import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  ChevronDown,
  Lock,
  Search,
  Share,
  Sliders,
  Undo2,
  X,
} from 'lucide-react';
import { isFacultyPreferenceActive } from '../engine/scoring';
import type {
  AdvisingPreferences,
  PriorityMode,
  ScheduleWeights,
  ScoredRoutine,
  SolverResult,
  TradeoffAlternative,
} from '../types/advising';
import { WeeklyTimetable } from './WeeklyTimetable';
import '../styles/results.css';

export interface ExcludedSectionSummary {
  id: string;
  courseCode: string;
  sectionCode: string;
}

export interface LastSeatUpdate {
  sectionId: string;
  courseCode: string;
  removedLabel: string;
  replacementLabel: string | null;
}

export interface RoutineResultsStepProps {
  solverResult: SolverResult;
  preferences: AdvisingPreferences;
  hasFacultyData: boolean;
  pinnedSectionByCourse: Record<string, string>;
  excludedSections: ExcludedSectionSummary[];
  lastSeatUpdate: LastSeatUpdate | null;
  onTogglePinSection: (courseCode: string, sectionId: string) => void;
  onClearPins: () => void;
  onMarkSectionFull: (courseCode: string, sectionId: string) => void;
  onRestoreExcludedSection: (sectionId: string) => void;
  onClearExcluded: () => void;
  onDismissSeatUpdate: () => void;
  onChangePriorityMode: (mode: PriorityMode, customWeights?: ScheduleWeights) => void;
  onCopyText: (routine: ScoredRoutine) => Promise<void>;
  onDownloadIcs: (routine: ScoredRoutine) => void;
  onBackToPreferences: () => void;
  onBackToCourses: () => void;
}

const PRIORITY_OPTIONS: Array<{ value: Exclude<PriorityMode, 'custom'>; label: string }> = [
  { value: 'balanced', label: 'Balanced' },
  { value: 'faculty', label: 'Faculty' },
  { value: 'schedule', label: 'Timing' },
  { value: 'fewest-days', label: 'Fewest days' },
];

const TRADEOFF_LABELS: Record<TradeoffAlternative['kind'], string> = {
  'strict-days': 'Fits target days',
  'plus-one-day': '+1 day option',
  'best-faculty': 'More preferred faculty',
  'best-timing': 'Better times',
  'fewest-days': 'Fewest days',
  'lighter-days': 'Lighter days',
};

function cleanCopy(text: string): string {
  return text
    .replace(/\s*·\s*/g, ', ')
    .replace(/\s+—\s+/g, ': ')
    .replace(/\s*→\s*/g, ' to ')
    .trim();
}

function setupDialogDismiss(dialog: HTMLDialogElement | null): () => void {
  if (!dialog) return () => {};
  const onClose = () => {
    dialog.returnValue = '';
  };
  dialog.addEventListener('close', onClose);

  let cleanupFallback: (() => void) | undefined;
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    let pressedOutside = false;
    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    cleanupFallback = () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }

  return () => {
    dialog.removeEventListener('close', onClose);
    cleanupFallback?.();
  };
}

export function RoutineResultsStep({
  solverResult,
  preferences,
  hasFacultyData,
  pinnedSectionByCourse,
  excludedSections,
  lastSeatUpdate,
  onTogglePinSection,
  onClearPins,
  onMarkSectionFull,
  onRestoreExcludedSection,
  onClearExcluded,
  onDismissSeatUpdate,
  onChangePriorityMode,
  onCopyText,
  onDownloadIcs,
  onBackToPreferences,
  onBackToCourses,
}: RoutineResultsStepProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDetailsElement>(null);
  const compareDialogRef = useRef<HTMLDialogElement>(null);
  const allDialogRef = useRef<HTMLDialogElement>(null);

  const idPrefix = useId();
  const compareTitleId = useId();
  const compareTableCaptionId = useId();
  const allDialogTitleId = useId();
  const comboSearchId = useId();
  const compareSelectId = useId();

  const [inspectedRoutineId, setInspectedRoutineId] = useState<string | null>(null);
  const [comparedRoutineId, setComparedRoutineId] = useState<string | null>(null);
  const [dayFilter, setDayFilter] = useState<number | null>(null);
  const [comboQuery, setComboQuery] = useState('');
  const [allBrowseLimit, setAllBrowseLimit] = useState(25);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  const facultyPrefsActive = useMemo(
    () => isFacultyPreferenceActive(preferences, hasFacultyData),
    [preferences, hasFacultyData],
  );

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => setupDialogDismiss(compareDialogRef.current), []);
  useEffect(() => setupDialogDismiss(allDialogRef.current), []);

  // Close the Export popover on outside click or Escape
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const details = exportMenuRef.current;
      if (details?.open && !details.contains(e.target as Node)) {
        details.open = false;
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const details = exportMenuRef.current;
      if (e.key === 'Escape' && details?.open) {
        details.open = false;
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const routinePool = useMemo(() => {
    const map = new Map<string, ScoredRoutine>();
    if (solverResult.bestOverall) {
      map.set(solverResult.bestOverall.id, solverResult.bestOverall);
    }
    for (const alt of solverResult.alternatives) {
      if (!map.has(alt.routine.id)) map.set(alt.routine.id, alt.routine);
    }
    for (const r of solverResult.allRoutines) {
      if (!map.has(r.id)) map.set(r.id, r);
    }
    return map;
  }, [solverResult]);

  const activeRoutine = useMemo(() => {
    if (inspectedRoutineId && routinePool.has(inspectedRoutineId)) {
      return routinePool.get(inspectedRoutineId) ?? solverResult.bestOverall;
    }
    return solverResult.bestOverall;
  }, [inspectedRoutineId, routinePool, solverResult.bestOverall]);

  const activeIndex = useMemo(() => {
    if (!activeRoutine) return -1;
    return solverResult.allRoutines.findIndex((r) => r.id === activeRoutine.id);
  }, [activeRoutine, solverResult.allRoutines]);

  const activeOptionNumber = activeIndex >= 0 ? activeIndex + 1 : null;

  const optionNumberById = useMemo(() => {
    const map = new Map<string, number>();
    solverResult.allRoutines.forEach((r, idx) => {
      map.set(r.id, idx + 1);
    });
    return map;
  }, [solverResult.allRoutines]);

  const selectRoutine = (routineId: string) => {
    setInspectedRoutineId(routineId);
    if (typeof window !== 'undefined' && window.innerWidth <= 1024) {
      heroRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Curated 4-item list for the right-hand Routines switcher
  const curatedBackups = useMemo(() => {
    const items: Array<{ routine: ScoredRoutine; title: string; note: string | null }> = [];
    const seen = new Set<string>();

    if (solverResult.bestOverall) {
      seen.add(solverResult.bestOverall.id);
      items.push({
        routine: solverResult.bestOverall,
        title: 'Best routine',
        note: null,
      });
    }

    for (const alt of solverResult.alternatives) {
      if (items.length >= 4) break;
      if (seen.has(alt.routine.id)) continue;
      seen.add(alt.routine.id);
      items.push({
        routine: alt.routine,
        title: TRADEOFF_LABELS[alt.kind],
        note: cleanCopy(alt.reason),
      });
    }

    for (let i = 0; i < solverResult.allRoutines.length && items.length < 4; i += 1) {
      const r = solverResult.allRoutines[i];
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      items.push({
        routine: r,
        title: `Option ${i + 1}`,
        note: null,
      });
    }

    if (activeRoutine && !seen.has(activeRoutine.id)) {
      const optNum = optionNumberById.get(activeRoutine.id);
      items.push({
        routine: activeRoutine,
        title: optNum ? `Option ${optNum}` : 'Selected option',
        note: null,
      });
    }

    return items;
  }, [activeRoutine, optionNumberById, solverResult]);

  const compareChoices = useMemo(() => {
    const list: Array<{ routine: ScoredRoutine; label: string }> = [];
    const seen = new Set<string>();
    const pushIf = (r: ScoredRoutine | null | undefined, label: string) => {
      if (!r || seen.has(r.id)) return;
      seen.add(r.id);
      list.push({ routine: r, label });
    };
    pushIf(solverResult.bestOverall, 'Best routine');
    for (const alt of solverResult.alternatives) {
      pushIf(alt.routine, TRADEOFF_LABELS[alt.kind]);
    }
    for (let i = 0; i < Math.min(20, solverResult.allRoutines.length); i += 1) {
      const r = solverResult.allRoutines[i];
      pushIf(r, `Option ${i + 1}, ${r.breakdown.dayCount}d, Max ${r.breakdown.maxClassesInADay}/day`);
    }
    return list;
  }, [solverResult]);

  const comparedRoutine = useMemo(() => {
    if (comparedRoutineId && routinePool.has(comparedRoutineId)) {
      return routinePool.get(comparedRoutineId) ?? null;
    }
    if (
      activeRoutine &&
      solverResult.bestOverall &&
      activeRoutine.id !== solverResult.bestOverall.id
    ) {
      return solverResult.bestOverall;
    }
    const fallback = compareChoices.find((c) => c.routine.id !== activeRoutine?.id);
    return fallback?.routine ?? activeRoutine ?? null;
  }, [comparedRoutineId, routinePool, activeRoutine, solverResult.bestOverall, compareChoices]);

  const dayCounts = useMemo(() => {
    return Object.entries(solverResult.dayCountDistribution)
      .map(([days, count]) => ({ days: Number(days), count }))
      .filter((item) => item.count > 0)
      .sort((a, b) => a.days - b.days);
  }, [solverResult.dayCountDistribution]);

  const filteredAllRoutines = useMemo(() => {
    const q = comboQuery.trim().toLowerCase();
    return solverResult.allRoutines.filter((routine) => {
      if (dayFilter !== null && routine.breakdown.dayCount !== dayFilter) {
        return false;
      }
      if (!q) return true;
      return routine.sections.some(
        (s) =>
          s.courseCode.toLowerCase().includes(q) ||
          s.sectionCode.toLowerCase().includes(q) ||
          (s.faculty && s.faculty.toLowerCase().includes(q)),
      );
    });
  }, [solverResult.allRoutines, dayFilter, comboQuery]);

  const activePins = useMemo(() => {
    return Object.entries(pinnedSectionByCourse).map(([courseCode, sectionId]) => {
      const matched = activeRoutine?.sections.find(
        (s) => s.courseCode === courseCode && s.id === sectionId,
      );
      return {
        courseCode,
        sectionId,
        sectionCode: matched?.sectionCode,
      };
    });
  }, [pinnedSectionByCourse, activeRoutine]);

  const closeExportMenu = () => {
    if (exportMenuRef.current) {
      exportMenuRef.current.open = false;
    }
  };

  const handleCopy = async () => {
    if (!activeRoutine) return;
    closeExportMenu();
    try {
      await onCopyText(activeRoutine);
      setCopyStatus('copied');
      window.setTimeout(() => setCopyStatus('idle'), 2400);
    } catch {
      setCopyStatus('error');
      window.setTimeout(() => setCopyStatus('idle'), 2400);
    }
  };

  const openCompareModal = (targetId?: string) => {
    if (targetId) {
      setComparedRoutineId(targetId);
    } else if (
      activeRoutine &&
      solverResult.bestOverall &&
      activeRoutine.id !== solverResult.bestOverall.id
    ) {
      setComparedRoutineId(solverResult.bestOverall.id);
    } else {
      const other = compareChoices.find((c) => c.routine.id !== activeRoutine?.id);
      if (other) setComparedRoutineId(other.routine.id);
    }

    const dialog = compareDialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  };

  const closeCompareModal = () => {
    const dialog = compareDialogRef.current;
    if (dialog?.open) dialog.close();
  };

  const openAllModal = () => {
    setAllBrowseLimit(25);
    const dialog = allDialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  };

  const closeAllModal = () => {
    const dialog = allDialogRef.current;
    if (dialog?.open) dialog.close();
  };

  const renderSwapBanner = () =>
    lastSeatUpdate ? (
      <div className="wb-swap-banner no-print" role="status">
        <span>
          {lastSeatUpdate.replacementLabel
            ? `Marked ${lastSeatUpdate.removedLabel} full. Switched to ${lastSeatUpdate.replacementLabel}.`
            : `Marked ${lastSeatUpdate.removedLabel} full. No complete routine remains with current locks.`}
        </span>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => onRestoreExcludedSection(lastSeatUpdate.sectionId)}
          >
            <Undo2 size={13} aria-hidden="true" />
            <span>Undo</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="Dismiss notification"
            onClick={onDismissSeatUpdate}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    ) : null;

  const renderMarkedFullStrip = () =>
    excludedSections.length > 0 ? (
      <div className="wb-status-strip no-print">
        <div className="wb-status-group">
          <span className="wb-pins-label">Marked full</span>
          {excludedSections.map((ex) => (
            <button
              key={ex.id}
              type="button"
              className="wb-full-chip"
              onClick={() => onRestoreExcludedSection(ex.id)}
              title={`Restore ${ex.courseCode}.${ex.sectionCode}`}
            >
              <span>
                {ex.courseCode}.{ex.sectionCode}
              </span>
              <X size={11} aria-hidden="true" />
            </button>
          ))}
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClearExcluded}>
            Restore all
          </button>
        </div>
      </div>
    ) : null;

  // Conflict Diagnosis View (Zero Valid Combinations)
  if (solverResult.totalValidCombinations === 0 || !activeRoutine) {
    const diag = solverResult.conflictDiagnosis;
    return (
      <section className="wb-section" aria-labelledby="results-step-heading">
        <div className="wb-conflict-panel">
          <h1 id="results-step-heading" ref={headingRef} tabIndex={-1} className="wb-hero-title">
            No conflict-free routine
          </h1>

          <div className="banner banner-danger" role="alert">
            <AlertTriangle size={18} className="banner-icon" aria-hidden="true" />
            <span>
              Zero combinations satisfy all courses, open seats, avoided days, and locked sections.
            </span>
          </div>

          {renderSwapBanner()}

          {(activePins.length > 0 || excludedSections.length > 0) && (
            <div className="wb-status-strip no-print">
              {activePins.length > 0 && (
                <div className="wb-status-group">
                  <span className="wb-pins-label">Locked</span>
                  {activePins.map((pin) => (
                    <button
                      key={pin.courseCode}
                      type="button"
                      className="wb-pin-chip"
                      onClick={() => onTogglePinSection(pin.courseCode, pin.sectionId)}
                      title="Unlock section"
                    >
                      <Lock size={11} aria-hidden="true" />
                      <span>
                        {pin.courseCode}
                        {pin.sectionCode ? `.${pin.sectionCode}` : ''}
                      </span>
                      <X size={11} aria-hidden="true" />
                    </button>
                  ))}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={onClearPins}>
                    Unlock all
                  </button>
                </div>
              )}

              {excludedSections.length > 0 && (
                <div className="wb-status-group">
                  <span className="wb-pins-label">Marked full</span>
                  {excludedSections.map((ex) => (
                    <button
                      key={ex.id}
                      type="button"
                      className="wb-full-chip"
                      onClick={() => onRestoreExcludedSection(ex.id)}
                    >
                      <span>
                        {ex.courseCode}.{ex.sectionCode}
                      </span>
                      <X size={11} aria-hidden="true" />
                    </button>
                  ))}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={onClearExcluded}>
                    Restore all
                  </button>
                </div>
              )}
            </div>
          )}

          {diag && diag.conflictingPairs.length > 0 && (
            <div>
              <h2 className="wb-rail-title">Conflicting courses</h2>
              <ul className="wb-conflict-list">
                {diag.conflictingPairs.map((pair, idx) => (
                  <li key={idx} className="wb-conflict-item">
                    <strong>{pair.courseA}</strong> vs <strong>{pair.courseB}</strong>:{' '}
                    <span className="wb-cell-muted">{cleanCopy(pair.reason)}</span>
                  </li>
                ))}
              </ul>
              {diag.missingCourseCodes && diag.missingCourseCodes.length > 0 && (
                <p style={{ marginBlock: '0.625rem 0', fontSize: '0.84375rem', color: 'var(--ink-muted)' }}>
                  Excluded from partial routine: <strong>{diag.missingCourseCodes.join(', ')}</strong>
                </p>
              )}
            </div>
          )}
        </div>

        {diag?.partialRoutine && diag.partialRoutine.sections.length > 0 && (
          <div className="wb-conflict-panel">
            <h2 className="wb-rail-title" style={{ marginBlockEnd: 0 }}>
              Largest partial routine ({diag.partialRoutine.sections.length} courses)
            </h2>
            <WeeklyTimetable routine={diag.partialRoutine} />
          </div>
        )}

        <div className="step-footer">
          <button type="button" className="btn btn-secondary" onClick={onBackToCourses}>
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Edit courses</span>
          </button>
          <button type="button" className="btn btn-primary" onClick={onBackToPreferences}>
            <Sliders size={16} aria-hidden="true" />
            <span>Edit preferences</span>
          </button>
        </div>
      </section>
    );
  }

  const isViewingBest = solverResult.bestOverall?.id === activeRoutine.id;

  return (
    <section className="wb-section" aria-labelledby="results-step-heading">
      {/* Unified Top Header */}
      <header className="wb-top-header">
        <div className="wb-hero-identity">
          <h1
            id="results-step-heading"
            ref={headingRef}
            tabIndex={-1}
            className="wb-hero-title"
          >
            {isViewingBest
              ? 'Best routine'
              : activeOptionNumber
                ? `Option ${activeOptionNumber}`
                : 'Selected option'}
          </h1>

          <div className="wb-hero-meta">
            <span className="wb-meta-item">
              {activeRoutine.breakdown.dayCount}{' '}
              {activeRoutine.breakdown.dayCount === 1 ? 'day' : 'days'} (
              {activeRoutine.breakdown.activeDays.join(', ')})
            </span>
            <span
              className={`wb-meta-item${
                preferences.maxClassesPerDay !== null &&
                activeRoutine.breakdown.maxClassesInADay > preferences.maxClassesPerDay
                  ? ' is-over-cap'
                  : ''
              }`}
            >
              Max {activeRoutine.breakdown.maxClassesInADay}/day
            </span>
            {facultyPrefsActive && activeRoutine.breakdown.totalFacultySlots > 0 && (
              <span className="wb-meta-item">
                {activeRoutine.breakdown.matchedPreferredFacultyCount}/
                {activeRoutine.breakdown.totalFacultySlots} preferred faculty
              </span>
            )}
          </div>
        </div>

        <div className="wb-top-controls no-print">
          <fieldset className="wb-priority-fieldset">
            <legend className="visually-hidden">Optimize priority</legend>
            <div className="wb-segmented">
              {PRIORITY_OPTIONS.map((opt) => (
                <label key={opt.value} className="wb-segmented-opt">
                  <input
                    type="radio"
                    name={`${idPrefix}-live-priority`}
                    value={opt.value}
                    checked={
                      preferences.priorityMode === opt.value ||
                      (preferences.priorityMode === 'custom' && opt.value === 'balanced')
                    }
                    onChange={() => onChangePriorityMode(opt.value)}
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <details ref={exportMenuRef} className="wb-export-menu">
            <summary className="btn btn-secondary btn-sm">
              {copyStatus === 'copied' ? (
                <Check size={14} style={{ color: 'var(--status-success)' }} aria-hidden="true" />
              ) : (
                <Share size={14} aria-hidden="true" />
              )}
              <span>{copyStatus === 'copied' ? 'Copied' : 'Export'}</span>
              <ChevronDown size={14} aria-hidden="true" />
            </summary>

            <div className="wb-export-popover" role="menu" aria-label="Export options">
              <button
                type="button"
                role="menuitem"
                className="wb-export-item"
                onClick={handleCopy}
              >
                Copy as text
              </button>
              <button
                type="button"
                role="menuitem"
                className="wb-export-item"
                onClick={() => {
                  closeExportMenu();
                  onDownloadIcs(activeRoutine);
                }}
              >
                Download calendar (.ics)
              </button>
              <button
                type="button"
                role="menuitem"
                className="wb-export-item"
                onClick={() => {
                  closeExportMenu();
                  window.print();
                }}
              >
                Print routine
              </button>
            </div>
          </details>
        </div>
      </header>

      <span className="visually-hidden" role="status" aria-live="polite">
        {copyStatus === 'copied'
          ? 'Routine copied to clipboard.'
          : copyStatus === 'error'
            ? 'Could not copy routine to clipboard.'
            : ''}
      </span>

      {/* Two-Column Canvas: Timetable + Your Sections | Routines Switcher */}
      <div className="wb-grid">
        <div className="wb-main" ref={heroRef}>
          {renderSwapBanner()}
          {renderMarkedFullStrip()}

          <WeeklyTimetable
            routine={activeRoutine}
            pinnedSectionByCourse={pinnedSectionByCourse}
          />

          <div className="wb-sections-box">
            <div className="wb-sections-head">
              <h2 className="wb-sections-title">Your sections</h2>
              {activePins.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm no-print"
                  onClick={onClearPins}
                >
                  Unlock all ({activePins.length})
                </button>
              )}
            </div>

            <ul className="wb-section-checklist">
              {activeRoutine.sections.map((sec) => {
                const isLocked = pinnedSectionByCourse[sec.courseCode] === sec.id;
                const alts = activeRoutine.equivalentAlternatesByCourse[sec.courseCode] ?? [];

                return (
                  <li
                    key={sec.id}
                    className={`wb-section-row${isLocked ? ' is-locked' : ''}`}
                  >
                    <div className="wb-section-info">
                      <div className="wb-section-head">
                        <span className="wb-section-code tabular-nums">{sec.courseCode}</span>
                        <span className="wb-section-sec-pill tabular-nums">
                          Sec {sec.sectionCode}
                        </span>
                        {sec.faculty && <span className="wb-section-faculty">{sec.faculty}</span>}
                      </div>

                      {alts.length > 0 && (
                        <details className="wb-alt-details no-print">
                          <summary>
                            {alts.length} same-time {alts.length === 1 ? 'backup' : 'backups'}
                          </summary>
                          <ul className="wb-alt-list">
                            {alts.map((altSec) => (
                              <li key={altSec.id}>
                                Sec {altSec.sectionCode}
                                {altSec.faculty ? ` (${altSec.faculty})` : ''}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>

                    <div className="wb-section-actions no-print">
                      <button
                        type="button"
                        className={`btn btn-sm${isLocked ? ' btn-primary' : ' btn-secondary'}`}
                        aria-pressed={isLocked}
                        onClick={() => onTogglePinSection(sec.courseCode, sec.id)}
                      >
                        {isLocked ? (
                          <Lock size={14} aria-hidden="true" />
                        ) : (
                          <Check size={14} aria-hidden="true" />
                        )}
                        <span>{isLocked ? 'Locked' : 'Got seat'}</span>
                      </button>

                      <button
                        type="button"
                        className="btn btn-sm btn-danger-ghost"
                        onClick={() => {
                          setInspectedRoutineId(null);
                          onMarkSectionFull(sec.courseCode, sec.id);
                        }}
                      >
                        <Ban size={14} aria-hidden="true" />
                        <span>Full</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        {/* Right Rail: Single Canonical Routines Switcher */}
        <aside className="wb-rail no-print" aria-label="Routines">
          <div className="wb-rail-card">
            <div className="wb-rail-head">
              <h2 className="wb-rail-title">Routines</h2>
              {solverResult.totalValidCombinations >= 2 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => openCompareModal()}
                >
                  Compare
                </button>
              )}
            </div>

            <ul className="wb-backup-list">
              {curatedBackups.map((item) => {
                const isActive = item.routine.id === activeRoutine.id;
                const { breakdown } = item.routine;

                return (
                  <li key={item.routine.id}>
                    <button
                      type="button"
                      className={`wb-backup-btn${isActive ? ' is-active' : ''}`}
                      aria-pressed={isActive}
                      onClick={() => selectRoutine(item.routine.id)}
                    >
                      <div className="wb-backup-top">
                        <span className="wb-backup-title">{item.title}</span>
                        {isActive && (
                          <Check size={15} className="wb-backup-check" aria-hidden="true" />
                        )}
                      </div>

                      <div className="wb-routine-facts">
                        <span>
                          {breakdown.dayCount} {breakdown.dayCount === 1 ? 'day' : 'days'} (
                          {breakdown.activeDays.join(', ')})
                        </span>
                        <span>Max {breakdown.maxClassesInADay}/day</span>
                        {facultyPrefsActive && breakdown.totalFacultySlots > 0 && (
                          <span>
                            {breakdown.matchedPreferredFacultyCount}/
                            {breakdown.totalFacultySlots} preferred
                          </span>
                        )}
                      </div>

                      {item.note && <div className="wb-routine-note">{item.note}</div>}
                    </button>
                  </li>
                );
              })}
            </ul>

            {solverResult.allRoutines.length > curatedBackups.length && (
              <div className="wb-rail-footer-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm wb-see-all-btn"
                  onClick={openAllModal}
                >
                  See all {solverResult.allRoutines.length} routines
                </button>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* On-Demand See All Routines <dialog> */}
      <dialog
        ref={allDialogRef}
        aria-labelledby={allDialogTitleId}
        className="wb-all-dialog"
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <div className="dialog-header">
          <h1 id={allDialogTitleId}>
            All routines ({filteredAllRoutines.length.toLocaleString()})
          </h1>
          <form method="dialog">
            <button
              type="submit"
              value="close"
              className="btn btn-ghost btn-sm"
              aria-label="Close all routines dialog"
              onClick={closeAllModal}
            >
              <X size={18} aria-hidden="true" />
              <span>Close</span>
            </button>
          </form>
        </div>

        <div className="dialog-body">
          <div className="wb-all-toolbar">
            {dayCounts.length > 1 && (
              <div className="wb-day-tabs" role="group" aria-label="Filter routines by campus days">
                <button
                  type="button"
                  className={`btn btn-sm${dayFilter === null ? ' btn-primary' : ' btn-secondary'}`}
                  aria-pressed={dayFilter === null}
                  onClick={() => {
                    setDayFilter(null);
                    setAllBrowseLimit(25);
                  }}
                >
                  All
                </button>
                {dayCounts.map((item) => (
                  <button
                    key={item.days}
                    type="button"
                    className={`btn btn-sm${dayFilter === item.days ? ' btn-primary' : ' btn-secondary'}`}
                    aria-pressed={dayFilter === item.days}
                    onClick={() => {
                      setDayFilter(item.days);
                      setAllBrowseLimit(25);
                    }}
                  >
                    {item.days}d
                  </button>
                ))}
              </div>
            )}

            <search className="wb-search">
              <label htmlFor={comboSearchId} className="visually-hidden">
                Filter by faculty or section
              </label>
              <div className="wb-search-wrap">
                <Search size={14} className="wb-search-icon" aria-hidden="true" />
                <input
                  id={comboSearchId}
                  type="search"
                  placeholder="Filter by faculty or section"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={comboQuery}
                  onChange={(e) => {
                    setComboQuery(e.target.value);
                    setAllBrowseLimit(25);
                  }}
                />
              </div>
            </search>
          </div>

          {filteredAllRoutines.length === 0 ? (
            <div className="banner">
              <span>No routines match the current filter.</span>
            </div>
          ) : (
            <>
              <ul className="wb-all-list">
                {filteredAllRoutines.slice(0, allBrowseLimit).map((routine) => {
                  const isActive = routine.id === activeRoutine.id;
                  const optNum = optionNumberById.get(routine.id);
                  return (
                    <li
                      key={routine.id}
                      className={`wb-all-row${isActive ? ' is-active' : ''}`}
                    >
                      <button
                        type="button"
                        className="wb-all-row-btn"
                        aria-pressed={isActive}
                        onClick={() => {
                          selectRoutine(routine.id);
                          closeAllModal();
                        }}
                      >
                        <div className="wb-all-row-top">
                          <span className="wb-backup-title">
                            {solverResult.bestOverall?.id === routine.id
                              ? 'Best routine'
                              : optNum
                                ? `Option ${optNum}`
                                : 'Option'}
                          </span>
                          <span className="wb-routine-facts">
                            <span>
                              {routine.breakdown.dayCount}d ({routine.breakdown.activeDays.join(', ')})
                            </span>
                            <span>Max {routine.breakdown.maxClassesInADay}/day</span>
                            {facultyPrefsActive && routine.breakdown.totalFacultySlots > 0 && (
                              <span>
                                {routine.breakdown.matchedPreferredFacultyCount}/
                                {routine.breakdown.totalFacultySlots} preferred
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="wb-routine-note">
                          {routine.sections
                            .map(
                              (s) =>
                                `${s.courseCode}.${s.sectionCode}${s.faculty ? ` (${s.faculty})` : ''}`,
                            )
                            .join(', ')}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {filteredAllRoutines.length > allBrowseLimit && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ alignSelf: 'center' }}
                  onClick={() => setAllBrowseLimit((n) => n + 25)}
                >
                  Show more ({(filteredAllRoutines.length - allBrowseLimit).toLocaleString()} left)
                </button>
              )}
            </>
          )}
        </div>
      </dialog>

      {/* Native <dialog> Routine Comparison Modal */}
      <dialog
        ref={compareDialogRef}
        aria-labelledby={compareTitleId}
        className="wb-compare-dialog"
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <div className="dialog-header">
          <h1 id={compareTitleId}>Compare routines</h1>
          <form method="dialog">
            <button
              type="submit"
              value="close"
              className="btn btn-ghost btn-sm"
              aria-label="Close comparison dialog"
              onClick={closeCompareModal}
            >
              <X size={18} aria-hidden="true" />
              <span>Close</span>
            </button>
          </form>
        </div>

        <div className="dialog-body">
          {comparedRoutine && (
            <>
              <div className="form-field" style={{ maxInlineSize: '400px' }}>
                <label htmlFor={compareSelectId}>Compare current routine against</label>
                <select
                  id={compareSelectId}
                  value={comparedRoutine.id}
                  onChange={(e) => setComparedRoutineId(e.target.value)}
                >
                  {compareChoices.map((choice) => (
                    <option key={choice.routine.id} value={choice.routine.id}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </div>

              <div
                tabIndex={0}
                role="region"
                aria-labelledby={compareTableCaptionId}
                className="table-wrapper wb-table-wrapper"
              >
                <table className="data-table wb-compare-table">
                  <caption id={compareTableCaptionId}>Metric comparison</caption>
                  <thead>
                    <tr>
                      <th scope="col">Metric</th>
                      <th scope="col">Current</th>
                      <th scope="col">Compared</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">Match score</th>
                      <td className="wb-cell-tabular">
                        {Math.round(activeRoutine.breakdown.total)}%
                      </td>
                      <td className="wb-cell-tabular">
                        {Math.round(comparedRoutine.breakdown.total)}%
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">Campus days</th>
                      <td className="wb-cell-tabular">
                        {activeRoutine.breakdown.dayCount} (
                        {activeRoutine.breakdown.activeDays.join(', ')})
                      </td>
                      <td className="wb-cell-tabular">
                        {comparedRoutine.breakdown.dayCount} (
                        {comparedRoutine.breakdown.activeDays.join(', ')})
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">Busiest day</th>
                      <td className="wb-cell-tabular">
                        Max {activeRoutine.breakdown.maxClassesInADay} classes
                      </td>
                      <td className="wb-cell-tabular">
                        Max {comparedRoutine.breakdown.maxClassesInADay} classes
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">Average gap</th>
                      <td className="wb-cell-tabular">
                        {Math.round(activeRoutine.breakdown.avgGapMinutes)}m
                      </td>
                      <td className="wb-cell-tabular">
                        {Math.round(comparedRoutine.breakdown.avgGapMinutes)}m
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">Faculty match</th>
                      <td className="wb-cell-tabular">
                        {facultyPrefsActive
                          ? `${activeRoutine.breakdown.matchedPreferredFacultyCount}/${activeRoutine.breakdown.totalFacultySlots}`
                          : 'N/A'}
                      </td>
                      <td className="wb-cell-tabular">
                        {facultyPrefsActive
                          ? `${comparedRoutine.breakdown.matchedPreferredFacultyCount}/${comparedRoutine.breakdown.totalFacultySlots}`
                          : 'N/A'}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">Timing and breaks</th>
                      <td className="wb-cell-tabular">
                        Timing {Math.round(activeRoutine.breakdown.timeScore)}, Breaks{' '}
                        {Math.round(activeRoutine.breakdown.breaksScore)}
                      </td>
                      <td className="wb-cell-tabular">
                        Timing {Math.round(comparedRoutine.breakdown.timeScore)}, Breaks{' '}
                        {Math.round(comparedRoutine.breakdown.breaksScore)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="wb-compare-grid">
                <div className="wb-compare-pane">
                  <div className="wb-compare-pane-head">
                    <h2 className="wb-compare-pane-title">
                      Current ({activeRoutine.breakdown.dayCount}d, Max{' '}
                      {activeRoutine.breakdown.maxClassesInADay}/day)
                    </h2>
                  </div>
                  <WeeklyTimetable routine={activeRoutine} compact />
                </div>

                <div className="wb-compare-pane">
                  <div className="wb-compare-pane-head">
                    <h2 className="wb-compare-pane-title">
                      Compared ({comparedRoutine.breakdown.dayCount}d, Max{' '}
                      {comparedRoutine.breakdown.maxClassesInADay}/day)
                    </h2>
                    {comparedRoutine.id !== activeRoutine.id && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => {
                          selectRoutine(comparedRoutine.id);
                          closeCompareModal();
                        }}
                      >
                        Use this routine
                      </button>
                    )}
                  </div>
                  <WeeklyTimetable routine={comparedRoutine} compact />
                </div>
              </div>
            </>
          )}
        </div>
      </dialog>
    </section>
  );
}
