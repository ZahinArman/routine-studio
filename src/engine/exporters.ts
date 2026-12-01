import type { DayCode, MeetingSlot, ScoredRoutine } from '../types/advising';

const DAY_TO_WEEKDAY: Record<DayCode, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function formatTime12h(minutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)));
  const h24 = Math.floor(clamped / 60);
  const m = clamped % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

function formatSlotLine(slot: MeetingSlot): string {
  const timeRange = `${formatTime12h(slot.startMin)} - ${formatTime12h(slot.endMin)}`;
  const kindPart = slot.kind ? ` [${slot.kind}]` : '';
  const roomPart = slot.room ? ` · Room ${slot.room}` : '';
  return `  - ${slot.day} ${timeRange}${kindPart}${roomPart}`;
}

/**
 * Formats a scored routine into a readable plain-text summary suitable for clipboard/notes.
 */
export function formatRoutineAsText(routine: ScoredRoutine): string {
  const { breakdown, sections, equivalentAlternatesByCourse } = routine;
  const lines: string[] = [];

  const activeDaysText =
    breakdown.activeDays.length > 0 ? breakdown.activeDays.join(', ') : 'None';

  lines.push(
    `Routine Score: ${breakdown.total}/100 | ${breakdown.dayCount} ${
      breakdown.dayCount === 1 ? 'day' : 'days'
    }/wk (${activeDaysText}) | Avg gap: ${breakdown.avgGapMinutes}m`
  );
  lines.push(
    `Subscores — Days: ${breakdown.daysScore} | Faculty: ${breakdown.facultyScore} | Time: ${breakdown.timeScore} | Breaks: ${breakdown.breaksScore}`
  );

  if (breakdown.summaryTags.length > 0) {
    lines.push(`Highlights: ${breakdown.summaryTags.join(' · ')}`);
  }

  lines.push('');
  lines.push('Courses:');

  for (const section of sections) {
    const facultyLabel =
      section.faculty && section.faculty.trim().length > 0 ? section.faculty.trim() : 'TBA';
    lines.push(
      `${section.courseCode} - ${section.courseTitle} (Section ${section.sectionCode}) | Faculty: ${facultyLabel}`
    );

    if (section.meetings.length === 0) {
      lines.push('  - Meeting time: TBA');
    } else {
      for (const slot of section.meetings) {
        lines.push(formatSlotLine(slot));
      }
    }

    const alternates = equivalentAlternatesByCourse[section.courseCode];
    if (alternates && alternates.length > 0) {
      const altCodes = alternates.map((a) => a.sectionCode).join(', ');
      lines.push(`  * Equivalent time-slot alternates: ${altCodes}`);
    }
  }

  return lines.join('\n');
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldIcsLine(line: string): string {
  if (line.length <= 75) return line;
  const chunks: string[] = [line.slice(0, 75)];
  let pos = 75;
  while (pos < line.length) {
    chunks.push(' ' + line.slice(pos, pos + 74));
    pos += 74;
  }
  return chunks.join('\r\n');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatIcsLocalDateTime(date: Date, totalMinutes: number): string {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hours = pad2(Math.floor(totalMinutes / 60));
  const mins = pad2(totalMinutes % 60);
  return `${year}${month}${day}T${hours}${mins}00`;
}

function formatIcsUtcTimestamp(date: Date): string {
  return (
    `${date.getUTCFullYear()}` +
    `${pad2(date.getUTCMonth() + 1)}` +
    `${pad2(date.getUTCDate())}T` +
    `${pad2(date.getUTCHours())}` +
    `${pad2(date.getUTCMinutes())}` +
    `${pad2(date.getUTCSeconds())}Z`
  );
}

function firstOccurrenceOnOrAfter(startDate: Date, targetDay: DayCode): Date {
  const base = new Date(
    startDate.getFullYear(),
    startDate.getMonth(),
    startDate.getDate(),
    0,
    0,
    0,
    0
  );
  const targetWeekday = DAY_TO_WEEKDAY[targetDay];
  const offset = (targetWeekday - base.getDay() + 7) % 7;
  base.setDate(base.getDate() + offset);
  return base;
}

function sanitizeUidToken(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '-');
}

/**
 * Generates an RFC 5545 iCalendar (.ics) string for all weekly meeting slots in the routine.
 */
export function generateRoutineIcs(
  routine: ScoredRoutine,
  semesterStartDate: Date = new Date()
): string {
  const dtStamp = formatIcsUtcTimestamp(new Date());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//University Advising Planner//Schedule Export//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  for (const section of routine.sections) {
    const facultyLabel =
      section.faculty && section.faculty.trim().length > 0 ? section.faculty.trim() : 'TBA';

    section.meetings.forEach((slot, idx) => {
      const firstDate = firstOccurrenceOnOrAfter(semesterStartDate, slot.day);
      const dtStart = formatIcsLocalDateTime(firstDate, slot.startMin);
      const dtEnd = formatIcsLocalDateTime(firstDate, slot.endMin);
      const uid = `${sanitizeUidToken(section.id)}-${slot.day}-${slot.startMin}-${idx}@advising-planner`;
      const summary = `${section.courseCode} (${section.sectionCode}) - ${section.courseTitle}`;
      const descriptionParts = [`Faculty: ${facultyLabel}`];
      if (slot.kind) {
        descriptionParts.push(`Type: ${slot.kind}`);
      }

      lines.push('BEGIN:VEVENT');
      lines.push(foldIcsLine(`UID:${uid}`));
      lines.push(`DTSTAMP:${dtStamp}`);
      lines.push(`DTSTART:${dtStart}`);
      lines.push(`DTEND:${dtEnd}`);
      lines.push('RRULE:FREQ=WEEKLY;COUNT=14');
      lines.push(foldIcsLine(`SUMMARY:${escapeIcsText(summary)}`));
      if (slot.room && slot.room.trim().length > 0) {
        lines.push(foldIcsLine(`LOCATION:${escapeIcsText(slot.room.trim())}`));
      }
      lines.push(foldIcsLine(`DESCRIPTION:${escapeIcsText(descriptionParts.join(' | '))}`));
      lines.push('END:VEVENT');
    });
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
