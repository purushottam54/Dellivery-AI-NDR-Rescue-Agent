const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_NAMES_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface IstDateInfo {
  dateStr: string; // YYYY-MM-DD in IST
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  dayOfWeek: number; // 0 = Sunday, 6 = Saturday
  dayNameShort: string;
  isSunday: boolean;
}

/**
 * Converts a UTC Date (or current time) + dayOffset into an IST calendar date.
 * All delivery scheduling rules operate in IST (Asia/Kolkata, UTC+05:30).
 * After midnight IST (e.g. 00:15 IST), dayOffset=1 is the next calendar day.
 */
export function getIstDate(baseDate: Date = new Date(), dayOffset = 0): IstDateInfo {
  const istMs = baseDate.getTime() + IST_OFFSET_MS + dayOffset * 86_400_000;
  const ist = new Date(istMs);

  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const day = ist.getUTCDate();
  const dayOfWeek = ist.getUTCDay();

  return {
    dateStr: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    year,
    month,
    day,
    dayOfWeek,
    dayNameShort: DAY_NAMES_SHORT[dayOfWeek],
    isSunday: dayOfWeek === 0,
  };
}

/**
 * Computes dayOffset in IST from baseDate to a target (year, month, day).
 */
export function diffIstDays(
  baseDate: Date,
  targetYear: number,
  targetMonth: number,
  targetDay: number
): number {
  const today = getIstDate(baseDate, 0);
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  const targetUtc = Date.UTC(targetYear, targetMonth - 1, targetDay);
  return Math.round((targetUtc - todayUtc) / 86_400_000);
}

/**
 * Returns all valid re-attempt dates from today to 3 days ahead in IST, excluding Sunday.
 */
export function getValidReattemptDates(baseDate: Date = new Date()): IstDateInfo[] {
  const valid: IstDateInfo[] = [];
  for (let offset = 0; offset <= 3; offset++) {
    const info = getIstDate(baseDate, offset);
    if (!info.isSunday) {
      valid.push(info);
    }
  }
  return valid;
}

/**
 * Checks whether dayOffset is within [0, 3] and does not land on a Sunday in IST.
 */
export function validateReattemptDay(
  dayOffset: number,
  baseDate: Date = new Date()
):
  | { valid: true; dateStr: string }
  | {
      valid: false;
      reason: "out_of_range" | "sunday";
      dateStr: string;
      validDates: IstDateInfo[];
    } {
  const info = getIstDate(baseDate, dayOffset);
  const validDates = getValidReattemptDates(baseDate);
  if (dayOffset < 0 || dayOffset > 3) {
    return { valid: false, reason: "out_of_range", dateStr: info.dateStr, validDates };
  }
  if (info.isSunday) {
    return { valid: false, reason: "sunday", dateStr: info.dateStr, validDates };
  }
  return { valid: true, dateStr: info.dateStr };
}
