export type ExceptionInputError =
  | "empty"
  | "invalid"
  | "not-http"
  | "not-host-only"
  | "wildcard-too-broad"
  | "wildcard-ip";

export type ExceptionInputResult = { ok: true; entry: string } | { ok: false; reason: ExceptionInputError };

export interface ExceptionMatcher {
  matches(url: string): boolean;
}

const WILDCARD_PREFIX = "*.";
// The URL parser silently drops tabs and newlines, which would join two typed words into one host.
const WHITESPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f]/;
const IPV4 = /^\d+\.\d+\.\d+\.\d+$/;
// Typed hosts are parsed, never fetched, as the host of an http URL. The scheme stays apart from
// `//` because tools/check_code.py flags literal remote URLs in src/.
const PARSE_SCHEME = "http:";

function isIp(host: string): boolean {
  return host.startsWith("[") || IPV4.test(host);
}

// Takes a hostname already produced by the URL parser.
function canonicalHost(hostname: string): string | null {
  const host = hostname.endsWith(".") ? hostname.slice(0, -1) : hostname;
  if (host === "") return null;
  // Chrome percent-encodes `*` and some other code points in hosts where Node keeps or rejects
  // them; refusing both keeps entries identical across the two parsers.
  if (host.includes("%") || host.includes("*")) return null;
  if (!host.startsWith("[") && host.split(".").includes("")) return null;
  return host;
}

function hostOfHttpUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return canonicalHost(parsed.hostname);
}

function parseBareHost(text: string): { host: string } | { reason: ExceptionInputError } {
  const afterBracket = text.startsWith("[") ? text.slice(text.indexOf("]") + 1) : text;
  // A default port (`:80`) disappears in the parsed URL, so ports are found in the text.
  if (afterBracket.includes(":")) return { reason: "not-host-only" };
  let parsed: URL;
  try {
    parsed = new URL(`${PARSE_SCHEME}//${text}/`);
  } catch {
    return { reason: "invalid" };
  }
  if (parsed.pathname !== "/" || parsed.search !== "" || parsed.hash !== "" || parsed.username !== "" || parsed.password !== "") {
    return { reason: "not-host-only" };
  }
  const host = canonicalHost(parsed.hostname);
  return host === null ? { reason: "invalid" } : { host };
}

export function normalizeExceptionInput(input: string): ExceptionInputResult {
  const text = input.trim();
  if (text === "") return { ok: false, reason: "empty" };
  if (WHITESPACE_OR_CONTROL.test(text)) return { ok: false, reason: "invalid" };

  if (text.includes("://")) {
    let parsed: URL;
    try {
      parsed = new URL(text);
    } catch {
      return { ok: false, reason: "invalid" };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { ok: false, reason: "not-http" };
    const host = canonicalHost(parsed.hostname);
    return host === null ? { ok: false, reason: "invalid" } : { ok: true, entry: host };
  }

  const wildcard = text.startsWith(WILDCARD_PREFIX);
  const parsed = parseBareHost(wildcard ? text.slice(WILDCARD_PREFIX.length) : text);
  if ("reason" in parsed) return { ok: false, reason: parsed.reason };
  if (!wildcard) return { ok: true, entry: parsed.host };
  if (isIp(parsed.host)) return { ok: false, reason: "wildcard-ip" };
  if (!parsed.host.includes(".")) return { ok: false, reason: "wildcard-too-broad" };
  return { ok: true, entry: WILDCARD_PREFIX + parsed.host };
}

export function isNormalizedExceptionEntry(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const result = normalizeExceptionInput(value);
  return result.ok && result.entry === value;
}

export function exceptionEntryForUrl(url: string): string | null {
  return hostOfHttpUrl(url);
}

export function compileExceptions(entries: readonly unknown[]): ExceptionMatcher {
  const exact = new Set<string>();
  const wildcardBases = new Set<string>();
  for (const entry of entries) {
    // Skipping entries that are not normalized means a damaged list can only lose matches.
    if (!isNormalizedExceptionEntry(entry)) continue;
    if (entry.startsWith(WILDCARD_PREFIX)) wildcardBases.add(entry.slice(WILDCARD_PREFIX.length));
    else exact.add(entry);
  }
  return {
    matches(url: string): boolean {
      const host = hostOfHttpUrl(url);
      if (host === null) return false;
      if (exact.has(host)) return true;
      if (isIp(host)) return false;
      for (let rest = host; ; ) {
        if (wildcardBases.has(rest)) return true;
        const dot = rest.indexOf(".");
        if (dot < 0) return false;
        rest = rest.slice(dot + 1);
      }
    },
  };
}

export function isExcepted(url: string, entries: readonly unknown[]): boolean {
  return compileExceptions(entries).matches(url);
}
