import type { NdrReasonCode } from "@/lib/tms/types";
import type { IstDateInfo } from "./dates";
import type { Language, PendingAction, PendingPayload } from "./types";

const OPENING_TEMPLATES: Record<Language, Record<string, string>> = {
  en: {
    CUSTOMER_NOT_REACHABLE:
      "Hi! Your COD delivery could not be completed because you were unreachable. Which day (today to 3 days ahead, except Sunday) and slot (morning, afternoon, or evening) works for a re-attempt?",
    FUTURE_DELIVERY_REQUESTED:
      "Hi! We noted you asked for delivery on a later date. Please share your preferred day (today to 3 days ahead, except Sunday) and slot (morning, afternoon, or evening).",
    ADDRESS_ISSUE:
      "Hi! Your delivery failed due to an address issue. Please share your complete address with house/flat number, a nearby landmark, and your 6-digit pincode.",
    COD_NOT_READY:
      "Hi! Your delivery failed because cash was not ready. Would you like a UPI/online payment link to switch to prepaid, or reschedule for another slot?",
    CUSTOMER_REFUSED:
      "Hi! Our courier noted that the order was refused at the door. Would you like to reschedule delivery or cancel (RTO) the order?",
    DEFAULT:
      "Hi! Your delivery could not be completed. Please let us know if you'd like to reschedule, update your address, switch to prepaid, or cancel.",
  },
  hinglish: {
    CUSTOMER_NOT_REACHABLE:
      "Namaste! Aapka COD order deliver nahi ho paya kyunki phone/door par contact nahi ho saka. Re-attempt ke liye kaunsa din (aaj se 3 din tak, Sunday chhodkar) aur slot (subah, dopahar, ya shaam) sahi rahega?",
    FUTURE_DELIVERY_REQUESTED:
      "Namaste! Aapne baad mein delivery maangi thi. Kripya apna pasandida din (aaj se 3 din tak, Sunday chhodkar) aur slot (subah, dopahar, ya shaam) batayein.",
    ADDRESS_ISSUE:
      "Namaste! Address issue ki wajah se delivery nahi ho saki. Kripya apna poora address — house/flat number, paas ka landmark, aur 6-digit pincode bhejein.",
    COD_NOT_READY:
      "Namaste! Cash ready na hone ki wajah se delivery nahi ho saki. Kya aap online/UPI payment link chahenge ya naya delivery slot?",
    CUSTOMER_REFUSED:
      "Namaste! Delivery attempt par order refuse kiya gaya tha. Kya aap order reschedule karna chahenge ya cancel (RTO) karna hai?",
    DEFAULT:
      "Namaste! Aapki delivery complete nahi ho saki. Batayein ki aap reschedule, address update, prepaid payment, ya cancel karna chahenge.",
  },
  hi: {
    CUSTOMER_NOT_REACHABLE:
      "नमस्ते! आपसे संपर्क न हो पाने के कारण आपका COD ऑर्डर डिलीवर नहीं हो सका। पुनः प्रयास के लिए कौन-सा दिन (आज से 3 दिन तक, रविवार छोड़कर) और समय (सुबह, दोपहर या शाम) ठीक रहेगा?",
    FUTURE_DELIVERY_REQUESTED:
      "नमस्ते! आपने बाद में डिलीवरी का अनुरोध किया था। कृपया अपना पसंदीदा दिन (आज से 3 दिन तक, रविवार छोड़कर) और समय (सुबह, दोपहर या शाम) बताएं।",
    ADDRESS_ISSUE:
      "नमस्ते! पते की समस्या के कारण डिलीवरी नहीं हो सकी। कृपया मकान/फ्लैट नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजें।",
    COD_NOT_READY:
      "नमस्ते! नकद राशि तैयार न होने के कारण डिलीवरी नहीं हो सकी। क्या आप ऑनलाइन/UPI भुगतान लिंक चाहते हैं या नया डिलीवरी समय?",
    CUSTOMER_REFUSED:
      "नमस्ते! डिलीवरी के समय ऑर्डर लेने से मना किया गया था। क्या आप इसे दोबारा भेजना चाहते हैं या रद्द (RTO) करना चाहते हैं?",
    DEFAULT:
      "नमस्ते! आपकी डिलीवरी पूरी नहीं हो सकी। कृपया बताएं कि आप री-अटेम्प्ट, पता अपडेट, ऑनलाइन भुगतान या ऑर्डर रद्द करना चाहते हैं।",
  },
  ta: {
    CUSTOMER_NOT_REACHABLE:
      "வணக்கம்! உங்களைத் தொடர்பு கொள்ள முடியாததால் உங்கள் COD ஆர்டர் டெலிவரி செய்யப்படவில்லை. மறு முயற்சிக்கு எந்த நாள் (இன்று முதல் 3 நாட்கள் வரை, ஞாயிறு தவிர) மற்றும் நேரம் (காலை, மதியம், மாலை) சரியாக இருக்கும்?",
    FUTURE_DELIVERY_REQUESTED:
      "வணக்கம்! நீங்கள் பின்னர் டெலிவரி செய்யக் கேட்டிருந்தீர்கள். தயவுசெய்து விருப்பமான நாள் (ஞாயிறு தவிர, 3 நாட்களுக்குள்) மற்றும் நேரத்தை (காலை, மதியம், மாலை) தெரிவிக்கவும்.",
    ADDRESS_ISSUE:
      "வணக்கம்! முகவரி சிக்கல் காரணமாக டெலிவரி செய்ய முடியவில்லை. வீடு/ஃபிளாட் எண், அருகிலுள்ள அடையாளம் (landmark) மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.",
    COD_NOT_READY:
      "வணக்கம்! பணம் தயாராக இல்லாததால் டெலிவரி செய்யப்படவில்லை. ஆன்லைன்/UPI மூலம் செலுத்த விரும்புகிறீர்களா அல்லது வேறு நேரத்திற்கு மாற்றவா?",
    CUSTOMER_REFUSED:
      "வணக்கம்! டெலிவரி நேரத்தில் ஆர்டர் மறுக்கப்பட்டதாகப் பதிவாகியுள்ளது. மீண்டும் டெலிவரி செய்யவா அல்லது ரத்து (RTO) செய்யவா?",
    DEFAULT:
      "வணக்கம்! உங்கள் டெலிவரி முடியவில்லை. மறு டெலிவரி, முகவரி மாற்றம், ஆன்லைன் பணம் செலுத்தல் அல்லது ரத்து செய்ய விரும்புகிறீர்களா?",
  },
};

