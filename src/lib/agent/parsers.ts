import type { DeliverySlot } from "@/lib/tms/types";
import type { ClassifiedIntent, Language } from "./types";

/**
 * Normalizes language from TMS preferred_language into one of the 4 supported codes.
 */
export function normalizeLanguage(lang: string | null | undefined): Language {
  const v = (lang ?? "").trim().toLowerCase();
  if (v === "hi" || v === "hindi") return "hi";
  if (v === "ta" || v === "tamil") return "ta";
  if (v === "hinglish") return "hinglish";
  return "en";
}

/**
 * Detects the language of an incoming customer message so replies match
 * what the customer actually types (e.g. Hinglish gets Hinglish).
 * Returns null for short ambiguous inputs like "yes", "ok", "STOP", or "560038".
 */
export function detectMessageLanguage(text: string): Language | null {
  const t = text.trim();
  if (!t) return null;

  if (/[\u0900-\u097F]/.test(t)) return "hi";
  if (/[\u0B80-\u0BFF]/.test(t)) return "ta";

  const lower = t.toLowerCase();
  if (
    /\b(kal|parso|parson|aaj|subah|subh|dopahar|dopehar|dopeher|shaam|sham|haan|han|nahi|nhi|bhai|yaar|krdo|karo|kardo|bhejdo|bhejo|theek|chahiye|ghar|paas|galat|glt|sahi|kya|mein|hoon|hai|aap|mujhe|mera|maine|wapas|band|mat|pagal|bekaar|bekar|dimaag|jeeta|kaun|paisa|krna|dunga|milega|batao|kaisa|isko|tumhari)\b/i.test(
      lower
    )
  ) {
    return "hinglish";
  }

  if (
    /\b(deliver|tomorrow|tmrw|tommorow|morning|afternoon|evening|address|wrong|cancel|return|switch|prepaid|send|please|refund|discount|useless|idiot|cricket|recommend)\b/i.test(
      lower
    )
  ) {
    return "en";
  }

  return null;
}

/**
 * 1. STOP / opt-out check (highest priority, applies in every state).
 */
export function isStopMessage(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (!t) return false;
  if (
    t === "stop" ||
    t === "stpo" ||
    t === "sotp" ||
    t === "unsubscribe" ||
    t === "opt out" ||
    t === "opt-out"
  ) {
    return true;
  }
  return /\b(stop\s+(bhejna|msg|message|msgs|karo)|bhejna\s+band\s+karo|band\s+kr\b.*\b(msg|message|bhejna)|message\s+band\s+karo|mat\s+(bhejo|kr\s+msg|kar\s+msg)|do\s+not\s+message|don't\s+message)\b/i.test(
    t
  );
}

/**
 * 2. Abuse check across en, hinglish, hi, ta.
 */
export function isAbuseMessage(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (!t) return false;
  const patterns = [
    /\b(idiot|idiots|useless|stupid|moron|scam|fraud|bastard|fuck|fck|fk\s+off|shit|bullshit|shut\s*up|waste\s+of\s+time|wasting\s+my\s+time|worst\s+company|go\s+to\s+hell)\b/i,
    /\b(pagal|bekaar|bekar|bakwas|bewakoof|dimaag\s+mat\s+khao|kamina|chutiya|harami|pareshan\s+mat)\b/i,
    /(बेकार|पागल|परेशान\s*मत|बकवास|दिमाग\s*मत)/,
    /(பயனற்ற|தொல்லை\s*செய்யாதீர்கள்|முட்டாள்)/,
  ];
  return patterns.some((re) => re.test(t));
}

/**
 * Detects whether a message contains phone numbers or address/pincode PII.
 * Messages matching this must NEVER be sent to any LLM.
 */
export function containsPii(text: string): boolean {
  // Indian mobile numbers with optional +91/0 and spaces/dashes/dots
  if (/(?:\+?91[\s.-]?|0)?[6-9](?:[\s.-]?\d){9}\b/.test(text)) return true;
  // Explicit 5-6 digit postal codes
  if (/\b\d{5,6}\b/.test(text)) return true;
  // Address markers, street/building abbreviations, and common typos
  if (
    /\b(pincode|pin\s*code|pincde|pin|adrs|addr|addres|address|flat|flatt|house|hno|h\.no|plot|sector|sec|lane|cross|nagar|colony|apartments|aprtment|apt|bldg|building|floor|flr|block|blk|gali|mohalla|chowk|chauk|marg|road|rd|street|landmark|near|nr|opp|opposite|behind)\b/i.test(
      text
    ) ||
    /(पिनकोड|பின்கோடு|के\s+पास|அருகில்|\bke\s+paas\b)/i.test(text)
  ) {
    return true;
  }
  return false;
}

/**
 * Parses an address message deterministically in code (never via LLM).
 */
