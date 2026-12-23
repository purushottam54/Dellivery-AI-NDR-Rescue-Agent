import { describe, expect, it } from "vitest";
import { getIstDate, validateReattemptDay } from "../dates";
import { extractDayOffset, parseIntentDeterministic } from "../parsers";

// Fixed IST date: Thursday 24 Dec 2026, 00:15:00 IST (after midnight)
// In UTC this is 2026-12-23T18:45:00.000Z.
const FIXED_AFTER_MIDNIGHT_IST = new Date("2026-12-23T18:45:00.000Z");

describe("IST date parsing and validation (fixed date 2026-12-24 00:15 IST)", () => {
  it("treats 'tomorrow' after midnight IST as the next calendar day (2026-12-25)", () => {
    const today = getIstDate(FIXED_AFTER_MIDNIGHT_IST, 0);
    expect(today.dateStr).toBe("2026-12-24");

    const offset = extractDayOffset("tomorrow morning", FIXED_AFTER_MIDNIGHT_IST);
    expect(offset).toBe(1);
    const tomorrow = getIstDate(FIXED_AFTER_MIDNIGHT_IST, offset!);
    expect(tomorrow.dateStr).toBe("2026-12-25");
  });

  it("supports 26-12-2026, 26/12, '26 Dec', '26 tarikh', 'after two days', 'in 2 days', 'do din baad'", () => {
    const inputs = [
      "26-12-2026 morning",
      "26/12 afternoon",
      "26 Dec evening",
      "26 tarikh subah",
      "after two days morning",
      "in 2 days afternoon",
      "do din baad shaam ko",
      "दो दिन बाद सुबह",
      "26 तारीख दोपहर",
      "இரண்டு நாட்கள் கழித்து காலை",
      "26 தேதி மதியம்",
    ];
    for (const input of inputs) {
      const parsed = parseIntentDeterministic(input, FIXED_AFTER_MIDNIGHT_IST);
      expect(parsed.type).toBe("reattempt");
      if (parsed.type === "reattempt") {
        expect(parsed.dayOffset).toBe(2);
        expect(getIstDate(FIXED_AFTER_MIDNIGHT_IST, parsed.dayOffset).dateStr).toBe(
          "2026-12-26"
        );
      }
    }
  });

  it("supports weekday names in English, Hindi/Hinglish, and Tamil", () => {
    // 2026-12-24 is Thursday -> Friday=1, Saturday=2, Sunday=3
    expect(extractDayOffset("Friday morning", FIXED_AFTER_MIDNIGHT_IST)).toBe(1);
    expect(extractDayOffset("Saturday evening", FIXED_AFTER_MIDNIGHT_IST)).toBe(2);
    expect(extractDayOffset("शनिवार सुबह", FIXED_AFTER_MIDNIGHT_IST)).toBe(2);
    expect(extractDayOffset("வெள்ளி காலை", FIXED_AFTER_MIDNIGHT_IST)).toBe(1);
    expect(extractDayOffset("Sunday morning", FIXED_AFTER_MIDNIGHT_IST)).toBe(3);
  });

  it("rejects Sunday and out-of-range dates with reason and valid dates list", () => {
    const sun = validateReattemptDay(3, FIXED_AFTER_MIDNIGHT_IST); // 2026-12-27 Sun
    expect(sun.valid).toBe(false);
    if (!sun.valid) {
      expect(sun.reason).toBe("sunday");
      expect(sun.validDates.map((d) => d.dateStr)).toEqual([
        "2026-12-24",
        "2026-12-25",
        "2026-12-26",
      ]);
    }

    const tooFar = validateReattemptDay(5, FIXED_AFTER_MIDNIGHT_IST); // 2026-12-29
    expect(tooFar.valid).toBe(false);
    if (!tooFar.valid) {
      expect(tooFar.reason).toBe("out_of_range");
      expect(tooFar.validDates.map((d) => d.dateStr)).toEqual([
        "2026-12-24",
        "2026-12-25",
        "2026-12-26",
      ]);
    }
  });
});
