import type {
  CourseIndexItem,
  DayCode,
  DayConvention,
  MeetingSlot,
  PdfIndexResult,
  Section,
  SelectedCoursesExtraction,
} from '../types/advising';
import {
  TIME_RANGE_GLOBAL_PATTERN,
  TIME_RANGE_PATTERN,
  detectDayConvention,
  formatTimeRange,
  normalizeCourseCode,
  parseDayTokens,
  parseTimeRange,
} from './timeAndDays';

type ColumnRole =
  | 'courseCode'
  | 'courseTitle'
  | 'sectionCode'
  | 'faculty'
  | 'day'
  | 'time'
  | 'schedule'
  | 'room'
  | 'seats'
  | 'credits';

interface RawTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  fontHeight: number;
  hasLeadingSpace: boolean;
  hasTrailingSpace: boolean;
}

interface TextCell {
  text: string;
  xStart: number;
  xEnd: number;
}

interface VisualRow {
  pageNum: number;
  y: number;
  rawText: string;
  items: RawTextItem[];
  cells: TextCell[];
}

interface ColumnDef {
  role: ColumnRole;
  xStart: number;
  xEnd: number;
  rangeStart: number;
  rangeEnd: number;
}

interface ColumnSchema {
  columns: ColumnDef[];
  hasFacultyColumn: boolean;
  hasSectionColumn: boolean;
}

interface PdfPageText {
  pageNum: number;
  rows: VisualRow[];
}

interface PdfDocumentLike {
  numPages: number;
  getPage(pageNumber: number): Promise<{
    getTextContent(): Promise<{
      items: Array<{
        str?: string;
        transform?: number[];
        width?: number;
      }>;
    }>;
  }>;
  destroy?: () => Promise<void> | void;
}

export interface PdfParseOptions {
  onProgress?: (currentPage: number, totalPages: number) => void;
}

const ROW_Y_TOLERANCE = 3.5;
const MAX_SAMPLE_ROWS = 15;

// Tabular mode (dedicated Sec column): keeps LAW0421-101, PHRM101-L, ENG_9503 intact
const TABULAR_COURSE_CODE_REGEX =
  /\b([A-Z]{2,6}(?:[_ -]?\d{3,4}[A-Z]?)(?:-(?:\d{2,4}|[A-Z]))?)\b/;

// Headerless mode: handles both inline CSE220-01 and standalone LAW0421-101 / PHRM101-L
const HEADERLESS_COURSE_CODE_REGEX =
  /\b([A-Z]{2,6}[_ -]?\d{3,4}[A-Z]?)(?:-([A-Z0-9]{1,4}))?\b/;

const NON_FACULTY_TOKENS = new Set([
  '',
  '-',
  '--',
  'N/A',
  'NA',
  'TBA',
  'T.B.A',
  'TBD',
  'STAFF',
  'NONE',
  'TO BE ANNOUNCED',
  'OPEN',
  'CLOSED',
]);

function cleanRoomArtifacts(raw: string): string {
  return raw
    .replace(/\u00A0/g, ' ')
    .replace(/[\u00D0\u00F0]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function toUint8ArrayCopy(source: File | Uint8Array): Promise<Uint8Array> {
  if (source instanceof Uint8Array) {
    return new Uint8Array(source);
  }
  const buffer = await source.arrayBuffer();
  return new Uint8Array(buffer);
}

async function openPdfDocument(
  source: File | Uint8Array,
): Promise<PdfDocumentLike> {
  const data = await toUint8ArrayCopy(source);
  const isVitestOrNode =
    typeof window === 'undefined' ||
    Boolean(
      (import.meta as unknown as { env?: { VITEST?: unknown } }).env?.VITEST,
    );

  if (isVitestOrNode) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loadingTask = pdfjs.getDocument({
      data,
      isEvalSupported: false,
      useSystemFonts: true,
    } as unknown as Parameters<typeof pdfjs.getDocument>[0]);
    return (await loadingTask.promise) as unknown as PdfDocumentLike;
  }

  const pdfjs = await import('pdfjs-dist');
  const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
  const loadingTask = pdfjs.getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: true,
  } as unknown as Parameters<typeof pdfjs.getDocument>[0]);
  return (await loadingTask.promise) as unknown as PdfDocumentLike;
}

function estimateItemEnd(item: RawTextItem): number {
  const trimmedLen = item.str.trim().length;
  const fallbackWidth = trimmedLen * item.fontHeight * 0.48;
  return item.x + (item.width > 0 ? item.width : fallbackWidth);
}

/**
 * Joins sorted PDF text runs while respecting kerning vs. real word spaces.
 * Prevents "C"+"ourse" -> "C ourse" and "10"+":"+"10" -> "10 : 10".
 */
function joinTextItems(items: RawTextItem[]): string {
  if (items.length === 0) return '';
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let acc = '';
  let prev: RawTextItem | null = null;
  let prevEnd = 0;

  for (const curr of sorted) {
    const text = curr.str.replace(/\u00A0/g, ' ').trim();
    if (!text) continue;

    if (!prev) {
      acc = text;
      prev = curr;
      prevEnd = estimateItemEnd(curr);
      continue;
    }

    const gap = curr.x - prevEnd;
    const isPunctuationJoin =
      /^[:.,;)\]]/.test(text) || /[:(\[]$/.test(prev.str.trim());
    const tightThreshold = isPunctuationJoin
      ? Math.max(prev.fontHeight * 0.35, 2.5)
      : Math.max(prev.fontHeight * 0.22, 1.5);
    const shouldJoinDirectly =
      gap <= tightThreshold && !prev.hasTrailingSpace && !curr.hasLeadingSpace;

    acc = shouldJoinDirectly ? `${acc}${text}` : `${acc} ${text}`;
    prev = curr;
    prevEnd = Math.max(prevEnd, estimateItemEnd(curr));
  }

  return acc.replace(/\s+/g, ' ').trim();
}

