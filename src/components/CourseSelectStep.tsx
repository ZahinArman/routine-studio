import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Loader2, Search, X } from 'lucide-react';
import type { CourseIndexItem, PdfIndexResult } from '../types/advising';

export interface CourseSelectStepProps {
  indexResult: PdfIndexResult;
  selectedCodes: string[];
  onToggleCourse: (code: string) => void;
  onClearSelection: () => void;
  extractionStats: { retainedSectionCount: number; discardedSectionCount: number } | null;
  isExtracting: boolean;
  onBack: () => void;
  onContinue: () => void;
}

const MAX_SELECTED_COURSES = 7;

export function CourseSelectStep({
  indexResult,
  selectedCodes,
  onToggleCourse,
  onClearSelection,
  extractionStats,
  isExtracting,
  onBack,
  onContinue,
}: CourseSelectStepProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const idPrefix = useId();
  const searchId = useId();
  const selectedOnlyId = useId();
  const [query, setQuery] = useState('');
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const selectedSet = useMemo(() => new Set(selectedCodes), [selectedCodes]);

  const courseByCode = useMemo(() => {
    const map = new Map<string, CourseIndexItem>();
    for (const c of indexResult.courses) {
      map.set(c.code, c);
    }
    return map;
  }, [indexResult.courses]);

  const filteredCourses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return indexResult.courses.filter((course) => {
      if (showSelectedOnly && !selectedSet.has(course.code)) return false;
      if (!q) return true;
      return (
        course.code.toLowerCase().includes(q) ||
        course.title.toLowerCase().includes(q) ||
        course.faculties.some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [indexResult.courses, query, showSelectedOnly, selectedSet]);

  const selectedCourses = useMemo(
    () =>
      selectedCodes
        .map((code) => courseByCode.get(code))
        .filter((c): c is CourseIndexItem => Boolean(c)),
    [selectedCodes, courseByCode]
  );

  const isMaxReached = selectedCodes.length >= MAX_SELECTED_COURSES;

  return (
    <section className="step-section" aria-labelledby="course-select-heading">
      <div className="step-header">
        <h1 id="course-select-heading" ref={headingRef} tabIndex={-1}>
          Select courses
        </h1>
      </div>

      <div className="course-select-layout">
        {/* Left: Search & Ruled Course List */}
        <div className="panel">
          <search>
            <div className="course-toolbar">
              <div className="course-search-form">
                <label htmlFor={searchId} className="visually-hidden">
                  Search code or title
                </label>
                <div className="search-input-wrap">
                  <Search size={16} className="search-input-icon" aria-hidden="true" />
                  <input
                    id={searchId}
                    name="courseSearch"
                    type="search"
                    placeholder="Search code or title"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
              </div>

              <label htmlFor={selectedOnlyId} className="chip-toggle">
                <input
                  id={selectedOnlyId}
                  type="checkbox"
                  checked={showSelectedOnly}
                  onChange={(e) => setShowSelectedOnly(e.target.checked)}
                />
                <span>Selected only</span>
              </label>
            </div>
          </search>

          <div className="course-status-row" role="status" aria-live="polite">
            <span className="tabular-nums">
              {filteredCourses.length} of {indexResult.courses.length} courses
            </span>
            {isMaxReached && <span>Max 7 selected</span>}
          </div>

          {filteredCourses.length === 0 ? (
            <div className="banner">
              <span>No matching courses.</span>
            </div>
          ) : (
            <ul className="course-list">
              {filteredCourses.map((course) => {
                const isSelected = selectedSet.has(course.code);
                const isDisabled = !isSelected && isMaxReached;
                const checkboxId = `${idPrefix}-course-${course.code}`;

                return (
                  <li key={course.code} className="course-row">
                    <label
                      htmlFor={checkboxId}
                      className={`course-row-label${isSelected ? ' is-selected' : ''}${isDisabled ? ' is-disabled' : ''}`}
                    >
                      <input
                        id={checkboxId}
                        type="checkbox"
                        checked={isSelected}
                        disabled={isDisabled}
                        onChange={() => onToggleCourse(course.code)}
                      />
                      <span className="course-row-main">
                        <span className="course-code-tag">{course.code}</span>
                        <span className="course-title-text">{course.title}</span>
                      </span>
                      <span className="course-row-meta">
                        {!course.hasFacultyData && (
                          <span className="course-no-faculty">No faculty</span>
                        )}
                        <span>
                          {course.sectionCount}{' '}
                          {course.sectionCount === 1 ? 'section' : 'sections'}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Right: Sticky Rail */}
        <aside className="panel sticky-summary" aria-label="Selected courses">
          <div className="panel-header">
            <h2 className="panel-title">
              <span>
                Selected (<span className="tabular-nums">{selectedCodes.length}/7</span>)
              </span>
            </h2>
            {selectedCodes.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onClearSelection}
              >
                Clear
              </button>
            )}
          </div>

          {selectedCourses.length === 0 ? (
            <p style={{ fontSize: '0.875rem', color: 'var(--ink-muted)', margin: 0 }}>
              Pick 1 to 7 courses from the list.
            </p>
          ) : (
            <ul className="selected-chips-list">
              {selectedCourses.map((course) => (
                <li key={course.code} className="selected-chip-item">
                  <span className="tabular-nums">{course.code}</span>
                  <button
                    type="button"
                    className="remove-icon-btn"
                    aria-label={`Remove ${course.code}`}
                    onClick={() => onToggleCourse(course.code)}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <p className="rail-status-note" role="status" aria-live="polite">
            {extractionStats
              ? `${extractionStats.retainedSectionCount} sections kept, ${extractionStats.discardedSectionCount} discarded`
              : 'Unselected courses are discarded'}
          </p>

          <div className="rail-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={selectedCodes.length === 0 || isExtracting}
              onClick={onContinue}
            >
              {isExtracting ? (
                <>
                  <Loader2 size={16} className="spin-icon" aria-hidden="true" />
                  <span>Extracting...</span>
                </>
              ) : (
                <>
                  <span>Continue</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </>
              )}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={isExtracting}
              onClick={onBack}
            >
              <ArrowLeft size={16} aria-hidden="true" />
              <span>Back</span>
            </button>
          </div>
        </aside>
      </div>
    </section>
  );
}
