// Pied de version de la coque (#62) : le texte (web/src/version.ts) et la place qu'il prend (CSS de la coque et des modules).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import type { MiseAJour, VersionCockpit } from '../../serveur/src/protocole.ts';
import { detailMiseAJour, detailVersion, INCONNUE, lienSur, motMiseAJour, pastille, texteVersion } from '../src/version.ts';

const v: VersionCockpit = { commit: 'c130a0d', date: '2026-11-08T14:48:00+01:00', branche: 'main', installe: '2026-11-08T15:00:00.000Z', modifie: false };

describe('texteVersion', () => {
  it('commit court et date du commit ; +modifié si la source l\'était', () => {
    assert.equal(texteVersion(v), 'c130a0d · 2026-11-08');
    assert.equal(texteVersion({ ...v, modifie: true }), 'c130a0d+modifié · 2026-11-08');
  });
  it('null (fichier absent ou hors schéma) et undefined (serveur d\'avant ce champ) : version inconnue', () => {
    assert.equal(texteVersion(null), INCONNUE);
    assert.equal(texteVersion(undefined), INCONNUE);
    assert.equal(INCONNUE, 'version inconnue');
  });
});

describe('detailVersion', () => {
  it('branche, heures et versions des modules', () => {
    const l = detailVersion({ ...v, date: '2026-11-08T09:00:00-05:30' }, [{ nom: 'maire', version: '0.8.1' }]);
    assert.deepEqual(l.map((x) => [x.etiquette, x.valeur]), [
      ['commit', 'c130a0d'],
      ['date du commit', '2026-11-08 09:00 -05:30'],
      ['branche', 'main'],
      ['installé le', '2026-11-08 15:00 UTC'],
      ['module maire', '0.8.1'],
    ]);
  });
  it('HEAD détachée et source modifiée sont dites', () => {
    const l = detailVersion({ ...v, branche: undefined, modifie: true });
    assert.match(l.find((x) => x.etiquette === 'branche')?.valeur ?? '', /détachée/);
    assert.match(l.find((x) => x.etiquette === 'commit')?.valeur ?? '', /modifiée/);
  });
  it('version inconnue : une ligne qui l\'explique, les modules restent listés', () => {
    const l = detailVersion(null, [{ nom: 'demo', version: '1.0.0' }]);
    assert.equal(l.length, 2);
    assert.match(l[0].valeur, /inconnue/);
    assert.deepEqual(detailVersion(undefined).length, 1);
  });
  it('rien qui ressemble à un chemin ou à une adresse dans le texte produit', () => {
    const t = [texteVersion(v), ...detailVersion(v, [{ nom: 'maire', version: '0.8.1' }]).map((x) => x.valeur)].join(' ');
    assert.doesNotMatch(t, /\/home|https?:|[A-Za-z]:\\/);
  });
});

const retard: MiseAJour = {
  etat: 'retard',
  branche: 'main',
  retard: 3,
  mrs: [
    { iid: 12, titre: 'une première MR', lien: 'https://forge.exemple/groupe/cockpit/-/merge_requests/12' },
    { iid: 11, titre: 'sans lien' },
  ],
  autres: 2,
  a: '2026-11-09T14:48:12.000Z',
};

describe('motMiseAJour et pastille', () => {
  it('un mot par état ; rien sans comparaison (null ou undefined)', () => {
    assert.equal(motMiseAJour({ etat: 'a_jour', a: retard.a }), 'à jour');
    assert.equal(motMiseAJour(retard), '3 commits de retard');
    assert.equal(motMiseAJour({ ...retard, retard: 1 }), '1 commit de retard');
    assert.equal(motMiseAJour({ ...retard, retard: 1000, retard_plus: true }), 'plus de 1000 commits de retard');
    assert.equal(motMiseAJour({ etat: 'diverge', branche: 'main' }), 'hors branche');
    assert.equal(motMiseAJour({ etat: 'inconnu', raison: 'forge injoignable' }), 'inconnu');
    assert.equal(motMiseAJour(null), '');
    assert.equal(motMiseAJour(undefined), '');
  });
  it('pastille : seulement pour un retard, avec un texte accessible', () => {
    assert.equal(pastille(retard), 'mise à jour disponible : 3 commits de retard');
    for (const m of [{ etat: 'a_jour' }, { etat: 'diverge' }, { etat: 'inconnu' }, null, undefined] as (MiseAJour | null | undefined)[]) assert.equal(pastille(m), null);
  });
});

