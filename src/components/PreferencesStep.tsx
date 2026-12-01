import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, Search } from 'lucide-react';
import type {
  AdvisingPreferences,
  BreakPreference,
  CourseIndexItem,
  DayCode,
  TimeSlotRange,
  TimeWindowId,
} from '../types/advising';

export interface PreferencesStepProps {
  selectedCourses: CourseIndexItem[];
  hasFacultyData: boolean;
  availableTimeBlocks: TimeSlotRange[];
  preferences: AdvisingPreferences;
  onChangePreferences: (next: AdvisingPreferences) => void;
  onBack: () => void;
  onGenerate: () => void;
}

const TARGET_DAY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Any' },
  { value: '2', label: '2 days' },
  { value: '3', label: '3 days' },
  { value: '4', label: '4 days' },
  { value: '5', label: '5 days' },
];

const MAX_CLASSES_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Any' },
  { value: '1', label: '1 class' },
  { value: '2', label: '2 classes' },
  { value: '3', label: '3 classes' },
  { value: '4', label: '4 classes' },
];

const ALL_DAYS: DayCode[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const TIME_WINDOWS: Array<{ id: TimeWindowId; label: string; range: string }> = [
  { id: 'morning', label: 'Morning', range: '8–11:30 AM' },
  { id: 'noon', label: 'Noon', range: '11:30–2:30 PM' },
  { id: 'afternoon', label: 'Afternoon', range: '2:30–5:30 PM' },
  { id: 'evening', label: 'Evening', range: '5:30–9:30 PM' },
];

const BREAK_OPTIONS: Array<{ value: BreakPreference; label: string }> = [
  { value: 'any', label: 'Any' },
  { value: 'compact', label: 'No break' },
  { value: 'short', label: 'Short gap (1 class)' },
  { value: 'long', label: 'Long break (1+ class)' },
];

const MAX_BREAK_HOUR_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '2', label: '2 hours' },
  { value: '3', label: '3 hours' },
  { value: '4', label: '4 hours' },
  { value: '5', label: '5 hours' },
  { value: '', label: 'No limit' },
];

