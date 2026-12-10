// Reads a TypeScript data file from Pokémon Showdown WITHOUT running it.
// The file is parsed into a syntax tree and only literal values
// (strings, numbers, booleans, null, arrays, objects) are copied out.
// Functions and anything computed are skipped, so no downloaded code executes.
import fs from 'node:fs';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);

function loadTs() {
  const tries = [process.env.TS_MODULE, 'typescript', '../build/node_modules/typescript'];
  for (const t of tries) {
    if (!t) continue;
    try { return require(t); } catch {}
  }
  throw new Error('typescript package not found (npm install typescript)');
}
const ts = loadTs();

const SKIP = Symbol('skip');

function propName(p) {
  const n = p.name;
  if (!n) return null;
  if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) return n.text;
  if (ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isComputedPropertyName(n) && ts.isStringLiteral(n.expression)) return n.expression.text;
  return null;
}

function value(node) {
  if (!node) return SKIP;
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression?.(node) || ts.isTypeAssertionExpression?.(node)) node = node.expression;
  switch (node.kind) {
  case ts.SyntaxKind.StringLiteral:
  case ts.SyntaxKind.NoSubstitutionTemplateLiteral: return node.text;
  case ts.SyntaxKind.NumericLiteral: return Number(node.text);
  case ts.SyntaxKind.TrueKeyword: return true;
  case ts.SyntaxKind.FalseKeyword: return false;
  case ts.SyntaxKind.NullKeyword: return null;
  default: break;
  }
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) {
    return -Number(node.operand.text);
  }
  if (ts.isArrayLiteralExpression(node)) {
    const out = [];
    for (const el of node.elements) {
      const v = value(el);
      if (v !== SKIP) out.push(v);
    }
    return out;
  }
  if (ts.isObjectLiteralExpression(node)) {
    const out = {};
    for (const p of node.properties) {
      if (ts.isPropertyAssignment(p)) {
        const k = propName(p);
        if (k == null) continue;
        const v = value(p.initializer);
        if (v !== SKIP) out[k] = v;
      } else if (ts.isShorthandPropertyAssignment(p)) {
        continue;
      }
    }
    return out;
  }
  return SKIP;
}

/** Returns {exportName: literalValue} for every `export const X = <literal>` in the file. */
export function readTsLiterals(file) {
  const src = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const out = {};
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) {
      if (!d.initializer || !ts.isIdentifier(d.name)) continue;
      const v = value(d.initializer);
      if (v !== SKIP) out[d.name.text] = v;
    }
  }
  return out;
}
