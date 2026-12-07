export function normalizeLocation(raw: string) {
  const normalized = raw.normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[^a-z0-9]/g, "");
  const aliases: Record<string, string> = {
    tphochiminh: "VN-SG", tphcm: "VN-SG", hcm: "VN-SG", hcmc: "VN-SG", hochiminh: "VN-SG",
    hochiminhcity: "VN-SG", thanhphohochiminh: "VN-SG", saigon: "VN-SG",
    hanoi: "VN-HN", danang: "VN-DN"
  };
  return aliases[normalized] ?? null;
}

export function analyzeSalary(raw: string, allowImplicitCurrency = true) {
  const value = raw.normalize("NFC").toLocaleLowerCase("vi");
  const currencies = new Set(value.match(/\bvnd\b|vnđ|₫|\busd\b|\beur\b|€|\bsgd\b|\bjpy\b|\baud\b|\bgbp\b|£|\bcad\b/gu)?.map((unit) => ({ "₫": "vnd", "vnđ": "vnd", "€": "eur", "£": "gbp" }[unit] ?? unit)));
  const unit = [...currencies][0];
  const currency = currencies.size > 1 ? null : unit?.toUpperCase() ?? (allowImplicitCurrency && /triệu|nghìn|ngàn/u.test(value) ? "VND" : null);
  const periods = [
    ["month", /tháng|\bmonths?\b|\bmonthly\b/u],
    ["year", /năm|\byears?\b|\bannual(?:ly)?\b/u],
    ["hour", /giờ|\bhours?\b|\bhourly\b/u],
    ["day", /ngày|\bdays?\b|\bdaily\b/u],
  ] as const;
  const periodMatches = periods.filter(([, pattern]) => pattern.test(value));
  const period = periodMatches.length === 1 ? periodMatches[0][0] : null;
  const grossNet = /\bgross\b/u.test(value) && !/\bnet\b/u.test(value) ? "gross" : /\bnet\b/u.test(value) && !/\bgross\b/u.test(value) ? "net" : "unknown";
  const result = { raw, currency, period, grossNet, min: null as number | null, max: null as number | null, kind: "undisclosed" };
  if (/th[ỏo]a\s*thu[ậa]n|negotiable|thương lượng/u.test(value)) return { ...result, kind: "negotiable" };
  const amount = value.split(/\+|\bbonus\b|\bcommission\b|\bthưởng\b|\bhoa hồng\b/u, 1)[0];
  const numbers = [...amount.matchAll(/(\d+(?:[.,]\d+)*)(?:\s*(triệu|nghìn|ngàn|[kKmM]\b))?/gu)];
  if (!currency || !numbers.length || numbers.length > 2) return result;
  const magnitude = numbers.at(-1)?.[2];
  const parsed = numbers.map((match) => {
    const suffix = match[2] ?? magnitude;
    const separator = /^\d{1,3}(?:[.,]\d{3})+$/u.test(match[1]);
    const base = Number(separator ? match[1].replace(/[.,]/gu, "") : match[1].replace(",", "."));
    return base * (suffix === "triệu" || suffix === "m" ? 1_000_000 : suffix ? 1_000 : 1);
  });
  const [min, max] = parsed;
  if (parsed.some((number) => !Number.isFinite(number) || number < 0)) return result;
  if (parsed.length === 1 && /tối đa|lên đến|up to/u.test(amount)) return { ...result, max: min, kind: "up_to" };
  if (parsed.length === 1 && /(?:^|\s)từ\s|\bfrom\b/u.test(amount)) return { ...result, min, kind: "from" };
  if (parsed.length === 2 && min <= max && /\d\s*(?:(?:triệu|nghìn|ngàn|[km]|vnd|usd|eur)\s*)?[-–—~]|\s(?:đến|to)\s/u.test(amount)) return { ...result, min, max, kind: "range" };
  return parsed.length === 1 ? { ...result, min, max: min, kind: "fixed" } : result;
}
