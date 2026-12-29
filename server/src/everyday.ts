import type { Tool, ToolCall } from "./types";

// Small exact answers the model shouldn't guess: arithmetic, units and money, time zones, weather.
// Currency rates come from Frankfurter (ECB reference rates) and weather from Open-Meteo: both free, no key.

const fn = (name: string, description: string, properties: Record<string, object>, required: string[]): Tool => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});

export const everydayTools: Tool[] = [
  fn("calculate", "Work out arithmetic exactly: long numbers, decimals, compound percentages, functions. Small sums you can do at a glance (17 × 23, 12% of 250) don't need it. Supports + - * / % ^, parentheses, sqrt, abs, round, floor, ceil, ln, log, sin, cos, tan, pi, e.", {
    expression: { type: "string", description: 'e.g. "(1249.50 + 380) * 0.18" or "sqrt(2)^10"' },
  }, ["expression"]),
  fn("convert_units", "Convert an amount between units (length, weight, volume, area, speed, temperature, data, time) or currencies (3-letter codes like INR, USD, EUR, at today's rate).", {
    value: { type: "number" },
    from: { type: "string", description: 'e.g. "km", "lb", "F", "GB", "USD"' },
    to: { type: "string", description: 'e.g. "mi", "kg", "C", "MB", "INR"' },
  }, ["value", "from", "to"]),
  fn("world_time", "The time now in other places, or what a given time in one zone is elsewhere. Zones are IANA names like Asia/Kolkata, America/New_York, Europe/London.", {
    zones: { type: "array", items: { type: "string" }, description: "Zones to show" },
    time: { type: "string", description: 'A time to convert, "HH:MM" or "YYYY-MM-DD HH:MM" (optional; default now)' },
    from: { type: "string", description: "The zone that time is in (default: the server's zone)" },
  }, ["zones"]),
  fn("weather", "Current weather and the daily forecast for a place, in one call: today's weather and the next days both come back, so don't call it twice for one place.", {
    place: { type: "string", description: "A city or town name" },
    days: { type: "number", description: "Days of forecast, 1-7 (default 3)" },
  }, ["place"]),
];
export const EVERYDAY_TOOL_NAMES = new Set(everydayTools.map((t) => t.function.name));

export const EVERYDAY_TOOL_LABELS: Record<string, (a: any, done: boolean) => string> = {
  calculate: (a, d) => `${d ? "Calculated" : "Calculating"} ${String(a.expression ?? "").slice(0, 50)}`,
  convert_units: (a, d) => `${d ? "Converted" : "Converting"} ${a.value ?? ""} ${a.from ?? ""} to ${a.to ?? ""}`,
  world_time: (_a, d) => (d ? "Checked the time" : "Checking the time"),
  weather: (a, d) => `${d ? "Checked" : "Checking"} the weather in ${String(a.place ?? "").slice(0, 40)}`,
};

export const everydayHttp = { fetch: (url: string) => fetch(url, { signal: AbortSignal.timeout(15_000) }) };

export async function runEverydayTool(call: ToolCall): Promise<string> {
  let a: Record<string, any>;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return "Error: arguments were not valid JSON";
  }
  try {
    switch (call.name) {
      case "calculate": {
        const v = calc(String(a.expression ?? ""));
        return `${a.expression} ${Math.abs(v) > Number.MAX_SAFE_INTEGER ? "≈" : "="} ${fmt(v)}`; // past 2^53 only about 15 digits are right
      }
      case "convert_units": return await convert(Number(a.value), String(a.from ?? ""), String(a.to ?? ""));
      case "world_time": return worldTime(Array.isArray(a.zones) ? a.zones.map(String) : [String(a.zones ?? "")], a.time ? String(a.time) : undefined, a.from ? String(a.from) : undefined);
      case "weather": return await weather(String(a.place ?? ""), Math.min(7, Math.max(1, Math.round(Number(a.days) || 3))));
    }
    return `Error: unknown tool ${call.name}`;
  } catch (e) {
    return `Error: ${(e as Error).message}`;
  }
}

const fmt = (n: number) => String(Number.isSafeInteger(n) ? n : Number(n.toPrecision(15)));

// ---- Calculator: a small recursive-descent parser, no eval ----