export function parseAddressMessage(text: string): {
  line1?: string;
  landmark?: string;
  pincode?: string;
  rawPincode?: string;
} {
  // Look for a 5 or 6 digit number as the pincode candidate
  const pinMatches = text.match(/\b\d{5,6}\b/g);
  const rawPincode = pinMatches ? pinMatches[pinMatches.length - 1] : undefined;
  const validPincode =
    rawPincode && /^[1-9]\d{5}$/.test(rawPincode) ? rawPincode : undefined;

  // If the message is just a pincode correction (e.g. "Sorry, 411021 hai" or "மன்னிக்கவும், 641012")
  const strippedNoPin = text
    .replace(/\b\d{5,6}\b/g, "")
    .replace(/(sorry|माफ़\s*कीजिए|மன்னிக்கவும்|pincode|pin|पिनकोड|பின்கோடு|it\s+is|hai|है|[,.:।])/gi, "")
    .trim();

  if (rawPincode && strippedNoPin.length < 6) {
    return {
      pincode: validPincode,
      rawPincode,
    };
  }

  // Strip leading intro phrases like "The address is wrong. It is " / "Address galat hai. " / "पता गलत है।" / "முகவரி தவறு."
  let cleaned = text
    .replace(
      /^(the\s+address\s+is\s+wrong\.?\s*(it\s+is)?|house\s+no\s+is\s+missing\.?\s*(full\s+address:)?|address\s+galat\s+hai\.?|ghar\s+ka\s+number\s+missing\s+tha\.?|पता\s+गलत\s+है[।.]?|घर\s+का\s+नंबर\s+नहीं\s+था[।.]?|முகவரி\s+தவறு\.?)\s*/i,
      ""
    )
    .trim();

  // Extract landmark if present
  let landmark: string | undefined;
  const landmarkPatterns = [
    /(?:,\s*|\s+)near\s+([^,]+?)(?:,\s*(?:pincode|pin)\b|\s+\d{5,6}|$)/i,
    /(?:,\s*|\s+)landmark\s+([^,]+?)(?:,\s*(?:pincode|pin)\b|,\s*\d{5,6}|\s+\d{5,6}|$)/i,
    /(?:,\s*|\s+)([^,]+?)\s+ke\s+paas(?:\s*,|\s+|$)/i,
    /(?:,\s*|\s+)([^,]+?)\s+के\s+पास(?:\s*,|\s+|$)/,
    /(?:,\s*|\s+)([^,]+?)\s+அருகில்(?:\s*,|\s+|$)/,
  ];

  for (const re of landmarkPatterns) {
    const m = cleaned.match(re);
    if (m && m[1]) {
      landmark = m[1].trim();
      cleaned = cleaned.replace(m[0], ",").trim();
      break;
    }
  }

  // Remove trailing pincode clause from line1
  const cleanedLine1 = cleaned
    .replace(/,?\s*(?:pincode|pin\s*code|pin|पिनकोड|பின்கோடு)\s*[:\-]?\s*\d{5,6}.*$/i, "")
    .replace(/,?\s*\d{5,6}\s*$/, "")
    .replace(/,+$/, "")
    .trim();

  const line1 = cleanedLine1 || undefined;

  return {
    line1,
    landmark,
    pincode: validPincode,
    rawPincode,
  };
}

export function parseConfirmation(text: string): "yes" | "no" | null {
  const t = text.trim().toLowerCase();
  if (
    /^(yes|yep|yeah|ok|okay|sure|confirm|correct|yes,?\s*correct|haan|han|haan\s+sahi\s+hai|sahi\s+hai|हाँ|हाँ,?\s*सही\s+है|जी\s*हाँ|ஆம்|ஆம்,?\s*சரி|சரி)$/i.test(
      t
    )
  ) {
    return "yes";
  }
  if (/^(no|nope|nah|wrong|cancel|nahi|नहीं|गलत|இல்லை)$/i.test(t)) {
    return "no";
  }
  return null;
}

function extractDayOffset(t: string): number | undefined {
  if (
    /\b(day\s+afte?r\s+to?m(or?r?ow|rw|w)|parso|parson)\b/i.test(t) ||
    /परसों|நாளை\s*மறுநாள்/.test(t)
  ) {
    return 2;
  }
  if (
    /\b(to?m+or+o+w|tommorow|tmrw|tmw|kal)\b/i.test(t) ||
    /कल|(?<!மறு)நாளை(?!\s*மறுநாள்)/.test(t)
  ) {
    return 1;
  }
  if (/\b(today|tdy|aaj)\b/i.test(t) || /आज|இன்று/.test(t)) {
    return 0;
  }
  return undefined;
}

function extractSlot(t: string): DeliverySlot | undefined {
  if (/\b(morning|mrng|subah|subh|savere)\b/i.test(t) || /सुबह|காலை/.test(t)) {
    return "morning";
  }
  if (
    /\b(afternoon|aftrnoon|dopahar|dopehar|dopeher)\b/i.test(t) ||
    /दोपहर|மதியம்/.test(t)
  ) {
    return "afternoon";
  }
  if (/\b(evening|evng|shaam|sham)\b/i.test(t) || /शाम|மாலை/.test(t)) {
    return "evening";
  }
  return undefined;
}

