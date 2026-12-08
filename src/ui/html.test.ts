import { describe, expect, it } from "vitest";
import { isDirectory, listFiles, readText } from "../../tests/files.mjs";

// Ids an extension page defines twice, and references (for, aria-labelledby, aria-describedby,
// aria-controls) to ids it does not define.
function idProblems(html: string): string[] {
  const markup = html.replace(/<!--[\s\S]*?-->/g, "");
  const ids = [...markup.matchAll(/\sid\s*=\s*"([^"]+)"/g)].map((match) => match[1]!);
  const problems = ids.filter((id, index) => ids.indexOf(id) !== index).map((id) => `duplicate id ${id}`);
  for (const [, , list] of markup.matchAll(/\s(for|aria-labelledby|aria-describedby|aria-controls)\s*=\s*"([^"]*)"/g)) {
    for (const id of list!.split(/\s+/).filter(Boolean)) if (!ids.includes(id)) problems.push(`missing id ${id}`);
  }
  return problems;
}

const PAGES = ["src/popup", "src/options"].filter(isDirectory).flatMap((dir) => listFiles(dir, ".html"));

describe("extension page markup", () => {
  it("finds planted problems", () => {
    expect(idProblems('<h2 id="a"></h2><h3 id="a"></h3>')).toEqual(["duplicate id a"]);
    expect(idProblems('<div aria-labelledby="a b"></div><p id="a"></p>')).toEqual(["missing id b"]);
    expect(idProblems('<label for="x"></label><input id="x">')).toEqual([]);
  });

  it.each(PAGES)("%s has unique ids and references only ids it defines", (page) => {
    expect(idProblems(readText(page))).toEqual([]);
  });
});