const FUNCS: Record<string, (x: number) => number> = { sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil, ln: Math.log, log: Math.log10, sin: Math.sin, cos: Math.cos, tan: Math.tan, exp: Math.exp };
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };

export function calc(src: string): number {
  // "1,24,500" and "1,245.50" are numbers with group separators; "x" and "×" mean times.
  const s = src.replace(/(\d),(?=\d)/g, "$1").replace(/(\d|\))\s*[×x]\s*(?=[\d(.])/gi, "$1*").replace(/÷/g, "/").replace(/\*\*/g, "^").replace(/(\d+(?:\.\d+)?)\s*%\s*of\b/gi, "($1/100)*");
  const toks = s.match(/\d+\.?\d*(?:e[-+]?\d+)?|\.\d+|[a-z]+|[-+*/%^()]|\S/gi) ?? [];
  let i = 0;
  const peek = () => toks[i], next = () => toks[i++];
  const expect = (t: string) => (next() === t ? undefined : bad(`expected "${t}"`));
  const bad = (m: string): never => {
    throw new Error(`can't read "${src}": ${m}`);
  };
  const expr = (): number => {
    let v = term();
    while (peek() === "+" || peek() === "-") v = next() === "+" ? v + term() : v - term();
    return v;
  };
  const term = (): number => {
    let v = unary();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = next(), r = unary();
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  };
  const unary = (): number => (peek() === "-" ? (next(), -unary()) : peek() === "+" ? (next(), unary()) : power());
  const power = (): number => {
    const b = atom();
    return peek() === "^" ? (next(), b ** unary()) : b; // right-associative, binds tighter than unary minus on the left
  };
  const atom = (): number => {
    const t = next();
    if (t === undefined) return bad("it ends too soon");
    if (t === "(") {
      const v = expr();
      expect(")");
      return v;
    }
    if (/^(\d|\.\d)/.test(t)) return Number(t);
    const w = t.toLowerCase();
    if (w in CONSTS) return CONSTS[w];
    if (w in FUNCS) {
      expect("(");
      const v = expr();
      expect(")");
      return FUNCS[w](v);
    }
    return bad(`unknown "${t}"`);
  };
  const v = expr();
  if (i < toks.length) bad(`unexpected "${toks[i]}"`);
  if (!Number.isFinite(v)) bad("the result isn't a finite number (division by zero?)");
  return v;
}

// ---- Units and currency ----

