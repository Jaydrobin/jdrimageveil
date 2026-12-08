import { describe, expect, it } from "vitest";
import { isDirectory, listDirectories, listFiles, readText } from "../../tests/files.mjs";
import { localize, msg, plural, text, useI18n, type I18nLike } from "./i18n";

const LOCALES = "src/_locales";
const REFERENCE = "ko";

type Entry = { message: string; placeholders?: Record<string, { content: string }> };
type List = Record<string, Entry>;

function readList(locale: string): List {
  return JSON.parse(readText(`${LOCALES}/${locale}/messages.json`)) as List;
}

const locales: string[] = listDirectories(LOCALES);
const lists: Record<string, List> = Object.fromEntries(locales.map((locale) => [locale, readList(locale)]));
const reference = lists[REFERENCE]!;

// Placeholder names used in a message, and what each stands for ($1, $2).
function placeholders(entry: Entry): string[] {
  const used = [...entry.message.matchAll(/\$([A-Za-z0-9_]+)\$/g)].map((match) => match[1]!.toLowerCase());
  const defined = Object.entries(entry.placeholders ?? {}).map(([name, value]) => `${name.toLowerCase()}=${value.content}`);
  return [...new Set(used)].sort().concat(defined.sort());
}

// Korean particles change with the word before them (이/가, 을/를), and chrome.i18n cannot choose
// one, so none may follow a placeholder directly; counters such as 개 may.
function particleAfterPlaceholder(message: string): boolean {
  return /\$[A-Za-z0-9_]+\$(이|가|을|를|은|는|와|과|로|으로|랑|이랑|아|야|에게|께)/.test(message);
}

// Attributes whose values people read; they are filled only through data-i18n-attr.
const TEXT_ATTRIBUTES = ["title", "alt", "placeholder", "label", "aria-label", "aria-description", "aria-placeholder", "aria-roledescription", "aria-valuetext"];
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const TEXT_LITERAL = String.raw`(?<q>["'\`])[^"'\`]*[A-Za-zÀ-￿][^"'\`]*\k<q>`;

function hardCodedTextInHtml(html: string, keys: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const markup = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "");
  for (const text of markup.replace(/<[^>]*>/g, "\n").split("\n")) {
    if (text.trim() !== "") problems.push(`text "${text.trim()}"`);
  }
  for (const tag of markup.match(/<[a-z][^>]*>/gi) ?? []) {
    for (const name of TEXT_ATTRIBUTES) {
      // An empty alt marks a decorative image and carries no text.
      if (new RegExp(String.raw`\s${name}\s*=\s*"[^"]`, "i").test(tag)) problems.push(`attribute ${name} in ${tag}`);
    }
    if (/\stype\s*=\s*"(button|submit|reset)"/i.test(tag) && /\svalue\s*=/i.test(tag)) problems.push(`button value in ${tag}`);
    for (const [, key] of tag.matchAll(/\sdata-i18n\s*=\s*"([^"]*)"/g)) {
      if (!keys.has(key!)) problems.push(`unknown key ${key}`);
    }
    for (const [, pairs] of tag.matchAll(/\sdata-i18n-attr\s*=\s*"([^"]*)"/g)) {
      for (const pair of pairs!.split(";")) {
        const key = pair.split(":")[1]?.trim() ?? "";
        if (!keys.has(key)) problems.push(`unknown key ${key}`);
      }
    }
  }
  return problems;
}

const CODE_SINKS: RegExp[] = [
  new RegExp(String.raw`\.(textContent|innerText|outerHTML|title|placeholder|alt|ariaLabel|ariaDescription|nodeValue|label)\s*=\s*${TEXT_LITERAL}`),
  /\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write/,
  new RegExp(String.raw`\b(insertAdjacentText|createTextNode|alert|confirm|prompt)\s*\(\s*(["'\`]?[^)]*,\s*)?${TEXT_LITERAL}`),
  new RegExp(String.raw`\.(append|prepend|replaceChildren|before|after|replaceWith)\s*\(\s*${TEXT_LITERAL}`),
  new RegExp(String.raw`setAttribute\s*\(\s*["'](${TEXT_ATTRIBUTES.join("|")})["']\s*,\s*${TEXT_LITERAL}`),
  new RegExp(String.raw`\b(text|title)\s*:\s*${TEXT_LITERAL}`),
];

function hardCodedTextInCode(source: string): string[] {
  const problems: string[] = [];
  source.split("\n").forEach((line, index) => {
    const code = line.replace(/\/\/.*$/, "");
    if (HANGUL.test(code)) problems.push(`${index + 1}: Hangul`);
    for (const sink of CODE_SINKS) if (sink.test(code)) problems.push(`${index + 1}: ${code.trim()}`);
  });
  return problems;
}

const UI_DIRS = ["src/ui", "src/popup", "src/options", "src/background"].filter(isDirectory);

