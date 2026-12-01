import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CalendarDays, Check, ChevronDown, Search, Share, Trash2, X } from 'lucide-react';
import { sectionsConflict } from '../engine/scheduler';
import { scoreRoutineSections } from '../engine/scoring';
import type {
  AdvisingPreferences,
  PdfIndexResult,
  ScoredRoutine,
  Section,
} from '../types/advising';
import { WeeklyTimetable, formatMeetingsSummary } from './WeeklyTimetable';
import '../styles/results.css';

export interface ManualBuilderStepProps {
  indexResult: PdfIndexResult;
  sectionsByCourse: Record<string, Section[]>;
  selectedSections: Section[];
  hasFacultyData: boolean;
  onToggleSection: (section: Section) => void;
  onClearAll: () => void;
  onCopyText: (routine: ScoredRoutine) => Promise<void>;
  onDownloadIcs: (routine: ScoredRoutine) => void;
}

const NEUTRAL_MANUAL_PREFS: AdvisingPreferences = {
  targetDays: null,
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
  maxBreakHours: null,
  priorityMode: 'balanced',
};

function getRoomsSummary(section: Section): string {
  const rooms = Array.from(
    new Set(section.meetings.map((m) => m.room).filter((r): r is string => Boolean(r))),
  );
  return rooms.length > 0 ? rooms.join(', ') : '';
}

function normalizeCourseQuery(value: string): string {
  return value.trim().replace(/\s+/g, '').toLowerCase();
}

function filterCoursesByQuery(
  courses: PdfIndexResult['courses'],
  rawQuery: string,
): PdfIndexResult['courses'] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return courses;
  const normQ = normalizeCourseQuery(rawQuery);
  return courses.filter(
    (c) =>
      c.code.toLowerCase().includes(q) ||
      normalizeCourseQuery(c.code).includes(normQ) ||
      c.title.toLowerCase().includes(q) ||
      c.faculties.some((f) => f.toLowerCase().includes(q)),
  );
}

