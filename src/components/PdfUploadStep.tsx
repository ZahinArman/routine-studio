import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CalendarPlus,
  FileCheck2,
  FileSearch,
  FileUp,
  Loader2,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import type { DayCode, DayConvention, MeetingSlot, PdfIndexResult, Section } from '../types/advising';

export interface PdfUploadStepProps {
  indexResult: PdfIndexResult | null;
  isParsing: boolean;
  isLoadingManual?: boolean;
  parseProgress?: { currentPage: number; totalPages: number } | null;
  parseError: string | null;
  convention: DayConvention;
  onChangeConvention: (c: DayConvention) => void;
  onUploadFile: (file: File) => void;
  onLoadSample: (
    sampleId: 'cs-with-faculty' | 'no-faculty-sheet' | 'labs-and-conflicts',
    asRealPdf?: boolean
  ) => void;
  onAddManualSection: (section: Omit<Section, 'id'>) => void;
  onStartAutoPlan: () => void;
  onStartManualBuild: () => void;
}

const CONVENTION_OPTIONS: Array<{ value: DayConvention; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'south-asian', label: 'ST / MW / RA' },
  { value: 'us-standard', label: 'MWF / TR' },
];

const SESSION_KINDS: Array<{ value: 'lecture' | 'lab' | 'tutorial'; label: string }> = [
  { value: 'lecture', label: 'Lecture' },
  { value: 'lab', label: 'Lab' },
  { value: 'tutorial', label: 'Tutorial' },
];

