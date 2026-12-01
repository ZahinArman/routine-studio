import type {
  AdvisingPreferences,
  ConflictDiagnosis,
  DayCode,
  MeetingSlot,
  ScoreBreakdown,
  ScoredRoutine,
  Section,
  SolverResult,
  TradeoffAlternative,
} from '../types/advising';
import {
  classifySectionFaculty,
  compareScoredRoutines,
  createRoutineScorer,
  isFacultyPreferenceActive,
  rerankRoutines,
  scoreRoutineSections,
  type RoutineScorer,
} from './scoring';

const MAX_VALID_COMBINATIONS = 60_000;
const TIME_BUDGET_MS = 180;
const MAX_OVERALL_RETAINED = 50;
const MAX_PER_DAY_COUNT_RETAINED = 15;
const MAX_SPECIALTY_RETAINED = 10;

const DAY_INDEX: Record<DayCode, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function slotsConflict(a: MeetingSlot, b: MeetingSlot): boolean {
  return a.day === b.day && a.startMin < b.endMin && b.startMin < a.endMin;
}

export function sectionsConflict(a: Section, b: Section): boolean {
  for (let i = 0; i < a.meetings.length; i += 1) {
    const slotA = a.meetings[i];
    for (let j = 0; j < b.meetings.length; j += 1) {
      if (slotsConflict(slotA, b.meetings[j])) {
        return true;
      }
    }
  }
  return false;
}

interface CandidateGroup {
  gid: number;
  courseCode: string;
  rep: Section;
  alternates: Section[];
  dayMask: number;
  singleScore: number;
}

function computeMeetingSignature(meetings: MeetingSlot[]): string {
  if (meetings.length === 0) return 'TBA';
  const sorted = [...meetings].sort(
    (a, b) =>
      DAY_INDEX[a.day] - DAY_INDEX[b.day] || a.startMin - b.startMin || a.endMin - b.endMin
  );
  return sorted.map((m) => `${m.day}:${m.startMin}-${m.endMin}`).join('|');
}

function computeDayMask(meetings: MeetingSlot[]): number {
  let mask = 0;
  for (const m of meetings) {
    mask |= 1 << DAY_INDEX[m.day];
  }
  return mask;
}

function popcount7(mask: number): number {
  let count = 0;
  let m = mask & 0x7f;
  while (m !== 0) {
    count += m & 1;
    m >>= 1;
  }
  return count;
}

function buildGroupKey(
  section: Section,
  prefs: AdvisingPreferences,
  hasFacultyData: boolean
): string {
  const slotSig = computeMeetingSignature(section.meetings);
  const facStatus = classifySectionFaculty(section, prefs, hasFacultyData);

  if (facStatus === 'preferred' || facStatus === 'global-preferred') {
    const normFac = (section.faculty ?? '').trim().toLowerCase();
    return `${slotSig}::${facStatus}:${normFac}`;
  }
  if (facStatus === 'avoided') {
    return `${slotSig}::avoided`;
  }
  return `${slotSig}::neutral`;
}

function buildCandidateGroupsForCourse(
  courseCode: string,
  rawSections: Section[],
  prefs: AdvisingPreferences,
  hasFacultyData: boolean,
  pinnedSectionId?: string,
  excludedIds?: ReadonlySet<string>
): CandidateGroup[] {
  let candidates =
    excludedIds && excludedIds.size > 0
      ? rawSections.filter((s) => !excludedIds.has(s.id))
      : rawSections;

  if (pinnedSectionId) {
    const pinned = candidates.find((s) => s.id === pinnedSectionId);
    if (pinned) {
      candidates = [pinned];
    } else if (rawSections.some((s) => s.id === pinnedSectionId)) {
      // Pinned section was marked full/excluded
      candidates = [];
    }
  }

  const grouped = new Map<string, Section[]>();
  for (const section of candidates) {
    const key = buildGroupKey(section, prefs, hasFacultyData);
    let list = grouped.get(key);
    if (!list) {
      list = [];
      grouped.set(key, list);
    }
    list.push(section);
  }

  const result: CandidateGroup[] = [];
  const scorer: RoutineScorer = createRoutineScorer(prefs, hasFacultyData);
  for (const sections of grouped.values()) {
    const rep = sections[0];
    const alternates = sections.slice(1);
    const singleScore = scorer.score([rep], false).total;
    result.push({
      gid: -1,
      courseCode,
      rep,
      alternates,
      dayMask: computeDayMask(rep.meetings),
      singleScore,
    });
  }

  result.sort((a, b) => b.singleScore - a.singleScore || a.rep.id.localeCompare(b.rep.id));
  return result;
}

