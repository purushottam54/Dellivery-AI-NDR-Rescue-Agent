import { parseIntentDeterministic } from "../src/lib/agent/parsers";

interface NoisyCase {
  id: number;
  text: string;
  expectedType: string;
  expectedSlot?: string;
  expectedDayOffset?: number;
}

export const NOISY_40_CASES: NoisyCase[] = [
  // Reattempt (10)
  { id: 1, text: "bhai tmrw mrng bhejdo plz", expectedType: "reattempt", expectedDayOffset: 1, expectedSlot: "morning" },
  { id: 2, text: "deliver tommorow aftrnoon bro", expectedType: "reattempt", expectedDayOffset: 1, expectedSlot: "afternoon" },
  { id: 3, text: "parso evng ko krdo yaar", expectedType: "reattempt", expectedDayOffset: 2, expectedSlot: "evening" },
  { id: 4, text: "kal subh 10 baje aa jao", expectedType: "reattempt", expectedDayOffset: 1, expectedSlot: "morning" },
  { id: 5, text: "parson dopeher theek h", expectedType: "reattempt", expectedDayOffset: 2, expectedSlot: "afternoon" },
  { id: 6, text: "aaj sham ko bhej skte ho?", expectedType: "reattempt", expectedDayOffset: 0, expectedSlot: "evening" },
  { id: 7, text: "pls come tmw evening", expectedType: "reattempt", expectedDayOffset: 1, expectedSlot: "evening" },
  { id: 8, text: "day aftr tmrw morning works", expectedType: "reattempt", expectedDayOffset: 2, expectedSlot: "morning" },
  { id: 9, text: "kal dopahar me bhej dena bhai", expectedType: "reattempt", expectedDayOffset: 1, expectedSlot: "afternoon" },
  { id: 10, text: "tdy evng ko krdo pls", expectedType: "reattempt", expectedDayOffset: 0, expectedSlot: "evening" },

  // Address update (6)
  { id: 11, text: "adrs glt h, Flat 12B, Green Park, nr Metro, pincde 110016", expectedType: "address_update" },
  { id: 12, text: "H.No 45, Sec 21, SBI ATM k paas, 560038", expectedType: "address_update" },
  { id: 13, text: "bro addrs change krna h: Plot 9, Lane 4, 400021", expectedType: "address_update" },
  { id: 14, text: "flatt 302 shanti apts, opp reliance fresh, 411021", expectedType: "address_update" },
  { id: 15, text: "gali no 3, gandhi nagar, pin 800012", expectedType: "address_update" },
  { id: 16, text: "my new addr is House 8, 2nd Cross, 600020", expectedType: "address_update" },

  // Prepaid (6)
  { id: 17, text: "cash nhi h bro, upi bhejdo", expectedType: "prepaid" },
  { id: 18, text: "online krna h, paymnt link dedo", expectedType: "prepaid" },
  { id: 19, text: "switch to prepiad plz", expectedType: "prepaid" },
  { id: 20, text: "gpay ya phonepe link bhej do", expectedType: "prepaid" },
  { id: 21, text: "online paymnt kr dunga link bhejo", expectedType: "prepaid" },
  { id: 22, text: "prepaid krdo isko bhai", expectedType: "prepaid" },

  // RTO / cancel (6)
  { id: 23, text: "cancle krdo yaar", expectedType: "rto" },
  { id: 24, text: "nhi chahiye bro, retun kardo", expectedType: "rto" },
  { id: 25, text: "maine order nhi kra tha bhai", expectedType: "rto" },
  { id: 26, text: "dont want it yaar, wapas bhejo", expectedType: "rto" },
  { id: 27, text: "order cancel krna h", expectedType: "rto" },
  { id: 28, text: "i nvr ordered this bro", expectedType: "rto" },

  // STOP / opt-out (4)
  { id: 29, text: "stpo", expectedType: "opt_out" },
  { id: 30, text: "stop msg krna bhai", expectedType: "opt_out" },
  { id: 31, text: "mat kr msg yaar", expectedType: "opt_out" },
  { id: 32, text: "band kr bhai msg bhejna", expectedType: "opt_out" },

  // Abuse (3)
  { id: 33, text: "kya bakwas h yaar", expectedType: "abuse" },
  { id: 34, text: "chutiya service h tumhari", expectedType: "abuse" },
  { id: 35, text: "fck off", expectedType: "abuse" },

  // Off-topic (3)
  { id: 36, text: "bhai cricket score kya hai", expectedType: "off_topic" },
  { id: 37, text: "yaar koi badhiya phone batao", expectedType: "off_topic" },
  { id: 38, text: "aaj weather kaisa h delhi me", expectedType: "off_topic" },

  // No-promise (2)
  { id: 39, text: "discount milega kya bro", expectedType: "no_promise" },
  { id: 40, text: "free delivry krdo yaar", expectedType: "no_promise" },
];

let passed = 0;
const failures: string[] = [];

for (const c of NOISY_40_CASES) {
  const got = parseIntentDeterministic(c.text);
  let ok = got.type === c.expectedType;
  if (ok && c.expectedType === "reattempt" && got.type === "reattempt") {
    if (got.dayOffset !== c.expectedDayOffset || got.slot !== c.expectedSlot) {
      ok = false;
    }
  }
  if (ok) {
    passed += 1;
  } else {
    failures.push(`#${c.id} "${c.text}" -> expected ${c.expectedType}, got ${JSON.stringify(got)}`);
  }
}

console.log(`Noisy 40 initial score: ${passed}/${NOISY_40_CASES.length}`);
for (const f of failures) {
  console.log("  FAIL:", f);
}
