import { describe, expect, it } from "vitest";
import {
  compileExceptions,
  exceptionEntryForUrl,
  isNormalizedExceptionEntry,
  matchingExceptions,
  normalizeExceptionInput,
} from "./exceptions";

describe("normalizeExceptionInput", () => {
  const accepted: [string, string][] = [
    ["example.com", "example.com"],
    ["  Example.COM  ", "example.com"],
    ["example.com.", "example.com"],
    ["www.example.com", "www.example.com"],
    ["*.example.com", "*.example.com"],
    ["*.Example.com.", "*.example.com"],
    ["Bücher.example", "xn--bcher-kva.example"],
    ["xn--bcher-kva.example", "xn--bcher-kva.example"],
    ["*.bücher.example", "*.xn--bcher-kva.example"],
    ["example。com", "example.com"],
    ["%65xample.com", "example.com"],
    ["localhost", "localhost"],
    ["intranet", "intranet"],
    ["192.168.0.10", "192.168.0.10"],
    ["0x7f.1", "127.0.0.1"],
    ["[::1]", "[::1]"],
    ["[0:0::1]", "[::1]"],
    ["https://Mail.Example.com:8443/inbox?x=1#top", "mail.example.com"],
    ["http://[::1]:3000/", "[::1]"],
  ];
  it.each(accepted)("accepts %j as %j", (input, entry) => {
    expect(normalizeExceptionInput(input)).toEqual({ ok: true, entry });
  });

  const refused: [string, string][] = [
    ["", "empty"],
    ["   ", "empty"],
    ["exa mple.com", "invalid"],
    ["exa\tmple.com", "invalid"],
    ["a..b", "invalid"],
    ["example.com..", "invalid"],
    [".", "invalid"],
    ["*", "invalid"],
    ["*.", "invalid"],
    ["a*b.com", "invalid"],
    ["*.*.example.com", "invalid"],
    ["example.com%2F", "invalid"],
    ["example.123", "invalid"],
    ["example.com/path", "not-host-only"],
    ["example.com/", "not-host-only"],
    ["example.com?q", "not-host-only"],
    ["example.com#x", "not-host-only"],
    ["user@example.com", "not-host-only"],
    ["example.com:8080", "not-host-only"],
    ["example.com:80", "not-host-only"],
    ["[::1]:80", "not-host-only"],
    ["ftp://example.com", "not-http"],
    ["file:///C:/page.html", "not-http"],
    ["chrome-extension://abc/page.html", "not-http"],
    ["http://", "invalid"],
    ["http://*.example.com/", "invalid"],
    ["*.com", "wildcard-too-broad"],
    ["*.localhost", "wildcard-too-broad"],
    ["*.com.", "wildcard-too-broad"],
    ["*.10.0.0.1", "wildcard-ip"],
    ["*.3.4", "wildcard-ip"],
    ["*.[::1]", "wildcard-ip"],
  ];
  it.each(refused)("refuses %j with %s", (input, reason) => {
    expect(normalizeExceptionInput(input)).toEqual({ ok: false, reason });
  });

  it("is idempotent on every accepted entry", () => {
    for (const [, entry] of accepted) {
      expect(normalizeExceptionInput(entry)).toEqual({ ok: true, entry });
      expect(isNormalizedExceptionEntry(entry)).toBe(true);
    }
  });

  it("does not treat non-strings or unnormalized strings as entries", () => {
    for (const value of [undefined, null, 1, {}, ["example.com"], "Example.com", "example.com.", " example.com"]) {
      expect(isNormalizedExceptionEntry(value)).toBe(false);
    }
  });
});

describe("exceptionEntryForUrl", () => {
  it.each([
    ["https://mail.example.com/inbox", "mail.example.com"],
    ["https://WWW.Example.com./", "www.example.com"],
    ["http://localhost:3000/", "localhost"],
    ["http://[::1]:8080/", "[::1]"],
    ["https://bücher.example/", "xn--bcher-kva.example"],
  ])("gives the exact host of %j", (url, entry) => {
    expect(exceptionEntryForUrl(url)).toBe(entry);
  });

  it.each(["", "not a url", "file:///C:/page.html", "file://server/share", "about:blank", "data:text/html,x", "blob:https://example.com/abc", "chrome://settings", "chrome-extension://abc/popup.html", "http://a..b/"])(
    "gives null for %j",
    (url) => {
      expect(exceptionEntryForUrl(url)).toBeNull();
    },
  );

  it("gives entries that normalization keeps as they are", () => {
    for (const url of ["https://WWW.Example.com./", "http://[0:0::1]/", "http://0x7f.1/", "https://例え.テスト/"]) {
      const entry = exceptionEntryForUrl(url);
      expect(entry).not.toBeNull();
      expect(isNormalizedExceptionEntry(entry)).toBe(true);
    }
  });
});