// Each unit in its dimension's base unit (m, kg, L, m², m/s, byte, s).
const UNITS: Record<string, [string, number]> = {};
const add = (dim: string, factor: number, ...names: string[]) => names.forEach((n) => (UNITS[n.toLowerCase()] = [dim, factor]));
add("length", 1, "m", "meter", "meters", "metre", "metres");
add("length", 1000, "km", "kilometer", "kilometers", "kilometre", "kilometres");
add("length", 0.01, "cm", "centimeter", "centimeters");
add("length", 0.001, "mm", "millimeter", "millimeters");
add("length", 0.0254, "in", "inch", "inches");
add("length", 0.3048, "ft", "foot", "feet");
add("length", 0.9144, "yd", "yard", "yards");
add("length", 1609.344, "mi", "mile", "miles");
add("length", 1852, "nmi", "nautical mile", "nautical miles");
add("weight", 1, "kg", "kilogram", "kilograms", "kilo", "kilos");
add("weight", 0.001, "g", "gram", "grams");
add("weight", 1e-6, "mg", "milligram", "milligrams");
add("weight", 1000, "t", "tonne", "tonnes", "ton", "tons");
add("weight", 0.45359237, "lb", "lbs", "pound", "pounds");
add("weight", 0.028349523125, "oz", "ounce", "ounces");
add("weight", 6.35029318, "st", "stone", "stones");
add("volume", 1, "l", "liter", "liters", "litre", "litres");
add("volume", 0.001, "ml", "milliliter", "milliliters", "millilitre", "millilitres");
add("volume", 3.785411784, "gal", "gallon", "gallons");
add("volume", 0.946352946, "qt", "quart", "quarts");
add("volume", 0.473176473, "pt", "pint", "pints");
add("volume", 0.2365882365, "cup", "cups");
add("volume", 0.0295735295625, "fl oz", "floz", "fluid ounce", "fluid ounces");
add("volume", 0.0147867647813, "tbsp", "tablespoon", "tablespoons");
add("volume", 0.00492892159375, "tsp", "teaspoon", "teaspoons");
add("volume", 1000, "m3", "m³", "cubic meter", "cubic meters");
add("area", 1, "m2", "m²", "sqm", "square meter", "square meters");
add("area", 0.09290304, "ft2", "ft²", "sqft", "sq ft", "square foot", "square feet");
add("area", 1e6, "km2", "km²", "square kilometer", "square kilometers");
add("area", 4046.8564224, "acre", "acres");
add("area", 10000, "ha", "hectare", "hectares");
add("speed", 1, "m/s", "mps");
add("speed", 1 / 3.6, "km/h", "kmh", "kph");
add("speed", 0.44704, "mph", "mi/h");
add("speed", 0.514444, "knot", "knots", "kn");
add("data", 1, "b", "byte", "bytes");
add("data", 1e3, "kb", "kilobyte", "kilobytes");
add("data", 1e6, "mb", "megabyte", "megabytes");
add("data", 1e9, "gb", "gigabyte", "gigabytes");
add("data", 1e12, "tb", "terabyte", "terabytes");
add("data", 1024, "kib");
add("data", 1024 ** 2, "mib");
add("data", 1024 ** 3, "gib");
add("data", 1024 ** 4, "tib");
add("time", 1, "s", "sec", "second", "seconds");
add("time", 60, "min", "minute", "minutes");
add("time", 3600, "h", "hr", "hour", "hours");
add("time", 86400, "d", "day", "days");
add("time", 604800, "wk", "week", "weeks");
const TEMP: Record<string, [(v: number) => number, (k: number) => number]> = {
  c: [(v) => v + 273.15, (k) => k - 273.15],
  f: [(v) => ((v - 32) * 5) / 9 + 273.15, (k) => ((k - 273.15) * 9) / 5 + 32],
  k: [(v) => v, (k) => k],
};
const tempKey = (u: string) => ({ c: "c", "°c": "c", celsius: "c", f: "f", "°f": "f", fahrenheit: "f", k: "k", kelvin: "k" })[u.toLowerCase()];

export async function convert(value: number, from: string, to: string): Promise<string> {
  if (!Number.isFinite(value)) throw new Error("give a number to convert");
  const f = from.trim(), t = to.trim();
  const tf = tempKey(f), tt = tempKey(t);
  if (tf && tt) return `${fmt(value)} ${f} = ${fmt(Number(TEMP[tt][1](TEMP[tf][0](value)).toFixed(2)))} ${t}`;
  const uf = UNITS[f.toLowerCase()], ut = UNITS[t.toLowerCase()];
  if (uf && ut) {
    if (uf[0] !== ut[0]) throw new Error(`can't convert ${uf[0]} (${f}) to ${ut[0]} (${t})`);
    return `${fmt(value)} ${f} = ${fmt(Number(((value * uf[1]) / ut[1]).toPrecision(10)))} ${t}`;
  }
  if (/^[a-z]{3}$/i.test(f) && /^[a-z]{3}$/i.test(t)) {
    const [F, T] = [f.toUpperCase(), t.toUpperCase()];
    if (F === T) return `${fmt(value)} ${F} = ${fmt(value)} ${T}`;
    const res = await everydayHttp.fetch(`https://api.frankfurter.app/latest?from=${F}&to=${T}`);
    if (!res.ok) throw new Error(res.status === 404 || res.status === 422 ? `no rate for ${F} → ${T} (the rates cover about 30 major currencies)` : `the rates service answered ${res.status}`);
    const body = (await res.json()) as { date: string; rates: Record<string, number> };
    const rate = body.rates[T];
    if (!rate) throw new Error(`no rate for ${F} → ${T}`);
    return `${fmt(value)} ${F} = ${(value * rate).toFixed(2)} ${T} (1 ${F} = ${rate} ${T}, ECB reference rate of ${body.date})`;
  }
  throw new Error(`don't know the unit ${!uf && !tf ? `"${f}"` : `"${t}"`}`);
}

// ---- Time zones ----

