import type {
  AdvisingPreferences,
  BreakPreference,
  DayCode,
  PriorityMode,
  ScheduleWeights,
  ScoreBreakdown,
  ScoredRoutine,
  Section,
  TimeSlotRange,
  TimeWindowId,
} from '../types/advising';

export const PRIORITY_PRESETS: Record<Exclude<PriorityMode, 'custom'>, ScheduleWeights> = {
  balanced: { days: 30, faculty: 30, timeOfDay: 25, breaks: 15 },
  faculty: { days: 15, faculty: 55, timeOfDay: 20, breaks: 10 },
  schedule: { days: 25, faculty: 10, timeOfDay: 40, breaks: 25 },
  'fewest-days': { days: 55, faculty: 15, timeOfDay: 15, breaks: 15 },
};

export const DAY_ORDER: readonly DayCode[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const DAY_INDEX: Record<DayCode, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const TIME_WINDOWS: Record<TimeWindowId, { start: number; end: number; label: string }> = {
  morning: { start: 480, end: 690, label: 'Morning' },
  noon: { start: 690, end: 870, label: 'Noon' },
  afternoon: { start: 870, end: 1050, label: 'Afternoon' },
  evening: { start: 1050, end: 1290, label: 'Evening' },
};

const TIME_WINDOW_ORDER: readonly TimeWindowId[] = ['morning', 'noon', 'afternoon', 'evening'];

function formatMin12NoSuffix(min: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(min)));
  const h24 = Math.floor(clamped / 60);
  const m = clamped % 60;
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')}`;
}

/** Formats a compact 12-hour class block label (e.g. "10:10–11:40 AM", "11:50–1:20 PM"). */
export function formatClassBlockLabel(startMin: number, endMin: number): string {
  const suffix = endMin >= 720 && endMin < 24 * 60 ? 'PM' : 'AM';
  return `${formatMin12NoSuffix(startMin)}–${formatMin12NoSuffix(endMin)} ${suffix}`;
}

/**
 * Extracts canonical, non-redundant class time blocks from the active courses' sections.
 * Dominant standard blocks are preserved cleanly while rare overlapping lab offsets are absorbed.
 */
export function detectClassTimeBlocks(
  sectionsByCourse: Record<string, Section[]>
): TimeSlotRange[] {
  const counts = new Map<string, { startMin: number; endMin: number; count: number; lectureCount: number }>();

  for (const list of Object.values(sectionsByCourse)) {
    for (const sec of list) {
      for (const slot of sec.meetings) {
        if (!Number.isFinite(slot.startMin) || !Number.isFinite(slot.endMin) || slot.endMin <= slot.startMin) {
          continue;
        }
        const key = `${slot.startMin}-${slot.endMin}`;
        const existing = counts.get(key);
        const isLecture = !slot.kind || slot.kind === 'lecture';
        if (existing) {
          existing.count += 1;
          if (isLecture) existing.lectureCount += 1;
        } else {
          counts.set(key, {
            startMin: slot.startMin,
            endMin: slot.endMin,
            count: 1,
            lectureCount: isLecture ? 1 : 0,
          });
        }
      }
    }
  }

  if (counts.size === 0) return [];

  const anyLectures = Array.from(counts.values()).some((c) => c.lectureCount > 0);
  const sorted = Array.from(counts.values()).sort((a, b) => {
    if (anyLectures && (a.lectureCount > 0) !== (b.lectureCount > 0)) {
      return b.lectureCount - a.lectureCount;
    }
    if (b.count !== a.count) return b.count - a.count;
    const durDiff = a.endMin - a.startMin - (b.endMin - b.startMin);
    if (durDiff !== 0) return durDiff;
    return a.startMin - b.startMin;
  });

  const accepted: Array<{ startMin: number; endMin: number }> = [];
  for (const cand of sorted) {
    const duration = cand.endMin - cand.startMin;
    let covered = 0;
    for (const acc of accepted) {
      const ov = Math.min(cand.endMin, acc.endMin) - Math.max(cand.startMin, acc.startMin);
      if (ov > 0) covered += ov;
    }
    if (covered / duration < 0.45) {
      accepted.push({ startMin: cand.startMin, endMin: cand.endMin });
    }
  }

  accepted.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  if (accepted.length > 8) {
    const periods: Array<{ key: string; name: string; start: number; end: number }> = [
      { key: 'morning', name: 'Morning', start: Infinity, end: -Infinity },
      { key: 'noon', name: 'Noon', start: Infinity, end: -Infinity },
      { key: 'afternoon', name: 'Afternoon', start: Infinity, end: -Infinity },
      { key: 'evening', name: 'Evening', start: Infinity, end: -Infinity },
    ];
    for (const b of accepted) {
      const idx = b.startMin < 710 ? 0 : b.startMin < 900 ? 1 : b.startMin < 1080 ? 2 : 3;
      periods[idx].start = Math.min(periods[idx].start, b.startMin);
      periods[idx].end = Math.max(periods[idx].end, b.endMin);
    }
    return periods
      .filter((p) => Number.isFinite(p.start))
      .map((p) => ({
        id: `${p.start}-${p.end}`,
        startMin: p.start,
        endMin: p.end,
        label: `${p.name} ${formatClassBlockLabel(p.start, p.end)}`,
      }));
  }

  return accepted.map((b) => ({
    id: `${b.startMin}-${b.endMin}`,
    startMin: b.startMin,
    endMin: b.endMin,
    label: formatClassBlockLabel(b.startMin, b.endMin),
  }));
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase();
}

