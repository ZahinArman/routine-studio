import { useMemo, useState } from 'react';
import { CalendarDays, Check, MapPin } from 'lucide-react';
import type { DayCode, MeetingSlot, ScoredRoutine, Section } from '../types/advising';
import '../styles/results.css';

export interface WeeklyTimetableProps {
  routine: ScoredRoutine;
  compact?: boolean;
  pinnedSectionByCourse?: Record<string, string>;
}

const ALL_DAYS: DayCode[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const DAY_LABELS: Record<DayCode, string> = {
  Sun: 'Sunday',
  Mon: 'Monday',
  Tue: 'Tuesday',
  Wed: 'Wednesday',
  Thu: 'Thursday',
  Fri: 'Friday',
  Sat: 'Saturday',
};

export function formatTimeMin(min: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(min)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatHourRail(hour: number): string {
  const normalized = ((hour % 24) + 24) % 24;
  const suffix = normalized >= 12 ? 'PM' : 'AM';
  const h12 = normalized % 12 || 12;
  return `${h12} ${suffix}`;
}

function formatTime12Short(min: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(min)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')}`;
}

function formatBlockTimeRange(startMin: number, endMin: number): string {
  return `${formatTime12Short(startMin)}–${formatTime12Short(endMin)}`;
}

export function formatMeetingsSummary(meetings: MeetingSlot[]): string {
  if (meetings.length === 0) return 'TBA';
  const groups = new Map<string, DayCode[]>();
  for (const m of meetings) {
    const key = `${m.startMin}-${m.endMin}-${m.kind ?? 'lecture'}`;
    const list = groups.get(key) ?? [];
    if (!list.includes(m.day)) list.push(m.day);
    groups.set(key, list);
  }
  const parts: string[] = [];
  for (const [key, days] of groups.entries()) {
    const [s, e, kind] = key.split('-');
    const timeStr = `${formatTimeMin(Number(s))}–${formatTimeMin(Number(e))}`;
    const kindSuffix = kind === 'lab' ? ' (Lab)' : kind === 'tutorial' ? ' (Tut)' : '';
    parts.push(`${days.join('/')} ${timeStr}${kindSuffix}`);
  }
  return parts.join('; ');
}

interface PositionedBlock {
  section: Section;
  slot: MeetingSlot;
  colorIndex: number;
  lane: number;
  laneCount: number;
}

function assignLanes(
  items: Array<{ section: Section; slot: MeetingSlot; colorIndex: number }>,
): PositionedBlock[] {
  const sorted = [...items].sort(
    (a, b) => a.slot.startMin - b.slot.startMin || a.slot.endMin - b.slot.endMin,
  );
  const laneEndTimes: number[] = [];
  const temp: Array<{ section: Section; slot: MeetingSlot; colorIndex: number; lane: number }> =
    [];

  for (const item of sorted) {
    let assignedLane = laneEndTimes.findIndex((end) => end <= item.slot.startMin);
    if (assignedLane === -1) {
      assignedLane = laneEndTimes.length;
      laneEndTimes.push(item.slot.endMin);
    } else {
      laneEndTimes[assignedLane] = item.slot.endMin;
    }
    temp.push({ ...item, lane: assignedLane });
  }

  return temp.map((item) => {
    const overlapping = temp.filter(
      (other) => other.slot.startMin < item.slot.endMin && item.slot.startMin < other.slot.endMin,
    );
    const maxLane = overlapping.reduce((acc, o) => Math.max(acc, o.lane), 0);
    return {
      ...item,
      laneCount: maxLane + 1,
    };
  });
}

export function WeeklyTimetable({
  routine,
  compact = false,
  pinnedSectionByCourse,
}: WeeklyTimetableProps) {
  const [showAllDays, setShowAllDays] = useState(false);

  const { activeDays, startHour, endHour, blocksByDay } = useMemo(() => {
    const codes = Array.from(new Set(routine.sections.map((s) => s.courseCode))).sort();
    const colorMap = new Map<string, number>();
    codes.forEach((code, idx) => colorMap.set(code, idx % 7));

    const daySet = new Set<DayCode>();
    let minStart = Infinity;
    let maxEnd = -Infinity;

    const rawByDay: Record<DayCode, Array<{ section: Section; slot: MeetingSlot; colorIndex: number }>> = {
      Sun: [],
      Mon: [],
      Tue: [],
      Wed: [],
      Thu: [],
      Fri: [],
      Sat: [],
    };

    for (const section of routine.sections) {
      const colorIndex = colorMap.get(section.courseCode) ?? 0;
      for (const slot of section.meetings) {
        daySet.add(slot.day);
        if (slot.startMin < minStart) minStart = slot.startMin;
        if (slot.endMin > maxEnd) maxEnd = slot.endMin;
        rawByDay[slot.day].push({ section, slot, colorIndex });
      }
    }

    const active = ALL_DAYS.filter((d) => daySet.has(d));
    const sHour = Number.isFinite(minStart)
      ? Math.max(7, Math.floor(minStart / 60) - 1)
      : 8;
    const eHour = Number.isFinite(maxEnd)
      ? Math.min(22, Math.ceil(maxEnd / 60) + 1)
      : 18;

    const laneBlocks: Record<DayCode, PositionedBlock[]> = {
      Sun: assignLanes(rawByDay.Sun),
      Mon: assignLanes(rawByDay.Mon),
      Tue: assignLanes(rawByDay.Tue),
      Wed: assignLanes(rawByDay.Wed),
      Thu: assignLanes(rawByDay.Thu),
      Fri: assignLanes(rawByDay.Fri),
      Sat: assignLanes(rawByDay.Sat),
    };

    return {
      activeDays: active,
      startHour: sHour,
      endHour: Math.max(sHour + 4, eHour),
      blocksByDay: laneBlocks,
    };
  }, [routine]);

  const displayedDays = useMemo(() => {
    if (showAllDays) return ALL_DAYS;
    if (activeDays.length > 0) return activeDays;
    return ALL_DAYS.slice(0, 5);
  }, [showAllDays, activeDays]);

  const hours = useMemo(() => {
    const list: number[] = [];
    for (let h = startHour; h <= endHour; h += 1) {
      list.push(h);
    }
    return list;
  }, [startHour, endHour]);

  const gridStartMin = startHour * 60;
  const totalMinutes = (endHour - startHour) * 60;
  const hourHeightPx = compact ? 36 : 52;
  const totalHeightPx = (endHour - startHour) * hourHeightPx;
  const gridColsTemplate = `56px repeat(${displayedDays.length}, minmax(${compact ? '92px' : '116px'}, 1fr))`;

  if (routine.sections.length === 0) {
    return (
      <div className="banner">
        <CalendarDays size={18} className="banner-icon" aria-hidden="true" />
        <span>No scheduled sections to display.</span>
      </div>
    );
  }

  return (
    <div className={`tt-shell${compact ? ' is-compact' : ''}`}>
      {activeDays.length < 7 && (
        <div className="tt-controls">
          <button
            type="button"
            className="btn btn-ghost btn-sm no-print"
            onClick={() => setShowAllDays((prev) => !prev)}
          >
            {showAllDays ? 'Active days only' : 'Show all 7 days'}
          </button>
        </div>
      )}

      {/* Desktop / Tablet Architectural Drafting Grid */}
      <div className="tt-scroll">
        <div className="tt-grid">
          <div className="tt-header-row" style={{ gridTemplateColumns: gridColsTemplate }}>
            <div className="tt-corner">Time</div>
            {displayedDays.map((day) => (
              <div key={day} className="tt-day-head">
                {day}
              </div>
            ))}
          </div>

          <div
            className="tt-body"
            style={{
              gridTemplateColumns: gridColsTemplate,
              height: `${totalHeightPx}px`,
            }}
          >
            <div className="tt-time-col">
              {hours.slice(0, -1).map((hour, idx) => {
                const topPct = (((hour - startHour) * 60) / totalMinutes) * 100;
                return (
                  <span
                    key={hour}
                    className={`tt-hour-label${idx === 0 ? ' is-first' : ''}`}
                    style={{ top: `${topPct}%` }}
                  >
                    {formatHourRail(hour)}
                  </span>
                );
              })}
            </div>

            {displayedDays.map((day) => (
              <div key={day} className="tt-day-col">
                {hours.slice(1, -1).map((hour) => {
                  const topPct = (((hour - startHour) * 60) / totalMinutes) * 100;
                  return (
                    <div
                      key={hour}
                      className="tt-hour-line"
                      style={{ top: `${topPct}%` }}
                    />
                  );
                })}

                {blocksByDay[day].map((item, idx) => {
                  const topPct = ((item.slot.startMin - gridStartMin) / totalMinutes) * 100;
                  const heightPct = ((item.slot.endMin - item.slot.startMin) / totalMinutes) * 100;
                  const widthPct = 100 / item.laneCount;
                  const leftPct = item.lane * widthPct;
                  const isPinned =
                    pinnedSectionByCourse?.[item.section.courseCode] === item.section.id;
                  const kindTag =
                    item.slot.kind === 'lab'
                      ? 'Lab'
                      : item.slot.kind === 'tutorial'
                        ? 'Tut'
                        : null;
                  const metaText = [item.section.faculty, item.slot.room]
                    .filter(Boolean)
                    .join(', ');

                  return (
                    <div
                      key={`${item.section.id}-${day}-${item.slot.startMin}-${idx}`}
                      className="tt-block"
                      style={{
                        top: `calc(${topPct}% + 1px)`,
                        height: `calc(${heightPct}% - 2px)`,
                        left: item.laneCount > 1 ? `calc(${leftPct}% + 2px)` : '3px',
                        right:
                          item.laneCount > 1
                            ? `calc(${100 - leftPct - widthPct}% + 2px)`
                            : '3px',
                        backgroundColor: `var(--course-${item.colorIndex}-bg)`,
                        borderColor: `var(--course-${item.colorIndex}-border)`,
                        color: `var(--course-${item.colorIndex}-ink)`,
                      }}
                    >
                      <div className="tt-block-head">
                        <span className="tt-block-code">
                          {item.section.courseCode}.{item.section.sectionCode}
                        </span>
                        {(kindTag || (isPinned && !compact)) && (
                          <span className="tt-block-head-tools">
                            {kindTag && <span className="tt-block-kind">{kindTag}</span>}
                            {isPinned && !compact && (
                              <span
                                className="tt-locked-badge"
                                title="Seat secured"
                                aria-label="Seat secured"
                              >
                                <Check size={11} aria-hidden="true" />
                              </span>
                            )}
                          </span>
                        )}
                      </div>

                      <span className="tt-block-time">
                        {formatBlockTimeRange(item.slot.startMin, item.slot.endMin)}
                      </span>

                      {!compact && metaText && (
                        <span className="tt-block-meta">{metaText}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Mobile Stacked Day Agenda Fallback (< 640px) */}
      {!compact && (
        <div className="tt-mobile-agenda">
          {displayedDays.map((day) => {
            const blocks = blocksByDay[day];
            if (blocks.length === 0) return null;
            return (
              <div key={day} className="tt-agenda-day">
                <h3 className="tt-agenda-title">{DAY_LABELS[day]}</h3>
                <ul className="tt-agenda-list">
                  {blocks.map((item, idx) => {
                    const isPinned =
                      pinnedSectionByCourse?.[item.section.courseCode] === item.section.id;
                    const kindTag =
                      item.slot.kind === 'lab'
                        ? 'Lab'
                        : item.slot.kind === 'tutorial'
                          ? 'Tut'
                          : null;
                    return (
                      <li
                        key={`${item.section.id}-${day}-${idx}`}
                        className="tt-agenda-item"
                        style={{
                          backgroundColor: `var(--course-${item.colorIndex}-bg)`,
                          borderColor: `var(--course-${item.colorIndex}-border)`,
                          color: `var(--course-${item.colorIndex}-ink)`,
                        }}
                      >
                        <div className="tt-agenda-info">
                          <div className="tt-agenda-code">
                            <span>
                              {item.section.courseCode}.{item.section.sectionCode}
                            </span>
                            {kindTag && <span className="tt-block-kind">{kindTag}</span>}
                            {isPinned && (
                              <span className="tt-locked-badge" aria-label="Seat secured">
                                <Check size={11} aria-hidden="true" />
                              </span>
                            )}
                          </div>
                          <div className="tt-agenda-time">
                            {formatBlockTimeRange(item.slot.startMin, item.slot.endMin)}
                          </div>
                          {(item.section.faculty || item.slot.room) && (
                            <div className="tt-agenda-meta">
                              {item.section.faculty ?? ''}
                              {item.section.faculty && item.slot.room ? ', ' : ''}
                              {item.slot.room ? (
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
                                  <MapPin size={12} aria-hidden="true" />
                                  <span>{item.slot.room}</span>
                                </span>
                              ) : null}
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
