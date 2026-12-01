import { describe, expect, it } from 'vitest';
import type { AdvisingPreferences, DayCode, MeetingSlot, Section } from '../../types/advising';
import { formatRoutineAsText, generateRoutineIcs } from '../exporters';
import {
  rebuildTradeoffAlternatives,
  sectionsConflict,
  slotsConflict,
  solveSchedules,
} from '../scheduler';
import {
  PRIORITY_PRESETS,
  detectClassTimeBlocks,
  rerankRoutines,
  resolveEffectiveWeights,
  scoreRoutineSections,
} from '../scoring';

function makePrefs(overrides: Partial<AdvisingPreferences> = {}): AdvisingPreferences {
  return {
    targetDays: null,
    maxClassesPerDay: null,
    avoidDays: [],
    preferredFacultiesByCourse: {},
    avoidedFacultiesByCourse: {},
    globalPreferredFaculties: [],
    preferredTimeWindows: [],
    breakPreference: 'any',
    priorityMode: 'balanced',
    ...overrides,
  };
}

function makeSection(
  id: string,
  courseCode: string,
  sectionCode: string,
  faculty: string | null,
  meetings: MeetingSlot[],
  courseTitle = `${courseCode} Title`
): Section {
  return {
    id,
    courseCode,
    courseTitle,
    sectionCode,
    faculty,
    meetings,
  };
}

function verifyNoOverlaps(sections: Section[]): void {
  for (let i = 0; i < sections.length; i += 1) {
    for (let j = i + 1; j < sections.length; j += 1) {
      expect(sectionsConflict(sections[i], sections[j])).toBe(false);
    }
  }
}

