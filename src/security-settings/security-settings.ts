/**
 * Platform-wide sign-out times and the first-day sending cap, set in Admin Web.
 *
 * Read by the session services and the limit check, so it is a plain function over a query runner
 * rather than an injected service. A short cache keeps it off the hot path; applying a change clears
 * it on this server at once, and any other server follows within the cache time.
 */
export interface SecuritySettings {
  /** The app signs out after this many minutes without use. Null: never for idleness. */
  appIdleMinutes: number | null;
  /** The app signs out this many hours after signing in, whatever happens. */
  appSessionHours: number;
  /** Admin Web signs out after this many minutes without use. Null: never for idleness. */
  staffIdleMinutes: number | null;
  /** When on, a new customer can send at most `firstDayCapMinor` in the first 24 hours. */
  firstDayCapEnabled: boolean;
  firstDayCapMinor: string;
  /** How staff get the code that finishes their sign-in. */
  staffCodeBy: 'EMAIL' | 'SMS' | 'BOTH';
  version: number;
}

/** Used only where the settings table does not exist (isolated unit tests): the old behaviour. */
const WITHOUT_TABLE: SecuritySettings = {
  appIdleMinutes: null,
  appSessionHours: 1,
  staffIdleMinutes: null,
  firstDayCapEnabled: false,
  firstDayCapMinor: '2000000',
  staffCodeBy: 'EMAIL',
  version: 0,
};

interface Source {
  query?: unknown;
}
interface Row {
  app_idle_minutes: number;
  app_session_hours: number;
  staff_idle_minutes: number;
  first_day_cap_enabled: boolean;
  first_day_cap_minor: string;
  staff_code_by: 'EMAIL' | 'SMS' | 'BOTH';
  version: number;
}

const CACHE_MS = 10_000;
const cache = new WeakMap<object, { at: number; value: SecuritySettings }>();

export async function readSecuritySettings(
  source: Source,
  options: { fresh?: boolean } = {},
): Promise<SecuritySettings> {
  const known = cache.get(source);
  if (!options.fresh && known && Date.now() - known.at < CACHE_MS) return known.value;
  if (typeof source.query !== 'function') return WITHOUT_TABLE;
  let value = WITHOUT_TABLE;
  try {
    const rows = (await (source as { query: (sql: string) => Promise<Row[]> }).query(
      `SELECT app_idle_minutes, app_session_hours, staff_idle_minutes, first_day_cap_enabled,
              first_day_cap_minor::text AS first_day_cap_minor, staff_code_by, version
         FROM security_settings WHERE id = 1`,
    )) as Row[] | undefined;
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (row && typeof row.app_idle_minutes === 'number')
      value = {
        appIdleMinutes: row.app_idle_minutes,
        appSessionHours: row.app_session_hours,
        staffIdleMinutes: row.staff_idle_minutes,
        firstDayCapEnabled: row.first_day_cap_enabled,
        firstDayCapMinor: row.first_day_cap_minor,
        staffCodeBy: row.staff_code_by,
        version: row.version,
      };
  } catch (error) {
    if ((error as { code?: string }).code !== '42P01') throw error;
  }
  cache.set(source, { at: Date.now(), value });
  return value;
}

export function forgetSecuritySettings(source: object): void {
  cache.delete(source);
}

/** Activity is written at most once a minute, so a minute of grace keeps an active person in. */
export function idleTooLong(lastSeenAt: Date, minutes: number | null, now: Date): boolean {
  return minutes !== null && now.getTime() - lastSeenAt.getTime() > (minutes + 1) * 60_000;
}
