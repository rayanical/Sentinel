import { parseServerEnv } from "@sentinel/config";

export type ResolvedLocation = {
  city: string | null;
  country: string | null;
  neighborhood: string | null;
  placeLabel: string | null;
  postalCode: string | null;
  provider: "nominatim";
  region: string | null;
};

const cache = new Map<string, ResolvedLocation | null>();
let providerTail = Promise.resolve();
let lastProviderCallAt = 0;
type Fetcher = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export async function reverseGeocode(
  latitude: number,
  longitude: number,
  dependencies: {
    fetch?: Fetcher;
    provider?: "disabled" | "nominatim";
  } = {},
) {
  const provider =
    dependencies.provider ??
    parseServerEnv(process.env).WALLET_GEOCODING_PROVIDER;
  if (provider === "disabled") return null;
  const key = `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
  if (cache.has(key)) return cache.get(key) ?? null;

  const previous = providerTail;
  let release: () => void = () => undefined;
  providerTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    const delay = Math.max(0, 1_000 - (Date.now() - lastProviderCallAt));
    if (delay) await Bun.sleep(delay);
    lastProviderCallAt = Date.now();
    const url = new URL("https://nominatim.openstreetmap.org/reverse");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("lat", String(latitude));
    url.searchParams.set("lon", String(longitude));
    url.searchParams.set("layer", "address");
    url.searchParams.set("zoom", "16");
    const response = await (dependencies.fetch ?? fetch)(url, {
      headers: {
        "Accept-Language": "en",
        "User-Agent": "Sentinel/0.1 (local wallet telemetry demo)",
      },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error("Reverse geocoding unavailable");
    const payload = (await response.json()) as Record<string, unknown>;
    const address = asRecord(payload.address);
    const city = firstText(address, [
      "city",
      "town",
      "village",
      "municipality",
    ]);
    const country = firstText(address, ["country_code"])?.toUpperCase() ?? null;
    const neighborhood = firstText(address, [
      "neighbourhood",
      "suburb",
      "quarter",
      "borough",
    ]);
    const region = firstText(address, ["state", "region"]);
    const result: ResolvedLocation = {
      city,
      country,
      neighborhood,
      placeLabel:
        [neighborhood, city, region, country].filter(Boolean).join(", ") ||
        text(payload.display_name, 300),
      postalCode: firstText(address, ["postcode"]),
      provider: "nominatim",
      region,
    };
    if (cache.size >= 500) cache.delete(cache.keys().next().value ?? "");
    cache.set(key, result);
    return result;
  } finally {
    release();
  }
}

function asRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function firstText(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = text(record[key], 160);
    if (value) return value;
  }
  return null;
}

function text(value: unknown, maximum: number) {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, maximum)
    : null;
}