/** True when "YYYY-MM-DD…" names a day that exists. Date itself turns 30 February into 2 March. */
export const realDay = (s: string) => {
  const d = new Date(`${s.slice(0, 10)}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s.slice(0, 10);
};

const zoneOk = (z: string) => {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: z });
    return true;
  } catch {
    return false;
  }
};
/** Minutes zone `z` is ahead of UTC at instant `ms`. */
function offset(z: string, ms: number): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: z, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(ms).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000) / 60000;
}

export function worldTime(zones: string[], time?: string, from?: string, now = Date.now()): string {
  const src = from ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  for (const z of [...zones, src]) if (!zoneOk(z)) throw new Error(`unknown zone "${z}": use an IANA name like Asia/Kolkata`);
  let at = now;
  if (time) {
    const m = /^(?:(\d{4})-(\d{2})-(\d{2})[ T])?(\d{1,2}):(\d{2})$/.exec(time.trim());
    if (!m || +m[4] > 23 || +m[5] > 59 || (m[1] && !realDay(time.trim()))) throw new Error(`"${time}" isn't a time: use HH:MM or YYYY-MM-DD HH:MM`);
    // Today's date in the source zone, unless one was given.
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: src }).format(now).split("-").map(Number);
    const [y, mo, d] = m[1] ? [+m[1], +m[2], +m[3]] : today;
    const wall = Date.UTC(y, mo - 1, d, +m[4], +m[5]);
    at = wall - offset(src, wall) * 60000;
    at = wall - offset(src, at) * 60000; // second pass settles DST edges
  }
  const show = (z: string) => `${z}: ${new Intl.DateTimeFormat("en-GB", { timeZone: z, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(at)} (UTC${fmtOffset(offset(z, at))})`;
  return [time ? `${time} in ${src} is:` : "Now:", ...zones.map(show)].join("\n");
}
const fmtOffset = (m: number) => `${m < 0 ? "-" : "+"}${String(Math.floor(Math.abs(m) / 60)).padStart(2, "0")}:${String(Math.abs(m) % 60).padStart(2, "0")}`;

// ---- Weather ----

const WMO: Record<number, string> = {
  0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "freezing fog",
  51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "freezing drizzle",
  61: "light rain", 63: "rain", 65: "heavy rain", 66: "freezing rain", 67: "freezing rain",
  71: "light snow", 73: "snow", 75: "heavy snow", 77: "snow grains", 80: "light showers", 81: "showers", 82: "violent showers",
  85: "snow showers", 86: "heavy snow showers", 95: "thunderstorm", 96: "thunderstorm with hail", 99: "thunderstorm with heavy hail",
};

async function weather(place: string, days: number): Promise<string> {
  const name = place.split(",")[0].trim(); // the geocoder takes a bare name
  if (!name) throw new Error("say which place");
  const geo = (await (await everydayHttp.fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&name=${encodeURIComponent(name)}`)).json()) as { results?: { name: string; admin1?: string; country?: string; latitude: number; longitude: number }[] };
  const p = geo.results?.[0];
  if (!p) throw new Error(`couldn't find a place called "${place}"`);
  const q = new URLSearchParams({
    latitude: String(p.latitude), longitude: String(p.longitude), timezone: "auto", forecast_days: String(days),
    current: "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,uv_index_max,sunrise,sunset",
  });
  const res = await everydayHttp.fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
  if (!res.ok) throw new Error(`the weather service answered ${res.status}`);
  const w = (await res.json()) as { current: Record<string, number>; daily: Record<string, (number | string)[]> };
  const c = w.current, d = w.daily;
  const lines = [
    `${[p.name, p.admin1, p.country].filter(Boolean).join(", ")}: now ${WMO[c.weather_code] ?? "—"}, ${c.temperature_2m}°C (feels ${c.apparent_temperature}°C), humidity ${c.relative_humidity_2m}%, wind ${c.wind_speed_10m} km/h${c.precipitation ? `, ${c.precipitation} mm rain` : ""}.`,
  ];
  for (let i = 0; i < (d.time?.length ?? 0); i++) {
    lines.push(`${d.time[i]}: ${WMO[d.weather_code[i] as number] ?? "—"}, ${d.temperature_2m_min[i]}–${d.temperature_2m_max[i]}°C, rain chance ${d.precipitation_probability_max[i] ?? "?"}% (${d.precipitation_sum[i]} mm), UV ${d.uv_index_max[i]}, sun ${String(d.sunrise[i]).slice(11)}–${String(d.sunset[i]).slice(11)}`);
  }
  return lines.join("\n");
}
