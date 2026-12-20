// Instant world-clock lookup on the phone (zero network, zero LLM).
// Handles "what time is it in Chicago / Milan / Germany / Munich / ..." using IANA timezones
// via Intl.DateTimeFormat (automatic DST everywhere), and returns null for unknown places so
// Hermes can still answer obscure towns.

// Map of lowercase aliases -> [Display Name, IANA timezone]
var PLACES = {
  // North America
  'new york': ['New York', 'America/New_York'],
  'new york city': ['New York', 'America/New_York'],
  'nyc': ['New York', 'America/New_York'],
  'manhattan': ['New York', 'America/New_York'],
  'brooklyn': ['New York', 'America/New_York'],
  'boston': ['Boston', 'America/New_York'],
  'philadelphia': ['Philadelphia', 'America/New_York'],
  'philly': ['Philadelphia', 'America/New_York'],
  'washington': ['Washington DC', 'America/New_York'],
  'washington dc': ['Washington DC', 'America/New_York'],
  'dc': ['Washington DC', 'America/New_York'],
  'miami': ['Miami', 'America/New_York'],
  'orlando': ['Orlando', 'America/New_York'],
  'tampa': ['Tampa', 'America/New_York'],
  'atlanta': ['Atlanta', 'America/New_York'],
  'detroit': ['Detroit', 'America/Detroit'],
  'pittsburgh': ['Pittsburgh', 'America/New_York'],
  'charlotte': ['Charlotte', 'America/New_York'],
  'cleveland': ['Cleveland', 'America/New_York'],
  'columbus': ['Columbus', 'America/New_York'],
  'indianapolis': ['Indianapolis', 'America/Indiana/Indianapolis'],
  'toronto': ['Toronto', 'America/Toronto'],
  'montreal': ['Montreal', 'America/Toronto'],
  'ottawa': ['Ottawa', 'America/Toronto'],
  'chicago': ['Chicago', 'America/Chicago'],
  'champaign': ['Champaign', 'America/Chicago'],
  'urbana': ['Urbana', 'America/Chicago'],
  'uiuc': ['Champaign', 'America/Chicago'],
  'dallas': ['Dallas', 'America/Chicago'],
  'houston': ['Houston', 'America/Chicago'],
  'austin': ['Austin', 'America/Chicago'],
  'san antonio': ['San Antonio', 'America/Chicago'],
  'minneapolis': ['Minneapolis', 'America/Chicago'],
  'st louis': ['St. Louis', 'America/Chicago'],
  'saint louis': ['St. Louis', 'America/Chicago'],
  'kansas city': ['Kansas City', 'America/Chicago'],
  'nashville': ['Nashville', 'America/Chicago'],
  'new orleans': ['New Orleans', 'America/Chicago'],
  'milwaukee': ['Milwaukee', 'America/Chicago'],
  'winnipeg': ['Winnipeg', 'America/Winnipeg'],
  'mexico city': ['Mexico City', 'America/Mexico_City'],
  'mexico': ['Mexico', 'America/Mexico_City'],
  'cancun': ['Cancun', 'America/Cancun'],
  'denver': ['Denver', 'America/Denver'],
  'salt lake city': ['Salt Lake City', 'America/Denver'],
  'calgary': ['Calgary', 'America/Edmonton'],
  'edmonton': ['Edmonton', 'America/Edmonton'],
  'phoenix': ['Phoenix', 'America/Phoenix'],
  'arizona': ['Arizona', 'America/Phoenix'],
  'los angeles': ['Los Angeles', 'America/Los_Angeles'],
  'la': ['Los Angeles', 'America/Los_Angeles'],
  'san francisco': ['San Francisco', 'America/Los_Angeles'],
  'sf': ['San Francisco', 'America/Los_Angeles'],
  'bay area': ['San Francisco', 'America/Los_Angeles'],
  'silicon valley': ['San Jose', 'America/Los_Angeles'],
  'san jose': ['San Jose', 'America/Los_Angeles'],
  'palo alto': ['Palo Alto', 'America/Los_Angeles'],
  'san diego': ['San Diego', 'America/Los_Angeles'],
  'seattle': ['Seattle', 'America/Los_Angeles'],
  'portland': ['Portland', 'America/Los_Angeles'],
  'las vegas': ['Las Vegas', 'America/Los_Angeles'],
  'vegas': ['Las Vegas', 'America/Los_Angeles'],
  'vancouver': ['Vancouver', 'America/Vancouver'],
  'anchorage': ['Anchorage', 'America/Anchorage'],
  'alaska': ['Alaska', 'America/Anchorage'],
  'honolulu': ['Honolulu', 'Pacific/Honolulu'],
  'hawaii': ['Hawaii', 'Pacific/Honolulu'],
  // US states & regions
  'california': ['California', 'America/Los_Angeles'],
  'texas': ['Texas', 'America/Chicago'],
  'illinois': ['Illinois', 'America/Chicago'],
  'florida': ['Florida', 'America/New_York'],
  'massachusetts': ['Massachusetts', 'America/New_York'],
  'new jersey': ['New Jersey', 'America/New_York'],
  'pennsylvania': ['Pennsylvania', 'America/New_York'],
  'virginia': ['Virginia', 'America/New_York'],
  'georgia': ['Georgia', 'America/New_York'],
  'michigan': ['Michigan', 'America/Detroit'],
  'ohio': ['Ohio', 'America/New_York'],
  'colorado': ['Colorado', 'America/Denver'],
  'oregon': ['Oregon', 'America/Los_Angeles'],
  'east coast': ['East Coast', 'America/New_York'],
  'west coast': ['West Coast', 'America/Los_Angeles'],
  'eastern': ['Eastern Time', 'America/New_York'],
  'central': ['Central Time', 'America/Chicago'],
  'mountain': ['Mountain Time', 'America/Denver'],
  'pacific': ['Pacific Time', 'America/Los_Angeles'],

  // South America
  'sao paulo': ['Sao Paulo', 'America/Sao_Paulo'],
  'rio': ['Rio', 'America/Sao_Paulo'],
  'rio de janeiro': ['Rio', 'America/Sao_Paulo'],
  'brazil': ['Brazil', 'America/Sao_Paulo'],
  'buenos aires': ['Buenos Aires', 'America/Argentina/Buenos_Aires'],
  'argentina': ['Argentina', 'America/Argentina/Buenos_Aires'],
  'santiago': ['Santiago', 'America/Santiago'],
  'chile': ['Chile', 'America/Santiago'],
  'bogota': ['Bogota', 'America/Bogota'],
  'colombia': ['Colombia', 'America/Bogota'],
  'lima': ['Lima', 'America/Lima'],
  'peru': ['Peru', 'America/Lima'],

  // Europe
  'london': ['London', 'Europe/London'],
  'uk': ['UK', 'Europe/London'],
  'united kingdom': ['UK', 'Europe/London'],
  'england': ['England', 'Europe/London'],
  'britain': ['UK', 'Europe/London'],
  'scotland': ['Scotland', 'Europe/London'],
  'edinburgh': ['Edinburgh', 'Europe/London'],
  'manchester': ['Manchester', 'Europe/London'],
  'dublin': ['Dublin', 'Europe/Dublin'],
  'ireland': ['Ireland', 'Europe/Dublin'],
  'lisbon': ['Lisbon', 'Europe/Lisbon'],
  'portugal': ['Portugal', 'Europe/Lisbon'],
  'reykjavik': ['Reykjavik', 'Atlantic/Reykjavik'],
  'iceland': ['Iceland', 'Atlantic/Reykjavik'],
  'paris': ['Paris', 'Europe/Paris'],
  'france': ['France', 'Europe/Paris'],
  'lyon': ['Lyon', 'Europe/Paris'],
  'marseille': ['Marseille', 'Europe/Paris'],
  'milan': ['Milan', 'Europe/Rome'],
  'milano': ['Milan', 'Europe/Rome'],
  'rome': ['Rome', 'Europe/Rome'],
  'venice': ['Venice', 'Europe/Rome'],
  'florence': ['Florence', 'Europe/Rome'],
  'naples': ['Naples', 'Europe/Rome'],
  'italy': ['Italy', 'Europe/Rome'],
  'berlin': ['Berlin', 'Europe/Berlin'],
  'munich': ['Munich', 'Europe/Berlin'],
  'munchen': ['Munich', 'Europe/Berlin'],
  'frankfurt': ['Frankfurt', 'Europe/Berlin'],
  'hamburg': ['Hamburg', 'Europe/Berlin'],
  'cologne': ['Cologne', 'Europe/Berlin'],
  'stuttgart': ['Stuttgart', 'Europe/Berlin'],
  'germany': ['Germany', 'Europe/Berlin'],
  'bavaria': ['Bavaria', 'Europe/Berlin'],
  'madrid': ['Madrid', 'Europe/Madrid'],
  'barcelona': ['Barcelona', 'Europe/Madrid'],
  'spain': ['Spain', 'Europe/Madrid'],
  'amsterdam': ['Amsterdam', 'Europe/Amsterdam'],
  'netherlands': ['Netherlands', 'Europe/Amsterdam'],
  'holland': ['Netherlands', 'Europe/Amsterdam'],
  'brussels': ['Brussels', 'Europe/Brussels'],
  'belgium': ['Belgium', 'Europe/Brussels'],
  'zurich': ['Zurich', 'Europe/Zurich'],
  'geneva': ['Geneva', 'Europe/Zurich'],
  'switzerland': ['Switzerland', 'Europe/Zurich'],
  'vienna': ['Vienna', 'Europe/Vienna'],
  'austria': ['Austria', 'Europe/Vienna'],
  'prague': ['Prague', 'Europe/Prague'],
  'czechia': ['Czechia', 'Europe/Prague'],
  'czech republic': ['Czechia', 'Europe/Prague'],
  'warsaw': ['Warsaw', 'Europe/Warsaw'],
  'krakow': ['Krakow', 'Europe/Warsaw'],
  'poland': ['Poland', 'Europe/Warsaw'],
  'budapest': ['Budapest', 'Europe/Budapest'],
  'hungary': ['Hungary', 'Europe/Budapest'],
  'stockholm': ['Stockholm', 'Europe/Stockholm'],
  'sweden': ['Sweden', 'Europe/Stockholm'],
  'oslo': ['Oslo', 'Europe/Oslo'],
  'norway': ['Norway', 'Europe/Oslo'],
  'copenhagen': ['Copenhagen', 'Europe/Copenhagen'],
  'denmark': ['Denmark', 'Europe/Copenhagen'],
  'helsinki': ['Helsinki', 'Europe/Helsinki'],
  'finland': ['Finland', 'Europe/Helsinki'],
  'athens': ['Athens', 'Europe/Athens'],
  'greece': ['Greece', 'Europe/Athens'],
  'bucharest': ['Bucharest', 'Europe/Bucharest'],
  'romania': ['Romania', 'Europe/Bucharest'],
  'kyiv': ['Kyiv', 'Europe/Kyiv'],
  'ukraine': ['Ukraine', 'Europe/Kyiv'],
  'istanbul': ['Istanbul', 'Europe/Istanbul'],
  'ankara': ['Ankara', 'Europe/Istanbul'],
  'turkey': ['Turkey', 'Europe/Istanbul'],
  'moscow': ['Moscow', 'Europe/Moscow'],
  'russia': ['Russia', 'Europe/Moscow'],

  // Middle East & Africa
  'dubai': ['Dubai', 'Asia/Dubai'],
  'abu dhabi': ['Abu Dhabi', 'Asia/Dubai'],
  'sharjah': ['Sharjah', 'Asia/Dubai'],
  'uae': ['UAE', 'Asia/Dubai'],
  'emirates': ['UAE', 'Asia/Dubai'],
  'muscat': ['Muscat', 'Asia/Muscat'],
  'oman': ['Oman', 'Asia/Muscat'],
  'doha': ['Doha', 'Asia/Qatar'],
  'qatar': ['Qatar', 'Asia/Qatar'],
  'riyadh': ['Riyadh', 'Asia/Riyadh'],
  'jeddah': ['Jeddah', 'Asia/Riyadh'],
  'saudi': ['Saudi Arabia', 'Asia/Riyadh'],
  'saudi arabia': ['Saudi Arabia', 'Asia/Riyadh'],
  'kuwait': ['Kuwait', 'Asia/Kuwait'],
  'bahrain': ['Bahrain', 'Asia/Bahrain'],
  'amman': ['Amman', 'Asia/Amman'],
  'jordan': ['Jordan', 'Asia/Amman'],
  'beirut': ['Beirut', 'Asia/Beirut'],
  'tel aviv': ['Tel Aviv', 'Asia/Jerusalem'],
  'jerusalem': ['Jerusalem', 'Asia/Jerusalem'],
  'israel': ['Israel', 'Asia/Jerusalem'],
  'tehran': ['Tehran', 'Asia/Tehran'],
  'iran': ['Iran', 'Asia/Tehran'],
  'cairo': ['Cairo', 'Africa/Cairo'],
  'egypt': ['Egypt', 'Africa/Cairo'],
  'johannesburg': ['Johannesburg', 'Africa/Johannesburg'],
  'cape town': ['Cape Town', 'Africa/Johannesburg'],
  'south africa': ['South Africa', 'Africa/Johannesburg'],
  'lagos': ['Lagos', 'Africa/Lagos'],
  'nigeria': ['Nigeria', 'Africa/Lagos'],
  'nairobi': ['Nairobi', 'Africa/Nairobi'],
  'kenya': ['Kenya', 'Africa/Nairobi'],
  'casablanca': ['Casablanca', 'Africa/Casablanca'],
  'morocco': ['Morocco', 'Africa/Casablanca'],

  // South Asia
  'india': ['India', 'Asia/Kolkata'],
  'mumbai': ['Mumbai', 'Asia/Kolkata'],
  'bombay': ['Mumbai', 'Asia/Kolkata'],
  'delhi': ['Delhi', 'Asia/Kolkata'],
  'new delhi': ['New Delhi', 'Asia/Kolkata'],
  'bangalore': ['Bangalore', 'Asia/Kolkata'],
  'bengaluru': ['Bengaluru', 'Asia/Kolkata'],
  'hyderabad': ['Hyderabad', 'Asia/Kolkata'],
  'chennai': ['Chennai', 'Asia/Kolkata'],
  'kolkata': ['Kolkata', 'Asia/Kolkata'],
  'pune': ['Pune', 'Asia/Kolkata'],
  'ahmedabad': ['Ahmedabad', 'Asia/Kolkata'],
  'jaipur': ['Jaipur', 'Asia/Kolkata'],
  'chandigarh': ['Chandigarh', 'Asia/Kolkata'],
  'gurgaon': ['Gurgaon', 'Asia/Kolkata'],
  'gurugram': ['Gurugram', 'Asia/Kolkata'],
  'noida': ['Noida', 'Asia/Kolkata'],
  'amritsar': ['Amritsar', 'Asia/Kolkata'],
  'goa': ['Goa', 'Asia/Kolkata'],
  'pakistan': ['Pakistan', 'Asia/Karachi'],
  'karachi': ['Karachi', 'Asia/Karachi'],
  'lahore': ['Lahore', 'Asia/Karachi'],
  'islamabad': ['Islamabad', 'Asia/Karachi'],
  'dhaka': ['Dhaka', 'Asia/Dhaka'],
  'bangladesh': ['Bangladesh', 'Asia/Dhaka'],
  'colombo': ['Colombo', 'Asia/Colombo'],
  'sri lanka': ['Sri Lanka', 'Asia/Colombo'],
  'kathmandu': ['Kathmandu', 'Asia/Kathmandu'],
  'nepal': ['Nepal', 'Asia/Kathmandu'],

  // East & Southeast Asia
  'bangkok': ['Bangkok', 'Asia/Bangkok'],
  'thailand': ['Thailand', 'Asia/Bangkok'],
  'ho chi minh': ['Ho Chi Minh', 'Asia/Ho_Chi_Minh'],
  'saigon': ['Ho Chi Minh', 'Asia/Ho_Chi_Minh'],
  'hanoi': ['Hanoi', 'Asia/Bangkok'],
  'vietnam': ['Vietnam', 'Asia/Ho_Chi_Minh'],
  'jakarta': ['Jakarta', 'Asia/Jakarta'],
  'bali': ['Bali', 'Asia/Makassar'],
  'indonesia': ['Indonesia', 'Asia/Jakarta'],
  'singapore': ['Singapore', 'Asia/Singapore'],
  'kuala lumpur': ['Kuala Lumpur', 'Asia/Kuala_Lumpur'],
  'kl': ['Kuala Lumpur', 'Asia/Kuala_Lumpur'],
  'malaysia': ['Malaysia', 'Asia/Kuala_Lumpur'],
  'manila': ['Manila', 'Asia/Manila'],
  'philippines': ['Philippines', 'Asia/Manila'],
  'hong kong': ['Hong Kong', 'Asia/Hong_Kong'],
  'taipei': ['Taipei', 'Asia/Taipei'],
  'taiwan': ['Taiwan', 'Asia/Taipei'],
  'beijing': ['Beijing', 'Asia/Shanghai'],
  'shanghai': ['Shanghai', 'Asia/Shanghai'],
  'shenzhen': ['Shenzhen', 'Asia/Shanghai'],
  'guangzhou': ['Guangzhou', 'Asia/Shanghai'],
  'china': ['China', 'Asia/Shanghai'],
  'tokyo': ['Tokyo', 'Asia/Tokyo'],
  'osaka': ['Osaka', 'Asia/Tokyo'],
  'kyoto': ['Kyoto', 'Asia/Tokyo'],
  'japan': ['Japan', 'Asia/Tokyo'],
  'seoul': ['Seoul', 'Asia/Seoul'],
  'busan': ['Busan', 'Asia/Seoul'],
  'south korea': ['South Korea', 'Asia/Seoul'],
  'korea': ['South Korea', 'Asia/Seoul'],

  // Oceania
  'sydney': ['Sydney', 'Australia/Sydney'],
  'melbourne': ['Melbourne', 'Australia/Melbourne'],
  'australia': ['Sydney', 'Australia/Sydney'],
  'brisbane': ['Brisbane', 'Australia/Brisbane'],
  'perth': ['Perth', 'Australia/Perth'],
  'adelaide': ['Adelaide', 'Australia/Adelaide'],
  'auckland': ['Auckland', 'Pacific/Auckland'],
  'wellington': ['Wellington', 'Pacific/Auckland'],
  'new zealand': ['New Zealand', 'Pacific/Auckland'],

  // Timezone abbreviations
  'utc': ['UTC', 'UTC'],
  'gmt': ['GMT', 'UTC'],
  'est': ['EST', 'America/New_York'],
  'edt': ['EDT', 'America/New_York'],
  'et': ['Eastern', 'America/New_York'],
  'cst': ['CST', 'America/Chicago'],
  'cdt': ['CDT', 'America/Chicago'],
  'ct': ['Central', 'America/Chicago'],
  'mst': ['MST', 'America/Denver'],
  'mdt': ['MDT', 'America/Denver'],
  'pst': ['PST', 'America/Los_Angeles'],
  'pdt': ['PDT', 'America/Los_Angeles'],
  'pt': ['Pacific', 'America/Los_Angeles'],
  'bst': ['BST', 'Europe/London'],
  'cet': ['CET', 'Europe/Berlin'],
  'cest': ['CEST', 'Europe/Berlin'],
  'eet': ['EET', 'Europe/Athens'],
  'ist': ['IST', 'Asia/Kolkata'],
  'gst': ['GST', 'Asia/Dubai'],
  'sgt': ['SGT', 'Asia/Singapore'],
  'hkt': ['HKT', 'Asia/Hong_Kong'],
  'jst': ['JST', 'Asia/Tokyo'],
  'kst': ['KST', 'Asia/Seoul'],
  'aest': ['AEST', 'Australia/Sydney'],
  'aedt': ['AEDT', 'Australia/Sydney'],
  'nzst': ['NZST', 'Pacific/Auckland']
};

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[,!?.:;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

var LEAD = '(?:(?:ok|okay|hey|please|can you(?: tell me)?|could you(?: tell me)?|tell me)\\s+)*';
var TAIL = '(?:\\s+(?:right now|now|currently|today|at the moment|please))*';
var PATTERNS = [
  new RegExp('^' + LEAD + '(?:what|whats) (?:the )?(?:current |local )?time (?:is it )?(?:in|at|for) (.+?)' + TAIL + '$'),
  new RegExp('^' + LEAD + 'what time is it (?:in|at) (.+?)' + TAIL + '$'),
  new RegExp('^' + LEAD + 'how late is it (?:in|at) (.+?)' + TAIL + '$'),
  new RegExp('^' + LEAD + '(?:current |local )?time (?:in|at|for) (.+?)' + TAIL + '$'),
  new RegExp('^' + LEAD + '(?:what(?:s| is) the )?time difference (?:between here and |to |with |in |for )(.+?)' + TAIL + '$'),
  new RegExp('^' + LEAD + '(?:what(?:s| is) )?(.+?) (?:current |local )?time' + TAIL + '$'),
  new RegExp('^' + LEAD + '(?:current |local )?time (.+?)' + TAIL + '$')
];

function cleanPlace(raw) {
  return String(raw || '')
    .replace(/^(?:the|a)\s+/, '')
    .replace(/\s+(?:right now|now|currently|today|at the moment|please|time|timezone|time zone)+$/g, '')
    .trim();
}

// Returns { place, city, tz } if the transcript asks for the time in a known place, else null.
function ask(text) {
  var norm = normalize(text);
  for (var i = 0; i < PATTERNS.length; i++) {
    var m = PATTERNS[i].exec(norm);
    if (!m) continue;
    var place = cleanPlace(m[1]);
    var hit = PLACES[place];
    if (hit) return { place: place, city: hit[0], tz: hit[1] };
    // Try stripping "city of " or trailing country like "munich germany" -> "munich"
    var first = place.split(' ')[0];
    if (place.indexOf(' ') > 0 && PLACES[first]) {
      return { place: place, city: PLACES[first][0], tz: PLACES[first][1] };
    }
    return null;
  }
  return null;
}

function partsInZone(date, tz) {
  var opts = {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    weekday: 'short', hourCycle: 'h23'
  };
  if (tz) opts.timeZone = tz;
  var fmt = new Intl.DateTimeFormat('en-US', opts);
  var out = {};
  fmt.formatToParts(date).forEach(function (p) {
    if (p.type !== 'literal') out[p.type] = p.value;
  });
  var y = parseInt(out.year, 10);
  var mo = parseInt(out.month, 10);
  var d = parseInt(out.day, 10);
  var h = parseInt(out.hour, 10) % 24;
  var mi = parseInt(out.minute, 10);
  var s = parseInt(out.second, 10);
  var asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  var offsetMin = Math.round((asUtc - date.getTime()) / 60000);
  return {
    y: y, mo: mo, d: d, h: h, mi: mi,
    weekday: out.weekday || '',
    mins: h * 60 + mi,
    offsetMin: offsetMin,
    dayNum: Math.round(Date.UTC(y, mo - 1, d) / 86400000)
  };
}

function formatGmt(offsetMin) {
  if (!offsetMin) return 'GMT';
  var sign = offsetMin > 0 ? '+' : '-';
  var abs = Math.abs(offsetMin);
  var h = Math.floor(abs / 60);
  var m = abs % 60;
  return 'GMT' + sign + h + (m ? ':' + (m < 10 ? '0' : '') + m : '');
}

function formatDiff(diffMin) {
  if (!diffMin) return 'Same time';
  var sign = diffMin > 0 ? '+' : '-';
  var abs = Math.abs(diffMin);
  var h = Math.floor(abs / 60);
  var m = abs % 60;
  if (h && m) return sign + h + 'h ' + m + 'm';
  if (h) return sign + h + 'h';
  return sign + m + 'm';
}

function formatClock(h, mi, is24h) {
  var mm = (mi < 10 ? '0' : '') + mi;
  if (is24h) return (h < 10 ? '0' : '') + h + ':' + mm;
  return ((h % 12) || 12) + ':' + mm + (h < 12 ? ' AM' : ' PM');
}

function localCityName(localTz) {
  var tz = localTz;
  if (!tz) {
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) {}
  }
  if (!tz || tz.indexOf('/') < 0) return 'Here';
  var tail = tz.split('/').pop().replace(/_/g, ' ');
  return tail ? tail.slice(0, 18) : 'Here';
}