function createRoutineId(sections: Section[]): string {
  return [...sections]
    .sort((a, b) => a.courseCode.localeCompare(b.courseCode) || a.id.localeCompare(b.id))
    .map((s) => s.id)
    .join('__');
}

function materializeRoutine(chosen: CandidateGroup[], breakdown: ScoreBreakdown): ScoredRoutine {
  const ordered = [...chosen].sort((a, b) => a.courseCode.localeCompare(b.courseCode));
  const sections = ordered.map((g) => g.rep);
  const equivalentAlternatesByCourse: Record<string, Section[]> = {};
  for (const g of ordered) {
    equivalentAlternatesByCourse[g.courseCode] = g.alternates;
  }
  return {
    id: createRoutineId(sections),
    sections,
    equivalentAlternatesByCourse,
    breakdown,
  };
}

interface BoundedBucket {
  capacity: number;
  items: ScoredRoutine[];
  compare: (a: ScoredRoutine, b: ScoredRoutine) => number;
  canAcceptBreakdown: (b: ScoreBreakdown) => boolean;
  insert: (routine: ScoredRoutine) => void;
}

function createBoundedBucket(
  capacity: number,
  metric: (b: ScoreBreakdown) => number
): BoundedBucket {
  const items: ScoredRoutine[] = [];
  const compare = (a: ScoredRoutine, b: ScoredRoutine): number => {
    const ma = metric(a.breakdown);
    const mb = metric(b.breakdown);
    if (mb !== ma) return mb - ma;
    return compareScoredRoutines(a, b);
  };

  return {
    capacity,
    items,
    compare,
    canAcceptBreakdown(b: ScoreBreakdown): boolean {
      if (items.length < capacity) return true;
      return metric(b) > metric(items[items.length - 1].breakdown);
    },
    insert(routine: ScoredRoutine): void {
      if (items.some((existing) => existing.id === routine.id)) return;
      items.push(routine);
      items.sort(compare);
      if (items.length > capacity) {
        items.length = capacity;
      }
    },
  };
}

function formatMinutesRange(startMin: number, endMin: number): string {
  const fmt = (m: number): string => {
    const h = Math.floor(m / 60);
    const min = m % 60;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  };
  return `${fmt(startMin)}-${fmt(endMin)}`;
}

function describeCoursePairConflict(
  groupsA: CandidateGroup[],
  groupsB: CandidateGroup[]
): string {
  const overlapSamples = new Set<string>();
  const overlapDays = new Set<DayCode>();

  for (const ga of groupsA) {
    for (const gb of groupsB) {
      for (const sa of ga.rep.meetings) {
        for (const sb of gb.rep.meetings) {
          if (slotsConflict(sa, sb)) {
            overlapDays.add(sa.day);
            if (overlapSamples.size < 2) {
              const start = Math.max(sa.startMin, sb.startMin);
              const end = Math.min(sa.endMin, sb.endMin);
              overlapSamples.add(`${sa.day} ${formatMinutesRange(start, end)}`);
            }
          }
        }
      }
    }
  }

  if (overlapSamples.size > 0) {
    const orderedDays = Array.from(overlapDays).sort((a, b) => DAY_INDEX[a] - DAY_INDEX[b]);
    return `All section combinations overlap on ${orderedDays.join(', ')} (e.g. ${Array.from(overlapSamples).join('; ')})`;
  }
  return 'All section combinations overlap';
}