export function PreferencesStep({
  selectedCourses,
  hasFacultyData,
  availableTimeBlocks,
  preferences,
  onChangePreferences,
  onGenerate,
}: PreferencesStepProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const idPrefix = useId();
  const [globalFacultyQuery, setGlobalFacultyQuery] = useState('');
  const [courseFacultyQueries, setCourseFacultyQueries] = useState<Record<string, string>>({});

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const earlyBlocks = useMemo(
    () => availableTimeBlocks.filter((b) => b.startMin < 570),
    [availableTimeBlocks]
  );

  const lateBlocks = useMemo(
    () => availableTimeBlocks.filter((b) => b.startMin >= 930),
    [availableTimeBlocks]
  );

  const avoidedRangeIds = useMemo(
    () => new Set((preferences.avoidedTimeRanges ?? []).map((r) => r.id)),
    [preferences.avoidedTimeRanges]
  );

  const noEarlyMornings =
    availableTimeBlocks.length > 0
      ? earlyBlocks.length > 0 && earlyBlocks.every((b) => avoidedRangeIds.has(b.id))
      : Boolean(preferences.avoidedTimeWindows?.includes('morning'));

  const noLateClasses =
    availableTimeBlocks.length > 0
      ? lateBlocks.length > 0 && lateBlocks.every((b) => avoidedRangeIds.has(b.id))
      : Boolean(preferences.avoidedTimeWindows?.includes('evening'));

  const toggleBlockGroup = (
    blocks: TimeSlotRange[],
    fallbackWin: TimeWindowId,
    enable: boolean
  ) => {
    if (availableTimeBlocks.length > 0) {
      const targetIds = new Set(blocks.map((b) => b.id));
      const nextPref = (preferences.preferredTimeRanges ?? []).filter(
        (r) => !targetIds.has(r.id)
      );
      const nextAvoid = (preferences.avoidedTimeRanges ?? []).filter(
        (r) => !targetIds.has(r.id)
      );
      if (enable) {
        nextAvoid.push(...blocks);
      }
      onChangePreferences({
        ...preferences,
        preferredTimeRanges: nextPref,
        avoidedTimeRanges: nextAvoid,
        preferredTimeWindows: [],
        avoidedTimeWindows: [],
      });
    } else {
      const nextPref = preferences.preferredTimeWindows.filter((w) => w !== fallbackWin);
      const nextAvoid = (preferences.avoidedTimeWindows ?? []).filter((w) => w !== fallbackWin);
      if (enable) {
        nextAvoid.push(fallbackWin);
      }
      onChangePreferences({
        ...preferences,
        preferredTimeWindows: nextPref,
        avoidedTimeWindows: nextAvoid,
        preferredTimeRanges: [],
        avoidedTimeRanges: [],
      });
    }
  };

  const globalFacultyPool = useMemo(() => {
    const set = new Set<string>();
    for (const c of selectedCourses) {
      for (const f of c.faculties) {
        if (f) set.add(f);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [selectedCourses]);

  const filteredGlobalFaculties = useMemo(() => {
    const q = globalFacultyQuery.trim().toLowerCase();
    if (!q) return globalFacultyPool;
    return globalFacultyPool.filter((f) => f.toLowerCase().includes(q));
  }, [globalFacultyPool, globalFacultyQuery]);

  const toggleAvoidDay = (day: DayCode) => {
    const exists = preferences.avoidDays.includes(day);
    const nextAvoidDays = exists
      ? preferences.avoidDays.filter((d) => d !== day)
      : [...preferences.avoidDays, day];
    onChangePreferences({ ...preferences, avoidDays: nextAvoidDays });
  };

  const getTimeRangeState = (blockId: string): 'neutral' | 'prefer' | 'avoid' => {
    if (preferences.preferredTimeRanges?.some((r) => r.id === blockId)) return 'prefer';
    if (preferences.avoidedTimeRanges?.some((r) => r.id === blockId)) return 'avoid';
    return 'neutral';
  };

  const setTimeRangeState = (
    block: TimeSlotRange,
    state: 'neutral' | 'prefer' | 'avoid'
  ) => {
    const nextPref = (preferences.preferredTimeRanges ?? []).filter((r) => r.id !== block.id);
    const nextAvoid = (preferences.avoidedTimeRanges ?? []).filter((r) => r.id !== block.id);
    if (state === 'prefer') nextPref.push(block);
    if (state === 'avoid') nextAvoid.push(block);
    onChangePreferences({
      ...preferences,
      preferredTimeRanges: nextPref,
      avoidedTimeRanges: nextAvoid,
      preferredTimeWindows: [],
      avoidedTimeWindows: [],
    });
  };

  const getTimeWindowState = (winId: TimeWindowId): 'neutral' | 'prefer' | 'avoid' => {
    if (preferences.preferredTimeWindows.includes(winId)) return 'prefer';
    if (preferences.avoidedTimeWindows?.includes(winId)) return 'avoid';
    return 'neutral';
  };

  const setTimeWindowState = (
    winId: TimeWindowId,
    state: 'neutral' | 'prefer' | 'avoid'
  ) => {
    const nextPref = preferences.preferredTimeWindows.filter((w) => w !== winId);
    const nextAvoid = (preferences.avoidedTimeWindows ?? []).filter((w) => w !== winId);
    if (state === 'prefer') nextPref.push(winId);
    if (state === 'avoid') nextAvoid.push(winId);
    onChangePreferences({
      ...preferences,
      preferredTimeWindows: nextPref,
      avoidedTimeWindows: nextAvoid,
      preferredTimeRanges: [],
      avoidedTimeRanges: [],
    });
  };

  const toggleGlobalFaculty = (faculty: string) => {
    const exists = preferences.globalPreferredFaculties.includes(faculty);
    const next = exists
      ? preferences.globalPreferredFaculties.filter((f) => f !== faculty)
      : [...preferences.globalPreferredFaculties, faculty];
    onChangePreferences({ ...preferences, globalPreferredFaculties: next });
  };

  const setCourseFacultyPref = (
    courseCode: string,
    faculty: string,
    state: 'neutral' | 'prefer' | 'avoid'
  ) => {
    const currPref = preferences.preferredFacultiesByCourse[courseCode] ?? [];
    const currAvoid = preferences.avoidedFacultiesByCourse[courseCode] ?? [];

    const nextPref = currPref.filter((f) => f !== faculty);
    const nextAvoid = currAvoid.filter((f) => f !== faculty);

    if (state === 'prefer') nextPref.push(faculty);
    if (state === 'avoid') nextAvoid.push(faculty);

    onChangePreferences({
      ...preferences,
      preferredFacultiesByCourse: {
        ...preferences.preferredFacultiesByCourse,
        [courseCode]: nextPref,
      },
      avoidedFacultiesByCourse: {
        ...preferences.avoidedFacultiesByCourse,
        [courseCode]: nextAvoid,
      },
    });
  };

  const getCourseFacultyState = (
    courseCode: string,
    faculty: string
  ): 'neutral' | 'prefer' | 'avoid' => {
    if (preferences.preferredFacultiesByCourse[courseCode]?.includes(faculty)) return 'prefer';
    if (preferences.avoidedFacultiesByCourse[courseCode]?.includes(faculty)) return 'avoid';
    return 'neutral';
  };

  const clearCourseFacultyPrefs = (courseCode: string) => {
    const nextPref = { ...preferences.preferredFacultiesByCourse };
    const nextAvoid = { ...preferences.avoidedFacultiesByCourse };
    delete nextPref[courseCode];
    delete nextAvoid[courseCode];
    onChangePreferences({
      ...preferences,
      preferredFacultiesByCourse: nextPref,
      avoidedFacultiesByCourse: nextAvoid,
    });
  };

  // Summary strings for Customize disclosures
  const timePrefCount =
    availableTimeBlocks.length > 0
      ? (preferences.preferredTimeRanges?.length ?? 0)
      : preferences.preferredTimeWindows.length;
  const timeAvoidCount =
    availableTimeBlocks.length > 0
      ? (preferences.avoidedTimeRanges?.length ?? 0)
      : (preferences.avoidedTimeWindows?.length ?? 0);
  const timeSummaryParts: string[] = [];
  if (timePrefCount > 0) timeSummaryParts.push(`${timePrefCount} preferred`);
  if (timeAvoidCount > 0) timeSummaryParts.push(`${timeAvoidCount} blocked`);

  let totalFacultySelected = preferences.globalPreferredFaculties.length;
  for (const c of selectedCourses) {
    totalFacultySelected +=
      (preferences.preferredFacultiesByCourse[c.code]?.length ?? 0) +
      (preferences.avoidedFacultiesByCourse[c.code]?.length ?? 0);
  }

  const avoidDaysBadge =
    preferences.avoidDays.length > 0
      ? `${preferences.avoidDays.length} ${preferences.avoidDays.length === 1 ? 'day' : 'days'} avoided`
      : null;

  const earlyHint =
    earlyBlocks.length === 0
      ? 'Skips early morning classes'
      : `Skips ${earlyBlocks.map((b) => b.label).join(', ')}`;

  const lateHint =
    lateBlocks.length === 0
      ? 'Skips evening classes'
      : lateBlocks.length <= 2
        ? `Skips ${lateBlocks.map((b) => b.label).join(', ')}`
        : `Skips ${lateBlocks[0].label.split('–')[0]} onward`;

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onGenerate();
  };

  return (
    <section className="step-section" aria-labelledby="preferences-step-heading">
      <div className="prefs-column">
        <div className="step-header">
          <h1 id="preferences-step-heading" ref={headingRef} tabIndex={-1}>
            Preferences
          </h1>
        </div>

        <form className="prefs-form" onSubmit={handleSubmit}>
          {/* Section 1: Quick Toggles */}
          <div className="prefs-group">
            <h2 className="prefs-group-title">Quick filters</h2>
            <div className="prefs-group-card">
              {(earlyBlocks.length > 0 || availableTimeBlocks.length === 0) && (
                <label className="pref-switch-row" htmlFor={`${idPrefix}-no-early`}>
                  <span className="pref-row-copy">
                    <span className="pref-row-title">No early mornings</span>
                    <span className="pref-row-sub tabular-nums">{earlyHint}</span>
                  </span>
                  <span className="ios-switch-wrap">
                    <input
                      id={`${idPrefix}-no-early`}
                      type="checkbox"
                      role="switch"
                      className="ios-switch-input"
                      checked={noEarlyMornings}
                      onChange={(e) => toggleBlockGroup(earlyBlocks, 'morning', e.target.checked)}
                    />
                    <span className="ios-switch-track" aria-hidden="true">
                      <span className="ios-switch-thumb" />
                    </span>
                  </span>
                </label>
              )}

              {(lateBlocks.length > 0 || availableTimeBlocks.length === 0) && (
              <label className="pref-switch-row" htmlFor={`${idPrefix}-no-late`}>
                <span className="pref-row-copy">
                  <span className="pref-row-title">No late classes</span>
                  <span className="pref-row-sub tabular-nums">{lateHint}</span>
                </span>
                <span className="ios-switch-wrap">
                  <input
                    id={`${idPrefix}-no-late`}
                    type="checkbox"
                    role="switch"
                    className="ios-switch-input"
                    checked={noLateClasses}
                    onChange={(e) => toggleBlockGroup(lateBlocks, 'evening', e.target.checked)}
                  />
                    <span className="ios-switch-track" aria-hidden="true">
                      <span className="ios-switch-thumb" />
                    </span>
                  </span>
                </label>
              )}
            </div>
          </div>

          {/* Section 2: Schedule Limits */}
          <div className="prefs-group">
            <h2 className="prefs-group-title">Schedule</h2>
            <div className="prefs-group-card">
              <div className="pref-select-row">
                <label htmlFor={`${idPrefix}-target-days`} className="pref-row-title">
                  Days per week
                </label>
                <select
                  id={`${idPrefix}-target-days`}
                  className="pref-select tabular-nums"
                  value={preferences.targetDays === null ? '' : String(preferences.targetDays)}
                  onChange={(e) =>
                    onChangePreferences({
                      ...preferences,
                      targetDays: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                >
                  {TARGET_DAY_OPTIONS.map((opt) => (
                    <option key={opt.label} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="pref-select-row">
                <label htmlFor={`${idPrefix}-max-per-day`} className="pref-row-title">
                  Max classes per day
                </label>
                <select
                  id={`${idPrefix}-max-per-day`}
                  className="pref-select tabular-nums"
                  value={
                    preferences.maxClassesPerDay === null
                      ? ''
                      : String(preferences.maxClassesPerDay)
                  }
                  onChange={(e) =>
                    onChangePreferences({
                      ...preferences,
                      maxClassesPerDay: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                >
                  {MAX_CLASSES_OPTIONS.map((opt) => (
                    <option key={opt.label} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="pref-select-row">
                <label htmlFor={`${idPrefix}-break-pref`} className="pref-row-title">
                  Breaks
                </label>
                <select
                  id={`${idPrefix}-break-pref`}
                  className="pref-select"
                  value={preferences.breakPreference}
                  onChange={(e) => {
                    const nextBreak = e.target.value as BreakPreference;
                    onChangePreferences({
                      ...preferences,
                      breakPreference: nextBreak,
                      maxBreakHours:
                        nextBreak === 'long'
                          ? preferences.maxBreakHours === undefined
                            ? 3
                            : preferences.maxBreakHours
                          : preferences.maxBreakHours,
                    });
                  }}
                >
                  {BREAK_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {preferences.breakPreference === 'long' && (
                <div className="pref-select-row">
                  <label htmlFor={`${idPrefix}-max-break`} className="pref-row-title">
                    Max acceptable break
                  </label>
                  <select
                    id={`${idPrefix}-max-break`}
                    className="pref-select tabular-nums"
                    value={
                      preferences.maxBreakHours === null ||
                      preferences.maxBreakHours === undefined
                        ? ''
                        : String(preferences.maxBreakHours)
                    }
                    onChange={(e) =>
                      onChangePreferences({
                        ...preferences,
                        maxBreakHours: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                  >
                    {MAX_BREAK_HOUR_OPTIONS.map((opt) => (
                      <option key={opt.label} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          {/* Section 3: Customize (quiet collapsed disclosures) */}
          <div className="prefs-group">
            <h2 className="prefs-group-title">Customize</h2>
            <div className="prefs-customize-stack">
              {/* Specific class times */}
              <details className="course-faculty-disclosure">
                <summary className="course-faculty-summary">
                  <span className="course-faculty-summary-left">
                    <span className="course-faculty-code">Specific class times</span>
                  </span>
                  <span className="course-faculty-summary-right">
                    {timeSummaryParts.length > 0 ? (
                      <span className="course-faculty-badge is-prefer tabular-nums">
                        {timeSummaryParts.join(', ')}
                      </span>
                    ) : (
                      <span className="course-faculty-count">Any time</span>
                    )}
                    <ChevronDown size={16} className="course-faculty-chevron" aria-hidden="true" />
                  </span>
                </summary>

                <div className="course-faculty-body">
                  <ul className="pref-choice-list">
                    {availableTimeBlocks.length > 0
                      ? availableTimeBlocks.map((block) => {
                          const state = getTimeRangeState(block.id);
                          return (
                            <li key={block.id} className="pref-choice-row">
                              <span className="pref-choice-label tabular-nums">{block.label}</span>
                              <div className="pref-choice-actions">
                                <button
                                  type="button"
                                  className={`pref-choice-btn${state === 'prefer' ? ' is-prefer' : ''}`}
                                  aria-pressed={state === 'prefer'}
                                  onClick={() =>
                                    setTimeRangeState(
                                      block,
                                      state === 'prefer' ? 'neutral' : 'prefer'
                                    )
                                  }
                                >
                                  Prefer
                                </button>
                                <button
                                  type="button"
                                  className={`pref-choice-btn${state === 'avoid' ? ' is-avoid' : ''}`}
                                  aria-pressed={state === 'avoid'}
                                  onClick={() =>
                                    setTimeRangeState(
                                      block,
                                      state === 'avoid' ? 'neutral' : 'avoid'
                                    )
                                  }
                                >
                                  Block
                                </button>
                              </div>
                            </li>
                          );
                        })
                      : TIME_WINDOWS.map((win) => {
                          const state = getTimeWindowState(win.id);
                          return (
                            <li key={win.id} className="pref-choice-row">
                              <span className="pref-choice-label tabular-nums">
                                {win.label} ({win.range})
                              </span>
                              <div className="pref-choice-actions">
                                <button
                                  type="button"
                                  className={`pref-choice-btn${state === 'prefer' ? ' is-prefer' : ''}`}
                                  aria-pressed={state === 'prefer'}
                                  onClick={() =>
                                    setTimeWindowState(
                                      win.id,
                                      state === 'prefer' ? 'neutral' : 'prefer'
                                    )
                                  }
                                >
                                  Prefer
                                </button>
                                <button
                                  type="button"
                                  className={`pref-choice-btn${state === 'avoid' ? ' is-avoid' : ''}`}
                                  aria-pressed={state === 'avoid'}
                                  onClick={() =>
                                    setTimeWindowState(
                                      win.id,
                                      state === 'avoid' ? 'neutral' : 'avoid'
                                    )
                                  }
                                >
                                  Block
                                </button>
                              </div>
                            </li>
                          );
                        })}
                  </ul>
                </div>
              </details>

              {/* Faculty (only when PDF includes faculty data) */}
              {hasFacultyData && (
                <details className="course-faculty-disclosure">
                  <summary className="course-faculty-summary">
                    <span className="course-faculty-summary-left">
                      <span className="course-faculty-code">Faculty</span>
                    </span>
                    <span className="course-faculty-summary-right">
                      {totalFacultySelected > 0 ? (
                        <span className="course-faculty-badge is-prefer tabular-nums">
                          {totalFacultySelected} selected
                        </span>
                      ) : (
                        <span className="course-faculty-count">Optional</span>
                      )}
                      <ChevronDown
                        size={16}
                        className="course-faculty-chevron"
                        aria-hidden="true"
                      />
                    </span>
                  </summary>

                  <div className="course-faculty-body">
                    <div className="course-faculty-list">
                      {selectedCourses.map((course) => {
                        const coursePrefs =
                          preferences.preferredFacultiesByCourse[course.code] ?? [];
                        const courseAvoids =
                          preferences.avoidedFacultiesByCourse[course.code] ?? [];
                        const prefCount = coursePrefs.length;
                        const avoidCount = courseAvoids.length;
                        const courseQuery = (courseFacultyQueries[course.code] ?? '')
                          .trim()
                          .toLowerCase();
                        const visibleFaculties = courseQuery
                          ? course.faculties.filter((f) =>
                              f.toLowerCase().includes(courseQuery)
                            )
                          : course.faculties;

                        return (
                          <details key={course.code} className="course-faculty-disclosure">
                            <summary className="course-faculty-summary">
                              <span className="course-faculty-summary-left">
                                <span className="course-faculty-code tabular-nums">
                                  {course.code}
                                </span>
                                <span className="course-faculty-title">{course.title}</span>
                              </span>

                              <span className="course-faculty-summary-right">
                                {prefCount > 0 || avoidCount > 0 ? (
                                  <span className="course-faculty-badges">
                                    {prefCount > 0 && (
                                      <span className="course-faculty-badge is-prefer">
                                        {prefCount === 1
                                          ? coursePrefs[0]
                                          : `${prefCount} preferred`}
                                      </span>
                                    )}
                                    {avoidCount > 0 && (
                                      <span className="course-faculty-badge is-avoid">
                                        {avoidCount} avoided
                                      </span>
                                    )}
                                  </span>
                                ) : (
                                  <span className="course-faculty-count">
                                    {course.faculties.length === 0
                                      ? 'None listed'
                                      : `${course.faculties.length} faculty`}
                                  </span>
                                )}
                                <ChevronDown
                                  size={16}
                                  className="course-faculty-chevron"
                                  aria-hidden="true"
                                />
                              </span>
                            </summary>

                            <div className="course-faculty-body">
                              {(course.faculties.length > 8 ||
                                prefCount > 0 ||
                                avoidCount > 0) && (
                                <div className="course-faculty-toolbar">
                                  {course.faculties.length > 8 ? (
                                    <search className="faculty-search-inline">
                                      <label
                                        htmlFor={`${idPrefix}-fac-search-${course.code}`}
                                        className="visually-hidden"
                                      >
                                        Filter {course.code} faculty
                                      </label>
                                      <div className="search-input-wrap">
                                        <Search
                                          size={14}
                                          className="search-input-icon"
                                          aria-hidden="true"
                                        />
                                        <input
                                          id={`${idPrefix}-fac-search-${course.code}`}
                                          type="search"
                                          placeholder="Filter faculty"
                                          autoCorrect="off"
                                          autoCapitalize="none"
                                          spellCheck={false}
                                          value={courseFacultyQueries[course.code] ?? ''}
                                          onChange={(e) =>
                                            setCourseFacultyQueries((prev) => ({
                                              ...prev,
                                              [course.code]: e.target.value,
                                            }))
                                          }
                                        />
                                      </div>
                                    </search>
                                  ) : (
                                    <span />
                                  )}

                                  {(prefCount > 0 || avoidCount > 0) && (
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-sm"
                                      onClick={() => clearCourseFacultyPrefs(course.code)}
                                    >
                                      Clear
                                    </button>
                                  )}
                                </div>
                              )}

                              {course.faculties.length === 0 ? (
                                <p className="ledger-subnote" style={{ fontSize: '0.8125rem' }}>
                                  No faculty listed.
                                </p>
                              ) : visibleFaculties.length === 0 ? (
                                <p className="ledger-subnote" style={{ fontSize: '0.8125rem' }}>
                                  No matching faculty.
                                </p>
                              ) : (
                                <ul className="pref-choice-list">
                                  {visibleFaculties.map((fac) => {
                                    const state = getCourseFacultyState(course.code, fac);
                                    return (
                                      <li key={fac} className="pref-choice-row">
                                        <span className="pref-choice-label tabular-nums">
                                          {fac}
                                        </span>
                                        <div className="pref-choice-actions">
                                          <button
                                            type="button"
                                            className={`pref-choice-btn${state === 'prefer' ? ' is-prefer' : ''}`}
                                            aria-pressed={state === 'prefer'}
                                            onClick={() =>
                                              setCourseFacultyPref(
                                                course.code,
                                                fac,
                                                state === 'prefer' ? 'neutral' : 'prefer'
                                              )
                                            }
                                          >
                                            Prefer
                                          </button>
                                          <button
                                            type="button"
                                            className={`pref-choice-btn${state === 'avoid' ? ' is-avoid' : ''}`}
                                            aria-pressed={state === 'avoid'}
                                            onClick={() =>
                                              setCourseFacultyPref(
                                                course.code,
                                                fac,
                                                state === 'avoid' ? 'neutral' : 'avoid'
                                              )
                                            }
                                          >
                                            Avoid
                                          </button>
                                        </div>
                                      </li>
                                    );
                                  })}
                                </ul>
                              )}
                            </div>
                          </details>
                        );
                      })}

                      {globalFacultyPool.length > 0 && (
                        <details className="course-faculty-disclosure">
                          <summary className="course-faculty-summary">
                            <span className="course-faculty-summary-left">
                              <span className="course-faculty-code">Any course</span>
                              <span className="course-faculty-title">
                                Matches across all selected courses
                              </span>
                            </span>

                            <span className="course-faculty-summary-right">
                              {preferences.globalPreferredFaculties.length > 0 ? (
                                <span className="course-faculty-badge is-prefer">
                                  {preferences.globalPreferredFaculties.length} selected
                                </span>
                              ) : (
                                <span className="course-faculty-count">
                                  {globalFacultyPool.length} total
                                </span>
                              )}
                              <ChevronDown
                                size={16}
                                className="course-faculty-chevron"
                                aria-hidden="true"
                              />
                            </span>
                          </summary>

                          <div className="course-faculty-body">
                            {(globalFacultyPool.length > 8 ||
                              preferences.globalPreferredFaculties.length > 0) && (
                              <div className="course-faculty-toolbar">
                                {globalFacultyPool.length > 8 ? (
                                  <search className="faculty-search-inline">
                                    <label
                                      htmlFor={`${idPrefix}-global-fac-search`}
                                      className="visually-hidden"
                                    >
                                      Filter faculty
                                    </label>
                                    <div className="search-input-wrap">
                                      <Search
                                        size={14}
                                        className="search-input-icon"
                                        aria-hidden="true"
                                      />
                                      <input
                                        id={`${idPrefix}-global-fac-search`}
                                        type="search"
                                        placeholder="Filter faculty"
                                        autoCorrect="off"
                                        autoCapitalize="none"
                                        spellCheck={false}
                                        value={globalFacultyQuery}
                                        onChange={(e) => setGlobalFacultyQuery(e.target.value)}
                                      />
                                    </div>
                                  </search>
                                ) : (
                                  <span />
                                )}

                                {preferences.globalPreferredFaculties.length > 0 && (
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    onClick={() =>
                                      onChangePreferences({
                                        ...preferences,
                                        globalPreferredFaculties: [],
                                      })
                                    }
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                            )}

                            <fieldset className="fieldset-clean">
                              <legend className="visually-hidden">
                                Any course preferred faculty
                              </legend>
                              {filteredGlobalFaculties.length === 0 ? (
                                <p className="ledger-subnote">No matching faculty.</p>
                              ) : (
                                <div className="chip-group">
                                  {filteredGlobalFaculties.map((fac) => (
                                    <label key={fac} className="chip-toggle tabular-nums">
                                      <input
                                        type="checkbox"
                                        name="globalFaculties"
                                        value={fac}
                                        checked={preferences.globalPreferredFaculties.includes(fac)}
                                        onChange={() => toggleGlobalFaculty(fac)}
                                      />
                                      <span>{fac}</span>
                                    </label>
                                  ))}
                                </div>
                              )}
                            </fieldset>
                          </div>
                        </details>
                      )}
                    </div>
                  </div>
                </details>
              )}

              {/* Avoid specific days */}
              <details className="course-faculty-disclosure">
                <summary className="course-faculty-summary">
                  <span className="course-faculty-summary-left">
                    <span className="course-faculty-code">Avoid specific days</span>
                  </span>
                  <span className="course-faculty-summary-right">
                    {avoidDaysBadge ? (
                      <span className="course-faculty-badge is-prefer tabular-nums">
                        {avoidDaysBadge}
                      </span>
                    ) : (
                      <span className="course-faculty-count">Optional</span>
                    )}
                    <ChevronDown size={16} className="course-faculty-chevron" aria-hidden="true" />
                  </span>
                </summary>

                <div className="course-faculty-body">
                  <fieldset className="fieldset-clean">
                    <legend className="visually-hidden">Avoid specific days</legend>
                    <div className="chip-group">
                      {ALL_DAYS.map((day) => (
                        <label key={day} className="chip-toggle">
                          <input
                            type="checkbox"
                            name="avoidDays"
                            value={day}
                            checked={preferences.avoidDays.includes(day)}
                            onChange={() => toggleAvoidDay(day)}
                          />
                          <span>{day}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                </div>
              </details>
            </div>
          </div>

          {/* Single Footer CTA */}
          <div className="step-footer is-end-only">
            <button type="submit" className="btn btn-primary">
              <span>Build routines</span>
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