describe('University Advising Engine', () => {
  it('1. enforces 100% course coverage and zero overlaps including lecture + lab sections', () => {
    const sectionsByCourse: Record<string, Section[]> = {
      CSE115: [
        makeSection('cse115-1', 'CSE115', '01', 'Dr. Rahman', [
          { day: 'Sun', startMin: 510, endMin: 600, room: 'SAC301', kind: 'lecture' },
          { day: 'Tue', startMin: 510, endMin: 600, room: 'SAC301', kind: 'lecture' },
          { day: 'Thu', startMin: 510, endMin: 690, room: 'LIB602', kind: 'lab' },
        ]),
        makeSection('cse115-2', 'CSE115', '02', 'Dr. Hasan', [
          { day: 'Mon', startMin: 690, endMin: 780, room: 'SAC302', kind: 'lecture' },
          { day: 'Wed', startMin: 690, endMin: 780, room: 'SAC302', kind: 'lecture' },
          { day: 'Wed', startMin: 870, endMin: 1050, room: 'LIB601', kind: 'lab' },
        ]),
      ],
      MAT120: [
        // Overlaps with cse115-1 lab on Thu (510-690)
        makeSection('mat120-1', 'MAT120', '01', 'Prof. Karim', [
          { day: 'Sun', startMin: 610, endMin: 700, room: 'NAC201', kind: 'lecture' },
          { day: 'Thu', startMin: 610, endMin: 700, room: 'NAC201', kind: 'lecture' },
        ]),
        // Conflict-free with cse115-1
        makeSection('mat120-2', 'MAT120', '02', 'Prof. Karim', [
          { day: 'Sun', startMin: 720, endMin: 810, room: 'NAC202', kind: 'lecture' },
          { day: 'Tue', startMin: 720, endMin: 810, room: 'NAC202', kind: 'lecture' },
        ]),
      ],
      ENG103: [
        // Overlaps with cse115-2 Wed lab (870-1050)
        makeSection('eng103-1', 'ENG103', '01', 'Ms. Sultana', [
          { day: 'Mon', startMin: 900, endMin: 990, room: 'NAC401', kind: 'lecture' },
          { day: 'Wed', startMin: 900, endMin: 990, room: 'NAC401', kind: 'lecture' },
        ]),
      ],
    };

    const result = solveSchedules(sectionsByCourse, makePrefs(), true);
    expect(result.totalValidCombinations).toBeGreaterThan(0);
    expect(result.bestOverall).not.toBeNull();
    expect(result.allRoutines.length).toBeGreaterThan(0);

    for (const routine of result.allRoutines) {
      const coveredCourses = new Set(routine.sections.map((s) => s.courseCode));
      expect(coveredCourses).toEqual(new Set(['CSE115', 'MAT120', 'ENG103']));
      verifyNoOverlaps(routine.sections);
    }

    // Specifically, cse115-2 cannot pair with eng103-1 because of Wed lab overlap
    expect(slotsConflict(sectionsByCourse.CSE115[1].meetings[2], sectionsByCourse.ENG103[0].meetings[1])).toBe(
      true
    );
    expect(result.bestOverall?.sections.find((s) => s.courseCode === 'CSE115')?.id).toBe('cse115-1');
    expect(result.bestOverall?.sections.find((s) => s.courseCode === 'MAT120')?.id).toBe('mat120-2');
  });

  it('2. priority mode switching (faculty vs schedule vs fewest-days) changes #1 choice via rerankRoutines', () => {
    const tailored: Record<string, Section[]> = {
      CS101: [
        // Preferred faculty, Evening, Mon/Wed (10m gap after math-fac)
        makeSection('cs-fac', 'CS101', '01', 'Dr. Star', [
          { day: 'Mon', startMin: 1000, endMin: 1090 },
          { day: 'Wed', startMin: 1000, endMin: 1090 },
        ]),
        // Neutral faculty, Morning, Sun/Tue
        makeSection('cs-morn', 'CS101', '02', 'Dr. Neutral', [
          { day: 'Sun', startMin: 510, endMin: 600 },
          { day: 'Tue', startMin: 510, endMin: 600 },
        ]),
      ],
      MATH101: [
        // Preferred faculty, Afternoon, Mon/Wed
        makeSection('math-fac', 'MATH101', '01', 'Prof. Top', [
          { day: 'Mon', startMin: 900, endMin: 990 },
          { day: 'Wed', startMin: 900, endMin: 990 },
        ]),
        // Neutral faculty, Morning, Mon/Wed (great time window, 4 days with cs-morn)
        makeSection('math-morn', 'MATH101', '02', 'Prof. Regular', [
          { day: 'Mon', startMin: 510, endMin: 600 },
          { day: 'Wed', startMin: 510, endMin: 600 },
        ]),
        // Neutral faculty, Noon, Sun/Tue (40m gap after eng-1, only 2 days total with cs-morn + eng-1)
        makeSection('math-few', 'MATH101', '03', 'Prof. Regular', [
          { day: 'Sun', startMin: 740, endMin: 830 },
          { day: 'Tue', startMin: 740, endMin: 830 },
        ]),
      ],
      ENG101: [
        makeSection('eng-1', 'ENG101', '01', 'Dr. Avg', [
          { day: 'Sun', startMin: 610, endMin: 700 },
          { day: 'Tue', startMin: 610, endMin: 700 },
        ]),
      ],
    };

    const basePrefs = makePrefs({
      preferredFacultiesByCourse: {
        CS101: ['Dr. Star'],
        MATH101: ['Prof. Top'],
      },
      preferredTimeWindows: ['morning'],
      breakPreference: 'compact',
      priorityMode: 'balanced',
    });

    const solved = solveSchedules(tailored, basePrefs, true);
    expect(solved.allRoutines.length).toBeGreaterThanOrEqual(4);

    const facultyRanked = rerankRoutines(
      solved.allRoutines,
      { ...basePrefs, priorityMode: 'faculty' },
      true
    );
    const scheduleRanked = rerankRoutines(
      solved.allRoutines,
      { ...basePrefs, priorityMode: 'schedule' },
      true
    );
    const fewestDaysRanked = rerankRoutines(
      solved.allRoutines,
      { ...basePrefs, priorityMode: 'fewest-days' },
      true
    );

    // Faculty mode picks both preferred faculties (cs-fac + math-fac + eng-1 -> 6 days)
    expect(facultyRanked[0].breakdown.matchedPreferredFacultyCount).toBe(2);
    expect(facultyRanked[0].id).not.toBe(scheduleRanked[0].id);

    // Schedule mode picks all-morning combo (cs-morn + math-morn + eng-1 -> 4 days, 100 timeScore, compact gap)
    expect(scheduleRanked[0].breakdown.timeScore).toBe(100);
    expect(scheduleRanked[0].sections.map((s) => s.id)).toContain('math-morn');

    // Fewest-days mode picks 2-day combo (cs-morn + math-few + eng-1 -> 2 days)
    expect(fewestDaysRanked[0].breakdown.dayCount).toBe(2);
    expect(fewestDaysRanked[0].id).not.toBe(scheduleRanked[0].id);
    expect(fewestDaysRanked[0].id).not.toBe(facultyRanked[0].id);
  });

  it('3. handles both per-course faculty prefs and globalPreferredFaculties properly', () => {
    const sections = [
      makeSection('c1', 'CSE101', '01', 'Dr. PerCourse', [{ day: 'Sun', startMin: 510, endMin: 600 }]),
      makeSection('c2', 'MAT101', '01', 'Dr. Global', [{ day: 'Tue', startMin: 510, endMin: 600 }]),
    ];

    const prefsBoth = makePrefs({
      preferredFacultiesByCourse: { CSE101: ['Dr. PerCourse'] },
      globalPreferredFaculties: ['Dr. Global'],
      avoidedFacultiesByCourse: { ENG101: ['Dr. Avoid'] },
    });

    const bdBoth = scoreRoutineSections(sections, prefsBoth, true);
    expect(bdBoth.matchedPreferredFacultyCount).toBe(2);
    expect(bdBoth.totalFacultySlots).toBe(2);
    expect(bdBoth.facultyScore).toBe(100);

    // Global preferred scores 90 when per-course pref was specified for the SAME course
    const globalSameCourse = [
      makeSection('c1', 'CSE101', '01', 'Dr. PerCourse', [{ day: 'Sun', startMin: 510, endMin: 600 }]),
      makeSection('c2', 'MAT101', '01', 'Dr. Global', [{ day: 'Tue', startMin: 510, endMin: 600 }]),
    ];
    const prefsOverlap = makePrefs({
      preferredFacultiesByCourse: {
        CSE101: ['Dr. PerCourse'],
        MAT101: ['Dr. PreferredOther'],
      },
      globalPreferredFaculties: ['Dr. Global'],
    });
    const bdOverlap = scoreRoutineSections(globalSameCourse, prefsOverlap, true);
    // (100 + 90) / 2 = 95
    expect(bdOverlap.facultyScore).toBe(95);
    expect(bdOverlap.matchedPreferredFacultyCount).toBe(2);

    // Avoided faculty gets 0 pts
    const avoidedSections = [
      makeSection('c1', 'CSE101', '01', 'Dr. Avoid', [{ day: 'Sun', startMin: 510, endMin: 600 }]),
    ];
    const bdAvoid = scoreRoutineSections(
      avoidedSections,
      makePrefs({ avoidedFacultiesByCourse: { CSE101: ['Dr. Avoid'] } }),
      true
    );
    expect(bdAvoid.facultyScore).toBe(0);
    expect(bdAvoid.matchedPreferredFacultyCount).toBe(0);
  });

  it('4. surfaces "+1 day" trade-off when targetDays=3 compromises faculty/time and 4-day improves fit', () => {
    const sectionsByCourse: Record<string, Section[]> = {
      CS201: [
        // Fits 3 days (Sun/Tue/Thu), neutral faculty, evening
        makeSection('cs-3d', 'CS201', '01', 'Dr. Neutral', [
          { day: 'Sun', startMin: 1080, endMin: 1170 },
          { day: 'Tue', startMin: 1080, endMin: 1170 },
        ]),
        // Adds 4th day (Mon), preferred faculty, morning
        makeSection('cs-4d', 'CS201', '02', 'Dr. Favorite', [
          { day: 'Mon', startMin: 510, endMin: 600 },
          { day: 'Thu', startMin: 510, endMin: 600 },
        ]),
      ],
      CS202: [
        makeSection('cs202-1', 'CS202', '01', 'Prof. Alpha', [
          { day: 'Sun', startMin: 510, endMin: 600 },
          { day: 'Tue', startMin: 510, endMin: 600 },
        ]),
      ],
      CS203: [
        makeSection('cs203-1', 'CS203', '01', 'Prof. Beta', [
          { day: 'Thu', startMin: 615, endMin: 705 },
        ]),
      ],
    };

    const prefs = makePrefs({
      targetDays: 3,
      preferredFacultiesByCourse: { CS201: ['Dr. Favorite'] },
      preferredTimeWindows: ['morning'],
      priorityMode: 'fewest-days', // strongly prefers 3 days for bestOverall
    });

    const result = solveSchedules(sectionsByCourse, prefs, true);
    expect(result.bestOverall?.breakdown.dayCount).toBe(3);

    const plusOneAlt = result.alternatives.find((a) => a.kind === 'plus-one-day');
    expect(plusOneAlt).toBeDefined();
    expect(plusOneAlt?.routine.breakdown.dayCount).toBe(4);
    expect(plusOneAlt?.routine.breakdown.facultyScore).toBeGreaterThan(
      result.bestOverall!.breakdown.facultyScore
    );
    expect(plusOneAlt?.routine.breakdown.timeScore).toBeGreaterThan(
      result.bestOverall!.breakdown.timeScore
    );
    expect(plusOneAlt?.deltaSummary).toContain('+1 day');

    // Also verify rebuildTradeoffAlternatives updates when switching priorityMode to faculty
    const rebuilt = rebuildTradeoffAlternatives(
      result.allRoutines,
      { ...prefs, priorityMode: 'faculty' },
      true
    );
    expect(rebuilt.bestOverall?.breakdown.dayCount).toBe(4);
    expect(rebuilt.alternatives.some((a) => a.kind === 'strict-days')).toBe(true);
  });

  it('5. handles missing-faculty mode (hasFacultyData=false, faculty=null) with valid 0-100 scores and zero NaN', () => {
    const prefs = makePrefs({
      targetDays: 2,
      preferredFacultiesByCourse: { CS101: ['Should Be Ignored'] },
      preferredTimeWindows: ['morning'],
      breakPreference: 'compact',
      priorityMode: 'faculty',
    });

    const weights = resolveEffectiveWeights(prefs, false);
    expect(weights.faculty).toBe(0);
    expect(weights.days + weights.timeOfDay + weights.breaks).toBeCloseTo(100, 6);

    // Even custom weights with 100% faculty must redistribute cleanly without NaN
    const customWeights = resolveEffectiveWeights(
      makePrefs({
        priorityMode: 'custom',
        customWeights: { days: 0, faculty: 100, timeOfDay: 0, breaks: 0 },
      }),
      false
    );
    expect(customWeights.faculty).toBe(0);
    expect(Number.isFinite(customWeights.days)).toBe(true);
    expect(customWeights.days + customWeights.timeOfDay + customWeights.breaks).toBeCloseTo(100, 6);

    const sectionsByCourse: Record<string, Section[]> = {
      CS101: [
        makeSection('s1', 'CS101', '01', null, [
          { day: 'Sun', startMin: 510, endMin: 600 },
          { day: 'Tue', startMin: 510, endMin: 600 },
        ]),
      ],
      MAT101: [
        makeSection('s2', 'MAT101', '01', null, [
          { day: 'Sun', startMin: 610, endMin: 700 },
          { day: 'Tue', startMin: 610, endMin: 700 },
        ]),
      ],
    };

    const result = solveSchedules(sectionsByCourse, prefs, false);
    expect(result.bestOverall).not.toBeNull();
    const b = result.bestOverall!.breakdown;
    for (const val of [b.total, b.daysScore, b.facultyScore, b.timeScore, b.breaksScore, b.avgGapMinutes]) {
      expect(Number.isFinite(val)).toBe(true);
      expect(Number.isNaN(val)).toBe(false);
    }
    expect(b.total).toBeGreaterThanOrEqual(0);
    expect(b.total).toBeLessThanOrEqual(100);
    expect(b.totalFacultySlots).toBe(0);
    expect(PRIORITY_PRESETS.balanced.days).toBe(30);
  });

  it('6. diagnoses complete conflicts with totalValidCombinations=0, conflictingPairs, and partialRoutine', () => {
    const sectionsByCourse: Record<string, Section[]> = {
      CSE311: [
        makeSection('311-1', 'CSE311', '01', 'Dr. A', [
          { day: 'Sun', startMin: 540, endMin: 630 },
          { day: 'Tue', startMin: 540, endMin: 630 },
        ]),
      ],
      CSE327: [
        // Completely overlaps CSE311
        makeSection('327-1', 'CSE327', '01', 'Dr. B', [
          { day: 'Sun', startMin: 570, endMin: 660 },
          { day: 'Tue', startMin: 570, endMin: 660 },
        ]),
      ],
      ENG201: [
        // Conflict-free with either CSE311 or CSE327
        makeSection('eng-1', 'ENG201', '01', 'Dr. C', [
          { day: 'Mon', startMin: 700, endMin: 790 },
          { day: 'Wed', startMin: 700, endMin: 790 },
        ]),
      ],
    };

    const result = solveSchedules(sectionsByCourse, makePrefs(), true);
    expect(result.totalValidCombinations).toBe(0);
    expect(result.bestOverall).toBeNull();
    expect(result.conflictDiagnosis).toBeDefined();

    const diag = result.conflictDiagnosis!;
    expect(diag.conflictingPairs.length).toBe(1);
    expect(diag.conflictingPairs[0].courseA).toBe('CSE311');
    expect(diag.conflictingPairs[0].courseB).toBe('CSE327');
    expect(diag.conflictingPairs[0].reason).toContain('Sun');

    expect(diag.partialRoutine).toBeDefined();
    expect(diag.partialRoutine?.sections.length).toBe(2);
    verifyNoOverlaps(diag.partialRoutine!.sections);
    expect(diag.missingCourseCodes?.length).toBe(1);
    expect(['CSE311', 'CSE327']).toContain(diag.missingCourseCodes![0]);
  });

  it('7. solves 5 courses x 20 sections in under 250ms', () => {
    const days: DayCode[][] = [
      ['Sun', 'Tue'],
      ['Mon', 'Wed'],
      ['Tue', 'Thu'],
      ['Sun', 'Wed'],
      ['Mon', 'Thu'],
    ];
    const sectionsByCourse: Record<string, Section[]> = {};

    for (let c = 0; c < 5; c += 1) {
      const code = `CRS${c + 1}01`;
      const sections: Section[] = [];
      for (let s = 0; s < 20; s += 1) {
        const pair = days[(c + s) % days.length];
        const startMin = 480 + ((s * 30 + c * 15) % 600);
        sections.push(
          makeSection(`${code}-${s + 1}`, code, String(s + 1).padStart(2, '0'), `Prof ${(s % 5) + 1}`, [
            { day: pair[0], startMin, endMin: startMin + 80, room: `R${c}${s}` },
            { day: pair[1], startMin, endMin: startMin + 80, room: `R${c}${s}` },
          ])
        );
      }
      sectionsByCourse[code] = sections;
    }

    const prefs = makePrefs({
      targetDays: 4,
      preferredFacultiesByCourse: { CRS101: ['Prof 1'], CRS201: ['Prof 2'] },
      preferredTimeWindows: ['morning', 'noon'],
      breakPreference: 'short',
    });

    const t0 = performance.now();
    const result = solveSchedules(sectionsByCourse, prefs, true);
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(250);
    expect(result.bestOverall).not.toBeNull();
    expect(result.totalValidCombinations).toBeGreaterThan(0);
    verifyNoOverlaps(result.bestOverall!.sections);
  });

  it('supports equivalent alternates grouping, pinned sections, and text/ICS exporters', () => {
    const sectionsByCourse: Record<string, Section[]> = {
      CSE115: [
        makeSection('c1-a', 'CSE115', '01', 'Dr. NeutralA', [
          { day: 'Sun', startMin: 510, endMin: 600, room: 'SAC301', kind: 'lecture' },
        ]),
        // Identical slot, also neutral -> should group as equivalent alternate
        makeSection('c1-b', 'CSE115', '02', 'Dr. NeutralB', [
          { day: 'Sun', startMin: 510, endMin: 600, room: 'SAC302', kind: 'lecture' },
        ]),
      ],
      MAT116: [
        makeSection('m1-a', 'MAT116', '01', null, [
          { day: 'Tue', startMin: 630, endMin: 720, room: 'NAC101' },
        ]),
        makeSection('m1-b', 'MAT116', '02', 'Prof. PinTarget', [
          { day: 'Thu', startMin: 630, endMin: 720, room: 'NAC102' },
        ]),
      ],
    };

    const result = solveSchedules(sectionsByCourse, makePrefs(), true, { MAT116: 'm1-b' });
    expect(result.totalValidCombinations).toBe(1);
    const routine = result.bestOverall!;
    expect(routine.sections.find((s) => s.courseCode === 'MAT116')?.id).toBe('m1-b');
    expect(routine.equivalentAlternatesByCourse.CSE115.map((s) => s.id)).toEqual(['c1-b']);

    const text = formatRoutineAsText(routine);
    expect(text).toContain('CSE115');
    expect(text).toContain('MAT116');
    expect(text).toContain('Prof. PinTarget');
    expect(text).toContain('Equivalent time-slot alternates: 02');

    // Jan 12, 2026 is a Monday -> Sun is Jan 18, 2026; Thu is Jan 15, 2026
    const startDate = new Date(2026, 0, 12);
    const ics = generateRoutineIcs(routine, startDate);
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('BEGIN:VEVENT\r\n');
    expect(ics).toContain('RRULE:FREQ=WEEKLY;COUNT=14\r\n');
    expect(ics).toContain('DTSTART:20260118T083000\r\n');
    expect(ics).toContain('DTEND:20260118T100000\r\n');
    expect(ics).toContain('DTSTART:20260115T103000\r\n');
    expect(ics).toContain('END:VCALENDAR\r\n');
  });

  it('matches co-taught sections (e.g. "AQUIB / KMSK") against per-course and global faculty preferences', () => {
    const sectionsByCourse: Record<string, Section[]> = {
      CSE103: [
        makeSection('103-1', 'CSE103', '01', 'OTHER', [
          { day: 'Sun', startMin: 610, endMin: 700 },
        ]),
        makeSection('103-12', 'CSE103', '12', 'AQUIB / KMSK', [
          { day: 'Sun', startMin: 1010, endMin: 1100 },
        ]),
      ],
    };

    const prefs = makePrefs({
      preferredFacultiesByCourse: { CSE103: ['AQUIB'] },
      priorityMode: 'faculty',
    });

    const result = solveSchedules(sectionsByCourse, prefs, true);
    expect(result.bestOverall?.sections[0].id).toBe('103-12');
    expect(result.bestOverall?.breakdown.matchedPreferredFacultyCount).toBe(1);
    expect(result.bestOverall?.breakdown.facultyScore).toBe(100);
  });

  it('enforces maxClassesPerDay preference by ranking lighter-day routines first while retaining fallbacks', () => {
    const sectionsByCourse: Record<string, Section[]> = {
      CSE101: [
        makeSection('101-sun', 'CSE101', '01', 'Dr. Top', [
          { day: 'Sun', startMin: 510, endMin: 600 },
        ]),
      ],
      CSE102: [
        makeSection('102-sun', 'CSE102', '01', 'Dr. Top', [
          { day: 'Sun', startMin: 610, endMin: 700 },
        ]),
      ],
      MAT101: [
        // Heavy day: Sun (with 101 & 102)
        makeSection('mat-sun', 'MAT101', '01', 'Dr. Top', [
          { day: 'Sun', startMin: 710, endMin: 800 },
        ]),
        // Light spread: Mon
        makeSection('mat-mon', 'MAT101', '02', 'Dr. Other', [
          { day: 'Mon', startMin: 510, endMin: 600 },
        ]),
      ],
      ENG101: [
        // Heavy day: 4th class on Sun
        makeSection('eng-sun', 'ENG101', '01', 'Dr. Top', [
          { day: 'Sun', startMin: 810, endMin: 900 },
        ]),
        // Light spread: Tue
        makeSection('eng-tue', 'ENG101', '02', 'Dr. Other', [
          { day: 'Tue', startMin: 510, endMin: 600 },
        ]),
      ],
    };

    // Case A: maxClassesPerDay = 2 should rank the max-2/day combo (Sun, Mon, Tue) first even in faculty mode
    const cap2Result = solveSchedules(
      sectionsByCourse,
      makePrefs({
        maxClassesPerDay: 2,
        preferredFacultiesByCourse: {
          MAT101: ['Dr. Top'],
          ENG101: ['Dr. Top'],
        },
        priorityMode: 'faculty',
      }),
      true
    );

    expect(cap2Result.bestOverall).not.toBeNull();
    expect(cap2Result.bestOverall!.breakdown.maxClassesInADay).toBeLessThanOrEqual(2);
    expect(cap2Result.allRoutines.some((r) => r.breakdown.maxClassesInADay === 4)).toBe(true);

    // Case B: Impossible cap (maxClassesPerDay = 1) still returns conflict-free routines ordered by lowest overload
    const cap1Result = solveSchedules(
      sectionsByCourse,
      makePrefs({
        maxClassesPerDay: 1,
        priorityMode: 'balanced',
      }),
      true
    );
    expect(cap1Result.totalValidCombinations).toBeGreaterThan(0);
    expect(cap1Result.bestOverall).not.toBeNull();
    expect(cap1Result.bestOverall!.breakdown.maxClassesInADay).toBe(2);
  });

  it('excludes full sections while preserving locked sections and falling back cleanly when none left', () => {
    const sectionsByCourse: Record<string, Section[]> = {
      CSE220: [
        makeSection('220-1', 'CSE220', '01', 'Dr. A', [
          { day: 'Sun', startMin: 510, endMin: 600 },
        ]),
        // Equivalent time-slot alternate
        makeSection('220-2', 'CSE220', '02', 'Dr. B', [
          { day: 'Sun', startMin: 510, endMin: 600 },
        ]),
      ],
      MAT215: [
        makeSection('215-1', 'MAT215', '01', 'Dr. Top', [
          { day: 'Mon', startMin: 610, endMin: 700 },
        ]),
        makeSection('215-2', 'MAT215', '02', 'Dr. Other', [
          { day: 'Tue', startMin: 610, endMin: 700 },
        ]),
      ],
    };

    // Case A: Lock MAT215.01 and exclude CSE220.01 -> promotes CSE220.02 while keeping MAT215 locked
    const resSwap = solveSchedules(
      sectionsByCourse,
      makePrefs(),
      true,
      { MAT215: '215-1' },
      ['220-1']
    );
    expect(resSwap.totalValidCombinations).toBe(1);
    expect(resSwap.bestOverall?.sections.find((s) => s.courseCode === 'MAT215')?.id).toBe('215-1');
    expect(resSwap.bestOverall?.sections.find((s) => s.courseCode === 'CSE220')?.id).toBe('220-2');
    for (const r of resSwap.allRoutines) {
      expect(r.sections.some((s) => s.id === '220-1')).toBe(false);
    }

    // Case B: Exclude all sections of CSE220 -> 0 full combinations with partial routine for MAT215
    const resEmpty = solveSchedules(sectionsByCourse, makePrefs(), true, undefined, [
      '220-1',
      '220-2',
    ]);
    expect(resEmpty.totalValidCombinations).toBe(0);
    expect(resEmpty.bestOverall).toBeNull();
    expect(resEmpty.conflictDiagnosis?.partialRoutine?.sections.map((s) => s.courseCode)).toEqual([
      'MAT215',
    ]);
  });

  it('detects canonical class time blocks and scores sections against selected blocks', () => {
    const sectionsByCourse: Record<string, Section[]> = {
      CSE101: [
        makeSection('101-early', 'CSE101', '01', 'Dr. A', [
          { day: 'Sun', startMin: 510, endMin: 600, kind: 'lecture' }, // 8:30-10:00 AM
          { day: 'Tue', startMin: 510, endMin: 600, kind: 'lecture' },
        ]),
        makeSection('101-mid1', 'CSE101', '02', 'Dr. B', [
          { day: 'Sun', startMin: 610, endMin: 700, kind: 'lecture' }, // 10:10-11:40 AM
          { day: 'Tue', startMin: 610, endMin: 700, kind: 'lecture' },
        ]),
        makeSection('101-lab', 'CSE101', '03', 'Dr. C', [
          { day: 'Wed', startMin: 610, endMin: 730, kind: 'lab' }, // 10:10-12:10 PM overlapping lab
        ]),
      ],
      MAT101: [
        makeSection('mat-mid2', 'MAT101', '01', 'Dr. D', [
          { day: 'Sun', startMin: 710, endMin: 800, kind: 'lecture' }, // 11:50-1:20 PM
          { day: 'Tue', startMin: 710, endMin: 800, kind: 'lecture' },
        ]),
        makeSection('mat-aft1', 'MAT101', '02', 'Dr. E', [
          { day: 'Mon', startMin: 810, endMin: 900, kind: 'lecture' }, // 1:30-3:00 PM
        ]),
      ],
      ENG101: [
        makeSection('eng-aft2', 'ENG101', '01', 'Dr. F', [
          { day: 'Mon', startMin: 910, endMin: 1000, kind: 'lecture' }, // 3:10-4:40 PM
        ]),
        makeSection('eng-eve', 'ENG101', '02', 'Dr. G', [
          { day: 'Thu', startMin: 1010, endMin: 1100, kind: 'lecture' }, // 4:50-6:20 PM
        ]),
      ],
    };

    const blocks = detectClassTimeBlocks(sectionsByCourse);
    expect(blocks.map((b) => b.label)).toEqual([
      '8:30–10:00 AM',
      '10:10–11:40 AM',
      '11:50–1:20 PM',
      '1:30–3:00 PM',
      '3:10–4:40 PM',
      '4:50–6:20 PM',
    ]);

    const pickedBlocks = blocks.filter(
      (b) => b.label === '10:10–11:40 AM' || b.label === '11:50–1:20 PM'
    );
    const prefs = makePrefs({
      preferredTimeRanges: pickedBlocks,
      priorityMode: 'schedule',
    });

    const solved = solveSchedules(
      { CSE101: sectionsByCourse.CSE101, MAT101: sectionsByCourse.MAT101 },
      prefs,
      true
    );

    expect(solved.bestOverall).not.toBeNull();
    expect(solved.bestOverall!.breakdown.timeScore).toBe(100);
    expect(solved.bestOverall!.sections.find((s) => s.courseCode === 'CSE101')?.id).not.toBe(
      '101-early'
    );

    // Lab starting at 10:10 (even extending to 12:10) receives full time credit
    const labScore = scoreRoutineSections(
      [sectionsByCourse.CSE101[2], sectionsByCourse.MAT101[0]],
      prefs,
      true
    );
    expect(labScore.timeScore).toBe(100);

    // Early 8:30 section receives < 100 timeScore when 10:10 & 11:50 blocks are chosen
    const earlyScore = scoreRoutineSections(
      [sectionsByCourse.CSE101[0], sectionsByCourse.MAT101[0]],
      prefs,
      true
    );
    expect(earlyScore.timeScore).toBeLessThan(100);
  });

  it('respects no-back-to-back breaks and blocked class time ranges', () => {
    const sectionsByCourse: Record<string, Section[]> = {
      CSE101: [
        // Blocked morning 8:30-10:00 AM (with preferred faculty)
        makeSection('101-blocked', 'CSE101', '01', 'Dr. Star', [
          { day: 'Sun', startMin: 510, endMin: 600 },
        ]),
        // Open 10:10-11:40 AM
        makeSection('101-open', 'CSE101', '02', 'Dr. Other', [
          { day: 'Sun', startMin: 610, endMin: 700 },
        ]),
      ],
      MAT101: [
        // Back-to-back with 101-open (10m gap: 11:50-1:20 PM)
        makeSection('mat-b2b', 'MAT101', '01', 'Dr. Star', [
          { day: 'Sun', startMin: 710, endMin: 800 },
        ]),
        // Separated gap (1:30-3:00 PM -> 110m gap after 101-open)
        makeSection('mat-gap', 'MAT101', '02', 'Dr. Other', [
          { day: 'Sun', startMin: 810, endMin: 900 },
        ]),
      ],
    };

    // 1. Blocked 8:30-10:00 AM + No back-to-back breaks -> picks 101-open + mat-gap
    const prefs = makePrefs({
      avoidedTimeRanges: [{ id: '510-600', startMin: 510, endMin: 600, label: '8:30–10:00 AM' }],
      preferredFacultiesByCourse: {
        CSE101: ['Dr. Star'],
        MAT101: ['Dr. Star'],
      },
      breakPreference: 'no-back-to-back',
      priorityMode: 'balanced',
    });

    const res = solveSchedules(sectionsByCourse, prefs, true);
    expect(res.bestOverall).not.toBeNull();
    expect(res.bestOverall!.breakdown.timeScore).toBe(100);
    expect(res.bestOverall!.breakdown.breaksScore).toBe(100);
    expect(res.bestOverall!.sections.map((s) => s.id)).toEqual(['101-open', 'mat-gap']);

    // Direct check: back-to-back pair gets 0 breaksScore under no-back-to-back
    const b2bBreakdown = scoreRoutineSections(
      [sectionsByCourse.CSE101[1], sectionsByCourse.MAT101[0]],
      prefs,
      true
    );
    expect(b2bBreakdown.breaksScore).toBe(0);

    // Direct check: blocked 8:30 slot drops timeScore cleanly while still retaining fallbacks
    const blockedBreakdown = scoreRoutineSections(
      [sectionsByCourse.CSE101[0], sectionsByCourse.MAT101[1]],
      prefs,
      true
    );
    expect(blockedBreakdown.timeScore).toBe(50);

    // Even when every section of a course is blocked, fallback routine still solves
    const allBlockedRes = solveSchedules(
      sectionsByCourse,
      makePrefs({
        avoidedTimeRanges: [
          { id: '510-600', startMin: 510, endMin: 600, label: '8:30–10:00 AM' },
          { id: '610-700', startMin: 610, endMin: 700, label: '10:10–11:40 AM' },
        ],
      }),
      true
    );
    expect(allBlockedRes.totalValidCombinations).toBeGreaterThan(0);
  });

  it('scores short 1-class gaps and enforces maxBreakHours for long breaks', () => {
    const classOne = makeSection('c1', 'CSE101', '01', 'Dr. A', [
      { day: 'Sun', startMin: 510, endMin: 600 }, // 8:30-10:00 AM
    ]);
    const noGap = makeSection('c-nogap', 'MAT101', '01', 'Dr. B', [
      { day: 'Sun', startMin: 610, endMin: 700 }, // 10:10-11:40 AM (10m gap)
    ]);
    const shortGap = makeSection('c-short', 'MAT101', '02', 'Dr. B', [
      { day: 'Sun', startMin: 710, endMin: 800 }, // 11:50-1:20 PM (110m = 1-class gap)
    ]);
    const longAcceptable = makeSection('c-long-ok', 'MAT101', '03', 'Dr. B', [
      { day: 'Sun', startMin: 750, endMin: 840 }, // 150m (2.5h) gap
    ]);
    const tooLong = makeSection('c-toolong', 'MAT101', '04', 'Dr. B', [
      { day: 'Sun', startMin: 900, endMin: 990 }, // 300m (5h) gap
    ]);

    const shortPrefs = makePrefs({ breakPreference: 'short' });
    expect(scoreRoutineSections([classOne, shortGap], shortPrefs, true).breaksScore).toBe(100);
    expect(scoreRoutineSections([classOne, noGap], shortPrefs, true).breaksScore).toBe(0);

    const longRes = solveSchedules(
      {
        CSE101: [classOne],
        MAT101: [longAcceptable, tooLong],
      },
      makePrefs({ breakPreference: 'long', maxBreakHours: 3, priorityMode: 'schedule' }),
      true
    );
    expect(longRes.bestOverall).not.toBeNull();
    expect(longRes.bestOverall!.breakdown.breaksScore).toBe(100);
    expect(longRes.bestOverall!.sections.find((s) => s.courseCode === 'MAT101')?.id).toBe(
      'c-long-ok'
    );
    expect(
      scoreRoutineSections(
        [classOne, tooLong],
        makePrefs({ breakPreference: 'long', maxBreakHours: 3 }),
        true
      ).breaksScore
    ).toBeLessThan(100);
  });
});