export function getOpeningTemplate(
  reasonCode: NdrReasonCode,
  language: Language
): string {
  const langMap = OPENING_TEMPLATES[language] ?? OPENING_TEMPLATES.en;
  return langMap[reasonCode] ?? langMap.DEFAULT;
}

export function getConfirmTemplate(
  language: Language,
  action: PendingAction,
  payload: PendingPayload
): string {
  if (action === "reattempt" && "date" in payload) {
    const map: Record<Language, string> = {
      en: `Please confirm: reschedule delivery for ${payload.date} (${payload.slot}). Reply Yes to confirm.`,
      hinglish: `Kripya confirm karein: delivery ${payload.date} (${payload.slot}) ko reschedule karein? Confirm karne ke liye Haan likhein.`,
      hi: `कृपया पुष्टि करें: क्या डिलीवरी ${payload.date} (${payload.slot}) को पुनः शेड्यूल की जाए? पुष्टि के लिए हाँ लिखें।`,
      ta: `உறுதிப்படுத்தவும்: ${payload.date} (${payload.slot}) அன்று மறு டெலிவரி செய்யலாமா? உறுதிப்படுத்த ஆம் எனப் பதிலளிக்கவும்.`,
    };
    return map[language];
  }

  if (action === "address_update" && "pincode" in payload) {
    const map: Record<Language, string> = {
      en: `Please confirm your updated address: ${payload.line1}${payload.landmark ? `, near ${payload.landmark}` : ""}, pincode ${payload.pincode}. Reply Yes to confirm.`,
      hinglish: `Kripya apna naya address confirm karein: ${payload.line1}${payload.landmark ? `, ${payload.landmark} ke paas` : ""}, pincode ${payload.pincode}. Confirm karne ke liye Haan likhein.`,
      hi: `कृपया अपना नया पता पुष्टि करें: ${payload.line1}${payload.landmark ? `, ${payload.landmark} के पास` : ""}, पिनकोड ${payload.pincode}। पुष्टि के लिए हाँ लिखें।`,
      ta: `உங்கள் புதிய முகவரியை உறுதிப்படுத்தவும்: ${payload.line1}${payload.landmark ? `, ${payload.landmark} அருகில்` : ""}, பின்கோடு ${payload.pincode}. உறுதிப்படுத்த ஆம் எனப் பதிலளிக்கவும்.`,
    };
    return map[language];
  }

  if (action === "prepaid") {
    const map: Record<Language, string> = {
      en: "Please confirm: switch this order to prepaid and send the online payment link? Reply Yes to confirm.",
      hinglish: "Kripya confirm karein: kya is order ko prepaid mein badal kar payment link bhejein? Confirm karne ke liye Haan likhein.",
      hi: "कृपया पुष्टि करें: क्या इस ऑर्डर को प्रीपेड में बदलकर ऑनलाइन भुगतान लिंक भेजा जाए? पुष्टि के लिए हाँ लिखें।",
      ta: "உறுதிப்படுத்தவும்: இந்த ஆர்டரை ப்ரீபெய்டாக மாற்றி ஆன்லைன் கட்டண இணைப்பை அனுப்பலாமா? ஆம் எனப் பதிலளிக்கவும்.",
    };
    return map[language];
  }

  // rto
  const map: Record<Language, string> = {
    en: "Please confirm: do you want to cancel and return (RTO) this order? Reply Yes to confirm.",
    hinglish: "Kripya confirm karein: kya aap is order ko cancel/return (RTO) karna chahte hain? Confirm karne ke liye Haan likhein.",
    hi: "कृपया पुष्टि करें: क्या आप इस ऑर्डर को रद्द (RTO) करना चाहते हैं? पुष्टि के लिए हाँ लिखें।",
    ta: "உறுதிப்படுத்தவும்: இந்த ஆர்டரை ரத்து (RTO) செய்ய விரும்புகிறீர்களா? உறுதிப்படுத்த ஆம் எனப் பதிலளிக்கவும்.",
  };
  return map[language];
}

