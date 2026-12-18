// gc-cockpit#59 : les quatre règles du fil aéré, figées dans maire.css (le rendu se vérifie au navigateur).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';

const css = readFileSync(join(import.meta.dirname, '../web/maire.css'), 'utf8');
const regle = (sel: string) => css.split('\n').find((l) => l.startsWith(sel + ' {')) ?? '';
const M = '.chat .bulle.maire .md';

it('maire#59 : espacement, code insécable, tableaux à lignes, titres en accent ; bulles du user à part', () => {
  assert.match(regle(M), /line-height: 1\.6/);
  assert.match(regle(`${M} :where(p, ul, ol, table, blockquote, .md-code)`), /margin: 0 0 10px/);
  assert.match(regle(`${M} li + li`), /margin-top: 3px/);
  assert.match(regle(`${M} li > :where(ul, ol)`), /margin: 3px 0 4px/);
  assert.match(regle(`${M} :not(pre) > code`), /white-space: nowrap; padding: 1px 5px/);
  assert.match(regle(`${M} th, ${M} td`), /padding: 5px 10px; border: 0; border-bottom: 1px solid var\(--border\)/);
  assert.match(regle(`${M} th`), /background: var\(--surface-2\); font-weight: 700/);
  assert.match(regle(`${M} table`), /font-size: \.94em/);
  assert.match(regle(`${M} :is(h3, h4, h5)`), /font-size: 1\.08em; color: var\(--accent\); margin: 16px 0 6px/);
  assert.match(regle(`${M} > :is(h3, h4, h5):first-child`), /margin-top: 0/);
  assert.match(regle('.chat .bulle.toi .md p'), /margin: 4px 0/, 'les bulles du user gardent leurs marges');
});
