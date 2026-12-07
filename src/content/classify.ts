import { compileExceptions } from "../storage/exceptions";
import type { Snapshot } from "../storage/schema";

export type Mode = { kind: "pending" } | { kind: "off" } | { kind: "on"; maxPx: number | null };

export const PENDING: Mode = Object.freeze({ kind: "pending" });
export const OFF: Mode = Object.freeze({ kind: "off" });

// True releases the element. A 0 side shows nothing, so it stays hidden until it gets a size (D-008).
export function classify(width: number, height: number, maxPx: number | null): boolean {
  return maxPx !== null && width > 0 && height > 0 && width <= maxPx && height <= maxPx;
}

export function modeFor(snapshot: Snapshot | undefined, topUrl: string): Mode {
  if (snapshot === undefined) return PENDING;
  if (!snapshot.settings.enabled) return OFF;
  if (compileExceptions(snapshot.exceptions).matches(topUrl)) return OFF;
  return { kind: "on", maxPx: snapshot.settings.iconExemption ? snapshot.settings.iconMaxPx : null };
}

export function sameMode(a: Mode, b: Mode): boolean {
  return a.kind === b.kind && (a.kind !== "on" || a.maxPx === (b as { maxPx: number | null }).maxPx);
}

export interface FrameLike {
  readonly location: { readonly href: string };
  readonly parent: FrameLike;
}

// The top URL when this frame hides, null when it must not (D-009, D-019). Reading the location of
// a cross-origin window throws, so a frame hides only if it can read every ancestor up to the top;
// checking top alone would miss a same-origin frame nested inside a cross-origin one.
export function hidingTopUrl(frame: FrameLike): string | null {
  try {
    for (let current = frame; ; current = current.parent) {
      const href = current.location.href;
      if (current.parent === current) return href;
    }
  } catch {
    return null;
  }
}

// Built-in elements attachShadow accepts (DOM standard, "valid shadow host name"); the parser
// attaches a declarative root only where attachShadow would succeed. Custom element names have a hyphen.
const BUILTIN_HOSTS = new Set(["article", "aside", "blockquote", "body", "div", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "main", "nav", "p", "section", "span"]);

export function canHostShadow(localName: string): boolean {
  return localName.includes("-") || BUILTIN_HOSTS.has(localName);
}

// The list to assign so that sheet comes first, or null when it already does. Inside a root, layers
// declared in earlier adopted sheets win for !important rules (D-029).
export function sheetFirst<T>(list: readonly T[], sheet: T): T[] | null {
  return list[0] === sheet ? null : [sheet, ...list.filter((item) => item !== sheet)];
}