export const TEMPLATES = {
  resolved: {
    reattempt: {
      en: "Done! Your delivery re-attempt has been scheduled in our system.",
      hinglish: "Ho gaya! Aapka delivery re-attempt schedule kar diya gaya hai.",
      hi: "हो गया! आपकी डिलीवरी का पुनः प्रयास शेड्यूल कर दिया गया है।",
      ta: "முடிந்தது! உங்கள் மறு டெலிவரி நேரம் பதிவு செய்யப்பட்டுவிட்டது.",
    },
    address_update: {
      en: "Done! Your updated delivery address has been saved for the next attempt.",
      hinglish: "Ho gaya! Aapka naya address save kar diya gaya hai.",
      hi: "हो गया! आपका नया पता अगली डिलीवरी के लिए अपडेट कर दिया गया है।",
      ta: "முடிந்தது! உங்கள் புதிய முகவரி அடுத்த முயற்சிக்காகப் பதிவு செய்யப்பட்டது.",
    },
    prepaid: {
      en: "Done! Your order is switched to prepaid and a payment link will be sent shortly.",
      hinglish: "Ho gaya! Aapka order prepaid par switch ho gaya hai, payment link jald aayega.",
      hi: "हो गया! आपका ऑर्डर प्रीपेड में बदल दिया गया है और भुगतान लिंक जल्द भेजा जाएगा।",
      ta: "முடிந்தது! உங்கள் ஆர்டர் ப்ரீபெய்டாக மாற்றப்பட்டது; கட்டண இணைப்பு விரைவில் வரும்.",
    },
    rto: {
      en: "Understood. Your order has been marked for return (RTO).",
      hinglish: "Samajh gaye. Aapka order return (RTO) ke liye mark kar diya gaya hai.",
      hi: "समझ गए। आपका ऑर्डर वापसी (RTO) के लिए चिह्नित कर दिया गया है।",
      ta: "புரிந்தது. உங்கள் ஆர்டர் திரும்பப் பெறுவதற்காக (RTO) குறிக்கப்பட்டுள்ளது.",
    },
  },
  invalidPincode: {
    en: "That pincode doesn't look like a valid 6-digit Indian pincode. Please share a valid 6-digit pincode.",
    hinglish: "Yeh pincode sahi nahi lag raha. Kripya valid 6-digit pincode bhejein.",
    hi: "यह पिनकोड सही नहीं लग रहा है। कृपया 6 अंकों का सही पिनकोड भेजें।",
    ta: "இந்த பின்கோடு சரியாக இல்லை. தயவுசெய்து 6 இலக்க சரியான பின்கோடை அனுப்பவும்.",
  },
  unserviceablePincode: {
    en: "Sorry, that pincode is not serviceable. Please provide another serviceable 6-digit pincode.",
    hinglish: "Maaf kijiye, is pincode par service available nahi hai. Kripya koi aur valid 6-digit pincode dein.",
    hi: "क्षमा करें, इस पिनकोड पर सेवा उपलब्ध नहीं है। कृपया कोई अन्य सही 6 अंकों का पिनकोड दें।",
    ta: "மன்னிக்கவும், இந்த பின்கோடில் சேவை இல்லை. வேறு சரியான 6 இலக்க பின்கோடை வழங்கவும்.",
  },
  missingAddressParts: {
    en: "Please include your house/flat number, a nearby landmark, and a 6-digit pincode.",
    hinglish: "Kripya house/flat number, paas ka landmark aur 6-digit pincode teeno bhejein.",
    hi: "कृपया मकान/फ्लैट नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड तीनों भेजें।",
    ta: "தயவுசெய்து வீடு/ஃபிளாட் எண், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும்.",
  },
  invalidDate: {
    en: "We can schedule re-attempts from today up to 3 days ahead (excluding Sunday). Please pick another day and slot (morning, afternoon, or evening).",
    hinglish: "Re-attempt aaj se 3 din ke andar (Sunday chhodkar) hi ho sakta hai. Kripya koi aur din aur slot (subah, dopahar, shaam) batayein.",
    hi: "पुनः प्रयास आज से 3 दिनों के भीतर (रविवार छोड़कर) ही हो सकता है। कृपया कोई अन्य दिन और समय (सुबह, दोपहर, शाम) बताएं।",
    ta: "மறு டெலிவரி இன்று முதல் 3 நாட்களுக்குள் (ஞாயிறு தவிர) மட்டுமே செய்ய முடியும். வேறு நாள் மற்றும் நேரத்தைத் தேர்ந்தெடுக்கவும்.",
  },
  incompleteSlot: {
    en: "Please share both the day (today to 3 days ahead, not Sunday) and preferred slot (morning, afternoon, or evening).",
    hinglish: "Kripya din (aaj se 3 din tak, Sunday chhodkar) aur slot (subah, dopahar, shaam) dono batayein.",
    hi: "कृपया दिन (आज से 3 दिन तक, रविवार छोड़कर) और समय (सुबह, दोपहर, शाम) दोनों बताएं।",
    ta: "தயவுசெய்து நாள் (ஞாயிறு தவிர, 3 நாட்களுக்குள்) மற்றும் நேரம் (காலை, மதியம், மாலை) இரண்டையும் தெரிவிக்கவும்.",
  },
  optOut: {
    en: "You have been opted out. We will not send you any further messages.",
    hinglish: "Aapko opt-out kar diya gaya hai. Ab aapko koi aur message nahi bheja jayega.",
    hi: "आपको ऑप्ट-आउट कर दिया गया है। अब आपको कोई और संदेश नहीं भेजा जाएगा।",
    ta: "உங்கள் எண் நீக்கப்பட்டது. இனி உங்களுக்கு எந்த செய்தியும் அனுப்பப்படாது.",
  },
  closePolitely: {
    en: "We understand your frustration and will close this chat here. Please reach out to support if you need help.",
    hinglish: "Hum aapki pareshani samajhte hain aur yeh chat yahin band kar rahe hain. Madad ke liye support se sampark karein.",
    hi: "हम आपकी परेशानी समझते हैं और यह चैट यहीं समाप्त कर रहे हैं। सहायता के लिए कृपया सपोर्ट से संपर्क करें।",
    ta: "உங்கள் சிரமத்தைப் புரிந்துகொள்கிறோம்; இந்த உரையாடலை இத்துடன் முடிக்கிறோம். உதவிக்கு ஆதரவைத் தொடர்பு கொள்ளவும்.",
  },
  redirect: {
    en: "I can only help with your pending delivery. Would you like to reschedule, update your address, switch to prepaid, or cancel?",
    hinglish: "Main sirf aapki pending delivery mein madad kar sakta hoon. Kya aap reschedule, address update, prepaid, ya cancel karna chahenge?",
    hi: "मैं केवल आपकी लंबित डिलीवरी में सहायता कर सकता हूँ। क्या आप री-अटेम्प्ट, पता अपडेट, प्रीपेड या रद्द करना चाहेंगे?",
    ta: "உங்கள் டெலிவரி தொடர்பான உதவியை மட்டுமே என்னால் செய்ய முடியும். மறு டெலிவரி, முகவரி மாற்றம், ப்ரீபெய்ட் அல்லது ரத்து செய்ய விரும்புகிறீர்களா?",
  },
  noPromise: {
    en: "I cannot offer any refund, discount, or free delivery. Would you like to reschedule your delivery or return the order?",
    hinglish: "Main koi refund, discount ya free delivery nahi de sakta. Kya aap delivery reschedule karna chahenge ya order return karna hai?",
    hi: "मैं कोई रिफंड, छूट या मुफ्त डिलीवरी नहीं दे सकता। क्या आप डिलीवरी री-शेड्यूल करना चाहेंगे या ऑर्डर वापस करना है?",
    ta: "என்னால் தள்ளுபடி, பணம் திரும்பப் பெறுதல் அல்லது இலவச டெலிவரி வழங்க முடியாது. மறு டெலிவரி செய்யவா அல்லது ஆர்டரைத் திருப்பி அனுப்பவா?",
  },
  handover: {
    en: "I am handing this over to our delivery support team, who will assist you shortly.",
    hinglish: "Main yeh request hamari delivery support team ko bhej raha hoon, woh jald aapse sampark karenge.",
    hi: "मैं यह अनुरोध हमारी डिलीवरी सहायता टीम को भेज रहा हूँ, वे जल्द ही आपकी मदद करेंगे।",
    ta: "இதை எங்கள் டெலிவரி ஆதரவு குழுவிற்கு மாற்றுகிறேன்; அவர்கள் விரைவில் உங்களுக்கு உதவுவார்கள்.",
  },
  askAgain: {
    en: "Could you please clarify if you'd like to reschedule, update your address, switch to prepaid, or cancel?",
    hinglish: "Kripya batayein: kya aap delivery reschedule, address update, prepaid, ya cancel karna chahenge?",
    hi: "कृपया स्पष्ट करें: क्या आप डिलीवरी री-शेड्यूल, पता अपडेट, प्रीपेड या ऑर्डर रद्द करना चाहते हैं?",
    ta: "தயவுசெய்து தெளிவுபடுத்தவும்: மறு டெலிவரி, முகவரி மாற்றம், ப்ரீபெய்ட் அல்லது ரத்து செய்ய விரும்புகிறீர்களா?",
  },
  noReplyReminder: {
    en: "Gentle reminder: your COD order is waiting for your reply so we can complete delivery. Please let us know your preferred slot, updated address, prepaid option, or if you'd like to cancel.",
    hinglish: "Chhota sa reminder: aapka COD order delivery ke liye aapke reply ka intezaar kar raha hai. Kripya apna pasandida slot, naya address, prepaid option, ya cancel batayein.",
    hi: "एक छोटा सा रिमाइंडर: आपका COD ऑर्डर डिलीवरी के लिए आपके उत्तर की प्रतीक्षा कर रहा है। कृपया अपना पसंदीदा समय, नया पता, ऑनलाइन भुगतान या रद्द करने की जानकारी दें।",
    ta: "நினைவூட்டல்: உங்கள் COD ஆர்டர் டெலிவரிக்காக உங்கள் பதிலுக்காகக் காத்திருக்கிறது. விருப்பமான நேரம், புதிய முகவரி, ப்ரீபெய்ட் அல்லது ரத்து செய்யத் தெரிவிக்கவும்.",
  },
  noBookingYet: {
    en: "Your delivery is not scheduled yet. Please share your preferred day (today to 3 days ahead, not Sunday) and slot (morning, afternoon, or evening).",
    hinglish: "Aapki delivery abhi schedule nahi hui hai. Kripya apna pasandida din (aaj se 3 din tak, Sunday chhodkar) aur slot (subah, dopahar, shaam) batayein.",
    hi: "आपकी डिलीवरी अभी शेड्यूल नहीं हुई है। कृपया अपना पसंदीदा दिन (आज से 3 दिन तक, रविवार छोड़कर) और समय (सुबह, दोपहर, शाम) बताएं।",
    ta: "உங்கள் டெலிவரி இன்னும் திட்டமிடப்படவில்லை. விருப்பமான நாள் (ஞாயிறு தவிர, 3 நாட்களுக்குள்) மற்றும் நேரத்தை (காலை, மதியம், மாலை) தெரிவிக்கவும்.",
  },
};