// Compute display fields for target & local timezones at `now`.
// localTz optional (defaults to system/phone timezone; pass in tests for determinism).
function compute(hit, now, is24h, localTz) {
  var d = now || new Date();
  var t = partsInZone(d, hit.tz);
  var l = partsInZone(d, localTz || undefined);
  var diffMin = t.offsetMin - l.offsetMin;
  var dayDiff = t.dayNum - l.dayNum;
  var tDay = t.weekday + (dayDiff < 0 ? ' -1d' : dayDiff > 0 ? ' +1d' : '');
  return {
    targetCity: hit.city,
    targetTime: formatClock(t.h, t.mi, !!is24h),
    targetGmt: formatGmt(t.offsetMin),
    targetDay: tDay,
    targetMins: t.mins,
    localCity: localCityName(localTz),
    localTime: formatClock(l.h, l.mi, !!is24h),
    localGmt: formatGmt(l.offsetMin),
    localDay: l.weekday,
    localMins: l.mins,
    diffLabel: formatDiff(diffMin),
    diffMin: diffMin
  };
}

function pack(info) {
  return [
    info.targetCity,
    info.targetTime,
    info.targetGmt,
    info.targetDay,
    info.targetMins,
    info.localCity,
    info.localTime,
    info.localGmt,
    info.localDay,
    info.localMins,
    info.diffLabel
  ].join('\t');
}

module.exports = { ask: ask, compute: compute, pack: pack, formatGmt: formatGmt, formatDiff: formatDiff, PLACES: PLACES };