describe('detailMiseAJour', () => {
  const lignes = (m: MiseAJour | null | undefined, modifie = false) => detailMiseAJour(m, modifie).lignes.map((x) => [x.etiquette, x.valeur]);
  it('retard : état, branche suivie, heure du relevé (UTC), puis les MR (texte, lien à part) et « et N autres »', () => {
    const d = detailMiseAJour(retard);
    assert.deepEqual(d.lignes.map((x) => [x.etiquette, x.valeur]), [
      ['état', '3 commits de retard'],
      ['branche suivie', 'main'],
      ['relevé le', '09/11 14:48 UTC'],
    ]);
    assert.deepEqual(d.mrs, [
      { iid: 12, texte: '!12 une première MR', lien: 'https://forge.exemple/groupe/cockpit/-/merge_requests/12' },
      { iid: 11, texte: '!11 sans lien' },
    ]);
    assert.equal(d.autres, 'et 2 autres');
    assert.equal(detailMiseAJour({ ...retard, autres: 1 }).autres, 'et 1 autre');
    assert.equal(detailMiseAJour({ ...retard, autres: undefined }).autres, '');
  });
  it('à jour, hors branche, inconnu avec sa raison', () => {
    assert.equal(lignes({ etat: 'a_jour', branche: 'main', a: retard.a })[0][1], 'à jour');
    assert.equal(lignes({ etat: 'diverge', branche: 'main', a: retard.a })[0][1], 'pas sur la branche suivie');
    const inconnu = lignes({ etat: 'inconnu', raison: 'forge injoignable', essai: '2026-11-09T15:00:00.000Z' });
    assert.deepEqual(inconnu, [['état', 'inconnu : forge injoignable'], ['relevé le', '09/11 15:00 UTC']]);
  });
  it('résultat périmé : l’heure du bon relevé et la raison du dernier échec', () => {
    const [etat] = lignes({ ...retard, raison: 'délai dépassé', essai: '2026-11-09T16:00:00.000Z' });
    assert.deepEqual(etat, ['état', '3 commits de retard (résultat du 09/11 14:48 UTC, dernier relevé en échec : délai dépassé)']);
  });
  it('copie modifiée : les changements locaux sont rappelés, même « à jour »', () => {
    const l = lignes({ etat: 'a_jour', branche: 'main', a: retard.a }, true);
    assert.deepEqual(l.map((x) => x[0]), ['état', 'branche suivie', 'relevé le', 'changements locaux']);
    assert.equal(l[0][1], 'à jour');
    assert.ok(!lignes(retard).some((x) => x[0] === 'changements locaux'));
  });
  it('null : « comparaison non configurée » ; undefined (serveur ancien) : rien du tout', () => {
    assert.deepEqual(lignes(null), [['mise à jour', 'comparaison non configurée']]);
    assert.deepEqual(detailMiseAJour(undefined), { lignes: [], mrs: [], autres: '' });
  });
  it('une heure mal formée ne s’affiche pas ; aucun chemin ni adresse dans le texte produit (liens exclus)', () => {
    assert.deepEqual(lignes({ etat: 'a_jour', a: 'hier' }).map((x) => x[0]), ['état']);
    const d = detailMiseAJour({ ...retard, raison: 'forge injoignable', essai: '2026-11-09T16:00:00.000Z' }, true);
    const t = [motMiseAJour(retard), pastille(retard), ...d.lignes.map((x) => x.valeur), ...d.mrs.map((x) => x.texte), d.autres].join(' ');
    assert.doesNotMatch(t, /\/home|https?:|[A-Za-z]:\\/);
  });
});

