// Empilement de la coque (web/src/coque.css) : le détail du pouls, posé dans le bandeau, doit passer
// au-dessus du panneau latéral sur tous les onglets qui en ont un (gk-t249), et tenir dans 360 px.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const css = readFileSync(new URL('../src/coque.css', import.meta.url), 'utf8');
const regle = (sel: string): string => {
  const m = css.match(new RegExp(`(^|\\n)${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`));
  assert.ok(m, `règle ${sel} absente`);
  return m[2];
};
const z = (sel: string): number => Number(regle(sel).match(/z-index: (\d+)/)?.[1]);

describe('empilement de la coque', () => {
  it('le bandeau passe au-dessus du panneau latéral et de son onglet', () => {
    assert.ok(z('.bandeau') > z('aside.panneau'), `bandeau ${z('.bandeau')} ≤ panneau ${z('aside.panneau')}`);
    assert.ok(z('.bandeau') > z('.panneau-onglet'), `bandeau ${z('.bandeau')} ≤ onglet du panneau ${z('.panneau-onglet')}`);
  });

  it('le détail du pouls prend la largeur du bandeau, pas celle de la fenêtre (barre de défilement)', () => {
    assert.doesNotMatch(regle('.pouls-detail'), /100vw/);
  });
});