function buildConflictDiagnosis(
  courseEntries: Array<{ courseCode: string; groups: CandidateGroup[] }>,
  conflictMatrix: Uint8Array,
  totalGroups: number,
  prefs: AdvisingPreferences,
  hasFacultyData: boolean,
  startTime: number
): ConflictDiagnosis {
  const sortedCourses = [...courseEntries].sort((a, b) =>
    a.courseCode.localeCompare(b.courseCode)
  );
  const conflictingPairs: ConflictDiagnosis['conflictingPairs'] = [];

  for (let i = 0; i < sortedCourses.length; i += 1) {
    for (let j = i + 1; j < sortedCourses.length; j += 1) {
      const ca = sortedCourses[i];
      const cb = sortedCourses[j];
      if (ca.groups.length === 0 || cb.groups.length === 0) continue;

      let hasCompatiblePair = false;
      for (const ga of ca.groups) {
        for (const gb of cb.groups) {
          if (conflictMatrix[ga.gid * totalGroups + gb.gid] === 0) {
            hasCompatiblePair = true;
            break;
          }
        }
        if (hasCompatiblePair) break;
      }

      if (!hasCompatiblePair) {
        conflictingPairs.push({
          courseA: ca.courseCode,
          courseB: cb.courseCode,
          reason: describeCoursePairConflict(ca.groups, cb.groups),
        });
      }
    }
  }

  // Search for largest conflict-free subset of courses
  const nonEmptyCourses = courseEntries.filter((c) => c.groups.length > 0);
  let maxSize = 0;
  let bestPartial: ScoredRoutine | undefined;
  let bestPartialCodes = new Set<string>();
  const chosen: CandidateGroup[] = [];
  let nodes = 0;
  let timedOut = false;

  const searchSubset = (courseIdx: number): void => {
    if (timedOut) return;
    nodes += 1;
    if (nodes % 512 === 0 && performance.now() - startTime >= TIME_BUDGET_MS + 20) {
      timedOut = true;
      return;
    }

    const remaining = nonEmptyCourses.length - courseIdx;
    if (chosen.length + remaining < maxSize) return;

    if (courseIdx === nonEmptyCourses.length) {
      if (chosen.length === 0) return;
      if (chosen.length >= maxSize) {
        const sections = chosen.map((g) => g.rep);
        const breakdown = scoreRoutineSections(sections, prefs, hasFacultyData);
        const candidate = materializeRoutine(chosen, breakdown);
        if (
          chosen.length > maxSize ||
          !bestPartial ||
          compareScoredRoutines(candidate, bestPartial) < 0
        ) {
          maxSize = chosen.length;
          bestPartial = candidate;
          bestPartialCodes = new Set(chosen.map((g) => g.courseCode));
        }
      }
      return;
    }

    const course = nonEmptyCourses[courseIdx];

    // Branch 1: try including this course
    for (let gi = 0; gi < course.groups.length; gi += 1) {
      const cand = course.groups[gi];
      let conflict = false;
      for (let k = 0; k < chosen.length; k += 1) {
        if (conflictMatrix[cand.gid * totalGroups + chosen[k].gid] === 1) {
          conflict = true;
          break;
        }
      }
      if (!conflict) {
        chosen.push(cand);
        searchSubset(courseIdx + 1);
        chosen.pop();
        if (timedOut) return;
      }
    }

    // Branch 2: skip this course (only if we could still match maxSize)
    if (chosen.length + (remaining - 1) >= maxSize) {
      searchSubset(courseIdx + 1);
    }
  };

  if (nonEmptyCourses.length > 0) {
    searchSubset(0);
  }

  const allCodes = sortedCourses.map((c) => c.courseCode);
  const missingCourseCodes = allCodes.filter((code) => !bestPartialCodes.has(code));

  return {
    conflictingPairs,
    partialRoutine: bestPartial,
    missingCourseCodes,
  };
}

function formatDeltaSummary(
  candidate: ScoredRoutine,
  baseline: ScoredRoutine,
  facultyActive: boolean
): string {
  const parts: string[] = [];

  const dayDiff = candidate.breakdown.dayCount - baseline.breakdown.dayCount;
  if (dayDiff !== 0) {
    parts.push(`${dayDiff > 0 ? '+' : ''}${dayDiff} ${Math.abs(dayDiff) === 1 ? 'day' : 'days'}`);
  }

  if (facultyActive) {
    const facDiff = Math.round(
      candidate.breakdown.facultyScore - baseline.breakdown.facultyScore
    );
    if (facDiff !== 0) {
      parts.push(`${facDiff > 0 ? '+' : ''}${facDiff} faculty`);
    }
  }

  const candTiming = (candidate.breakdown.timeScore + candidate.breakdown.breaksScore) / 2;
  const baseTiming = (baseline.breakdown.timeScore + baseline.breakdown.breaksScore) / 2;
  const timingDiff = Math.round(candTiming - baseTiming);
  if (timingDiff !== 0) {
    parts.push(`${timingDiff > 0 ? '+' : ''}${timingDiff} timing`);
  }

  if (parts.length === 0) {
    const totalDiff = Math.round((candidate.breakdown.total - baseline.breakdown.total) * 10) / 10;
    if (totalDiff !== 0) {
      parts.push(`${totalDiff > 0 ? '+' : ''}${totalDiff} overall`);
    } else {
      parts.push('Alternate section mix');
    }
  }

  return parts.join(' · ');
}

