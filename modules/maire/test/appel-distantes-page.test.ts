// Les voix distantes côté page (gc-cockpit#126, `maire` 0.23.1) : E-47 à E-51. Rendu statique par le harnais de `reference-101.ts` (Vite, cœur
// factice), sauté nommément si `vite` manque (E-47 à E-49) ; E-50 et E-51 lisent le code et ne dépendent pas de Vite. Données inventées.
// LIMITES dites : le rendu statique ne clique pas et n'entend rien. Non vu dans un navigateur : le clic, le bouton actif sous un vrai navigateur,
// la ligne de voix, une voix réelle. À l'oreille du user : qu'une voix distante parle, sa qualité, sa latence, sa coupure.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { creerAppel } from '../web/appel-etat.ts';
import { ATTENTE_VOIX_MS, type VoixDispo } from '../web/voix.ts';
import { chargerRendu, type Rendu } from './reference-101.ts';
import { fausseHorloge, fausseSynthese, voixFr } from './fixtures-voix.ts';

const ici = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const lire = (p: string) => readFileSync(ici(p), 'utf8');
const sansCommentaires = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const M1 = 'projet-a/maire-1';

interface RenduAppel extends Rendu {
  BoutonAppel: unknown;
  LigneAppel: unknown;
  fournirAppel: (a: unknown) => void;
}

let charge: Awaited<ReturnType<typeof chargerRendu>> = null;
before(async () => {
  charge = await chargerRendu();
});
after(() => charge?.fermer());
const rendu = (): RenduAppel => charge!.rendu as unknown as RenduAppel;
const html = (type: unknown, props?: unknown): string => rendu().renderToStaticMarkup(rendu().createElement(type, props) as ReactElement);
const voix = (id: string, local: boolean, nom = id): VoixDispo => voixFr({ id, nom, lang: 'fr-FR', local });

const g = globalThis as { __sujets?: Record<string, unknown> };
const etat = (plus: Record<string, unknown> = {}) => ({ sid: 'sid-1', question: null, live: null, error: null, lo: 0, older: false, e: 'e', now: Date.now() / 1000, ...plus });
const onglet = (plus: Record<string, unknown>): string => {
  g.__sujets = { 'maire.etat': etat(plus) };
  try {
    return html(rendu().onglets.maire);
  } finally {
    delete g.__sujets;
  }
};

describe('E-47 : le bouton dit « aucune voix française dans ce navigateur » (REQ-009)', () => {
  it('`sans-voix-francaise` : désactivé, la raison à côté et dans le nom accessible ; l’autre raison est inchangée', (t) => {
    if (!charge) return t.skip('vite absent (E-47 sauté)');
    const h = html(rendu().BoutonAppel, { etat: 'sans-voix-francaise', ouvert: false, basculer: () => undefined });
    assert.match(h, /disabled=""/);
    assert.match(h, /<span class="appel-raison">aucune voix française dans ce navigateur<\/span>/);
    assert.match(h, /aria-label="ouvrir le mode appel : indisponible, aucune voix française dans ce navigateur"/);
    const locale = html(rendu().BoutonAppel, { etat: 'sans-voix-locale', ouvert: false, basculer: () => undefined });
    assert.match(locale, /aucune voix française locale sur cet appareil/);
  });
});

describe('E-48 : deux maires sur une même instance d’onglet (REQ-007, AC-7, AC-9)', () => {
  it('même instance, même synthèse à une seule voix `fr-FR` distante, rien changé entre deux rendus : bouton actif pour le maire allumé, grisé pour l’autre', (t) => {
    if (!charge) return t.skip('vite absent (E-48 sauté)');
    const horloge = fausseHorloge();
    const appel = creerAppel({ synthese: fausseSynthese([voix('voix-b', false)]), horloge });
    horloge.avancer(ATTENTE_VOIX_MS);
    rendu().fournirAppel(appel);
    try {
      const allume = onglet({ appel_permis: true, appel_distantes: true });
      const eteint = onglet({ appel_permis: true });
      assert.match(allume, /<button[^>]*appel-btn/);
      assert.doesNotMatch(allume.slice(allume.indexOf('appel-btn') - 120, allume.indexOf('appel-btn') + 200), /disabled=""/, 'le bouton du maire allumé est actif');
      assert.doesNotMatch(allume, /appel-raison/);
      assert.match(eteint, /appel-btn[^>]*disabled=""/);
      assert.match(eteint, /<span class="appel-raison">aucune voix française locale sur cet appareil<\/span>/);
      assert.match(onglet({ appel_permis: true, appel_distantes: true }), /<button[^>]*appel-btn/, 'et l’ordre inverse donne le même résultat');
    } finally {
      rendu().fournirAppel(null);
    }
  });

  it('`appel_distantes: true` sans `appel_permis` : aucun bouton', (t) => {
    if (!charge) return t.skip('vite absent (E-48 sauté)');
    assert.doesNotMatch(onglet({ appel_distantes: true }), /appel-btn|appel-groupe|appel-ligne/);
  });
});