describe('lienSur', () => {
  it('http et https seulement : javascript:, data:, relatif et vide sont refusés', () => {
    assert.equal(lienSur('https://forge.exemple/x'), 'https://forge.exemple/x');
    assert.equal(lienSur('http://127.0.0.1:8080/x'), 'http://127.0.0.1:8080/x');
    for (const l of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', '//forge.exemple/x', '/x', '', undefined]) assert.equal(lienSur(l), undefined, String(l));
  });
});

const lireCss = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
const regleDans = (css: string, sel: string): string => {
  const m = css.match(new RegExp(`(^|\\n)${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`));
  assert.ok(m, `règle ${sel} absente`);
  return m[2];
};
const coque = lireCss('../src/coque.css');
const z = (css: string, sel: string): number => Number(regleDans(css, sel).match(/z-index: (\d+)/)?.[1]);

describe('la place du pied', () => {
  it('--pied-h est défini par le thème de la coque', () => {
    assert.match(lireCss('../src/theme.css'), /--pied-h: +\d+px;/);
  });
  it('body réserve la place du pied, le panneau latéral s\'arrête au-dessus de lui', () => {
    assert.match(regleDans(coque, 'body'), /padding-bottom: var\(--pied-h\)/);
    assert.match(regleDans(coque, 'aside.panneau'), /bottom: var\(--pied-h\)/);
  });
  it('les feuilles de modules qui collent au bas de la fenêtre en tiennent compte, avec un repli si le cœur n\'a pas de pied', () => {
    assert.match(regleDans(lireCss('../../modules/maire/web/maire.css'), '.page-maire'), /height: calc\(100dvh - var\(--bar-h\) - var\(--pied-h, 0px\)\)/);
    assert.match(regleDans(lireCss('../../modules/planches/web/planches.css'), '.planche .boite.collee'), /bottom: var\(--pied-h, 0px\)/);
  });
  it('le pied : fixe, au-dessus du panneau (le détail ouvert passe dessus), sous le bandeau (dont le détail du pouls déborde)', () => {
    assert.match(regleDans(coque, '.pied'), /position: fixed/);
    assert.equal(z(coque, '.pied'), 25);
    assert.ok(z(coque, '.pied') > z(coque, 'aside.panneau') && z(coque, '.pied') > z(coque, '.panneau-onglet'));
    assert.ok(z(coque, '.pied') < z(coque, '.bandeau'));
    assert.ok(z(coque, '.pied') > z(lireCss('../../modules/planches/web/planches.css'), '.planche .boite.collee'));
  });
  it('la pastille : un point de la couleur d’alerte du thème, rond, sans largeur de fenêtre', () => {
    const r = regleDans(coque, '.pied-pastille');
    assert.match(r, /background: var\(--warn\)/);
    assert.match(r, /border-radius: 50%/);
    assert.doesNotMatch(r, /100vw/);
  });
  it('la liste des MR dans le détail : sans puces ni marge, dans un <dd> (le détail est un <dl>)', () => {
    const r = regleDans(coque, '.pied-detail dd ul');
    assert.match(r, /list-style: none/);
    assert.match(r, /padding: 0/);
    assert.match(r, /margin: 0/);
    assert.match(regleDans(coque, '.pied-detail dd'), /overflow-wrap: anywhere/);
  });
  it('le détail ouvert tient à 360 px : largeur bornée par celle du pied, hauteur sous le bandeau, défilement', () => {
    const r = regleDans(coque, '.pied-detail');
    assert.match(r, /width: min\(360px, calc\(100% - 2 \* var\(--sp-3\)\)\)/);
    assert.doesNotMatch(r, /100vw/);
    assert.match(r, /max-height: calc\(100dvh - var\(--bar-h\) - var\(--pied-h\) - var\(--sp-3\)\)/);
    assert.match(r, /overflow: auto/);
  });
});
