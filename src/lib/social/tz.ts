// Wall-clock time in a named time zone, from Intl alone.
//
// The calendar draws in one zone (the device's, or the one picked in
// Settings) while each post keeps the zone it was planned in, so the same
// instant has to turn into a day and an hour in either, and a day and an hour
// picked in a zone has to turn back into an instant. date-fns 2 has no zones.

export interface WallTime {
  year: number;
  /** 1 to 12. */
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export interface ZonedTime extends WallTime {
  /** 0 is Sunday, as Date.getDay. */
  weekday: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let found = formatters.get(zone);
  if (!found) {
    found = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      weekday: 'short',
    });
    formatters.set(zone, found);
  }
  return found;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** False for a name this engine doesn't know. */
export function isTimeZone(zone: string): boolean {
  try {
    formatter(zone).format(0);
    return true;
  } catch {
    return false;
  }
}

/** Every zone this engine knows, for the Settings list. */
export function allTimeZones(): string[] {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  if (supported) {
    try {
      return supported('timeZone');
    } catch {
      // Older engines.
    }
  }
  return ['UTC', deviceTimeZone()];
}

export function zoned(utc: number, zone: string): ZonedTime {
  const parts = formatter(zone).formatToParts(new Date(utc));
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return {
    year: Number(value('year')),
    month: Number(value('month')),
    day: Number(value('day')),
    hour: Number(value('hour')) % 24,
    minute: Number(value('minute')),
    weekday: WEEKDAYS[value('weekday')] ?? 0,
  };
}

/** Minutes the zone is ahead of UTC at that instant. */
export function zoneOffset(utc: number, zone: string): number {
  const wall = zoned(utc, zone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const floored = Math.floor(utc / 60_000) * 60_000;
  return Math.round((asUtc - floored) / 60_000);
}

/**
 * The instant a wall-clock time in `zone` stands for. A time the clocks skip
 * in spring comes out an hour later; a time they pass twice in autumn comes
 * out as the first.
 */
export function fromZoned(wall: WallTime, zone: string): number {
  const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const day = 24 * 60 * 60_000;
  const before = zoneOffset(guess - day, zone);
  const after = zoneOffset(guess + day, zone);
  // No change of clocks within a day either side: the one offset is right.
  if (before === after) return guess - before * 60_000;
  const normal = new Date(guess);
  const wanted = [normal.getUTCFullYear(), normal.getUTCMonth() + 1, normal.getUTCDate(), normal.getUTCHours(), normal.getUTCMinutes()].join(':');
  const candidates = [guess - before * 60_000, guess - after * 60_000];
  const valid = candidates.filter((candidate) => {
    const back = zoned(candidate, zone);
    return [back.year, back.month, back.day, back.hour, back.minute].join(':') === wanted;
  });
  // Passed twice: the first. Skipped: the reading an hour later.
  return valid.length > 0 ? Math.min(...valid) : Math.max(...candidates);
}

/** YYYY-MM-DD for the day `utc` falls on in `zone`. */
export function dayKey(utc: number, zone: string): string {
  const { year, month, day } = zoned(utc, zone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseDayKey(key: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** A calendar date moved by whole days, without touching any zone. */
export function addCalendarDays(date: { year: number; month: number; day: number }, days: number): { year: number; month: number; day: number } {
  const moved = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: moved.getUTCFullYear(), month: moved.getUTCMonth() + 1, day: moved.getUTCDate() };
}

/** 0 is Sunday. */
export function weekdayOf(date: { year: number; month: number; day: number }): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Midnight of the day `utc` falls on, in `zone`. */
export function startOfDay(utc: number, zone: string): number {
  const wall = zoned(utc, zone);
  return fromZoned({ year: wall.year, month: wall.month, day: wall.day, hour: 0, minute: 0 }, zone);
}

/** The same wall-clock time `days` days later in `zone`. */
export function addDays(utc: number, days: number, zone: string): number {
  const wall = zoned(utc, zone);
  const date = addCalendarDays(wall, days);
  return fromZoned({ ...date, hour: wall.hour, minute: wall.minute }, zone);
}

/** Midnight on the first day of the week `utc` is in. */
export function startOfWeek(utc: number, zone: string, weekStartsOn: 0 | 1): number {
  const wall = zoned(utc, zone);
  const back = (wall.weekday - weekStartsOn + 7) % 7;
  const date = addCalendarDays(wall, -back);
  return fromZoned({ ...date, hour: 0, minute: 0 }, zone);
}

export function startOfMonth(utc: number, zone: string): number {
  const wall = zoned(utc, zone);
  return fromZoned({ year: wall.year, month: wall.month, day: 1, hour: 0, minute: 0 }, zone);
}

/** The first of the month `months` after the one `utc` is in. */
export function addMonths(utc: number, months: number, zone: string): number {
  const wall = zoned(utc, zone);
  const index = wall.year * 12 + (wall.month - 1) + months;
  return fromZoned({ year: Math.floor(index / 12), month: (index % 12) + 1, day: 1, hour: 0, minute: 0 }, zone);
}

/** Minutes after midnight in `zone`. */
export function minuteOfDay(utc: number, zone: string): number {
  const wall = zoned(utc, zone);
  return wall.hour * 60 + wall.minute;
}

/** The short name a zone goes by right now, such as CET or GMT+1. */
export function zoneLabel(zone: string, at = Date.now()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' }).formatToParts(new Date(at));
    return parts.find((part) => part.type === 'timeZoneName')?.value ?? zone;
  } catch {
    return zone;
  }
}

/** A zone's name for people: Europe/Amsterdam reads "Amsterdam". */
export function zoneCity(zone: string): string {
  const last = zone.split('/').pop() ?? zone;
  return last.replace(/_/g, ' ');
}
