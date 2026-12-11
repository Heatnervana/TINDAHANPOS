// S2/T043: no screen or settings text claims an official or compliant document (spec FR-035, SC-007;
// research R-213). Every string literal, template text and JSX text in the renderer is checked against
// the one shared denylist after the receipt disclaimer is removed. Receipts are checked in
// packages/domain/test/receipt.test.ts.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { wordingViolations } from '@tindahanpos/domain';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const here = import.meta.dirname;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** The texts a person can see: string literals, template parts and JSX text. */
function texts(file: string): string[] {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    )
      out.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(src);
  return out;
}

describe('renderer wording (FR-035, SC-007)', () => {
  it('no visible text matches the denylist', () => {
    const files = sources(here);
    expect(files.length).toBeGreaterThan(30);
    const found: string[] = [];
    for (const f of files)
      for (const t of texts(f))
        for (const v of wordingViolations(t))
          found.push(`${path.relative(here, f)}: "${v}" in "${t}"`);
    expect(found).toEqual([]);
  });

  it('the check finds a claim when there is one', () => {
    expect(wordingViolations('BIR-accredited official receipt')).not.toEqual([]);
  });
});
