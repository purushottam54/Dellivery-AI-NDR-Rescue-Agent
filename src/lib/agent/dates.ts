const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface IstDateInfo {
  dateStr: string; // YYYY-MM-DD in IST
  dayOfWeek: number; // 0 = Sunday, 6 = Saturday
  isSunday: boolean;
}

/**
 * Converts a UTC Date (or current time) + dayOffset into an IST calendar date.
 * All delivery scheduling rules operate in IST (Asia/Kolkata, UTC+05:30).
 */
export function getIstDate(baseDate: Date = new Date(), dayOffset = 0): IstDateInfo {
  const istMs = baseDate.getTime() + IST_OFFSET_MS + dayOffset * 86_400_000;
  const ist = new Date(istMs);

  const year = ist.getUTCFullYear();
  const month = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");
  const dayOfWeek = ist.getUTCDay();

  return {
    dateStr: `${year}-${month}-${day}`,
    dayOfWeek,
    isSunday: dayOfWeek === 0,
  };
}

/**
 * Checks whether dayOffset is within [0, 3] and does not land on a Sunday in IST.
 */
export function validateReattemptDay(
  dayOffset: number,
  baseDate: Date = new Date()
): { valid: true; dateStr: string } | { valid: false; reason: "out_of_range" | "sunday"; dateStr: string } {
  const info = getIstDate(baseDate, dayOffset);
  if (dayOffset < 0 || dayOffset > 3) {
    return { valid: false, reason: "out_of_range", dateStr: info.dateStr };
  }
  if (info.isSunday) {
    return { valid: false, reason: "sunday", dateStr: info.dateStr };
  }
  return { valid: true, dateStr: info.dateStr };
}
