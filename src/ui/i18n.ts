import type reference from "../_locales/ko/messages.json";

// The Korean list is the reference list: every list has its keys (src/ui/i18n.test.ts), and
// chrome.i18n falls back to it, the manifest's default_locale, for a key a list lacks.
export type MessageKey = keyof typeof reference;
type PluralBase<K> = K extends `${infer Base}_other` ? Base : never;
export type PluralKey = PluralBase<MessageKey>;

export interface I18nLike {
  getMessage(key: string, substitutions?: string[]): string;
}

let api: I18nLike = globalThis.chrome?.i18n;

export function useI18n(next: I18nLike): void {
  api = next;
}

export function msg(key: MessageKey, ...substitutions: string[]): string {
  return api.getMessage(key, substitutions);
}

// The tag of the list actually shown, fallback included, unlike the browser's UI language.
export function langTag(): string {
  return msg("langTag");
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat(langTag()).format(value);
}

export type TextArg = string | number | readonly string[];

// Numbers and lists are formatted for the list's language before they are substituted.
export function text(value: { key: MessageKey; args: TextArg[] }): string {
  return msg(value.key, ...value.args.map(formatArg));
}

function formatArg(arg: TextArg): string {
  if (typeof arg === "number") return formatNumber(arg);
  if (typeof arg === "string") return arg;
  return new Intl.ListFormat(langTag(), { type: "conjunction" }).format(arg);
}

export function plural(base: PluralKey, count: number): string {
  const category = new Intl.PluralRules(langTag()).select(count);
  const key = `${base}_${category}`;
  // Only the categories a list's language uses are keys; `other` is in every list.
  const found = api.getMessage(key, [formatNumber(count)]);
  return found !== "" ? found : api.getMessage(`${base}_other`, [formatNumber(count)]);
}

// data-i18n="key" fills the text; data-i18n-attr="title:key;aria-label:key" fills attributes.
export function localize(root: ParentNode & Node): void {
  const document = root.ownerDocument ?? (root as Document);
  document.documentElement.lang = langTag();
  for (const element of root.querySelectorAll<HTMLElement>("[data-i18n]")) {
    element.textContent = api.getMessage(element.dataset.i18n ?? "");
  }
  for (const element of root.querySelectorAll<HTMLElement>("[data-i18n-attr]")) {
    for (const pair of (element.dataset.i18nAttr ?? "").split(";")) {
      const [name, key] = pair.split(":").map((part) => part.trim());
      if (name && key) element.setAttribute(name, api.getMessage(key));
    }
  }
}