function mergeItemsIntoCells(sortedItems: RawTextItem[]): TextCell[] {
  if (sortedItems.length === 0) return [];
  const groups: Array<{ items: RawTextItem[]; xStart: number; xEnd: number }> = [];

  for (const item of sortedItems) {
    const text = item.str.replace(/\u00A0/g, ' ').trim();
    if (!text) continue;

    const itemEnd = estimateItemEnd(item);
    const lastGroup = groups[groups.length - 1];
    const lastItem = lastGroup?.items[lastGroup.items.length - 1];
    const cellSplitGap = lastItem
      ? Math.max(lastItem.fontHeight * 0.9, 6.5)
      : 6.5;

    if (lastGroup && item.x - lastGroup.xEnd <= cellSplitGap) {
      lastGroup.items.push(item);
      lastGroup.xEnd = Math.max(lastGroup.xEnd, itemEnd);
    } else {
      groups.push({
        items: [item],
        xStart: item.x,
        xEnd: itemEnd,
      });
    }
  }

  return groups
    .map((g) => ({
      text: joinTextItems(g.items),
      xStart: g.xStart,
      xEnd: g.xEnd,
    }))
    .filter((c) => c.text.length > 0);
}

function buildVisualRows(
  pageNum: number,
  rawItems: RawTextItem[],
): VisualRow[] {
  if (rawItems.length === 0) return [];

  const sortedByY = [...rawItems].sort((a, b) => b.y - a.y || a.x - b.x);
  const rowGroups: Array<{ anchorY: number; items: RawTextItem[] }> = [];

  for (const item of sortedByY) {
    const lastGroup = rowGroups[rowGroups.length - 1];
    if (lastGroup && Math.abs(item.y - lastGroup.anchorY) <= ROW_Y_TOLERANCE) {
      lastGroup.items.push(item);
    } else {
      rowGroups.push({ anchorY: item.y, items: [item] });
    }
  }

  return rowGroups.map((group) => {
    const items = [...group.items].sort((a, b) => a.x - b.x);
    const cells = mergeItemsIntoCells(items);
    const rawText = cells.map((c) => c.text).join(' ').trim();
    return {
      pageNum,
      y: group.anchorY,
      rawText,
      items,
      cells,
    };
  });
}

async function extractPageRows(
  pdf: PdfDocumentLike,
  pageNum: number,
): Promise<PdfPageText> {
  const page = await pdf.getPage(pageNum);
  const content = await page.getTextContent();
  const items: RawTextItem[] = [];

  for (const raw of content.items) {
    if (!raw.str || !raw.transform) continue;
    const normalizedStr = raw.str.replace(/\u00A0/g, ' ');
    if (!normalizedStr.trim()) continue;

    const [a = 1, b = 0, c = 0, d = 1, x = 0, y = 0] = raw.transform;
    // Skip rotated text items such as diagonal watermarks ("Not for selfish")
    if (
      Math.abs(b) > Math.max(0.15, Math.abs(a) * 0.12) ||
      Math.abs(c) > Math.max(0.15, Math.abs(d) * 0.12)
    ) {
      continue;
    }

    const scaleX = Math.hypot(a, b);
    const scaleY = Math.hypot(c, d);
    const fontHeight = Math.max(scaleY, scaleX, 8);

    items.push({
      str: normalizedStr,
      x,
      y,
      width: raw.width ?? 0,
      fontHeight,
      hasLeadingSpace: /^\s/.test(normalizedStr),
      hasTrailingSpace: /\s$/.test(normalizedStr),
    });
  }

  return {
    pageNum,
    rows: buildVisualRows(pageNum, items),
  };
}

function classifyHeaderCell(text: string): ColumnRole | null {
  const clean = text.replace(/[:.#]/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  if (/^(course\s*(code|id|no)?|code|subject(\s*code)?|crse)$/i.test(clean)) {
    return 'courseCode';
  }
  if (/^(course\s*(name|title)|title|subject\s*name|description)$/i.test(clean)) {
    return 'courseTitle';
  }
  if (/^(sec(tion)?(\s*(no|id|code))?)$/i.test(clean)) {
    return 'sectionCode';
  }
  if (
    /^(faculty(\s*(name|initial))?|instructor|teacher|initial(s)?|fac(\s*initial)?|lecturer|prof(essor)?)$/i.test(
      clean,
    )
  ) {
    return 'faculty';
  }
  if (/^(day(s)?|schedule\s*day(s)?)$/i.test(clean)) {
    return 'day';
  }
  if (/^(time(\s*slot)?|slot|timing|hours|class\s*time|period)$/i.test(clean)) {
    return 'time';
  }
  if (/^(schedule|days?\s*[&/,]?\s*times?|class\s*schedule)$/i.test(clean)) {
    return 'schedule';
  }
  if (/^(room(\s*(no|id|number))?|location|building|venue|rm)$/i.test(clean)) {
    return 'room';
  }
  if (
    /^(seat(s)?(\s*avail(able)?)?|cap(acity)?|enrolled|avail(able)?|status|rem(aining)?)$/i.test(
      clean,
    )
  ) {
    return 'seats';
  }
  if (/^(cr(edit)?s?|credit\s*hours?)$/i.test(clean)) {
    return 'credits';
  }
  return null;
}

function detectHeaderSchema(row: VisualRow): ColumnSchema | null {
  if (row.cells.length < 3) return null;

  const detected: Array<{ role: ColumnRole; xStart: number; xEnd: number }> = [];
  const usedRoles = new Set<ColumnRole>();

  for (const cell of row.cells) {
    const role = classifyHeaderCell(cell.text);
    if (role && !usedRoles.has(role)) {
      usedRoles.add(role);
      detected.push({ role, xStart: cell.xStart, xEnd: cell.xEnd });
    }
  }

  if (detected.length < 3) return null;
  if (
    !usedRoles.has('courseCode') &&
    !usedRoles.has('time') &&
    !usedRoles.has('schedule')
  ) {
    return null;
  }

  detected.sort((a, b) => a.xStart - b.xStart);

  const columns: ColumnDef[] = detected.map((col, idx) => {
    const prev = detected[idx - 1];
    let rangeStart = -Infinity;
    if (idx > 0 && prev) {
      const gap = col.xStart - prev.xEnd;
      rangeStart =
        gap > 4
          ? Math.max(prev.xEnd + 1, col.xStart - Math.min(16, gap * 0.4))
          : Math.max(prev.xStart + 8, col.xStart - 8);
    }
    return {
      role: col.role,
      xStart: col.xStart,
      xEnd: col.xEnd,
      rangeStart,
      rangeEnd: Infinity,
    };
  });

  for (let i = 0; i < columns.length - 1; i++) {
    columns[i].rangeEnd = columns[i + 1].rangeStart;
  }

  return {
    columns,
    hasFacultyColumn: usedRoles.has('faculty'),
    hasSectionColumn: usedRoles.has('sectionCode'),
  };
}

function isBoilerplateRow(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed) return true;
  if (/^page\s+\d+(\s+of\s+\d+)?$/i.test(trimmed)) return true;
  if (/^(generated|printed)\s+(on|from)\b/i.test(trimmed)) return true;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
  if (/^[a-z0-9.-]+\.(live|edu|com|org)(\/.*)?$/i.test(trimmed)) return true;
  if (
    /^(course\s+offering|offered\s+courses|class\s+schedule|semester|spring|summer|fall)\b/i.test(
      trimmed,
    ) &&
    !TIME_RANGE_PATTERN.test(trimmed)
  ) {
    return true;
  }
  return false;
}

