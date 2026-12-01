import type {
  DayCode,
  DayConvention,
  MeetingSlot,
  Section,
  TimeWindowId,
} from '../types/advising';

export const DAY_ORDER: DayCode[] = [
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
];

export interface TimeWindowSpec {
  id: TimeWindowId;
  label: string;
  shortLabel: string;
  startMin: number;
  endMin: number;
}

export const TIME_WINDOWS: Record<TimeWindowId, TimeWindowSpec> = {
  morning: {
    id: 'morning',
    label: 'Morning (8:00 AM - 11:30 AM)',
    shortLabel: 'Morning',
    startMin: 480,
    endMin: 690,
  },
  noon: {
    id: 'noon',
    label: 'Noon (11:30 AM - 2:30 PM)',
    shortLabel: 'Noon',
    startMin: 690,
    endMin: 870,
  },
  afternoon: {
    id: 'afternoon',
    label: 'Afternoon (2:30 PM - 5:30 PM)',
    shortLabel: 'Afternoon',
    startMin: 870,
    endMin: 1050,
  },
  evening: {
    id: 'evening',
    label: 'Evening (5:30 PM - 9:30 PM)',
    shortLabel: 'Evening',
    startMin: 1050,
    endMin: 1290,
  },
};

export const TIME_RANGE_PATTERN =
  /(\d{1,2}\s*[:.]\s*\d{2}\s*(?:AM|PM|am|pm)?)\s*(?:-|–|—|−|\bto\b)\s*(\d{1,2}\s*[:.]\s*\d{2}\s*(?:AM|PM|am|pm)?)/;

export const TIME_RANGE_GLOBAL_PATTERN = new RegExp(
  TIME_RANGE_PATTERN.source,
  'g',
);

interface RawTimeParts {
  hour: number;
  minute: number;
  meridiem: 'AM' | 'PM' | null;
}

function parseSingleTimeParts(token: string): RawTimeParts | null {
  const match = token
    .trim()
    .match(/^(\d{1,2})\s*[:.]\s*(\d{2})\s*(AM|PM|am|pm)?$/);
  if (!match) return null;

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const meridiem = match[3]
    ? (match[3].toUpperCase() as 'AM' | 'PM')
    : null;

  if (minute < 0 || minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
  } else {
    if (hour < 0 || hour > 23) return null;
  }

  return { hour, minute, meridiem };
}

function toMinutes12h(
  hour: number,
  minute: number,
  meridiem: 'AM' | 'PM',
): number {
  let h = hour % 12;
  if (meridiem === 'PM') h += 12;
  return h * 60 + minute;
}

function resolveStartWithoutMeridiem(
  start: RawTimeParts,
  endMin: number,
  endMeridiem: 'AM' | 'PM',
): number | null {
  if (start.hour > 12 || start.hour === 0) {
    // Unambiguous 24-hour start paired with a 12-hour end
    const min24 = start.hour * 60 + start.minute;
    return min24 < endMin ? min24 : null;
  }

  if (endMeridiem === 'AM') {
    const startAM = toMinutes12h(start.hour, start.minute, 'AM');
    return startAM < endMin ? startAM : null;
  }

  // End is PM: try PM first (e.g. 1:00 - 2:30 PM -> 13:00 - 14:30),
  // fall back to AM when PM would be >= endMin or unreasonably long (e.g. 11:00 - 12:30 PM)
  const startPM = toMinutes12h(start.hour, start.minute, 'PM');
  if (startPM < endMin && endMin - startPM <= 360) {
    return startPM;
  }

  const startAM = toMinutes12h(start.hour, start.minute, 'AM');
  if (startAM < endMin && endMin - startAM <= 480) {
    return startAM;
  }

  return null;
}

/**
 * Parses 12-hour and 24-hour time range strings such as:
 * "8:00 AM - 9:30 AM", "08:00AM-09:30AM", "11:20 am to 12:50 pm",
 * "1:00-2:30 PM", "11:00-12:30 PM", "08.00 - 09.30 AM", "14:40 - 16:10".
 */