describe("compileExceptions", () => {
  const entries = [
    "example.com",
    "*.corp.example.org",
    "mail.example.net",
    "localhost",
    "intranet",
    "192.168.0.10",
    "[::1]",
    "xn--bcher-kva.example",
    "www.site.test",
  ];

  // [url, expected]: every row where a looser rule would wrongly match is false.
  const table: [string, boolean][] = [
    ["https://example.com/", true],
    ["http://example.com:8080/path?q=1#x", true],
    ["https://EXAMPLE.COM/", true],
    ["https://example.com./", true],
    ["https://user:pw@example.com/", true],
    ["https://www.example.com/", false],
    ["https://sub.example.com/", false],
    ["https://notexample.com/", false],
    ["https://evil-example.com/", false],
    ["https://example.com.evil.net/", false],
    ["https://example.co/", false],
    ["https://examplexcom/", false],
    ["https://corp.example.org/", true],
    ["https://wiki.corp.example.org/", true],
    ["https://a.b.corp.example.org:444/", true],
    ["https://WIKI.Corp.Example.org./", true],
    ["https://notcorp.example.org/", false],
    ["https://corp-example.org/", false],
    ["https://example.org/", false],
    ["https://corp.example.org.evil.net/", false],
    ["https://evilcorp.example.org/", false],
    ["https://mail.example.net/", true],
    ["https://x.mail.example.net/", false],
    ["https://example.net/", false],
    ["http://localhost:3000/", true],
    ["http://localhost:8080/", true],
    ["http://app.localhost/", false],
    ["http://intranet/", true],
    ["http://intranet.evil.net/", false],
    ["http://192.168.0.10/", true],
    ["http://192.168.0.10:8080/", true],
    ["http://192.168.0.1/", false],
    ["http://192.168.0.100/", false],
    ["http://0xc0.168.0.10/", true],
    ["http://[::1]/", true],
    ["http://[0:0::1]:3000/", true],
    ["http://[::2]/", false],
    ["https://bücher.example/", true],
    ["https://BÜCHER.example/", true],
    ["https://xn--bcher-kva.example/", true],
    ["https://bucher.example/", false],
    ["https://www.site.test/", true],
    ["https://site.test/", false],
    ["", false],
    ["not a url", false],
    ["//example.com/", false],
    ["example.com", false],
    ["ftp://example.com/", false],
    ["ws://example.com/", false],
    ["file:///example.com/", false],
    ["file://localhost/etc/hosts", false],
    ["file://intranet/share", false],
    ["blob:https://example.com/0f0e", false],
    ["about:blank", false],
    ["data:text/html,example.com", false],
    ["chrome://example.com/", false],
    ["view-source:https://example.com/", false],
  ];

  const matcher = compileExceptions(entries);
  it.each(table)("judges %j as %s", (url, expected) => {
    expect(matcher.matches(url)).toBe(expected);
  });

  it("skips entries that are not normalized, so damage only loses matches", () => {
    const damaged = compileExceptions(["Example.com", "*.com", "*", "", " example.com", "example.com.", 42, null, { host: "example.com" }, "*.10.0.0.1"]);
    for (const [url] of table) expect(damaged.matches(url)).toBe(false);
  });

  it.each(table)("matchingExceptions agrees on %j", (url, expected) => {
    expect(matchingExceptions(entries, url).length > 0).toBe(expected);
  });
});

describe("matchingExceptions", () => {
  const entries = ["*.example.com", "www.example.com", "*.www.example.com", "other.test", "192.168.0.10", "Example.org", 7];

  it.each([
    ["https://www.example.com/a", ["*.example.com", "www.example.com", "*.www.example.com"]],
    ["https://example.com/", ["*.example.com"]],
    ["https://a.b.example.com/", ["*.example.com"]],
    ["https://notexample.com/", []],
    ["http://192.168.0.10/", ["192.168.0.10"]],
    ["https://example.org/", []],
    ["file:///C:/x.html", []],
    ["chrome://version/", []],
    ["not a url", []],
  ])("lists the entries that match %s in list order", (url, expected) => {
    expect(matchingExceptions(entries, url)).toEqual(expected);
  });
});