function normalizeFaculty(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  const upper = cleaned.toUpperCase();
  if (NON_FACULTY_TOKENS.has(upper)) return null;
  if (/^T\.?B\.?[AD]\d*$/i.test(upper)) return null;
  return cleaned;
}

function detectMeetingKind(
  text: string,
  fallback: MeetingSlot['kind'] = 'lecture',
): MeetingSlot['kind'] {
  if (/\blab\b|\blaboratory\b/i.test(text)) return 'lab';
  if (/\btut(orial)?\b/i.test(text)) return 'tutorial';
  return fallback;
}

function extractRoomToken(text: string): string | undefined {
  const cleaned = cleanRoomArtifacts(text);
  const labeled = cleaned.match(/\b(?:Room|Rm)\s*[:#-]?\s*([A-Z0-9-]{2,10})\b/i);
  if (labeled) return labeled[1].toUpperCase();

  const codeLike = cleaned.match(/\b([A-Z]{1,4}-?\d{2,4}[A-Z]?)\b/);
  if (codeLike) return codeLike[1].toUpperCase();

  return undefined;
}

function buildMeetingSlotsForRange(
  days: DayCode[],
  range: { startMin: number; endMin: number },
  room: string | undefined,
  kind: MeetingSlot['kind'],
): MeetingSlot[] {
  return days.map((day) => ({
    day,
    startMin: range.startMin,
    endMin: range.endMin,
    ...(room ? { room } : {}),
    ...(kind ? { kind } : {}),
  }));
}

function extractDaysNearTimeRange(
  prefix: string,
  suffix: string,
  convention: Exclude<DayConvention, 'auto'>,
): DayCode[] {
  const cleanPrefix = prefix.replace(/[|:;]+/g, ' ').trim();
  const prefixTokens = cleanPrefix.split(/\s+/).filter(Boolean);
  const trailingCandidates: string[] = [];

  for (let i = prefixTokens.length - 1; i >= 0; i--) {
    const tok = prefixTokens[i].replace(/[,/&-]+/g, ' ').trim();
    if (!tok) continue;
    const isDayLike = tok
      .split(/\s+/)
      .every(
        (sub) =>
          /^(Sun(day)?|Mon(day)?|Tues?(day)?|Wed(nesday)?|Thurs?(day)?|Fri(day)?|Sat(urday)?)$/i.test(
            sub,
          ) ||
          (/^[A-Z]{1,6}$/.test(sub) && parseDayTokens(sub, convention).length > 0) ||
          /^(Su|Tu|Th|Sa|TuTh|TTh)$/.test(sub),
      );
    if (isDayLike) {
      trailingCandidates.unshift(tok);
    } else {
      break;
    }
  }

  if (trailingCandidates.length > 0) {
    const parsed = parseDayTokens(trailingCandidates.join(' '), convention);
    if (parsed.length > 0) return parsed;
  }

  const cleanSuffix = suffix.replace(/[|:;]+/g, ' ').trim();
  const suffixTokens = cleanSuffix.split(/\s+/).filter(Boolean);
  const leadingCandidates: string[] = [];

  for (const rawTok of suffixTokens) {
    const tok = rawTok.replace(/[,/&-]+/g, ' ').trim();
    if (!tok) continue;
    const isDayLike = tok
      .split(/\s+/)
      .every(
        (sub) =>
          /^(Sun(day)?|Mon(day)?|Tues?(day)?|Wed(nesday)?|Thurs?(day)?|Fri(day)?|Sat(urday)?)$/i.test(
            sub,
          ) ||
          (/^[A-Z]{1,6}$/.test(sub) && parseDayTokens(sub, convention).length > 0) ||
          /^(Su|Tu|Th|Sa|TuTh|TTh)$/.test(sub),
      );
    if (isDayLike) {
      leadingCandidates.push(tok);
    } else {
      break;
    }
  }

  if (leadingCandidates.length > 0) {
    return parseDayTokens(leadingCandidates.join(' '), convention);
  }

  return [];
}

function parseMultiSlotText(
  text: string,
  convention: Exclude<DayConvention, 'auto'>,
  fallbackRoom?: string,
  fallbackKind: MeetingSlot['kind'] = 'lecture',
  strictDayProximity = false,
): MeetingSlot[] {
  const matches = [...text.matchAll(TIME_RANGE_GLOBAL_PATTERN)];
  if (matches.length === 0) return [];

  const slots: MeetingSlot[] = [];
  let prevEnd = 0;

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const matchStart = m.index ?? 0;
    const matchEnd = matchStart + m[0].length;
    const nextStart =
      i + 1 < matches.length ? (matches[i + 1].index ?? text.length) : text.length;

    const range = parseTimeRange(m[0]);
    if (!range) {
      prevEnd = matchEnd;
      continue;
    }

    const prefix = text.slice(prevEnd, matchStart);
    const suffix = text.slice(matchEnd, nextStart);

    let days: DayCode[];
    if (strictDayProximity) {
      days = extractDaysNearTimeRange(prefix, suffix, convention);
    } else {
      days = parseDayTokens(prefix, convention);
      if (days.length === 0) {
        days = parseDayTokens(suffix, convention);
      }
    }

    const room = extractRoomToken(suffix) ?? fallbackRoom;
    const kind = detectMeetingKind(`${prefix} ${suffix}`, fallbackKind);

    if (days.length > 0) {
      slots.push(...buildMeetingSlotsForRange(days, range, room, kind));
    }

    prevEnd = matchEnd;
  }

  return slots;
}

function parseSeparatedSchedule(
  dayStr: string,
  timeStr: string,
  roomStr: string,
  convention: Exclude<DayConvention, 'auto'>,
  rowContext: string,
): MeetingSlot[] {
  const cleanRoom = cleanRoomArtifacts(roomStr);
  const defaultKind = detectMeetingKind(`${dayStr} ${timeStr} ${cleanRoom} ${rowContext}`);

  const timeChunks = timeStr
    .split(/\s*[/;]\s*|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (timeChunks.length > 1) {
    const dayChunks = dayStr
      .split(/\s*[/;]\s*|\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const roomChunks = cleanRoom
      .split(/\s*[/;]\s*|\n+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const slots: MeetingSlot[] = [];
    for (let i = 0; i < timeChunks.length; i++) {
      const tChunk = timeChunks[i];
      const range = parseTimeRange(tChunk);
      if (!range) continue;

      const dChunk =
        dayChunks.length === timeChunks.length
          ? dayChunks[i]
          : (dayChunks[0] ?? dayStr);
      let days = parseDayTokens(tChunk.replace(TIME_RANGE_PATTERN, ''), convention);
      if (days.length === 0) {
        days = parseDayTokens(dChunk, convention);
      }
      const rChunk =
        roomChunks.length === timeChunks.length
          ? roomChunks[i]
          : (cleanRoom || undefined);
      const kind = detectMeetingKind(`${dChunk} ${tChunk} ${rChunk ?? ''}`, defaultKind);
      if (days.length > 0) {
        slots.push(...buildMeetingSlotsForRange(days, range, rChunk, kind));
      }
    }
    if (slots.length > 0) return slots;
  }

  if ([...timeStr.matchAll(TIME_RANGE_GLOBAL_PATTERN)].length > 1) {
    const multi = parseMultiSlotText(
      timeStr,
      convention,
      cleanRoom || undefined,
      defaultKind,
    );
    if (multi.length > 0) return multi;
  }

  const range = parseTimeRange(timeStr);
  if (!range) return [];

  let days = parseDayTokens(dayStr, convention);
  if (days.length === 0) {
    days = parseDayTokens(timeStr.replace(TIME_RANGE_PATTERN, ''), convention);
  }
  if (days.length === 0) return [];

  const room = cleanRoom || extractRoomToken(timeStr);
  return buildMeetingSlotsForRange(days, range, room, defaultKind);
}

function mapRowToColumns(
  row: VisualRow,
  schema: ColumnSchema,
): Partial<Record<ColumnRole, string>> {
  const buckets: Partial<Record<ColumnRole, RawTextItem[]>> = {};

  for (const item of row.items) {
    if (!item.str.trim()) continue;

    let targetCol = schema.columns.find(
      (col) => item.x >= col.rangeStart && item.x < col.rangeEnd,
    );
    if (!targetCol) {
      targetCol = schema.columns[schema.columns.length - 1];
    }

    const list = buckets[targetCol.role] ?? [];
    list.push(item);
    buckets[targetCol.role] = list;
  }

  const result: Partial<Record<ColumnRole, string>> = {};
  for (const [role, items] of Object.entries(buckets) as Array<
    [ColumnRole, RawTextItem[]]
  >) {
    result[role] = joinTextItems(items);
  }
  return result;
}

interface ParsedRowOutcome {
  section?: Section;
  continuationSlots?: MeetingSlot[];
  wrappedFacultyFragment?: string;
  wrappedRoomFragment?: string;
}

function parseTabularRow(
  row: VisualRow,
  schema: ColumnSchema,
  convention: Exclude<DayConvention, 'auto'>,
  lastSection: Section | null,
  lastRowInfo: { pageNum: number; y: number } | null,
): ParsedRowOutcome {
  const cols = mapRowToColumns(row, schema);
  const rawCode = cols.courseCode?.trim() ?? '';

  const codeMatch = schema.hasSectionColumn
    ? rawCode.match(TABULAR_COURSE_CODE_REGEX)
    : rawCode.match(HEADERLESS_COURSE_CODE_REGEX);

  const dayStr = cols.day ?? '';
  const timeStr = cols.time ?? '';
  const scheduleStr = cols.schedule ?? '';
  const roomStr = cleanRoomArtifacts(cols.room ?? '');

  const meetings = scheduleStr
    ? parseMultiSlotText(
        scheduleStr,
        convention,
        roomStr || undefined,
        detectMeetingKind(row.rawText),
      )
    : parseSeparatedSchedule(dayStr, timeStr, roomStr, convention, row.rawText);

  if (!codeMatch) {
    // Check for wrapped faculty/room continuation on the row immediately below lastSection
    if (
      lastSection &&
      meetings.length === 0 &&
      lastRowInfo &&
      lastRowInfo.pageNum === row.pageNum &&
      Math.abs(lastRowInfo.y - row.y) <= 18
    ) {
      const facFrag = cols.faculty?.trim() ?? '';
      const hasOtherData = Boolean(cols.sectionCode || cols.seats || cols.time || cols.day || cols.schedule);
      const outcome: ParsedRowOutcome = {};

      if (!hasOtherData && facFrag && /^[A-Za-z]{1,6}$/.test(facFrag)) {
        outcome.wrappedFacultyFragment = facFrag;
      }
      if (!hasOtherData && roomStr) {
        outcome.wrappedRoomFragment = roomStr;
      }
      if (outcome.wrappedFacultyFragment || outcome.wrappedRoomFragment) {
        return outcome;
      }
    }

    if (lastSection && meetings.length > 0) {
      return { continuationSlots: meetings };
    }
    return {};
  }

  let courseCode: string;
  let sectionFromCode: string | undefined;

  if (schema.hasSectionColumn) {
    courseCode = normalizeCourseCode(codeMatch[1]);
  } else {
    const base = codeMatch[1];
    const suffix = codeMatch[2];
    if (suffix && (suffix === 'L' || suffix.length >= 3)) {
      courseCode = normalizeCourseCode(`${base}-${suffix}`);
    } else {
      courseCode = normalizeCourseCode(base);
      sectionFromCode = suffix;
    }
  }

  const sectionCode =
    cols.sectionCode?.trim() || sectionFromCode || '01';
  const courseTitle = cols.courseTitle?.trim() || courseCode;
  const faculty = schema.hasFacultyColumn
    ? normalizeFaculty(cols.faculty)
    : null;
  const credits = cols.credits ? Number.parseFloat(cols.credits) : undefined;
  const seatsInfo = cols.seats?.trim() || undefined;

  if (meetings.length === 0) {
    return {};
  }

  return {
    section: {
      id: `${courseCode}-${sectionCode}-${row.pageNum}-${Math.round(row.y)}`,
      courseCode,
      courseTitle,
      sectionCode,
      faculty,
      meetings,
      ...(Number.isFinite(credits) ? { credits } : {}),
      ...(seatsInfo ? { seatsInfo } : {}),
      rawRow: row.rawText,
    },
  };
}

function parseHeaderlessRow(
  row: VisualRow,
  convention: Exclude<DayConvention, 'auto'>,
  lastSection: Section | null,
): ParsedRowOutcome {
  const line = row.rawText;
  if (isBoilerplateRow(line)) return {};

  const timeMatches = [...line.matchAll(TIME_RANGE_GLOBAL_PATTERN)];
  if (timeMatches.length === 0) return {};

  const firstTimeIdx = timeMatches[0].index ?? 0;
  const lastMatch = timeMatches[timeMatches.length - 1];
  const lastTimeEnd = (lastMatch.index ?? 0) + lastMatch[0].length;

  const prefixText = line.slice(0, firstTimeIdx);
  const scheduleRegion = line.slice(firstTimeIdx);
  const suffixText = line.slice(lastTimeEnd);

  const sanitizedPrefix = prefixText.replace(
    /\b(?:Room|Rm|Hall|Bldg)\s*[:#-]?\s*[A-Z0-9-]+\b/gi,
    ' ',
  );
  const codeMatch = sanitizedPrefix.match(HEADERLESS_COURSE_CODE_REGEX);

  let meetings = parseMultiSlotText(
    line,
    convention,
    undefined,
    detectMeetingKind(line),
    true,
  );
  if (meetings.length === 0) {
    meetings = parseMultiSlotText(
      scheduleRegion,
      convention,
      undefined,
      detectMeetingKind(line),
      true,
    );
  }

  if (!codeMatch) {
    if (lastSection && meetings.length > 0) {
      return { continuationSlots: meetings };
    }
    return {};
  }

  if (meetings.length === 0) return {};

  const baseCode = codeMatch[1];
  const codeSuffix = codeMatch[2];
  let courseCode = normalizeCourseCode(baseCode);
  let sectionCode = '';

  if (codeSuffix) {
    if (codeSuffix === 'L' || codeSuffix.length >= 3) {
      courseCode = normalizeCourseCode(`${baseCode}-${codeSuffix}`);
    } else {
      sectionCode = codeSuffix;
    }
  }

  const afterCodePrefix = prefixText.slice(
    (codeMatch.index ?? 0) + codeMatch[0].length,
  );

  const secExplicit = afterCodePrefix.match(
    /\bSec(?:tion)?\s*[:#-]?\s*([A-Z0-9]{1,4})\b/i,
  );
  let remainingForTitle = afterCodePrefix;

  if (!sectionCode && secExplicit) {
    sectionCode = secExplicit[1];
    remainingForTitle = remainingForTitle.replace(secExplicit[0], ' ');
  }

  if (!sectionCode) {
    const bracketSec = remainingForTitle.match(/[[(]([A-Z0-9]{1,3})[\])]/);
    if (bracketSec) {
      sectionCode = bracketSec[1];
      remainingForTitle = remainingForTitle.replace(bracketSec[0], ' ');
    }
  }

  if (!sectionCode) {
    const numericSec = remainingForTitle.match(/\b(\d{1,2}[A-Z]?)\b/);
    if (numericSec) {
      sectionCode = numericSec[1];
      remainingForTitle = remainingForTitle.replace(numericSec[0], ' ');
    }
  }

  if (!sectionCode) sectionCode = '01';

  let faculty: string | null = null;
  const titledFaculty = line.match(
    /\b((?:Dr|Prof)\.?\s+[A-Z][a-zA-Z.-]+(?:\s+[A-Z][a-zA-Z.-]+)?)\b/,
  );
  if (titledFaculty) {
    faculty = normalizeFaculty(titledFaculty[1]);
    remainingForTitle = remainingForTitle.replace(titledFaculty[0], ' ');
  } else {
    const pipeParts = suffixText
      .split('|')
      .map((p) => p.trim())
      .filter(Boolean);
    if (pipeParts.length >= 2) {
      const candidate = pipeParts[pipeParts.length - 1];
      if (/^[A-Za-z.\s]{2,24}$/.test(candidate) && !extractRoomToken(candidate)) {
        faculty = normalizeFaculty(candidate);
      }
    }
  }

  const courseTitle =
    remainingForTitle
      .replace(/\b(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat|ST|MW|RA|SR|TA|MWF|TR|TuTh)\b/gi, ' ')
      .replace(/[|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || courseCode;

  return {
    section: {
      id: `${courseCode}-${sectionCode}-${row.pageNum}-${Math.round(row.y)}`,
      courseCode,
      courseTitle,
      sectionCode,
      faculty,
      meetings,
      rawRow: line,
    },
  };
}

function collectDayTokenCandidates(
  rows: VisualRow[],
  schema: ColumnSchema | null,
): string[] {
  const tokens: string[] = [];
  for (const row of rows) {
    if (schema) {
      const mapped = mapRowToColumns(row, schema);
      if (mapped.day) tokens.push(mapped.day);
      if (mapped.time) {
        tokens.push(mapped.time.replace(TIME_RANGE_GLOBAL_PATTERN, ' '));
      }
      if (mapped.schedule) {
        tokens.push(mapped.schedule.replace(TIME_RANGE_GLOBAL_PATTERN, ' '));
      }
    } else {
      tokens.push(row.rawText.replace(TIME_RANGE_GLOBAL_PATTERN, ' '));
    }
  }
  return tokens;
}

function formatSectionSummary(section: Section): string {
  const meetingDesc = section.meetings
    .map((m) => `${m.day} ${formatTimeRange(m.startMin, m.endMin)}`)
    .join(', ');
  const facPart = section.faculty ? ` • ${section.faculty}` : '';
  return `${section.courseCode} Sec ${section.sectionCode}${facPart} (${meetingDesc})`;
}

export function splitFacultyTokens(faculty: string | null): string[] {
  if (!faculty) return [];
  return faculty
    .split(/\s*\/\s*/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function mergeFacultyNames(
  existing: string | null,
  incoming: string | null,
): string | null {
  if (!existing) return incoming;
  if (!incoming) return existing;

  const existingParts = splitFacultyTokens(existing);
  const seen = new Set(existingParts.map((p) => p.toUpperCase()));
  const merged = [...existingParts];

  for (const part of splitFacultyTokens(incoming)) {
    const key = part.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(part);
    }
  }

  return merged.join(' / ');
}

function mergeMeetingSlots(
  existing: MeetingSlot[],
  incoming: MeetingSlot[],
): MeetingSlot[] {
  const result = existing.map((slot) => ({ ...slot }));

  for (const slot of incoming) {
    const match = result.find(
      (e) =>
        e.day === slot.day &&
        e.startMin === slot.startMin &&
        e.endMin === slot.endMin,
    );

    if (match) {
      if (slot.room) {
        if (!match.room) {
          match.room = slot.room;
        } else if (
          !match.room
            .split(/\s*\/\s*/)
            .some((r) => r.toUpperCase() === slot.room!.toUpperCase())
        ) {
          match.room = `${match.room} / ${slot.room}`;
        }
      }
      if (slot.kind === 'lab' || match.kind === 'lab') {
        match.kind = 'lab';
      } else if (slot.kind === 'tutorial') {
        match.kind = 'tutorial';
      }
    } else {
      result.push({ ...slot });
    }
  }

  return result;
}

async function streamParsedPdf(
  source: File | Uint8Array,
  convention: DayConvention,
  onSection: (section: Section, rawRow: string) => void,
  options?: PdfParseOptions,
): Promise<{
  pageCount: number;
  resolvedConvention: Exclude<DayConvention, 'auto'>;
}> {
  const pdf = await openPdfDocument(source);
  let activeSchema: ColumnSchema | null = null;
  let peekSchema: ColumnSchema | null = null;
  let pendingSection: Section | null = null;
  let pendingRawRow = '';
  let lastRowInfo: { pageNum: number; y: number } | null = null;

  let resolvedConvention: Exclude<DayConvention, 'auto'> | null =
    convention === 'auto' ? null : convention;

  const bufferedPages: PdfPageText[] = [];
  const candidateTokens: string[] = [];

  const flushPending = (): void => {
    if (pendingSection) {
      onSection(pendingSection, pendingRawRow);
      pendingSection = null;
      pendingRawRow = '';
    }
  };

  const processPage = (
    pageText: PdfPageText,
    effectiveConvention: Exclude<DayConvention, 'auto'>,
  ): void => {
    for (const row of pageText.rows) {
      if (isBoilerplateRow(row.rawText)) continue;

      const newSchema = detectHeaderSchema(row);
      if (newSchema) {
        activeSchema = newSchema;
        continue;
      }

      let parsed = activeSchema
        ? parseTabularRow(row, activeSchema, effectiveConvention, pendingSection, lastRowInfo)
        : parseHeaderlessRow(row, effectiveConvention, pendingSection);

      if (
        activeSchema &&
        !parsed.section &&
        !parsed.continuationSlots &&
        !parsed.wrappedFacultyFragment &&
        !parsed.wrappedRoomFragment
      ) {
        parsed = parseHeaderlessRow(row, effectiveConvention, pendingSection);
      }

      if (parsed.wrappedFacultyFragment || parsed.wrappedRoomFragment) {
        if (pendingSection) {
          if (parsed.wrappedFacultyFragment && pendingSection.faculty) {
            pendingSection.faculty = `${pendingSection.faculty}${parsed.wrappedFacultyFragment.toUpperCase()}`;
          }
          if (parsed.wrappedRoomFragment && pendingSection.meetings.length > 0) {
            const lastMeeting =
              pendingSection.meetings[pendingSection.meetings.length - 1];
            const combinedRoom = cleanRoomArtifacts(
              `${lastMeeting.room ?? ''} ${parsed.wrappedRoomFragment}`,
            );
            lastMeeting.room = combinedRoom;
            lastMeeting.kind = detectMeetingKind(combinedRoom, lastMeeting.kind);
          }
          pendingRawRow = `${pendingRawRow} ${row.rawText}`.trim();
          lastRowInfo = { pageNum: row.pageNum, y: row.y };
        }
        continue;
      }

      if (parsed.continuationSlots && pendingSection) {
        pendingSection.meetings = mergeMeetingSlots(
          pendingSection.meetings,
          parsed.continuationSlots,
        );
        pendingRawRow = `${pendingRawRow} | ${row.rawText}`.trim();
        lastRowInfo = { pageNum: row.pageNum, y: row.y };
        continue;
      }

      if (parsed.section) {
        flushPending();
        pendingSection = parsed.section;
        pendingRawRow = row.rawText;
        lastRowInfo = { pageNum: row.pageNum, y: row.y };
      }
    }
  };

  try {
    const maxLookaheadPages = Math.min(3, pdf.numPages);
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const pageText = await extractPageRows(pdf, pageNum);

      if (!resolvedConvention) {
        bufferedPages.push(pageText);
        for (const r of pageText.rows) {
          const h = detectHeaderSchema(r);
          if (h) peekSchema = h;
          else candidateTokens.push(...collectDayTokenCandidates([r], peekSchema));
        }

        if (candidateTokens.length >= 25 || pageNum >= maxLookaheadPages) {
          resolvedConvention = detectDayConvention(candidateTokens);
          for (const buffered of bufferedPages) {
            processPage(buffered, resolvedConvention);
          }
          bufferedPages.length = 0;
        }
      } else {
        processPage(pageText, resolvedConvention);
      }

      options?.onProgress?.(pageNum, pdf.numPages);
      if (typeof window !== 'undefined' && pageNum % 10 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    if (bufferedPages.length > 0) {
      resolvedConvention = detectDayConvention(candidateTokens);
      for (const buffered of bufferedPages) {
        processPage(buffered, resolvedConvention);
      }
      bufferedPages.length = 0;
    }

    flushPending();

    return {
      pageCount: pdf.numPages,
      resolvedConvention: resolvedConvention ?? 'south-asian',
    };
  } finally {
    await pdf.destroy?.();
  }
}

/**
 * Streams a PDF page-by-page to build a lightweight course index without keeping
 * all parsed Section objects in memory. Deduplicates repeated (course, section) rows.
 */
export async function indexPdfCatalog(
  source: File | Uint8Array,
  fileName: string,
  convention: DayConvention = 'auto',
  options?: PdfParseOptions,
): Promise<PdfIndexResult> {
  const warnings: string[] = [];
  const sampleRows: Array<{ raw: string; parsedSummary: string }> = [];
  const courseMap = new Map<
    string,
    {
      code: string;
      title: string;
      sectionKeys: Set<string>;
      faculties: Set<string>;
      hasFacultyData: boolean;
    }
  >();

  let totalSectionsScanned = 0;
  let anyFacultyData = false;

  const { pageCount, resolvedConvention } = await streamParsedPdf(
    source,
    convention,
    (sec, rawRow) => {
      let entry = courseMap.get(sec.courseCode);
      if (!entry) {
        entry = {
          code: sec.courseCode,
          title: sec.courseTitle,
          sectionKeys: new Set<string>(),
          faculties: new Set<string>(),
          hasFacultyData: false,
        };
        courseMap.set(sec.courseCode, entry);
      }

      if (entry.title === entry.code && sec.courseTitle !== sec.courseCode) {
        entry.title = sec.courseTitle;
      }

      const secKey = sec.sectionCode.trim().toUpperCase();
      if (!entry.sectionKeys.has(secKey)) {
        entry.sectionKeys.add(secKey);
        totalSectionsScanned += 1;
      }

      for (const fac of splitFacultyTokens(sec.faculty)) {
        entry.faculties.add(fac);
        entry.hasFacultyData = true;
        anyFacultyData = true;
      }

      if (sampleRows.length < MAX_SAMPLE_ROWS) {
        sampleRows.push({
          raw: rawRow,
          parsedSummary: formatSectionSummary(sec),
        });
      }
    },
    options,
  );

  if (totalSectionsScanned === 0) {
    warnings.push(
      'No course sections could be detected. Ensure the PDF contains selectable text rather than scanned images.',
    );
  }
  if (!anyFacultyData && totalSectionsScanned > 0) {
    warnings.push(
      'No faculty column or instructor names detected; faculty preferences are disabled for this sheet.',
    );
  }

  const courses: CourseIndexItem[] = [...courseMap.values()]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((entry) => ({
      code: entry.code,
      title: entry.title,
      sectionCount: entry.sectionKeys.size,
      faculties: [...entry.faculties].sort((a, b) => a.localeCompare(b)),
      hasFacultyData: entry.hasFacultyData,
    }));

  return {
    fileName,
    pageCount,
    totalSectionsScanned,
    courses,
    hasFacultyData: anyFacultyData,
    detectedConvention: resolvedConvention,
    warnings,
    sampleRows,
  };
}

/**
 * Re-reads a PDF and retains ONLY sections matching `selectedCodes`,
 * merging repeated (courseCode, sectionCode) rows (including cross-page splits)
 * while discarding all unselected course sections.
 */
export async function extractSelectedCourses(
  source: File | Uint8Array,
  selectedCodes: string[],
  convention: DayConvention = 'auto',
  options?: PdfParseOptions,
): Promise<SelectedCoursesExtraction> {
  const selectedSet = new Set(selectedCodes.map(normalizeCourseCode));
  const sectionMapByCourse: Record<string, Map<string, Section>> = {};
  for (const code of selectedSet) {
    sectionMapByCourse[code] = new Map<string, Section>();
  }

  const discardedKeys = new Set<string>();
  let anyFacultyData = false;

  await streamParsedPdf(
    source,
    convention,
    (sec) => {
      if (sec.faculty) anyFacultyData = true;

      if (selectedSet.has(sec.courseCode)) {
        const courseSections = sectionMapByCourse[sec.courseCode];
        const secKey = sec.sectionCode.trim().toUpperCase();
        const existing = courseSections.get(secKey);

        if (existing) {
          existing.meetings = mergeMeetingSlots(existing.meetings, sec.meetings);
          existing.faculty = mergeFacultyNames(existing.faculty, sec.faculty);
          if (existing.courseTitle === existing.courseCode && sec.courseTitle !== sec.courseCode) {
            existing.courseTitle = sec.courseTitle;
          }
        } else {
          courseSections.set(secKey, sec);
        }
      } else {
        discardedKeys.add(`${sec.courseCode}::${sec.sectionCode.trim().toUpperCase()}`);
      }
    },
    options,
  );

  const sectionsByCourse: Record<string, Section[]> = {};
  let retainedSectionCount = 0;

  for (const code of selectedSet) {
    const list = [...sectionMapByCourse[code].values()];
    sectionsByCourse[code] = list;
    retainedSectionCount += list.length;
  }

  return {
    sectionsByCourse,
    retainedSectionCount,
    discardedSectionCount: discardedKeys.size,
    hasFacultyData: anyFacultyData,
  };
}

/**
 * Builds a PdfIndexResult from pre-parsed or sample Section arrays,
 * sharing the exact same indexing contract as `indexPdfCatalog`.
 */
export function indexFromSections(
  sections: Section[],
  fileName: string,
  convention: DayConvention = 'south-asian',
): PdfIndexResult {
  const courseMap = new Map<
    string,
    {
      code: string;
      title: string;
      sectionCount: number;
      faculties: Set<string>;
      hasFacultyData: boolean;
    }
  >();

  let hasFacultyData = false;
  const sampleRows: Array<{ raw: string; parsedSummary: string }> = [];

  for (const rawSection of sections) {
    const code = normalizeCourseCode(rawSection.courseCode);
    let entry = courseMap.get(code);
    if (!entry) {
      entry = {
        code,
        title: rawSection.courseTitle || code,
        sectionCount: 0,
        faculties: new Set<string>(),
        hasFacultyData: false,
      };
      courseMap.set(code, entry);
    }

    entry.sectionCount += 1;
    for (const fac of splitFacultyTokens(rawSection.faculty)) {
      entry.faculties.add(fac);
      entry.hasFacultyData = true;
      hasFacultyData = true;
    }

    if (sampleRows.length < MAX_SAMPLE_ROWS) {
      sampleRows.push({
        raw: rawSection.rawRow ?? formatSectionSummary(rawSection),
        parsedSummary: formatSectionSummary(rawSection),
      });
    }
  }

  const courses: CourseIndexItem[] = [...courseMap.values()]
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((entry) => ({
      code: entry.code,
      title: entry.title,
      sectionCount: entry.sectionCount,
      faculties: [...entry.faculties].sort((a, b) => a.localeCompare(b)),
      hasFacultyData: entry.hasFacultyData,
    }));

  const warnings: string[] = [];
  if (!hasFacultyData && sections.length > 0) {
    warnings.push(
      'No faculty information present in this dataset; faculty preferences are disabled.',
    );
  }

  return {
    fileName,
    pageCount: Math.max(1, Math.ceil(sections.length / 24)),
    totalSectionsScanned: sections.length,
    courses,
    hasFacultyData,
    detectedConvention: convention === 'auto' ? 'south-asian' : convention,
    warnings,
    sampleRows,
  };
}

/**
 * Filters pre-parsed or sample Section arrays to `selectedCodes`,
 * tracking retained and discarded counts identically to `extractSelectedCourses`.
 */
export function extractFromSections(
  sections: Section[],
  selectedCodes: string[],
): SelectedCoursesExtraction {
  const selectedSet = new Set(selectedCodes.map(normalizeCourseCode));
  const sectionsByCourse: Record<string, Section[]> = {};
  for (const code of selectedSet) {
    sectionsByCourse[code] = [];
  }

  let retainedSectionCount = 0;
  let discardedSectionCount = 0;
  let hasFacultyData = false;

  for (const section of sections) {
    if (section.faculty) hasFacultyData = true;
    const normCode = normalizeCourseCode(section.courseCode);
    if (selectedSet.has(normCode)) {
      sectionsByCourse[normCode].push(section);
      retainedSectionCount += 1;
    } else {
      discardedSectionCount += 1;
    }
  }

  return {
    sectionsByCourse,
    retainedSectionCount,
    discardedSectionCount,
    hasFacultyData,
  };
}