export function parseTimeRange(
  str: string,
): { startMin: number; endMin: number } | null {
  if (!str) return null;
  const normalized = str.replace(/\u00A0/g, ' ');
  const match = normalized.match(TIME_RANGE_PATTERN);
  if (!match) return null;

  const start = parseSingleTimeParts(match[1]);
  const end = parseSingleTimeParts(match[2]);
  if (!start || !end) return null;

  let startMin: number | null = null;
  let endMin: number | null = null;

  if (start.meridiem && end.meridiem) {
    startMin = toMinutes12h(start.hour, start.minute, start.meridiem);
    endMin = toMinutes12h(end.hour, end.minute, end.meridiem);
  } else if (!start.meridiem && end.meridiem) {
    endMin = toMinutes12h(end.hour, end.minute, end.meridiem);
    startMin = resolveStartWithoutMeridiem(start, endMin, end.meridiem);
  } else if (start.meridiem && !end.meridiem) {
    startMin = toMinutes12h(start.hour, start.minute, start.meridiem);
    if (end.hour > 12 || end.hour === 0) {
      endMin = end.hour * 60 + end.minute;
    } else {
      const endSame = toMinutes12h(end.hour, end.minute, start.meridiem);
      if (endSame > startMin) {
        endMin = endSame;
      } else if (start.meridiem === 'AM') {
        endMin = toMinutes12h(end.hour, end.minute, 'PM');
      }
    }
  } else {
    // Pure 24-hour format
    startMin = start.hour * 60 + start.minute;
    endMin = end.hour * 60 + end.minute;
  }

  if (
    startMin === null ||
    endMin === null ||
    startMin < 0 ||
    endMin > 24 * 60 ||
    startMin >= endMin
  ) {
    return null;
  }

  return { startMin, endMin };
}

const VERBOSE_DAY_PATTERNS: Array<{ regex: RegExp; day: DayCode }> = [
  { regex: /\bsunday\b|\bsun\b/gi, day: 'Sun' },
  { regex: /\bmonday\b|\bmon\b/gi, day: 'Mon' },
  { regex: /\btuesday\b|\btues?\b/gi, day: 'Tue' },
  { regex: /\bwednesday\b|\bwed\b/gi, day: 'Wed' },
  { regex: /\bthursday\b|\bthurs?\b|\bthu\b/gi, day: 'Thu' },
  { regex: /\bfriday\b|\bfri\b/gi, day: 'Fri' },
  { regex: /\bsaturday\b|\bsat\b/gi, day: 'Sat' },
];

const SOUTH_ASIAN_STRONG_TOKENS = new Set([
  'ST',
  'RA',
  'SR',
  'TA',
  'SA',
  'AR',
  'SM',
  'MA',
  'WA',
  'FA',
  'STW',
  'SRA',
  'MRA',
  'STRA',
  'A',
]);

const US_STRONG_TOKENS_CASE_SENSITIVE = new Set([
  'MWF',
  'TR',
  'TuTh',
  'TTh',
  'Su',
  'Tu',
  'Th',
  'Sa',
  'MTWRF',
  'U',
]);

const US_STRONG_TOKENS_UPPER = new Set([
  'MWF',
  'TR',
  'TUTH',
  'TTH',
  'SU',
  'MTWRF',
  'U',
]);

/**
 * Infers whether compact day tokens follow South Asian (S=Sun, T=Tue, R=Thu, A=Sat)
 * or US Standard (U/Su=Sun, T/Tu=Tue, R/Th=Thu, S/Sa=Sat) conventions.
 */
export function detectDayConvention(
  tokens: string[],
): Exclude<DayConvention, 'auto'> {
  let hasSouthAsian = false;
  let hasUsStandard = false;
  let hasUsExclusive = false;
  let standaloneSCount = 0;

  for (const raw of tokens) {
    const pieces = raw
      .split(/[\s,/&+\-|]+/)
      .map((p) => p.trim())
      .filter(Boolean);

    for (const piece of pieces) {
      const upper = piece.toUpperCase();
      // Ignore verbose day names when scoring compact conventions
      if (
        /^(SUN(DAY)?|MON(DAY)?|TUES?(DAY)?|WED(NESDAY)?|THURS?(DAY)?|FRI(DAY)?|SAT(URAY|URDAY)?)$/i.test(
          piece,
        )
      ) {
        continue;
      }

      if (upper === 'S') {
        standaloneSCount += 1;
      }

      if (piece === 'Sa' || US_STRONG_TOKENS_CASE_SENSITIVE.has(piece)) {
        hasUsStandard = true;
        if (upper !== 'TR') {
          hasUsExclusive = true;
        }
      } else if (US_STRONG_TOKENS_UPPER.has(upper)) {
        hasUsStandard = true;
        if (upper !== 'TR') {
          hasUsExclusive = true;
        }
      }

      if (SOUTH_ASIAN_STRONG_TOKENS.has(upper)) {
        // Distinguish "Sa" (US Saturday) from "SA" (South Asian Sun+Sat)
        if (piece !== 'Sa') {
          hasSouthAsian = true;
        }
      }
    }
  }

  if (hasSouthAsian) return 'south-asian';
  if (standaloneSCount >= 2 && !hasUsExclusive) return 'south-asian';
  if (hasUsStandard) return 'us-standard';
  return 'south-asian';
}

function sortAndDedupeDays(days: Iterable<DayCode>): DayCode[] {
  const set = new Set(days);
  return DAY_ORDER.filter((d) => set.has(d));
}

