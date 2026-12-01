export type DayCode = 'Sun' | 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';

export type DayConvention = 'auto' | 'south-asian' | 'us-standard';

export type TimeWindowId = 'morning' | 'noon' | 'afternoon' | 'evening';

export interface TimeSlotRange {
  id: string;
  startMin: number;
  endMin: number;
  label: string;
}

export type BreakPreference = 'compact' | 'no-back-to-back' | 'short' | 'long' | 'any';

export type PriorityMode = 'balanced' | 'faculty' | 'schedule' | 'fewest-days' | 'custom';

export interface MeetingSlot {
  day: DayCode;
  startMin: number;
  endMin: number;
  room?: string;
  kind?: 'lecture' | 'lab' | 'tutorial';
}

export interface Section {
  id: string;
  courseCode: string;
  courseTitle: string;
  sectionCode: string;
  faculty: string | null;
  meetings: MeetingSlot[];
  credits?: number;
  seatsInfo?: string;
  rawRow?: string;
}

export interface CourseIndexItem {
  code: string;
  title: string;
  sectionCount: number;
  faculties: string[];
  hasFacultyData: boolean;
}

export interface PdfIndexResult {
  fileName: string;
  pageCount: number;
  totalSectionsScanned: number;
  courses: CourseIndexItem[];
  hasFacultyData: boolean;
  detectedConvention: DayConvention;
  warnings: string[];
  sampleRows: Array<{ raw: string; parsedSummary: string }>;
}

export interface SelectedCoursesExtraction {
  sectionsByCourse: Record<string, Section[]>;
  retainedSectionCount: number;
  discardedSectionCount: number;
  hasFacultyData: boolean;
}

export interface ScheduleWeights {
  days: number;
  faculty: number;
  timeOfDay: number;
  breaks: number;
}

export interface AdvisingPreferences {
  targetDays: number | null;
  maxClassesPerDay: number | null;
  avoidDays: DayCode[];
  preferredFacultiesByCourse: Record<string, string[]>;
  avoidedFacultiesByCourse: Record<string, string[]>;
  globalPreferredFaculties: string[];
  preferredTimeWindows: TimeWindowId[];
  preferredTimeRanges?: TimeSlotRange[];
  avoidedTimeWindows?: TimeWindowId[];
  avoidedTimeRanges?: TimeSlotRange[];
  breakPreference: BreakPreference;
  maxBreakHours?: number | null;
  priorityMode: PriorityMode;
  customWeights?: ScheduleWeights;
}

export interface ScoreBreakdown {
  total: number;
  daysScore: number;
  facultyScore: number;
  timeScore: number;
  breaksScore: number;
  matchedPreferredFacultyCount: number;
  totalFacultySlots: number;
  activeDays: DayCode[];
  dayCount: number;
  maxClassesInADay: number;
  avgGapMinutes: number;
  summaryTags: string[];
}

export interface ScoredRoutine {
  id: string;
  sections: Section[];
  equivalentAlternatesByCourse: Record<string, Section[]>;
  breakdown: ScoreBreakdown;
}

export interface TradeoffAlternative {
  kind:
    | 'strict-days'
    | 'plus-one-day'
    | 'best-faculty'
    | 'best-timing'
    | 'fewest-days'
    | 'lighter-days';
  title: string;
  reason: string;
  deltaSummary: string;
  routine: ScoredRoutine;
}

export interface ConflictDiagnosis {
  conflictingPairs: Array<{ courseA: string; courseB: string; reason: string }>;
  partialRoutine?: ScoredRoutine;
  missingCourseCodes?: string[];
}

export interface SolverResult {
  bestOverall: ScoredRoutine | null;
  alternatives: TradeoffAlternative[];
  allRoutines: ScoredRoutine[];
  totalValidCombinations: number;
  truncated: boolean;
  dayCountDistribution: Record<number, number>;
  conflictDiagnosis?: ConflictDiagnosis;
}