describe("message lists", () => {
  it("has the reference list and at least one other", () => {
    expect(locales).toContain(REFERENCE);
    expect(locales.length).toBeGreaterThan(1);
  });

  it.each(locales)("%s has the same keys as the reference list", (locale) => {
    expect(Object.keys(lists[locale]!).sort()).toEqual(Object.keys(reference).sort());
  });

  it.each(locales)("%s has the same placeholders as the reference list for every key", (locale) => {
    for (const [key, entry] of Object.entries(reference)) {
      const other = lists[locale]![key];
      if (other === undefined) continue;
      expect(placeholders(other), key).toEqual(placeholders(entry));
    }
  });

  it("puts no Korean right after a placeholder", () => {
    expect(particleAfterPlaceholder("$HOST$이 예외입니다")).toBe(true);
    expect(particleAfterPlaceholder("예외 항목 $ENTRY$ 때문에")).toBe(false);
    for (const [key, entry] of Object.entries(reference)) expect(particleAfterPlaceholder(entry.message), key).toBe(false);
  });

  it("falls back to the reference list: it is the manifest's default_locale and holds every manifest key", () => {
    const manifest = readText("src/manifest.json");
    expect(JSON.parse(manifest).default_locale).toBe(REFERENCE);
    const keys = [...manifest.matchAll(/__MSG_([A-Za-z0-9_@]+)__/g)].map((match) => match[1]!);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(reference, key).toHaveProperty(key);
  });

  it("falls back to the other plural form when a list has no key for a category", () => {
    const fake = (messages: Record<string, string>): I18nLike => ({
      getMessage: (key, subs = []) => (messages[key] ?? "").replace("$1", subs[0] ?? ""),
    });
    useI18n(fake({ langTag: "en", optionsExceptionCount_one: "$1 site", optionsExceptionCount_other: "$1 sites" }));
    expect(plural("optionsExceptionCount", 1)).toBe("1 site");
    expect(plural("optionsExceptionCount", 1000)).toBe("1,000 sites");
    useI18n(fake({ langTag: "ko", optionsExceptionCount_other: "사이트 $1개" }));
    expect(plural("optionsExceptionCount", 1)).toBe("사이트 1개");
    expect(msg("langTag")).toBe("ko");
  });

  it("formats numbers and lists for the shown list's language before substituting them", () => {
    const fake = (messages: Record<string, string>): I18nLike => ({
      getMessage: (key, subs = []) => (messages[key] ?? "").replace("$1", subs[0] ?? ""),
    });
    useI18n(fake({ langTag: "en", popupStatusWildcard: "<$1>", errorTooManyExceptions: "<$1>" }));
    expect(text({ key: "popupStatusWildcard", args: [["*.a.example", "*.b.example", "*.c.example"]] })).toBe("<*.a.example, *.b.example, and *.c.example>");
    expect(text({ key: "errorTooManyExceptions", args: [5000] })).toBe("<5,000>");
    useI18n(fake({ langTag: "ko", popupStatusWildcard: "<$1>" }));
    expect(text({ key: "popupStatusWildcard", args: [["*.a.example", "*.b.example"]] })).toBe("<*.a.example 및 *.b.example>");
  });
});

describe("no hard-coded text", () => {
  const keys = new Set(Object.keys(reference));

  it("finds planted text in HTML", () => {
    expect(hardCodedTextInHtml("<p>Hello</p>", keys)).toHaveLength(1);
    expect(hardCodedTextInHtml('<button title="Open"></button>', keys)).toHaveLength(1);
    expect(hardCodedTextInHtml('<img alt="" src="a.png">', keys)).toEqual([]);
    expect(hardCodedTextInHtml('<input type="submit" value="Go">', keys)).toHaveLength(1);
    expect(hardCodedTextInHtml('<p data-i18n="noSuchKey"></p>', keys)).toHaveLength(1);
    expect(hardCodedTextInHtml('<p data-i18n-attr="title:noSuchKey"></p>', keys)).toHaveLength(1);
    expect(hardCodedTextInHtml('<p data-i18n="appName"></p>\n  <b data-i18n-attr="title:appName"></b><script src="x.js"></script>', keys)).toEqual([]);
  });

  it("finds planted text in code", () => {
    for (const line of [
      'element.textContent = "Hello";',
      "element.title = `Open ${x}`;",
      'element.innerHTML = "";',
      'document.createTextNode("Hi")',
      'list.append("Remove")',
      'button.setAttribute("aria-label", "Close")',
      'chrome.action.setBadgeText({ text: "OFF" })',
      'alert("Saved")',
      'const label = "가림";',
    ]) {
      expect(hardCodedTextInCode(line), line).not.toEqual([]);
    }
    expect(hardCodedTextInCode('element.textContent = msg("appName"); element.textContent = ""; list.append(host);')).toEqual([]);
  });

  it("has none in the HTML of extension pages", () => {
    const pages = UI_DIRS.flatMap((dir) => listFiles(dir, ".html"));
    for (const page of pages) expect(hardCodedTextInHtml(readText(page), keys), page).toEqual([]);
  });

  it("has none in UI code", () => {
    const files = UI_DIRS.flatMap((dir) => listFiles(dir, ".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(hardCodedTextInCode(readText(file)), file).toEqual([]);
  });

  it("fills text and attributes from keys", () => {
    useI18n({ getMessage: (key) => `[${key}]` });
    const attributes = new Map<string, string>();
    const text = { dataset: { i18n: "appName" }, textContent: "" };
    const attr = { dataset: { i18nAttr: "title:popupOpenOptions; aria-label:appName" }, setAttribute: (name: string, value: string) => attributes.set(name, value) };
    const doc = {
      ownerDocument: null,
      documentElement: { lang: "" },
      querySelectorAll: (selector: string) => (selector === "[data-i18n]" ? [text] : [attr]),
    };
    localize(doc as unknown as Document);
    expect(doc.documentElement.lang).toBe("[langTag]");
    expect(text.textContent).toBe("[appName]");
    expect(Object.fromEntries(attributes)).toEqual({ title: "[popupOpenOptions]", "aria-label": "[appName]" });
  });
});