function parseCompactSegment(
  segment: string,
  convention: Exclude<DayConvention, 'auto'>,
): DayCode[] {
  const found: DayCode[] = [];
  const trimmed = segment.trim();
  if (!trimmed) return found;

  // Check US multi-character digraphs first when unambiguous or in US convention
  let idx = 0;
  while (idx < trimmed.length) {
    const two = trimmed.slice(idx, idx + 2);
    const twoLower = two.toLowerCase();

    if (
      two === 'Su' ||
      two === 'Tu' ||
      two === 'Th' ||
      two === 'Sa' ||
      (convention === 'us-standard' &&
        (twoLower === 'su' ||
          twoLower === 'tu' ||
          twoLower === 'th' ||
          twoLower === 'sa'))
    ) {
      if (twoLower === 'su') found.push('Sun');
      else if (twoLower === 'tu') found.push('Tue');
      else if (twoLower === 'th') found.push('Thu');
      else if (twoLower === 'sa') found.push('Sat');
      idx += 2;
      continue;
    }

    const ch = trimmed[idx].toUpperCase();
    if (convention === 'south-asian') {
      switch (ch) {
        case 'S':
          found.push('Sun');
          break;
        case 'M':
          found.push('Mon');
          break;
        case 'T':
          found.push('Tue');
          break;
        case 'W':
          found.push('Wed');
          break;
        case 'R':
          found.push('Thu');
          break;
        case 'F':
          found.push('Fri');
          break;
        case 'A':
          found.push('Sat');
          break;
        case 'U':
          found.push('Sun');
          break;
        default:
          return [];
      }
    } else {
      switch (ch) {
        case 'U':
          found.push('Sun');
          break;
        case 'M':
          found.push('Mon');
          break;
        case 'T':
          found.push('Tue');
          break;
        case 'W':
          found.push('Wed');
          break;
        case 'R':
          found.push('Thu');
          break;
        case 'F':
          found.push('Fri');
          break;
        case 'S':
          found.push('Sat');
          break;
        case 'A':
          found.push('Sat');
          break;
        default:
          return [];
      }
    }
    idx += 1;
  }

  return found;
}

/**
 * Parses verbose day lists ("Sun, Tue", "Mon/Wed/Fri", "Thursday")
 * and compact tokens ("ST", "MW", "RA", "SR", "TA", "MWF", "TR", "TuTh", etc.).
 */
export function parseDayTokens(
  str: string,
  convention: Exclude<DayConvention, 'auto'>,
): DayCode[] {
  if (!str) return [];

  const collected: DayCode[] = [];
  let remainder = str;

  for (const { regex, day } of VERBOSE_DAY_PATTERNS) {
    regex.lastIndex = 0;
    if (regex.test(remainder)) {
      collected.push(day);
      remainder = remainder.replace(regex, ' ');
    }
  }

  const pieces = remainder
    .split(/[\s,/&+\-|;()[\]]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  for (const piece of pieces) {
    // Only treat pure letter tokens as compact day codes
    if (!/^[A-Za-z]{1,7}$/.test(piece)) continue;
    const parsed = parseCompactSegment(piece, convention);
    for (const d of parsed) {
      collected.push(d);
    }
  }

  return sortAndDedupeDays(collected);
}

export function formatMinutes(min: number): string {
  const clamped = ((Math.round(min) % 1440) + 1440) % 1440;
  const hour24 = Math.floor(clamped / 60);
  const minute = clamped % 60;
  const meridiem = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${meridiem}`;
}

export function formatTimeRange(startMin: number, endMin: number): string {
  return `${formatMinutes(startMin)} - ${formatMinutes(endMin)}`;
}

export function slotsOverlap(a: MeetingSlot, b: MeetingSlot): boolean {
  return a.day === b.day && a.startMin < b.endMin && b.startMin < a.endMin;
}

export function sectionsOverlap(a: Section, b: Section): boolean {
  for (const slotA of a.meetings) {
    for (const slotB of b.meetings) {
      if (slotsOverlap(slotA, slotB)) {
        return true;
      }
    }
  }
  return false;
}

export function classifyTimeWindow(
  startMin: number,
  endMin: number,
): TimeWindowId {
  const windowIds: TimeWindowId[] = ['morning', 'noon', 'afternoon', 'evening'];
  let bestId: TimeWindowId = 'morning';
  let bestOverlap = -1;

  for (const id of windowIds) {
    const win = TIME_WINDOWS[id];
    const overlap = Math.min(endMin, win.endMin) - Math.max(startMin, win.startMin);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestId = id;
    }
  }

  if (bestOverlap > 0) return bestId;

  const midpoint = (startMin + endMin) / 2;
  if (midpoint < TIME_WINDOWS.morning.endMin) return 'morning';
  if (midpoint < TIME_WINDOWS.noon.endMin) return 'noon';
  if (midpoint < TIME_WINDOWS.afternoon.endMin) return 'afternoon';
  return 'evening';
}

export function normalizeCourseCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/^([A-Z]+)-(\d)/, '$1$2');
}