export function ManualBuilderStep({
  indexResult,
  sectionsByCourse,
  selectedSections,
  hasFacultyData,
  onToggleSection,
  onClearAll,
  onCopyText,
  onDownloadIcs,
}: ManualBuilderStepProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const exportMenuRef = useRef<HTMLDetailsElement>(null);
  const searchId = useId();
  const [query, setQuery] = useState('');
  const [expandedCourseCode, setExpandedCourseCode] = useState<string | null>(
    () => (indexResult.courses.length === 1 ? indexResult.courses[0].code : null),
  );
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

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

  const manualRoutine = useMemo<ScoredRoutine>(() => {
    const sorted = [...selectedSections].sort((a, b) => a.courseCode.localeCompare(b.courseCode));
    return {
      id: sorted.map((s) => s.id).join('__') || 'manual-empty',
      sections: sorted,
      equivalentAlternatesByCourse: {},
      breakdown: scoreRoutineSections(sorted, NEUTRAL_MANUAL_PREFS, hasFacultyData),
    };
  }, [hasFacultyData, selectedSections]);

  const selectedByCourse = useMemo(() => {
    const map = new Map<string, Section>();
    for (const sec of selectedSections) {
      map.set(sec.courseCode, sec);
    }
    return map;
  }, [selectedSections]);

  const filteredCourses = useMemo(
    () => filterCoursesByQuery(indexResult.courses, query),
    [indexResult.courses, query],
  );

  const handleQueryChange = (nextQuery: string) => {
    setQuery(nextQuery);
    const trimmed = nextQuery.trim();
    if (!trimmed) {
      setExpandedCourseCode(
        indexResult.courses.length === 1 ? indexResult.courses[0].code : null,
      );
      return;
    }
    const nextFiltered = filterCoursesByQuery(indexResult.courses, nextQuery);
    if (nextFiltered.length === 1) {
      setExpandedCourseCode(nextFiltered[0].code);
      return;
    }
    const normQ = normalizeCourseQuery(nextQuery);
    const exactMatch = nextFiltered.find(
      (c) => normalizeCourseQuery(c.code) === normQ,
    );
    if (exactMatch) {
      setExpandedCourseCode(exactMatch.code);
      return;
    }
    setExpandedCourseCode(null);
  };

  const findClashingSelected = (candidate: Section): Section | null => {
    for (const other of selectedSections) {
      if (other.courseCode === candidate.courseCode) continue;
      if (sectionsConflict(candidate, other)) {
        return other;
      }
    }
    return null;
  };

  const closeExportMenu = () => {
    if (exportMenuRef.current) {
      exportMenuRef.current.open = false;
    }
  };

  const handleCopy = async () => {
    closeExportMenu();
    try {
      await onCopyText(manualRoutine);
      setCopyStatus('copied');
      window.setTimeout(() => setCopyStatus('idle'), 2400);
    } catch {
      setCopyStatus('error');
      window.setTimeout(() => setCopyStatus('idle'), 2400);
    }
  };

  return (
    <section className="wb-section" aria-labelledby="manual-builder-heading">
      <header className="wb-top-header">
        <div className="wb-hero-identity">
          <h1
            id="manual-builder-heading"
            ref={headingRef}
            tabIndex={-1}
            className="wb-hero-title"
          >
            Your routine
          </h1>

          {selectedSections.length > 0 && (
            <div className="wb-hero-meta">
              <span className="wb-meta-item">
                {selectedSections.length}{' '}
                {selectedSections.length === 1 ? 'course' : 'courses'}
              </span>
              <span className="wb-meta-item">
                {manualRoutine.breakdown.dayCount}{' '}
                {manualRoutine.breakdown.dayCount === 1 ? 'day' : 'days'} (
                {manualRoutine.breakdown.activeDays.join(', ')})
              </span>
              <span className="wb-meta-item">
                Max {manualRoutine.breakdown.maxClassesInADay}/day
              </span>
            </div>
          )}
        </div>

        <div className="wb-top-controls no-print">
          {selectedSections.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onClearAll}
            >
              <Trash2 size={14} aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}

          <details ref={exportMenuRef} className="wb-export-menu">
            <summary
              className="btn btn-secondary btn-sm"
              aria-disabled={selectedSections.length === 0}
              onClick={(e) => {
                if (selectedSections.length === 0) e.preventDefault();
              }}
            >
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
                  onDownloadIcs(manualRoutine);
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

      <div className="mb-grid">
        {/* Left: Live Weekly Visual Review */}
        <div className="wb-main">
          {selectedSections.length === 0 ? (
            <div className="mb-empty">
              <CalendarDays size={24} aria-hidden="true" style={{ color: 'var(--accent)' }} />
              <p className="mb-empty-title">No classes added yet</p>
              <p className="mb-empty-sub">
                Search for a course and pick a section to preview your weekly routine here.
              </p>
            </div>
          ) : (
            <>
              <WeeklyTimetable routine={manualRoutine} />

              <div className="wb-sections-box">
                <div className="wb-sections-head">
                  <h2 className="wb-sections-title">Added courses</h2>
                </div>
                <ul className="wb-section-checklist">
                  {manualRoutine.sections.map((sec) => (
                    <li key={sec.id} className="wb-section-row">
                      <div className="wb-section-info">
                        <div className="wb-section-head">
                          <span className="wb-section-code tabular-nums">{sec.courseCode}</span>
                          <span className="wb-section-sec-pill tabular-nums">
                            Sec {sec.sectionCode}
                          </span>
                          {sec.faculty && (
                            <span className="wb-section-faculty">{sec.faculty}</span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        className="btn btn-ghost btn-sm no-print"
                        aria-label={`Remove ${sec.courseCode} section ${sec.sectionCode}`}
                        onClick={() => onToggleSection(sec)}
                      >
                        <X size={14} aria-hidden="true" />
                        <span>Remove</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>

        {/* Right: Course & Section Search Picker (Clashes Blocked) */}
        <aside className="mb-picker no-print" aria-label="Course catalog">
          <div className="wb-rail-card">
            <h2 className="wb-rail-title">Add courses</h2>

            <search>
              <label htmlFor={searchId} className="visually-hidden">
                Search course code, title, or faculty
              </label>
              <div className="wb-search-wrap" style={{ marginBlockEnd: '0.75rem' }}>
                <Search size={14} className="wb-search-icon" aria-hidden="true" />
                <input
                  id={searchId}
                  type="search"
                  placeholder="Search course, title, or faculty"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={query}
                  onChange={(e) => handleQueryChange(e.target.value)}
                />
              </div>
            </search>

            {filteredCourses.length === 0 ? (
              <p className="ledger-subnote" style={{ fontSize: '0.84375rem' }}>
                No matching courses.
              </p>
            ) : (
              <ul className="mb-course-list">
                {filteredCourses.slice(0, 60).map((course) => {
                  const sections = sectionsByCourse[course.code] ?? [];
                  const chosen = selectedByCourse.get(course.code);
                  const isExpanded = expandedCourseCode === course.code;

                  let fitCount = 0;
                  if (selectedSections.length > 0) {
                    for (const s of sections) {
                      if (!findClashingSelected(s)) fitCount += 1;
                    }
                  } else {
                    fitCount = sections.length;
                  }

                  return (
                    <li key={course.code} className="course-faculty-disclosure">
                      <button
                        type="button"
                        className="mb-course-toggle"
                        aria-expanded={isExpanded}
                        onClick={() =>
                          setExpandedCourseCode(isExpanded ? null : course.code)
                        }
                      >
                        <span className="course-faculty-summary-left">
                          <span className="course-faculty-code tabular-nums">{course.code}</span>
                          <span className="course-faculty-title">{course.title}</span>
                        </span>

                        <span className="course-faculty-summary-right">
                          {chosen ? (
                            <span className="course-faculty-badge is-prefer tabular-nums">
                              Sec {chosen.sectionCode}
                            </span>
                          ) : (
                            <span className="course-faculty-count">
                              {selectedSections.length > 0
                                ? `${fitCount}/${sections.length} fit`
                                : `${sections.length}`}
                            </span>
                          )}
                          <ChevronDown
                            size={16}
                            className={`course-faculty-chevron${isExpanded ? ' is-open' : ''}`}
                            aria-hidden="true"
                          />
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="mb-sec-panel">
                          {sections.length === 0 ? (
                            <p className="ledger-subnote" style={{ fontSize: '0.8125rem' }}>
                              No sections available.
                            </p>
                          ) : (
                            <ul className="mb-sec-list">
                              {sections.map((sec) => {
                                const isSelected = chosen?.id === sec.id;
                                const clashWith = isSelected ? null : findClashingSelected(sec);
                                const room = getRoomsSummary(sec);

                                return (
                                  <li key={sec.id}>
                                    <button
                                      type="button"
                                      className={`mb-sec-btn${isSelected ? ' is-selected' : ''}`}
                                      disabled={Boolean(clashWith)}
                                      aria-pressed={isSelected}
                                      onClick={() => onToggleSection(sec)}
                                    >
                                      <div className="mb-sec-top">
                                        <span className="mb-sec-id tabular-nums">
                                          <span>Sec {sec.sectionCode}</span>
                                          {sec.faculty && (
                                            <span className="mb-sec-fac">{sec.faculty}</span>
                                          )}
                                        </span>

                                        {isSelected ? (
                                          <span className="mb-sec-added">
                                            <Check size={12} aria-hidden="true" />
                                            <span>Added</span>
                                          </span>
                                        ) : clashWith ? (
                                          <span className="mb-sec-clash tabular-nums">
                                            Clashes with {clashWith.courseCode}.{clashWith.sectionCode}
                                          </span>
                                        ) : null}
                                      </div>

                                      <div className="mb-sec-time tabular-nums">
                                        {formatMeetingsSummary(sec.meetings)}
                                        {room ? `, ${room}` : ''}
                                      </div>
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {filteredCourses.length > 60 && (
              <p className="ledger-subnote" style={{ fontSize: '0.78125rem', marginBlockStart: '0.5rem' }}>
                Showing first 60 matches. Type to narrow results.
              </p>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