/**
 * Rebuilds bestOverall and deduplicated trade-off alternatives from cached routines
 * whenever priorities or preferences change.
 */
export function rebuildTradeoffAlternatives(
  allRoutines: ScoredRoutine[],
  prefs: AdvisingPreferences,
  hasFacultyData: boolean
): { bestOverall: ScoredRoutine | null; alternatives: TradeoffAlternative[] } {
  const ranked = rerankRoutines(allRoutines, prefs, hasFacultyData);
  const bestOverall = ranked[0] ?? null;
  if (!bestOverall) {
    return { bestOverall: null, alternatives: [] };
  }

  const facultyActive = isFacultyPreferenceActive(prefs, hasFacultyData);
  const alternatives: TradeoffAlternative[] = [];
  const usedRoutineIds = new Set<string>([bestOverall.id]);

  const tryAddAlternative = (
    kind: TradeoffAlternative['kind'],
    title: string,
    reason: string,
    routine: ScoredRoutine,
    baseline: ScoredRoutine = bestOverall
  ): void => {
    if (usedRoutineIds.has(routine.id)) return;
    usedRoutineIds.add(routine.id);
    alternatives.push({
      kind,
      title,
      reason,
      deltaSummary: formatDeltaSummary(routine, baseline, facultyActive),
      routine,
    });
  };

  // 1. strict-days: if targetDays is set and bestOverall exceeds targetDays
  if (prefs.targetDays !== null && bestOverall.breakdown.dayCount > prefs.targetDays) {
    const strictBest = ranked.find((r) => r.breakdown.dayCount <= prefs.targetDays!);
    if (strictBest) {
      const reason =
        strictBest.breakdown.dayCount === prefs.targetDays
          ? `Meets your ${prefs.targetDays}-day target.`
          : `Fits within your ${prefs.targetDays}-day limit (${strictBest.breakdown.dayCount} days).`;
      tryAddAlternative(
        'strict-days',
        `Strict ${prefs.targetDays}-day schedule`,
        reason,
        strictBest
      );
    }
  }

  // 2. plus-one-day: compare best <= targetDays vs best === targetDays + 1
  if (prefs.targetDays !== null) {
    const targetBest = ranked.find((r) => r.breakdown.dayCount <= prefs.targetDays!);
    const plusOneBest = ranked.find((r) => r.breakdown.dayCount === prefs.targetDays! + 1);

    if (targetBest && plusOneBest && plusOneBest.id !== bestOverall.id) {
      const facultyGain = plusOneBest.breakdown.facultyScore - targetBest.breakdown.facultyScore;
      const timeGain = plusOneBest.breakdown.timeScore - targetBest.breakdown.timeScore;
      const breaksGain = plusOneBest.breakdown.breaksScore - targetBest.breakdown.breaksScore;
      const totalGain = plusOneBest.breakdown.total - targetBest.breakdown.total;

      if (facultyGain >= 3 || timeGain >= 3 || breaksGain >= 8 || totalGain >= 1) {
        const gainHighlights: string[] = [];
        if (facultyActive && facultyGain >= 3) {
          gainHighlights.push('stronger faculty match');
        }
        if (timeGain >= 3 || breaksGain >= 8) {
          gainHighlights.push('better time/break fit');
        }
        if (gainHighlights.length === 0) {
          gainHighlights.push('higher overall fit');
        }

        tryAddAlternative(
          'plus-one-day',
          `+1 day option (${plusOneBest.breakdown.dayCount} days/wk)`,
          `Adding 1 campus day unlocks ${gainHighlights.join(' and ')}.`,
          plusOneBest,
          targetBest
        );
      }
    }
  }

  // 3. best-faculty: highest facultyScore routine when faculty preferences exist
  if (facultyActive) {
    let bestFaculty: ScoredRoutine | null = null;
    for (const r of ranked) {
      if (
        !bestFaculty ||
        r.breakdown.facultyScore > bestFaculty.breakdown.facultyScore ||
        (r.breakdown.facultyScore === bestFaculty.breakdown.facultyScore &&
          r.breakdown.matchedPreferredFacultyCount >
            bestFaculty.breakdown.matchedPreferredFacultyCount)
      ) {
        bestFaculty = r;
      }
    }

    if (
      bestFaculty &&
      bestFaculty.id !== bestOverall.id &&
      (bestFaculty.breakdown.facultyScore > bestOverall.breakdown.facultyScore ||
        bestFaculty.breakdown.matchedPreferredFacultyCount >
          bestOverall.breakdown.matchedPreferredFacultyCount)
    ) {
      tryAddAlternative(
        'best-faculty',
        'Top faculty match',
        `Maximizes preferred faculty coverage (${bestFaculty.breakdown.matchedPreferredFacultyCount}/${bestFaculty.breakdown.totalFacultySlots} preferred).`,
        bestFaculty
      );
    }
  }

  // 4. best-timing: highest (timeScore + breaksScore) / 2 routine
  let bestTiming: ScoredRoutine | null = null;
  let bestTimingVal = -1;
  for (const r of ranked) {
    const val = (r.breakdown.timeScore + r.breakdown.breaksScore) / 2;
    if (val > bestTimingVal) {
      bestTimingVal = val;
      bestTiming = r;
    }
  }
  const overallTimingVal =
    (bestOverall.breakdown.timeScore + bestOverall.breakdown.breaksScore) / 2;

  if (bestTiming && bestTiming.id !== bestOverall.id && bestTimingVal > overallTimingVal) {
    tryAddAlternative(
      'best-timing',
      'Best time & break fit',
      'Best aligns with your preferred time windows and break compactness.',
      bestTiming
    );
  }

  // 5. fewest-days: strictly fewer days than bestOverall
  const fewerDaysCandidates = ranked.filter(
    (r) => r.breakdown.dayCount < bestOverall.breakdown.dayCount
  );
  if (fewerDaysCandidates.length > 0) {
    let minDays = Infinity;
    let fewestDaysBest: ScoredRoutine | null = null;
    for (const r of fewerDaysCandidates) {
      if (
        r.breakdown.dayCount < minDays ||
        (r.breakdown.dayCount === minDays &&
          fewestDaysBest &&
          compareScoredRoutines(r, fewestDaysBest) < 0)
      ) {
        minDays = r.breakdown.dayCount;
        fewestDaysBest = r;
      }
    }
    if (fewestDaysBest) {
      tryAddAlternative(
        'fewest-days',
        `Fewest days (${fewestDaysBest.breakdown.dayCount} days/wk)`,
        `Compresses classes into ${fewestDaysBest.breakdown.dayCount} campus ${
          fewestDaysBest.breakdown.dayCount === 1 ? 'day' : 'days'
        }.`,
        fewestDaysBest
      );
    }
  }

  // 6. lighter-days: fewer classes on the busiest day
  if (prefs.maxClassesPerDay !== null && bestOverall.breakdown.maxClassesInADay > prefs.maxClassesPerDay) {
    const capCandidate =
      ranked.find((r) => r.breakdown.maxClassesInADay <= prefs.maxClassesPerDay!) ??
      ranked.find((r) => r.breakdown.maxClassesInADay < bestOverall.breakdown.maxClassesInADay);
    if (capCandidate) {
      tryAddAlternative(
        'lighter-days',
        `Max ${capCandidate.breakdown.maxClassesInADay} classes/day`,
        `Keeps every day at or below ${capCandidate.breakdown.maxClassesInADay} classes.`,
        capCandidate
      );
    }
  } else if (bestOverall.breakdown.maxClassesInADay >= 3) {
    const lighterCandidate = ranked.find(
      (r) => r.breakdown.maxClassesInADay < bestOverall.breakdown.maxClassesInADay
    );
    if (lighterCandidate) {
      tryAddAlternative(
        'lighter-days',
        `Lighter days (max ${lighterCandidate.breakdown.maxClassesInADay}/day)`,
        `Spreads classes so no day has more than ${lighterCandidate.breakdown.maxClassesInADay}.`,
        lighterCandidate
      );
    }
  }

  return { bestOverall, alternatives };
}