const DAYS_ORDER: DayCode[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseTimeToMinutes(val: string): number {
  const [hStr, mStr] = val.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

export function PdfUploadStep({
  indexResult,
  isParsing,
  isLoadingManual = false,
  parseProgress,
  parseError,
  convention,
  onChangeConvention,
  onUploadFile,
  onLoadSample,
  onAddManualSection,
  onStartAutoPlan,
  onStartManualBuild,
}: PdfUploadStepProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileInputId = useId();
  const inspectorTitleId = useId();
  const inspectorTableCaptionId = useId();
  const manualFormTitleId = useId();
  const conventionName = useId();
  const kindRadioName = useId();

  const [isDragging, setIsDragging] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);

  // Manual section form state
  const [courseCode, setCourseCode] = useState('');
  const [courseTitle, setCourseTitle] = useState('');
  const [sectionCode, setSectionCode] = useState('');
  const [faculty, setFaculty] = useState('');
  const [selectedDays, setSelectedDays] = useState<DayCode[]>(['Sun', 'Tue']);
  const [startTime, setStartTime] = useState('09:30');
  const [endTime, setEndTime] = useState('11:00');
  const [room, setRoom] = useState('');
  const [kind, setKind] = useState<'lecture' | 'lab' | 'tutorial'>('lecture');
  const [manualFormError, setManualFormError] = useState<string | null>(null);
  const [manualSuccessMsg, setManualSuccessMsg] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, boolean>>({});

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Light-dismiss fallback for browsers without <dialog closedby>
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const onClose = () => {
      dialog.returnValue = '';
      setInspectorOpen(false);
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
  }, []);

  const openInspector = () => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    setManualFormError(null);
    setManualSuccessMsg(null);
    setFieldErrors({});
    dialog.showModal();
    setInspectorOpen(true);
  };

  const closeInspector = () => {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      dialog.close();
    }
  };

  const handleFileChange = (files: FileList | null) => {
    const file = files?.[0];
    if (file) {
      onUploadFile(file);
    }
  };

  const toggleManualDay = (day: DayCode) => {
    setSelectedDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
    setManualFormError(null);
  };

  const handleFieldBlur = (field: string, value: string) => {
    setFieldErrors((prev) => ({ ...prev, [field]: !value.trim() }));
  };

  const handleManualSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setManualSuccessMsg(null);

    const trimmedCode = courseCode.trim().toUpperCase();
    const trimmedTitle = courseTitle.trim();
    const trimmedSection = sectionCode.trim().toUpperCase();

    const nextFieldErrors = {
      courseCode: !trimmedCode,
      courseTitle: !trimmedTitle,
      sectionCode: !trimmedSection,
    };
    setFieldErrors(nextFieldErrors);

    if (!trimmedCode || !trimmedTitle || !trimmedSection) {
      setManualFormError('Course code, course title, and section are required.');
      const firstInvalid = e.currentTarget.querySelector<HTMLElement>(
        !trimmedCode
          ? '#manual-course-code'
          : !trimmedTitle
            ? '#manual-course-title'
            : '#manual-section-code'
      );
      firstInvalid?.focus();
      return;
    }

    if (selectedDays.length === 0) {
      setManualFormError('Select at least one meeting day.');
      return;
    }

    const startMin = parseTimeToMinutes(startTime);
    const endMin = parseTimeToMinutes(endTime);
    if (endMin <= startMin) {
      setManualFormError('End time must be later than start time.');
      e.currentTarget.querySelector<HTMLElement>('#manual-end-time')?.focus();
      return;
    }

    const meetings: MeetingSlot[] = selectedDays.map((day) => ({
      day,
      startMin,
      endMin,
      room: room.trim() || undefined,
      kind,
    }));

    onAddManualSection({
      courseCode: trimmedCode,
      courseTitle: trimmedTitle,
      sectionCode: trimmedSection,
      faculty: faculty.trim() ? faculty.trim().toUpperCase() : null,
      meetings,
    });

    setManualFormError(null);
    setFieldErrors({});
    setManualSuccessMsg(`Added ${trimmedCode} section ${trimmedSection}.`);
    setSectionCode('');
    setRoom('');
  };

  const hasLoadedCourses = Boolean(indexResult && indexResult.courses.length > 0 && !isParsing);

  return (
    <section className="step-section" aria-labelledby="upload-step-heading">
      <div className="step-header">
        <h1 id="upload-step-heading" ref={headingRef} tabIndex={-1}>
          Upload course PDF
        </h1>
      </div>

      <div className="upload-single">
        {!hasLoadedCourses && (
          <div className="panel">
            <div
              className={`dropzone${isDragging ? ' is-dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFileChange(e.dataTransfer.files);
              }}
            >
              <div className="dropzone-icon" aria-hidden="true">
                {isParsing ? <Loader2 size={20} className="spin-icon" /> : <FileUp size={20} />}
              </div>
              <p className="dropzone-title">
                {isParsing ? 'Reading PDF...' : 'Drop course PDF here'}
              </p>
              <div>
                <input
                  id={fileInputId}
                  type="file"
                  accept=".pdf,application/pdf"
                  className="visually-hidden file-input-hidden"
                  disabled={isParsing}
                  onChange={(e) => {
                    handleFileChange(e.target.files);
                    e.currentTarget.value = '';
                  }}
                />
                <label
                  htmlFor={fileInputId}
                  className="btn btn-primary file-trigger-label"
                  aria-disabled={isParsing}
                >
                  <FileUp size={16} aria-hidden="true" />
                  <span>{isParsing ? 'Parsing...' : 'Choose PDF'}</span>
                </label>
              </div>
            </div>

            {isParsing && (
              <div className="banner banner-info" style={{ marginBlockStart: '1rem' }} role="status" aria-live="polite">
                <Loader2 size={16} className="banner-icon spin-icon" aria-hidden="true" />
                <span className="tabular-nums">
                  {parseProgress
                    ? `Scanning page ${parseProgress.currentPage} of ${parseProgress.totalPages}...`
                    : 'Scanning PDF pages...'}
                </span>
              </div>
            )}

            {parseError && (
              <div className="banner banner-danger" style={{ marginBlockStart: '1rem' }} role="alert">
                <AlertCircle size={16} className="banner-icon" aria-hidden="true" />
                <span>{parseError}</span>
              </div>
            )}

            {!isParsing && (
              <div className="upload-sample-hint">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onLoadSample('cs-with-faculty', true)}
                >
                  Try with a sample PDF
                </button>
              </div>
            )}
          </div>
        )}

        {/* Parsed Summary Bar + Mode Picker */}
        {indexResult && (
          <div className="panel" aria-live="polite">
            <div className="parsed-bar">
              <div className="parsed-metrics">
                <span className="parsed-file">
                  <FileCheck2 size={16} style={{ color: 'var(--status-success)' }} aria-hidden="true" />
                  <span>{indexResult.fileName}</span>
                </span>
                <span className="parsed-metric-item">
                  <strong>{indexResult.courses.length}</strong> courses
                </span>
                <span className="parsed-metric-item">
                  <strong>{indexResult.totalSectionsScanned}</strong> sections
                </span>
              </div>

              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={openInspector}
                >
                  <FileSearch size={15} aria-hidden="true" />
                  <span>Inspect</span>
                </button>

                {hasLoadedCourses && (
                  <>
                    <input
                      id={fileInputId}
                      type="file"
                      accept=".pdf,application/pdf"
                      className="visually-hidden file-input-hidden"
                      disabled={isParsing}
                      onChange={(e) => {
                        handleFileChange(e.target.files);
                        e.currentTarget.value = '';
                      }}
                    />
                    <label
                      htmlFor={fileInputId}
                      className="btn btn-ghost btn-sm file-trigger-label"
                      aria-disabled={isParsing}
                    >
                      <span>Replace PDF</span>
                    </label>
                  </>
                )}
              </div>
            </div>

            {indexResult.courses.length === 0 && (
              <div className="banner banner-danger" style={{ marginBlockStart: '0.875rem' }} role="alert">
                <AlertCircle size={16} className="banner-icon" aria-hidden="true" />
                <span>
                  No courses detected. Open Inspect to switch day codes or add sections manually.
                </span>
              </div>
            )}

            {indexResult.warnings.length > 0 && (
              <div className="banner banner-warning" style={{ marginBlockStart: '0.875rem' }}>
                <AlertTriangle size={16} className="banner-icon" aria-hidden="true" />
                <ul style={{ margin: 0, paddingInlineStart: '1.1rem' }}>
                  {indexResult.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {hasLoadedCourses && (
          <div className="mode-picker-grid">
            <button
              type="button"
              className="mode-card-btn"
              disabled={isLoadingManual}
              onClick={onStartAutoPlan}
            >
              <span className="mode-card-icon" aria-hidden="true">
                <Sparkles size={18} />
              </span>
              <span className="mode-card-title">Auto-plan for me</span>
              <span className="mode-card-desc">
                Pick courses and preferences, get ranked routines
              </span>
            </button>

            <button
              type="button"
              className="mode-card-btn"
              disabled={isLoadingManual}
              onClick={onStartManualBuild}
            >
              <span className="mode-card-icon" aria-hidden="true">
                {isLoadingManual ? (
                  <Loader2 size={18} className="spin-icon" />
                ) : (
                  <CalendarPlus size={18} />
                )}
              </span>
              <span className="mode-card-title">Build your own</span>
              <span className="mode-card-desc">
                Search courses and pick exact sections with clash protection
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Native <dialog> Parse Inspector & Manual Section Entry */}
      <dialog
        ref={dialogRef}
        aria-labelledby={inspectorTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <div className="dialog-header">
          <h1 id={inspectorTitleId}>Parse inspector</h1>
          <form method="dialog">
            <button
              type="submit"
              value="close"
              className="btn btn-ghost btn-sm"
              aria-label="Close parse inspector"
              onClick={closeInspector}
            >
              <X size={16} aria-hidden="true" />
              <span>Close</span>
            </button>
          </form>
        </div>

        <div className="dialog-body">
          {indexResult && (
            <>
              <div className="convention-inline" style={{ marginBlockStart: 0, paddingBlockStart: 0, borderBlockStart: 0 }}>
                <fieldset className="fieldset-clean">
                  <legend className="fieldset-legend">Day codes</legend>
                  <div className="segmented-group">
                    {CONVENTION_OPTIONS.map((opt) => (
                      <label key={opt.value} className="segmented-option">
                        <input
                          type="radio"
                          className="visually-hidden"
                          name={conventionName}
                          value={opt.value}
                          checked={convention === opt.value}
                          onChange={() => onChangeConvention(opt.value)}
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
              <div>
                <h2 style={{ marginBlockEnd: '0.5rem' }}>
                  Parsed rows (<span className="tabular-nums">{indexResult.sampleRows.length}</span>)
                </h2>
                {indexResult.sampleRows.length === 0 ? (
                  <p style={{ color: 'var(--ink-muted)', margin: 0, fontSize: '0.875rem' }}>
                    No sample rows captured. Add a section below.
                  </p>
                ) : (
                  <div
                    tabIndex={0}
                    role="region"
                    aria-labelledby={inspectorTableCaptionId}
                    className="table-wrapper"
                  >
                    <table className="data-table inspector-table">
                      <caption id={inspectorTableCaptionId}>
                        Sample rows from {indexResult.fileName}
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Row</th>
                          <th scope="col">Parsed summary</th>
                          <th scope="col">Raw PDF text</th>
                        </tr>
                      </thead>
                      <tbody>
                        {indexResult.sampleRows.map((row, idx) => (
                          <tr key={idx}>
                            <th scope="row" className="tabular-nums">
                              #{idx + 1}
                            </th>
                            <td>{row.parsedSummary}</td>
                            <td className="tabular-nums" style={{ fontSize: '0.8125rem', color: 'var(--ink-muted)' }}>
                              {row.raw}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <form
                className="divider-top"
                aria-labelledby={manualFormTitleId}
                onSubmit={handleManualSubmit}
                noValidate
              >
                <h2 id={manualFormTitleId} style={{ marginBlockEnd: '0.875rem' }}>
                  Add manual section
                </h2>

                <div className="manual-form-grid">
                  <div className="form-field">
                    <label htmlFor="manual-course-code">Course code *</label>
                    <input
                      id="manual-course-code"
                      name="courseCode"
                      type="text"
                      required
                      placeholder="CSE311"
                      autoCorrect="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      aria-invalid={fieldErrors.courseCode ? 'true' : 'false'}
                      aria-describedby={fieldErrors.courseCode ? 'err-course-code' : undefined}
                      className={fieldErrors.courseCode ? 'user-invalid-fallback' : undefined}
                      value={courseCode}
                      onChange={(e) => {
                        setCourseCode(e.target.value);
                        if (fieldErrors.courseCode && e.target.value.trim()) {
                          setFieldErrors((prev) => ({ ...prev, courseCode: false }));
                        }
                      }}
                      onBlur={(e) => handleFieldBlur('courseCode', e.target.value)}
                      autoFocus={inspectorOpen}
                    />
                    <span id="err-course-code" className="field-error">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>Enter a course code.</span>
                    </span>
                  </div>

                  <div className="form-field">
                    <label htmlFor="manual-course-title">Course title *</label>
                    <input
                      id="manual-course-title"
                      name="courseTitle"
                      type="text"
                      required
                      placeholder="Database Systems"
                      aria-invalid={fieldErrors.courseTitle ? 'true' : 'false'}
                      aria-describedby={fieldErrors.courseTitle ? 'err-course-title' : undefined}
                      className={fieldErrors.courseTitle ? 'user-invalid-fallback' : undefined}
                      value={courseTitle}
                      onChange={(e) => {
                        setCourseTitle(e.target.value);
                        if (fieldErrors.courseTitle && e.target.value.trim()) {
                          setFieldErrors((prev) => ({ ...prev, courseTitle: false }));
                        }
                      }}
                      onBlur={(e) => handleFieldBlur('courseTitle', e.target.value)}
                    />
                    <span id="err-course-title" className="field-error">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>Enter a course title.</span>
                    </span>
                  </div>

                  <div className="form-field">
                    <label htmlFor="manual-section-code">Section *</label>
                    <input
                      id="manual-section-code"
                      name="sectionCode"
                      type="text"
                      required
                      placeholder="01"
                      autoCorrect="off"
                      spellCheck={false}
                      aria-invalid={fieldErrors.sectionCode ? 'true' : 'false'}
                      aria-describedby={fieldErrors.sectionCode ? 'err-section-code' : undefined}
                      className={fieldErrors.sectionCode ? 'user-invalid-fallback' : undefined}
                      value={sectionCode}
                      onChange={(e) => {
                        setSectionCode(e.target.value);
                        if (fieldErrors.sectionCode && e.target.value.trim()) {
                          setFieldErrors((prev) => ({ ...prev, sectionCode: false }));
                        }
                      }}
                      onBlur={(e) => handleFieldBlur('sectionCode', e.target.value)}
                    />
                    <span id="err-section-code" className="field-error">
                      <AlertCircle size={14} aria-hidden="true" />
                      <span>Enter a section code.</span>
                    </span>
                  </div>

                  <div className="form-field">
                    <label htmlFor="manual-faculty">Faculty</label>
                    <input
                      id="manual-faculty"
                      name="faculty"
                      type="text"
                      placeholder="KAA"
                      autoCorrect="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      value={faculty}
                      onChange={(e) => setFaculty(e.target.value)}
                    />
                  </div>

                  <div className="form-field">
                    <label htmlFor="manual-start-time">Start time *</label>
                    <input
                      id="manual-start-time"
                      name="startTime"
                      type="time"
                      required
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                    />
                  </div>

                  <div className="form-field">
                    <label htmlFor="manual-end-time">End time *</label>
                    <input
                      id="manual-end-time"
                      name="endTime"
                      type="time"
                      required
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                    />
                  </div>

                  <div className="form-field">
                    <label htmlFor="manual-room">Room</label>
                    <input
                      id="manual-room"
                      name="room"
                      type="text"
                      placeholder="SAC302"
                      autoCorrect="off"
                      spellCheck={false}
                      value={room}
                      onChange={(e) => setRoom(e.target.value)}
                    />
                  </div>
                </div>

                <fieldset className="fieldset-clean" style={{ marginBlockStart: '0.875rem' }}>
                  <legend className="fieldset-legend">Meeting days *</legend>
                  <div className="chip-group">
                    {DAYS_ORDER.map((day) => (
                      <label key={day} className="chip-toggle">
                        <input
                          type="checkbox"
                          name="manualDays"
                          value={day}
                          checked={selectedDays.includes(day)}
                          onChange={() => toggleManualDay(day)}
                        />
                        <span>{day}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="fieldset-clean" style={{ marginBlockStart: '0.875rem' }}>
                  <legend className="fieldset-legend">Session type</legend>
                  <div className="segmented-group">
                    {SESSION_KINDS.map((k) => (
                      <label key={k.value} className="segmented-option">
                        <input
                          type="radio"
                          className="visually-hidden"
                          name={kindRadioName}
                          value={k.value}
                          checked={kind === k.value}
                          onChange={() => setKind(k.value)}
                        />
                        <span>{k.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                {manualFormError && (
                  <div className="banner banner-danger" style={{ marginBlockStart: '0.875rem' }} role="alert">
                    <AlertCircle size={16} className="banner-icon" aria-hidden="true" />
                    <span>{manualFormError}</span>
                  </div>
                )}

                {manualSuccessMsg && (
                  <div className="banner banner-success" style={{ marginBlockStart: '0.875rem' }} role="status" aria-live="polite">
                    <span>{manualSuccessMsg}</span>
                  </div>
                )}

                <div className="btn-row" style={{ marginBlockStart: '1rem' }}>
                  <button type="submit" className="btn btn-primary">
                    <Plus size={16} aria-hidden="true" />
                    <span>Add section</span>
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </dialog>
    </section>
  );
}