describe('E-49 : la ligne de l’appel nomme la voix (REQ-010)', () => {
  const copier = (texte: string) => rendu().createElement('button', { type: 'button', 'data-texte': texte, children: 'copier' });
  const ligne = (liste: VoixDispo[], distantes: boolean): string => {
    const appel = creerAppel({ synthese: fausseSynthese(liste), horloge: fausseHorloge() });
    appel.ouvrir(M1, distantes);
    return html(rendu().LigneAppel, { appel, copier });
  };

  it('voix distante : « voix : voix-b (distante : … chez l’éditeur du navigateur) » ; voix locale : « voix : voix-a », sans « distante »', (t) => {
    if (!charge) return t.skip('vite absent (E-49 sauté)');
    assert.match(ligne([voix('voix-b', false)], true), /<span class="appel-voix"> · voix : voix-b \(distante : le texte des réponses part chez l’éditeur du navigateur\)<\/span>/);
    const locale = ligne([voix('voix-a', true)], true);
    assert.match(locale, /voix : voix-a</);
    assert.doesNotMatch(locale, /distante/);
    assert.match(ligne([], false), /aucune voix/, 'sans voix, la ligne le dit');
  });

  it('un nom hostile est du texte : échappé, jamais une balise ; un nom de 500 caractères est borné', (t) => {
    if (!charge) return t.skip('vite absent (E-49 sauté)');
    const h = ligne([voix('x', false, '<img src=x onerror=alert(1)>')], true);
    assert.match(h, /&lt;img/);
    assert.doesNotMatch(h, /<img/);
    const long = ligne([voix('y', true, 'n'.repeat(500))], true);
    assert.ok(long.includes(`${'n'.repeat(60)}…`));
    assert.ok(!long.includes('n'.repeat(61)));
  });

  it('« appel ouvert » reste le premier mot de la ligne', (t) => {
    if (!charge) return t.skip('vite absent (E-49 sauté)');
    assert.match(ligne([voix('voix-a', true)], false), /<span class="appel-etat">appel ouvert<\/span><span class="appel-voix">/);
  });
});

describe('E-50 : ce que la page lit et ce qu’elle envoie, lu dans le code (REQ-004, REQ-008)', () => {
  const index = sansCommentaires(lire('../web/index.tsx'));

  it('le réglage est lu à côté d’`appelPermis`, passé à `useAppel` et à `appel.ouvrir`', () => {
    assert.equal([...index.matchAll(/appelDistantes\(/g)].length, 1, '`appelDistantes` n’est appelé qu’à un endroit');
    assert.match(index, /const distantes = permis && appelDistantes\(m\);/);
    assert.match(index, /useAppel\(permis, distantes\)/);
    assert.match(index, /appel\.ouvrir\(cleP, distantes\)/);
  });

  it('un effet ferme l’appel ouvert avec voix distantes quand la vue cesse de les permettre ; celui d’avant reste à la lettre', () => {
    const appelTsx = sansCommentaires(lire('../web/appel.tsx')); // #135 : ces effets sont ceux d'`useAppelFil`, extraits d'`index.tsx` à la lettre
    assert.match(appelTsx, /if \(appel && ouvert === cle && appel\.distantes\(\) && !distantes\) appel\.fermer\(cle\);/);
    assert.match(appelTsx, /if \(appel && !permis && ouvert === cle\) appel\.fermer\(cle\);/);
  });
});

describe('E-51 : rien de plus ne sort de la page (REQ-015)', () => {
  const dossier = ici('../web/');
  const fichiers = readdirSync(dossier).filter((f) => /^(appel|voix)/.test(f) && /\.(ts|tsx)$/.test(f));

  it('les fichiers `web/appel*` et `web/voix*` : aucun stockage, adresse, cookie, commande ni HTML brut', () => {
    assert.ok(fichiers.length >= 4, fichiers.join(','));
    for (const f of fichiers) {
      const code = sansCommentaires(readFileSync(dossier + f, 'utf8'));
      assert.doesNotMatch(code, /\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|\blocation\b|\bURLSearchParams\b|document\.cookie|\bcommande\s*\(/, f);
      assert.doesNotMatch(code, /\binnerHTML\b|dangerouslySetInnerHTML|https?:\/\/|@import/, f);
    }
  });
});