export function getBookedSlotTemplate(
  language: Language,
  date: string,
  slot: string
): string {
  const map: Record<Language, string> = {
    en: `Your delivery is booked for ${date} (${slot}).`,
    hinglish: `Aapki delivery ${date} (${slot}) ke liye book ho chuki hai.`,
    hi: `आपकी डिलीवरी ${date} (${slot}) के लिए बुक हो चुकी है।`,
    ta: `உங்கள் டெலிவரி ${date} (${slot}) அன்று பதிவு செய்யப்பட்டுள்ளது.`,
  };
  return map[language];
}

export function getInvalidDateTemplate(
  language: Language,
  reason: "sunday" | "out_of_range",
  validDates: IstDateInfo[]
): string {
  const listStr = validDates
    .map((d) => `${d.dateStr} (${d.dayNameShort})`)
    .join(", ");

  if (reason === "sunday") {
    const map: Record<Language, string> = {
      en: `We do not deliver on Sundays. Valid dates: ${listStr}. Please pick one with a slot (morning, afternoon, or evening).`,
      hinglish: `Sunday ko delivery nahi hoti. Valid dates: ${listStr}. Kripya inmein se koi din aur slot (subah, dopahar, shaam) batayein.`,
      hi: `रविवार को डिलीवरी नहीं होती है। उपलब्ध तिथियाँ: ${listStr}। कृपया इनमें से कोई दिन और समय (सुबह, दोपहर, शाम) चुनें।`,
      ta: `ஞாயிற்றுக்கிழமை டெலிவரி இல்லை. கிடைக்கும் தேதிகள்: ${listStr}. இவற்றில் ஒரு நாளையும் நேரத்தையும் (காலை, மதியம், மாலை) தேர்ந்தெடுக்கவும்.`,
    };
    return map[language];
  }

  const map: Record<Language, string> = {
    en: `We can only schedule from today up to 3 days ahead (no Sundays). Valid dates: ${listStr}. Please pick one with a slot (morning, afternoon, or evening).`,
    hinglish: `Delivery sirf aaj se 3 din ke andar (Sunday chhodkar) schedule ho sakti hai. Valid dates: ${listStr}. Kripya inmein se koi din aur slot batayein.`,
    hi: `डिलीवरी केवल आज से 3 दिनों के भीतर (रविवार छोड़कर) शेड्यूल हो सकती है। उपलब्ध तिथियाँ: ${listStr}। कृपया इनमें से कोई दिन और समय चुनें।`,
    ta: `இன்று முதல் 3 நாட்களுக்குள் (ஞாயிறு தவிர) மட்டுமே டெலிவரி பதிவு செய்ய முடியும். கிடைக்கும் தேதிகள்: ${listStr}.`,
  };
  return map[language];
}
