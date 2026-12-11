import fs from "node:fs";
import path from "node:path";
import * as ts from "typescript";
import { describe, expect, it } from "vitest";

// Garde-fous d'architecture de l'issue #160 : pas de `any` dans le code du bot ni de @hub/shared,
// et des services / routeurs centraux de taille raisonnable.
const repoRoot = path.resolve(__dirname, "../../../..");
const botSrc = path.join(repoRoot, "apps/bot/src");
const sharedSrc = path.join(repoRoot, "packages/shared/src");

const MAX_LINES = 600;
// Tous les services et routeurs sont gardés, y compris ceux créés après coup ; une exception doit citer son issue.
const SIZE_EXEMPTIONS: Record<string, string> = {
  "routes/TournamentRouter.ts": "#182",
};

function listTsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : listTsFiles(full);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [full] : [];
  });
}

function findAnyKeywords(file: string): string[] {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const hits: string[] = [];
  const visit = (node: ts.Node): void => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
      hits.push(`${path.relative(repoRoot, file)}:${line + 1}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

describe("Architecture du bot (#160)", () => {
  it("aucun type `any` dans apps/bot/src (hors tests)", () => {
    expect(listTsFiles(botSrc).flatMap(findAnyKeywords)).toEqual([]);
  });

  it("aucun type `any` dans packages/shared/src", () => {
    expect(listTsFiles(sharedSrc).flatMap(findAnyKeywords)).toEqual([]);
  });

  const sizeGuardedFiles = [
    ...listTsFiles(path.join(botSrc, "services")),
    ...listTsFiles(path.join(botSrc, "routes")),
    path.join(botSrc, "index.ts"),
  ]
    .map((file) => path.relative(botSrc, file).split(path.sep).join("/"))
    .filter((relative) => !(relative in SIZE_EXEMPTIONS));

  it.each(sizeGuardedFiles)(`%s ne dépasse pas ${MAX_LINES} lignes`, (relative) => {
    const lines = fs.readFileSync(path.join(botSrc, relative), "utf8").split("\n").length;
    expect(lines).toBeLessThanOrEqual(MAX_LINES);
  });

  it.each(Object.keys(SIZE_EXEMPTIONS))("l'exception de taille %s est toujours nécessaire", (relative) => {
    const lines = fs.readFileSync(path.join(botSrc, relative), "utf8").split("\n").length;
    expect(lines).toBeGreaterThan(MAX_LINES);
  });
});