function normalizeNameSet(list?: string[]): Set<string> {
  const set = new Set<string>();
  if (!list) return set;
  for (const item of list) {
    const norm = normalizeName(item);
    if (norm.length > 0) set.add(norm);
  }
  return set;
}

function hasAnyMapEntry(map: Record<string, string[]>): boolean {
  for (const key of Object.keys(map)) {
    const list = map[key];
    if (Array.isArray(list) && list.some((v) => v.trim().length > 0)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if the user has configured any faculty preference or avoidance
 * AND the dataset contains faculty data.
 */
export function isFacultyPreferenceActive(
  prefs: AdvisingPreferences,
  hasFacultyData: boolean
): boolean {
  if (!hasFacultyData) return false;
  if (prefs.globalPreferredFaculties.some((f) => f.trim().length > 0)) return true;
  if (hasAnyMapEntry(prefs.preferredFacultiesByCourse)) return true;
  if (hasAnyMapEntry(prefs.avoidedFacultiesByCourse)) return true;
  return false;
}

/**
 * Resolves effective normalized weights summing to 100.
 * When faculty preferences are inactive or faculty data is missing,
 * faculty weight becomes 0 and is redistributed proportionally across days, timeOfDay, and breaks.
 */
export function resolveEffectiveWeights(
  prefs: AdvisingPreferences,
  hasFacultyData: boolean
): ScheduleWeights {
  const rawBase: ScheduleWeights =
    prefs.priorityMode === 'custom' && prefs.customWeights
      ? prefs.customWeights
      : PRIORITY_PRESETS[prefs.priorityMode === 'custom' ? 'balanced' : prefs.priorityMode];

  const days = Math.max(0, Number.isFinite(rawBase.days) ? rawBase.days : 0);
  const faculty = Math.max(0, Number.isFinite(rawBase.faculty) ? rawBase.faculty : 0);
  const timeOfDay = Math.max(0, Number.isFinite(rawBase.timeOfDay) ? rawBase.timeOfDay : 0);
  const breaks = Math.max(0, Number.isFinite(rawBase.breaks) ? rawBase.breaks : 0);

  const facultyActive = isFacultyPreferenceActive(prefs, hasFacultyData);

  if (!facultyActive) {
    const nonFacultySum = days + timeOfDay + breaks;
    if (nonFacultySum <= 0) {
      const fallback = PRIORITY_PRESETS.balanced;
      const fbSum = fallback.days + fallback.timeOfDay + fallback.breaks;
      return {
        days: (fallback.days / fbSum) * 100,
        faculty: 0,
        timeOfDay: (fallback.timeOfDay / fbSum) * 100,
        breaks: (fallback.breaks / fbSum) * 100,
      };
    }
    return {
      days: (days / nonFacultySum) * 100,
      faculty: 0,
      timeOfDay: (timeOfDay / nonFacultySum) * 100,
      breaks: (breaks / nonFacultySum) * 100,
    };
  }

  const totalSum = days + faculty + timeOfDay + breaks;
  if (totalSum <= 0) {
    return { ...PRIORITY_PRESETS.balanced };
  }
  return {
    days: (days / totalSum) * 100,
    faculty: (faculty / totalSum) * 100,
    timeOfDay: (timeOfDay / totalSum) * 100,
    breaks: (breaks / totalSum) * 100,
  };
}

export type SectionFacultyPreferenceStatus = 'preferred' | 'global-preferred' | 'avoided' | 'neutral';

export function classifySectionFaculty(
  section: Section,
  prefs: AdvisingPreferences,
  hasFacultyData: boolean
): SectionFacultyPreferenceStatus {
  if (!hasFacultyData || !section.faculty || section.faculty.trim().length === 0) {
    return 'neutral';
  }
  const facultyTokens = section.faculty
    .split(/\s*\/\s*/)
    .map(normalizeName)
    .filter(Boolean);
  if (facultyTokens.length === 0) return 'neutral';

  const courseAvoids = normalizeNameSet(prefs.avoidedFacultiesByCourse[section.courseCode]);
  if (facultyTokens.some((fac) => courseAvoids.has(fac))) return 'avoided';

  const coursePrefs = normalizeNameSet(prefs.preferredFacultiesByCourse[section.courseCode]);
  if (facultyTokens.some((fac) => coursePrefs.has(fac))) return 'preferred';

  const globalPrefs = normalizeNameSet(prefs.globalPreferredFaculties);
  if (facultyTokens.some((fac) => globalPrefs.has(fac))) return 'global-preferred';

  return 'neutral';
}

function distanceToInterval(point: number, start: number, end: number): number {
  if (point < start) return start - point;
  if (point > end) return point - end;
  return 0;
}

function scoreSingleGap(
  gapMinutes: number,
  pref: BreakPreference,
  maxBreakMin = Infinity
): number {
  switch (pref) {
    case 'any':
      return 100;
    case 'compact':
      if (gapMinutes <= 20) return 100;
      if (gapMinutes <= 45) return 60;
      return Math.max(0, Math.round(60 - (gapMinutes - 45) * 0.7));
    case 'no-back-to-back':
      if (gapMinutes <= 20) return 0;
      if (gapMinutes < 30) return 60;
      return 100;
    case 'short':
      if (gapMinutes <= 20) return 0;
      if (gapMinutes >= 45 && gapMinutes <= 125) return 100;
      if (gapMinutes < 45) return 70;
      if (gapMinutes <= 180) return 55;
      return Math.max(0, Math.round(55 - (gapMinutes - 180) * 0.5));
    case 'long':
      if (gapMinutes <= 20) return 0;
      if (gapMinutes < 90) return Math.max(15, Math.round(15 + (gapMinutes - 20) * 0.7));
      if (gapMinutes <= maxBreakMin) return 100;
      return Math.max(0, Math.round(100 - (gapMinutes - maxBreakMin) * 0.8));
  }
}

function buildSummaryTags(
  dayCount: number,
  matchedPreferredFacultyCount: number,
  totalFacultySlots: number,
  facultyActive: boolean,
  coveredWindowMask: number,
  avgGapMinutes: number
): string[] {
  const tags: string[] = [];
  tags.push(`${dayCount} ${dayCount === 1 ? 'day' : 'days'}/wk`);

  if (facultyActive && totalFacultySlots > 0) {
    tags.push(`${matchedPreferredFacultyCount}/${totalFacultySlots} pref. faculty`);
  }

  if (coveredWindowMask !== 0) {
    const labels: string[] = [];
    for (let i = 0; i < TIME_WINDOW_ORDER.length; i += 1) {
      if ((coveredWindowMask & (1 << i)) !== 0) {
        labels.push(TIME_WINDOWS[TIME_WINDOW_ORDER[i]].label);
      }
    }
    if (labels.length <= 2) {
      tags.push(labels.join(' & '));
    } else {
      tags.push(`${labels.slice(0, 2).join(', ')} +${labels.length - 2}`);
    }
  }

  if (avgGapMinutes > 0) {
    tags.push(`Avg ${avgGapMinutes}m gap`);
  } else {
    tags.push('No gaps');
  }

  return tags;
}

export interface RoutineScorer {
  score: (sections: Section[], includeTags?: boolean) => ScoreBreakdown;
}

/**
 * Precomputes normalized preference structures so scoring tens of thousands of
 * candidate routines in a single solve call avoids repeated Set/Map allocations.
 */
export function createRoutineScorer(
  prefs: AdvisingPreferences,
  hasFacultyData: boolean
): RoutineScorer {
  const weights = resolveEffectiveWeights(prefs, hasFacultyData);
  const facultyActive = isFacultyPreferenceActive(prefs, hasFacultyData);

  let avoidDayMask = 0;
  for (const day of prefs.avoidDays) {
    avoidDayMask |= 1 << DAY_INDEX[day];
  }

  const hasTargetDays = prefs.targetDays !== null && Number.isFinite(prefs.targetDays);
  const targetDaysVal = hasTargetDays ? Math.max(0, prefs.targetDays!) : 0;

  const hasMaxClassesPerDay =
    prefs.maxClassesPerDay !== null && Number.isFinite(prefs.maxClassesPerDay);
  const maxClassesCap = hasMaxClassesPerDay ? Math.max(1, Math.floor(prefs.maxClassesPerDay!)) : 0;

  const globalPrefs = normalizeNameSet(prefs.globalPreferredFaculties);
  const coursePrefsMap = new Map<string, Set<string>>();
  for (const [code, list] of Object.entries(prefs.preferredFacultiesByCourse)) {
    const set = normalizeNameSet(list);
    if (set.size > 0) coursePrefsMap.set(code, set);
  }
  const courseAvoidsMap = new Map<string, Set<string>>();
  for (const [code, list] of Object.entries(prefs.avoidedFacultiesByCourse)) {
    const set = normalizeNameSet(list);
    if (set.size > 0) courseAvoidsMap.set(code, set);
  }

  const selectedRanges = prefs.preferredTimeRanges ?? [];
  const avoidedRanges = prefs.avoidedTimeRanges ?? [];
  const hasRangePrefs = selectedRanges.length > 0 || avoidedRanges.length > 0;
  const selectedWindows = Array.from(new Set(prefs.preferredTimeWindows));
  const avoidedWindows = Array.from(new Set(prefs.avoidedTimeWindows ?? []));
  const checkAllTimeWindows =
    !hasRangePrefs &&
    avoidedWindows.length === 0 &&
    (selectedWindows.length === 0 || selectedWindows.length >= TIME_WINDOW_ORDER.length);
  const breakPref = prefs.breakPreference;
  const maxBreakMin =
    breakPref === 'long' && prefs.maxBreakHours && Number.isFinite(prefs.maxBreakHours)
      ? Math.max(60, prefs.maxBreakHours * 60)
      : Infinity;

  // Reusable scratch buffers per day for gap computation (7 days)
  const dayStarts: number[][] = [[], [], [], [], [], [], []];
  const dayEnds: number[][] = [[], [], [], [], [], [], []];

  const score = (sections: Section[], includeTags = true): ScoreBreakdown => {
    let activeDayMask = 0;
    let avoidMeetings = 0;
    let totalSlots = 0;
    let totalSlotTimeScore = 0;
    let avoidedTimeHits = 0;
    let coveredWindowMask = 0;

    for (let d = 0; d < 7; d += 1) {
      dayStarts[d].length = 0;
      dayEnds[d].length = 0;
    }

    for (let i = 0; i < sections.length; i += 1) {
      const meetings = sections[i].meetings;
      for (let j = 0; j < meetings.length; j += 1) {
        const slot = meetings[j];
        const dIdx = DAY_INDEX[slot.day];
        const dBit = 1 << dIdx;
        activeDayMask |= dBit;
        if ((avoidDayMask & dBit) !== 0) {
          avoidMeetings += 1;
        }

        dayStarts[dIdx].push(slot.startMin);
        dayEnds[dIdx].push(slot.endMin);
        totalSlots += 1;

        const midpoint = (slot.startMin + slot.endMin) / 2;
        if (includeTags) {
          for (let w = 0; w < TIME_WINDOW_ORDER.length; w += 1) {
            const win = TIME_WINDOWS[TIME_WINDOW_ORDER[w]];
            if (midpoint >= win.start && midpoint < win.end) {
              coveredWindowMask |= 1 << w;
            }
          }
        }

        if (hasRangePrefs) {
          const slotDuration = Math.max(1, slot.endMin - slot.startMin);
          let hitBlocked = false;
          let partialBlocked = false;

          for (let aIdx = 0; aIdx < avoidedRanges.length; aIdx += 1) {
            const avoided = avoidedRanges[aIdx];
            const rangeDuration = Math.max(1, avoided.endMin - avoided.startMin);
            const overlap = Math.max(
              0,
              Math.min(slot.endMin, avoided.endMin) - Math.max(slot.startMin, avoided.startMin)
            );
            if (
              slot.startMin === avoided.startMin ||
              overlap >= 0.5 * slotDuration ||
              overlap >= 0.5 * rangeDuration
            ) {
              hitBlocked = true;
              break;
            }
            if (overlap > 0) {
              partialBlocked = true;
            }
          }

          if (hitBlocked) {
            avoidedTimeHits += 1;
            totalSlotTimeScore += 0;
          } else if (partialBlocked) {
            avoidedTimeHits += 0.5;
            totalSlotTimeScore += 20;
          } else if (selectedRanges.length > 0) {
            let bestSlotScore = 0;
            for (let rIdx = 0; rIdx < selectedRanges.length; rIdx += 1) {
              const range = selectedRanges[rIdx];
              const rangeDuration = Math.max(1, range.endMin - range.startMin);
              const overlap = Math.max(
                0,
                Math.min(slot.endMin, range.endMin) - Math.max(slot.startMin, range.startMin)
              );
              if (
                slot.startMin === range.startMin ||
                overlap >= 0.6 * slotDuration ||
                overlap >= 0.6 * rangeDuration
              ) {
                bestSlotScore = 100;
                break;
              }
              if (overlap > 0 && bestSlotScore < 70) {
                bestSlotScore = 70;
              } else {
                const gapDist = Math.min(
                  Math.abs(slot.startMin - range.endMin),
                  Math.abs(range.startMin - slot.endMin)
                );
                if (gapDist <= 20 && bestSlotScore < 35) {
                  bestSlotScore = 35;
                }
              }
            }
            totalSlotTimeScore += bestSlotScore;
          } else {
            // Only blocked times set, and this slot is clean
            totalSlotTimeScore += 100;
          }
        } else if (!checkAllTimeWindows) {
          let hitAvoidedWin = false;
          for (let aIdx = 0; aIdx < avoidedWindows.length; aIdx += 1) {
            const win = TIME_WINDOWS[avoidedWindows[aIdx]];
            if (
              (midpoint >= win.start && midpoint <= win.end) ||
              (slot.startMin >= win.start && slot.startMin < win.end)
            ) {
              hitAvoidedWin = true;
              break;
            }
          }

          if (hitAvoidedWin) {
            avoidedTimeHits += 1;
            totalSlotTimeScore += 0;
          } else if (
            selectedWindows.length === 0 ||
            selectedWindows.length >= TIME_WINDOW_ORDER.length
          ) {
            totalSlotTimeScore += 100;
          } else {
            let bestSlotScore = 0;
            for (let w = 0; w < selectedWindows.length; w += 1) {
              const win = TIME_WINDOWS[selectedWindows[w]];
              if (
                (midpoint >= win.start && midpoint <= win.end) ||
                (slot.startMin >= win.start && slot.startMin < win.end)
              ) {
                bestSlotScore = 100;
                break;
              }
              const dist = Math.min(
                distanceToInterval(midpoint, win.start, win.end),
                distanceToInterval(slot.startMin, win.start, win.end)
              );
              if (dist <= 30 && bestSlotScore < 45) {
                bestSlotScore = 45;
              }
            }
            totalSlotTimeScore += bestSlotScore;
          }
        }
      }
    }

    // Days & daily load
    let dayCount = 0;
    let maxClassesInADay = 0;
    let dailyCapExcess = 0;
    const activeDays: DayCode[] = [];
    for (let d = 0; d < 7; d += 1) {
      const classesOnDay = dayStarts[d].length;
      if (classesOnDay > maxClassesInADay) {
        maxClassesInADay = classesOnDay;
      }
      if (hasMaxClassesPerDay && classesOnDay > maxClassesCap) {
        dailyCapExcess += classesOnDay - maxClassesCap;
      }
      if ((activeDayMask & (1 << d)) !== 0) {
        dayCount += 1;
        if (includeTags) {
          activeDays.push(DAY_ORDER[d]);
        }
      }
    }

    let baseDaysScore: number;
    if (hasTargetDays) {
      if (dayCount === targetDaysVal) {
        baseDaysScore = 100;
      } else if (dayCount < targetDaysVal) {
        baseDaysScore = 92;
      } else {
        baseDaysScore = Math.max(0, 100 - (dayCount - targetDaysVal) * 32);
      }
    } else {
      baseDaysScore = dayCount <= 1 ? 100 : Math.max(0, 100 - (dayCount - 1) * 15);
    }
    const daysScore = clamp(baseDaysScore - avoidMeetings * 22 - dailyCapExcess * 35, 0, 100);

    // Faculty score
    let facultyScore = 100;
    let matchedPreferredFacultyCount = 0;
    let totalFacultySlots = 0;

    if (hasFacultyData && sections.length > 0) {
      let facSum = 0;
      for (let i = 0; i < sections.length; i += 1) {
        const sec = sections[i];
        const rawFac = sec.faculty;
        const facTokens = rawFac
          ? rawFac
              .split(/\s*\/\s*/)
              .map((t) => t.trim().toLowerCase())
              .filter(Boolean)
          : [];
        if (facTokens.length > 0) {
          totalFacultySlots += 1;
        }

        if (!facultyActive) {
          facSum += 100;
          continue;
        }

        const cAvoids = courseAvoidsMap.get(sec.courseCode);
        const cPrefs = coursePrefsMap.get(sec.courseCode);

        if (facTokens.length > 0 && facTokens.some((tok) => cAvoids?.has(tok))) {
          facSum += 0;
        } else if (facTokens.length > 0 && facTokens.some((tok) => cPrefs?.has(tok))) {
          facSum += 100;
          matchedPreferredFacultyCount += 1;
        } else if (facTokens.length > 0 && facTokens.some((tok) => globalPrefs.has(tok))) {
          facSum += !cPrefs || cPrefs.size === 0 ? 100 : 90;
          matchedPreferredFacultyCount += 1;
        } else {
          const hasApplicablePreferred = (cPrefs !== undefined && cPrefs.size > 0) || globalPrefs.size > 0;
          facSum += hasApplicablePreferred ? 45 : 100;
        }
      }
      facultyScore = clamp(Math.round((facSum / sections.length) * 10) / 10, 0, 100);
    }

    // Time score
    const timeScore =
      checkAllTimeWindows || totalSlots === 0
        ? 100
        : clamp(Math.round((totalSlotTimeScore / totalSlots) * 10) / 10, 0, 100);

    // Breaks score
    let gapCount = 0;
    let gapSum = 0;
    let gapScoreSum = 0;
    let backToBackCount = 0;
    let overMaxBreakCount = 0;

    for (let d = 0; d < 7; d += 1) {
      const starts = dayStarts[d];
      const ends = dayEnds[d];
      const len = starts.length;
      if (len < 2) continue;

      // Insertion sort in-place on small arrays (typically 2-6 slots per day)
      for (let i = 1; i < len; i += 1) {
        const keyS = starts[i];
        const keyE = ends[i];
        let j = i - 1;
        while (j >= 0 && (starts[j] > keyS || (starts[j] === keyS && ends[j] > keyE))) {
          starts[j + 1] = starts[j];
          ends[j + 1] = ends[j];
          j -= 1;
        }
        starts[j + 1] = keyS;
        ends[j + 1] = keyE;
      }

      for (let i = 1; i < len; i += 1) {
        const gap = Math.max(0, starts[i] - ends[i - 1]);
        gapCount += 1;
        gapSum += gap;
        if (gap <= 20) backToBackCount += 1;
        if (breakPref === 'long' && gap > maxBreakMin) overMaxBreakCount += 1;
        if (breakPref !== 'any') {
          gapScoreSum += scoreSingleGap(gap, breakPref, maxBreakMin);
        }
      }
    }

    const avgGapMinutes = gapCount === 0 ? 0 : Math.round(gapSum / gapCount);
    const breaksScore =
      gapCount === 0 || breakPref === 'any'
        ? 100
        : clamp(Math.round((gapScoreSum / gapCount) * 10) / 10, 0, 100);

    const rawTotal =
      (daysScore * weights.days +
        facultyScore * weights.faculty +
        timeScore * weights.timeOfDay +
        breaksScore * weights.breaks) /
      100;
    const dailyCapTotalPenalty = dailyCapExcess > 0 ? Math.min(40, dailyCapExcess * 16) : 0;
    const backToBackTotalPenalty =
      breakPref === 'no-back-to-back' && backToBackCount > 0
        ? Math.min(30, backToBackCount * 14)
        : 0;
    const overMaxBreakPenalty =
      breakPref === 'long' && overMaxBreakCount > 0
        ? Math.min(30, overMaxBreakCount * 14)
        : 0;
    const avoidedTimeTotalPenalty =
      avoidedTimeHits > 0 ? Math.min(40, Math.ceil(avoidedTimeHits) * 16) : 0;
    const total = clamp(
      Math.round(
        (rawTotal -
          dailyCapTotalPenalty -
          backToBackTotalPenalty -
          overMaxBreakPenalty -
          avoidedTimeTotalPenalty) *
          10
      ) / 10,
      0,
      100
    );

    const summaryTags = includeTags
      ? buildSummaryTags(
          dayCount,
          matchedPreferredFacultyCount,
          totalFacultySlots,
          facultyActive,
          coveredWindowMask,
          avgGapMinutes
        )
      : [];

    return {
      total,
      daysScore,
      facultyScore,
      timeScore,
      breaksScore,
      matchedPreferredFacultyCount,
      totalFacultySlots,
      activeDays,
      dayCount,
      maxClassesInADay,
      avgGapMinutes,
      summaryTags,
    };
  };

  return { score };
}

/**
 * Computes the complete multi-objective score breakdown for a routine's sections.
 */
export function scoreRoutineSections(
  sections: Section[],
  prefs: AdvisingPreferences,
  hasFacultyData: boolean
): ScoreBreakdown {
  return createRoutineScorer(prefs, hasFacultyData).score(sections, true);
}

/**
 * Comparator for descending routine ranking:
 * total desc -> matchedPreferredFacultyCount desc -> dayCount asc -> breaksScore desc -> id asc
 */
export function compareScoredRoutines(a: ScoredRoutine, b: ScoredRoutine): number {
  if (b.breakdown.total !== a.breakdown.total) {
    return b.breakdown.total - a.breakdown.total;
  }
  if (b.breakdown.matchedPreferredFacultyCount !== a.breakdown.matchedPreferredFacultyCount) {
    return b.breakdown.matchedPreferredFacultyCount - a.breakdown.matchedPreferredFacultyCount;
  }
  if (a.breakdown.dayCount !== b.breakdown.dayCount) {
    return a.breakdown.dayCount - b.breakdown.dayCount;
  }
  if (b.breakdown.breaksScore !== a.breakdown.breaksScore) {
    return b.breakdown.breaksScore - a.breakdown.breaksScore;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Re-scores and re-sorts an existing set of routines without re-running backtracking.
 */
export function rerankRoutines(
  routines: ScoredRoutine[],
  prefs: AdvisingPreferences,
  hasFacultyData: boolean
): ScoredRoutine[] {
  const scorer = createRoutineScorer(prefs, hasFacultyData);
  const rescored = routines.map((routine) => ({
    ...routine,
    breakdown: scorer.score(routine.sections, true),
  }));
  rescored.sort(compareScoredRoutines);
  return rescored;
}
