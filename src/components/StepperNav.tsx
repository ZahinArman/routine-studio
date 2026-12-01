import { CalendarRange } from 'lucide-react';

export interface StepperNavProps {
  currentStep: 1 | 2 | 3 | 4;
  maxReachedStep: 1 | 2 | 3 | 4;
  mode?: 'auto' | 'manual';
  onSelectStep: (step: 1 | 2 | 3 | 4) => void;
  fileName?: string;
  retainedCount?: number;
  discardedCount?: number;
}

const AUTO_STEPS: Array<{ step: 1 | 2 | 3 | 4; label: string }> = [
  { step: 1, label: 'Upload' },
  { step: 2, label: 'Courses' },
  { step: 3, label: 'Preferences' },
  { step: 4, label: 'Routines' },
];

const MANUAL_STEPS: Array<{ step: 1 | 2; label: string }> = [
  { step: 1, label: 'Upload' },
  { step: 2, label: 'Build routine' },
];

export function StepperNav({
  currentStep,
  maxReachedStep,
  mode = 'auto',
  onSelectStep,
  fileName,
  retainedCount,
}: StepperNavProps) {
  const steps = mode === 'manual' ? MANUAL_STEPS : AUTO_STEPS;

  return (
    <header className="stepper-header no-print">
      <div className="stepper-inner">
        <div className="brand-mark">
          <CalendarRange size={18} className="brand-mark-icon" aria-hidden="true" />
          <span>Routine Studio</span>
        </div>

        <nav className="stepper-nav" aria-label="Workflow steps">
          <ol className="stepper-list">
            {steps.map((item) => {
              const isActive = item.step === currentStep;
              const isDone = item.step < currentStep || (item.step <= maxReachedStep && !isActive);
              const isReachable = item.step <= maxReachedStep;

              return (
                <li key={item.step} className="stepper-item">
                  <button
                    type="button"
                    className={`stepper-btn${isActive ? ' is-active' : ''}${isDone ? ' is-done' : ''}`}
                    aria-current={isActive ? 'step' : undefined}
                    disabled={!isReachable}
                    onClick={() => onSelectStep(item.step)}
                  >
                    <span className="stepper-num" aria-hidden="true">
                      {item.step}
                    </span>
                    <span>{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {fileName && (
          <div className="session-summary" title={fileName}>
            <span className="session-summary-file">{fileName}</span>
            {typeof retainedCount === 'number' && (
              <span className="session-summary-count">{retainedCount} kept</span>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