/**
 * Solves conflict-free schedules covering all selected courses, evaluates trade-offs,
 * and diagnoses conflicts when no complete routine exists.
 */
export function solveSchedules(
  sectionsByCourse: Record<string, Section[]>,
  prefs: AdvisingPreferences,
  hasFacultyData: boolean,
  pinnedSectionByCourse?: Record<string, string>,
  excludedSectionIds?: Iterable<string>
): SolverResult {
  const startTime = performance.now();
  const courseCodes = Object.keys(sectionsByCourse).sort();

  if (courseCodes.length === 0) {
    return {
      bestOverall: null,
      alternatives: [],
      allRoutines: [],
      totalValidCombinations: 0,
      truncated: false,
      dayCountDistribution: {},
    };
  }

  const excludedSet = excludedSectionIds ? new Set(excludedSectionIds) : undefined;

  // Build deduplicated candidate groups per course
  const rawCourseEntries = courseCodes.map((courseCode) => ({
    courseCode,
    groups: buildCandidateGroupsForCourse(
      courseCode,
      sectionsByCourse[courseCode] ?? [],
      prefs,
      hasFacultyData,
      pinnedSectionByCourse?.[courseCode],
      excludedSet
    ),
  }));

  // Most-Constrained-First ordering
  const courseEntries = [...rawCourseEntries].sort(
    (a, b) => a.groups.length - b.groups.length || a.courseCode.localeCompare(b.courseCode)
  );

  // Assign flat group IDs & build conflict matrix
  const allGroups: CandidateGroup[] = [];
  for (const entry of courseEntries) {
    for (const g of entry.groups) {
      g.gid = allGroups.length;
      allGroups.push(g);
    }
  }

  const totalGroups = allGroups.length;
  const conflictMatrix = new Uint8Array(totalGroups * totalGroups);
  for (let i = 0; i < totalGroups; i += 1) {
    for (let j = i + 1; j < totalGroups; j += 1) {
      if (sectionsConflict(allGroups[i].rep, allGroups[j].rep)) {
        conflictMatrix[i * totalGroups + j] = 1;
        conflictMatrix[j * totalGroups + i] = 1;
      }
    }
  }

  const hasEmptyCourse = courseEntries.some((c) => c.groups.length === 0);
  const dayCountDistribution: Record<number, number> = {};

  if (hasEmptyCourse) {
    const conflictDiagnosis = buildConflictDiagnosis(
      courseEntries,
      conflictMatrix,
      totalGroups,
      prefs,
      hasFacultyData,
      startTime
    );
    return {
      bestOverall: null,
      alternatives: [],
      allRoutines: [],
      totalValidCombinations: 0,
      truncated: false,
      dayCountDistribution,
      conflictDiagnosis,
    };
  }

  const overallMetric = (b: ScoreBreakdown): number =>
    b.total * 1_000_000 +
    b.matchedPreferredFacultyCount * 10_000 +
    (7 - b.dayCount) * 1_000 +
    b.breaksScore;

  const overallBucket = createBoundedBucket(MAX_OVERALL_RETAINED, overallMetric);
  const byDayCountBuckets = new Map<number, BoundedBucket>();
  const facultyBucket = createBoundedBucket(
    MAX_SPECIALTY_RETAINED,
    (b) => b.facultyScore * 1_000_000 + b.matchedPreferredFacultyCount * 10_000 + b.total
  );
  const timingBucket = createBoundedBucket(
    MAX_SPECIALTY_RETAINED,
    (b) => ((b.timeScore + b.breaksScore) / 2) * 1_000_000 + b.total
  );
  const lightDayBucket = createBoundedBucket(
    MAX_SPECIALTY_RETAINED,
    (b) => (20 - b.maxClassesInADay) * 1_000_000 + b.total
  );

  const numCourses = courseEntries.length;
  const chosenGroups: CandidateGroup[] = new Array(numCourses);
  const chosenSectionsScratch: Section[] = new Array(numCourses);
  const scorer = createRoutineScorer(prefs, hasFacultyData);
  let totalValidCombinations = 0;
  let truncated = false;
  let nodesVisited = 0;

  const getDayBucket = (dayCount: number): BoundedBucket => {
    let bucket = byDayCountBuckets.get(dayCount);
    if (!bucket) {
      bucket = createBoundedBucket(MAX_PER_DAY_COUNT_RETAINED, overallMetric);
      byDayCountBuckets.set(dayCount, bucket);
    }
    return bucket;
  };

  const backtrack = (depth: number, currentDayMask: number): void => {
    if (truncated) return;

    nodesVisited += 1;
    if (nodesVisited % 512 === 0 && performance.now() - startTime >= TIME_BUDGET_MS) {
      truncated = true;
      return;
    }

    if (depth === numCourses) {
      totalValidCombinations += 1;
      const dayCount = popcount7(currentDayMask);
      dayCountDistribution[dayCount] = (dayCountDistribution[dayCount] ?? 0) + 1;

      for (let i = 0; i < numCourses; i += 1) {
        chosenSectionsScratch[i] = chosenGroups[i].rep;
      }
      const breakdown = scorer.score(chosenSectionsScratch, false);
      const dayBucket = getDayBucket(dayCount);

      if (
        overallBucket.canAcceptBreakdown(breakdown) ||
        dayBucket.canAcceptBreakdown(breakdown) ||
        facultyBucket.canAcceptBreakdown(breakdown) ||
        timingBucket.canAcceptBreakdown(breakdown) ||
        lightDayBucket.canAcceptBreakdown(breakdown)
      ) {
        const fullBreakdown = scorer.score(chosenSectionsScratch, true);
        const routine = materializeRoutine(chosenGroups, fullBreakdown);
        overallBucket.insert(routine);
        dayBucket.insert(routine);
        facultyBucket.insert(routine);
        timingBucket.insert(routine);
        lightDayBucket.insert(routine);
      }

      if (totalValidCombinations >= MAX_VALID_COMBINATIONS) {
        truncated = true;
      }
      return;
    }

    const groups = courseEntries[depth].groups;
    for (let gi = 0; gi < groups.length; gi += 1) {
      const cand = groups[gi];
      const rowOffset = cand.gid * totalGroups;
      let conflict = false;
      for (let k = 0; k < depth; k += 1) {
        if (conflictMatrix[rowOffset + chosenGroups[k].gid] === 1) {
          conflict = true;
          break;
        }
      }
      if (conflict) continue;

      chosenGroups[depth] = cand;
      backtrack(depth + 1, currentDayMask | cand.dayMask);
      if (truncated) return;
    }
  };

  backtrack(0, 0);

  if (totalValidCombinations === 0) {
    const conflictDiagnosis = buildConflictDiagnosis(
      courseEntries,
      conflictMatrix,
      totalGroups,
      prefs,
      hasFacultyData,
      startTime
    );
    return {
      bestOverall: null,
      alternatives: [],
      allRoutines: [],
      totalValidCombinations: 0,
      truncated,
      dayCountDistribution,
      conflictDiagnosis,
    };
  }

  // Merge all retained routines and deduplicate by ID
  const uniqueById = new Map<string, ScoredRoutine>();
  const addFromBucket = (bucket: BoundedBucket): void => {
    for (const r of bucket.items) {
      if (!uniqueById.has(r.id)) {
        uniqueById.set(r.id, r);
      }
    }
  };

  addFromBucket(overallBucket);
  for (const dayBucket of byDayCountBuckets.values()) {
    addFromBucket(dayBucket);
  }
  addFromBucket(facultyBucket);
  addFromBucket(timingBucket);
  addFromBucket(lightDayBucket);

  const allRoutines = Array.from(uniqueById.values()).sort(compareScoredRoutines);
  const { bestOverall, alternatives } = rebuildTradeoffAlternatives(
    allRoutines,
    prefs,
    hasFacultyData
  );

  return {
    bestOverall,
    alternatives,
    allRoutines,
    totalValidCombinations,
    truncated,
    dayCountDistribution,
  };
}