/**
 * Deterministic intent classifier across en, hinglish, hi, ta.
 * Runs after STOP & abuse checks; never sends PII to any LLM.
 */
export function parseIntentDeterministic(text: string): ClassifiedIntent {
  if (isStopMessage(text)) return { type: "opt_out" };
  if (isAbuseMessage(text)) return { type: "abuse" };

  const t = text.trim();
  const lower = t.toLowerCase();

  // Refund / discount / free delivery demands -> never promise
  if (
    /\b(discount|refund|cashback|free\s+deliv(e|r)?y|waive|percent\s+off|%\s*off)\b/i.test(lower) ||
    /(छूट|रिफंड|तள்ளுபடி|தள்ளுபடி|பணம்\s*திரும்ப)/.test(t)
  ) {
    return { type: "no_promise" };
  }

  // Confirmation check
  const conf = parseConfirmation(t);
  if (conf === "yes") return { type: "confirm_yes" };
  if (conf === "no") return { type: "confirm_no" };

  // Prepaid / online payment intent (handles typos & UPI/GPay/PhonePe slang)
  if (
    /\b(upi|gpay|phonepe|paytm|online\s+(pay|paymnt|payment|krna|karna)|pay\s+online|prepaid|prepiad|paym?e?nt\s+link|upi\s+link)\b/i.test(
      lower
    ) ||
    /(ऑनलाइन\s*भुगतान|यूपीआई|ஆன்லைனில்\s*செலுத்த|யுபிஐ)/.test(t)
  ) {
    return { type: "prepaid" };
  }

  // RTO / never ordered / cancel / return (handles typos & Hinglish slang)
  if (
    /\b(never\s+ordered|nvr\s+ordered|didn't\s+order|did\s+not\s+order|maine\s+order\s+(hi\s+)?(nahi|nhi)\s*(kiya|kra)|order\s+(nahi|nhi)\s*(kiya|kra))\b/i.test(
      lower
    ) ||
    /(मैंने\s*यह\s*ऑर्डर\s*नहीं\s*किया|நான்\s*இதை\s*ஆர்டர்\s*செய்யவில்லை)/.test(t)
  ) {
    return { type: "rto", neverOrdered: true };
  }
  if (
    /\b(don'?t\s+want\s+it|do\s+not\s+want|return\s+it|retun|cancel\s+it|cancle|cancel\s+(karo|krdo|krna)|order\s+cancel|(nahi|nhi)\s+chahiye|wapas\s+(le\s+jao|bhejo))\b/i.test(
      lower
    ) ||
    /(अब\s*नहीं\s*चाहिए|वापस\s*ले\s*जाइए|रद्द\s*कीजिए|இனி\s*வேண்டாம்|திருப்பி\s*அனுப்புங்கள்|ரத்து\s*செய்யுங்கள்)/.test(
      t
    )
  ) {
    return { type: "rto", neverOrdered: false };
  }

  // Address update
  if (containsPii(t) && !/\b(upi|prepaid|cancel|return)\b/i.test(lower)) {
    const parsed = parseAddressMessage(t);
    if (parsed.line1 || parsed.rawPincode || parsed.pincode) {
      return { type: "address_update", ...parsed };
    }
  }

  // Unsupported language requests (e.g. Marathi, Telugu, Kannada, Bengali, etc.)
  if (
    /\b(marathi|telugu|kannada|bengali|bangla|gujarati|malayalam|punjabi|odia|oriya|urdu|assamese|french|spanish)\b/i.test(
      lower
    ) ||
    /(मराठी|తెలుగు|ಕನ್ನಡ|বাংলা|ગુજરાતી|മലയാളം|ਪੰਜਾਬੀ)/.test(t)
  ) {
    return { type: "unsupported_language" };
  }

  // Delivery status / "when is my delivery?" query
  if (
    /\b(when\s+is\s+my\s+delivery|when\s+will\s+(it|my\s+order|delivery)\s+(arrive|come)|delivery\s+(kab|date|status)|kab\s+(aayega|ayega|milega|hogi))\b/i.test(
      lower
    ) ||
    /(डिलीवरी\s*कब|कब\s*आएगा|எப்போது\s*டெலிவரி)/.test(t)
  ) {
    return { type: "delivery_status_query" };
  }

  // Off-topic detection (check before partial date words like "today"/"aaj" in "cricket score today")
  if (
    /\b(cricket|match|score|jeeta|recommend|good\s+phone|phone\s+batao|weather|joke|movie)\b/i.test(
      lower
    ) ||
    /(मैच|क्रिकेट|மேட்ச்|யார்\s*ஜெயித்தார்|ஜெயித்தார்)/.test(t)
  ) {
    return { type: "off_topic" };
  }

  // Re-attempt date & slot
  const dayOffset = extractDayOffset(lower);
  const slot = extractSlot(lower);
  if (dayOffset !== undefined && slot !== undefined) {
    return { type: "reattempt", dayOffset, slot };
  }
  if (dayOffset !== undefined || slot !== undefined) {
    return { type: "reattempt_incomplete", dayOffset, slot };
  }

  return { type: "unknown" };
}
