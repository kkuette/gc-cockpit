// Le micro côté page (gc-cockpit#135, étape 2, WI-3 ; REQ-003, REQ-010, REQ-012, REQ-013, REQ-014 côté page). Rendu statique par le harnais de `reference-101.ts`
// (Vite, cœur factice) : l'état du bouton, son nom accessible, sa ligne d'aide, la ligne « en cours », la place du micro dans la barre de saisie, le panneau
// latéral, la clé absente, deux maires. Données inventées (`maire-1`, `maire-2`).
// LIMITES dites : le rendu statique ne clique pas, ne tape pas, n'entend rien et ne lance aucun effet. Non vu dans un navigateur : le clic, le focus, le micro,
// la demande de permission, la reconnaissance réelle. Le contrôleur est joué par `micro-etat.test.ts`, l'hôte par `micro-sorties.test.ts`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { appelMicro } from '../web/appel-vue.ts';
import { Micro } from '../web/micro-etat.ts';
import { etat as etatMicro, type EtatMicro, type RaisonMicro } from '../web/reconnaissance.ts';
import { fausseReconnaissance, fin, part, vider } from './fixtures-micro.ts';
import { fausseHorloge } from './fixtures-voix.ts';
import { chargerRendu, type Rendu } from './reference-101.ts';

interface RenduMicro extends Rendu {
  BoutonMicro: unknown;
  LigneMicro: unknown;
  fournirMicro: (m: unknown) => void;
}
let charge: Awaited<ReturnType<typeof chargerRendu>> = null;
before(async () => {
  charge = await chargerRendu();
});
after(() => charge?.fermer());
afterEach(() => charge && (charge.rendu as unknown as RenduMicro).fournirMicro(null));
const rendu = (): RenduMicro => charge!.rendu as unknown as RenduMicro;
const html = (type: unknown, props?: unknown): string => rendu().renderToStaticMarkup(rendu().createElement(type, props) as ReactElement);

const g = globalThis as { __sujets?: Record<string, unknown> };
const etat = (plus: Record<string, unknown> = {}) => ({ sid: 'sid-1', question: null, live: null, error: null, lo: 0, older: false, e: 'e', now: Date.now() / 1000, ...plus });
const page = (composant: 'onglet' | 'panneau', plus: Record<string, unknown> = {}): string => {
  g.__sujets = { 'maire.etat': etat(plus) };
  try {
    const type = composant === 'onglet' ? rendu().onglets.maire : rendu().panneau;
    return html(type, composant === 'panneau' ? { replier: undefined } : undefined);
  } finally {
    delete g.__sujets;
  }
};
const entree = (h: string) => {
  const debut = h.indexOf('class="entree');
  assert.ok(debut >= 0, 'la barre est rendue');
  return h.slice(debut, h.indexOf('class="aide"', debut));
};
const lecture = (e: EtatMicro, mode: 'dictee' | 'appel' | null = null, enCours = '') => ({ cle: null, mode, etat: e, enCours });
const bouton = (e: EtatMicro, mode: 'dictee' | 'appel' | null = null) => html(rendu().BoutonMicro, { lecture: lecture(e, mode), cliquer: () => undefined });
const echapper = (t: string) => t.replace(/'/g, '&#x27;'); // le HTML rendu écrit l'apostrophe en entité
const SPAN_LIBRE = '<span class="appel-place-micro" aria-hidden="true"></span>';

describe('le bouton micro : chaque état en mots, jamais par la couleur seule (REQ-012)', () => {
  const OFFERTS: [string, EtatMicro, string, boolean][] = [
    ['vérification', etatMicro('verification'), 'vérification…', true],
    ['prêt', etatMicro('pret'), 'prêt', false],
    ['paquet à télécharger', etatMicro('a-telecharger'), 'paquet français à télécharger', false],
    ['téléchargement', etatMicro('telechargement'), 'téléchargement en cours', false],
    ['micro refusé', etatMicro('arrete', 'micro-refuse'), 'micro refusé', false],
    ['reconnaissance arrêtée', etatMicro('arrete', 'arret'), 'reconnaissance arrêtée', false],
  ];
  for (const [nom, e, mots, inactif] of OFFERTS) {
    it(`${nom} : nom accessible « micro : ${mots} », même mot dans la ligne d’aide visible, ${inactif ? 'inactif' : 'actif'}`, (t) => {
      if (!charge) return t.skip('vite absent');
      const h = bouton(e);
      assert.ok(h.includes(`aria-label="micro : ${mots}"`), h);
      assert.ok(h.includes(`<span class="appel-raison">${mots}</span>`), 'la ligne d’aide dit la même chose');
      assert.match(h, /aria-pressed="false"/);
      assert.equal(/<button [^>]*disabled=""/.test(h), inactif);
    });
  }

  it('l’écoute : `aria-pressed="true"`, « dictée en cours » hors mode appel, « écoute ouverte » en mode appel ; jamais inactif (on peut toujours arrêter)', (t) => {
    if (!charge) return t.skip('vite absent');
    for (const [mode, mots] of [['dictee', 'dictée en cours'], ['appel', 'écoute ouverte']] as const) {
      const h = bouton(etatMicro('ecoute'), mode);
      assert.match(h, /aria-pressed="true"/, mode);
      assert.ok(h.includes(`aria-label="micro : ${mots}"`), mode);
      assert.ok(h.includes(`<span class="appel-raison">${mots}</span>`), mode);
      assert.doesNotMatch(h, /disabled/, mode);
    }
  });

  it('indisponible : inactif, NON caché, la raison dans le nom accessible ET à côté (quatre raisons)', (t) => {
    if (!charge) return t.skip('vite absent');
    const raisons: [RaisonMicro, string][] = [
      ['sans-api', "ce navigateur ne sait pas reconnaître sur l'appareil"],
      ['sans-paquet', 'pas de paquet français sur cet appareil'],
      ['sans-reponse', 'pas de réponse du navigateur'],
      ['langue', 'français non pris en charge sur cet appareil'],
    ];
    for (const [raison, mots] of raisons) {
      const h = bouton(etatMicro('indisponible', raison));
      assert.match(h, /<button [^>]*disabled=""/, raison);
      assert.ok(h.includes(`aria-label="micro : indisponible, ${echapper(mots)}"`), raison);
      assert.ok(h.includes(`<span class="appel-raison">${echapper(mots)}</span>`), raison);
    }
  });

  it('une icône SVG en ligne cachée des lecteurs d’écran, aucune ressource externe, aucun gestionnaire de touche', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = bouton(etatMicro('pret'));
    assert.match(h, /<svg [^>]*aria-hidden="true"/);
    assert.doesNotMatch(h, /\b(src|href|onkey\w*)=|url\(|<img|<link|<use|@import|accesskey/i);
  });
});

describe('la ligne « en cours » : un élément à part, poli, rendu seulement s’il y a quelque chose (REQ-013)', () => {
  it('texte vide : rien ; sinon un paragraphe `aria-live="polite"` qui dit « en cours : … »', (t) => {
    if (!charge) return t.skip('vite absent');
    assert.equal(html(rendu().LigneMicro, { texte: '' }), '');
    const h = html(rendu().LigneMicro, { texte: 'bonjour le maire' });
    assert.match(h, /<p class="micro-ligne" aria-live="polite">en cours : bonjour le maire<\/p>/);
    assert.doesNotMatch(h, /assertive|textarea|<input/);
  });

  it('le texte d’un partiel est du texte : jamais interprété comme du HTML', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = html(rendu().LigneMicro, { texte: '<b>gras</b> & <img src=x>' });
    assert.doesNotMatch(h, /<b>|<img/);
    assert.match(h, /&lt;b&gt;gras&lt;\/b&gt;/);
  });

  it('dans la page : l’état du contrôleur de l’onglet donne la ligne ; elle n’est jamais dans le champ', async (t) => {
    if (!charge) return t.skip('vite absent');
    const horloge = fausseHorloge();
    const r = fausseReconnaissance();
    const micro = new Micro({ reconnaissance: r, horloge });
    await micro.verifier();
    rendu().fournirMicro(micro);
    assert.doesNotMatch(page('onglet', { appel_permis: true, appel_micro: 1500 }), /micro-ligne/, 'rien en cours : pas de ligne');
    micro.cliquer('', 'dictee', 1500, { ajouter: () => undefined, envoyer: () => undefined });
    await vider();
    r.derniere().resultat(0, [part('un partiel')]);
    const h = page('onglet', { appel_permis: true, appel_micro: 1500 });
    assert.match(h, /<p class="micro-ligne" aria-live="polite">en cours : un partiel<\/p>/);
    assert.match(h, /aria-pressed="true"[^>]*aria-label="micro : dictée en cours"/);
    assert.doesNotMatch(h.slice(h.indexOf('<textarea'), h.indexOf('</textarea>')), /un partiel/, 'le partiel ne va jamais dans le champ');
    r.derniere().resultat(0, [fin('un partiel')]);
    assert.doesNotMatch(page('onglet', { appel_permis: true, appel_micro: 1500 }), /micro-ligne/, 'le final disparaît de la ligne');
  });
});

describe('la barre de saisie : la place du micro (REQ-003, REQ-012 ; conditions C-1)', () => {
  it('clé publiée : le bouton remplace l’emplacement libre, entre le champ et l’onde, et le panneau latéral n’en a jamais', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = entree(page('onglet', { appel_permis: true, appel_micro: 1500 }));
    const champ = h.indexOf('<textarea');
    const micro = h.indexOf('micro-btn');
    const onde = h.indexOf('appel-btn');
    assert.ok(champ >= 0 && micro > champ && onde > micro, `ordre : champ ${champ}, micro ${micro}, onde ${onde}`);
    assert.doesNotMatch(h, /appel-place-micro/, 'l’emplacement est occupé par le bouton');
    assert.match(h, /aria-label="micro : vérification…"/, 'sans réponse du navigateur encore : vérification, inactif');
    assert.doesNotMatch(page('panneau', { appel_permis: true, appel_micro: 1500 }), /micro-btn|micro-groupe|micro-ligne|appel-place-micro/);
  });

  it('C-1 : `appel_permis: true` SANS `appel_micro` rend encore l’emplacement libre à l’octet, et aucun bouton micro', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = entree(page('onglet', { appel_permis: true }));
    assert.ok(h.includes(SPAN_LIBRE), 'le `span` d’avant, tel quel');
    assert.doesNotMatch(h, /micro-btn|micro-groupe/);
  });

  it('toute valeur hors bornes ou d’un autre type : pas de micro, l’emplacement reste (relecture stricte)', (t) => {
    if (!charge) return t.skip('vite absent');
    for (const v of [499, 5001, 1500.5, '1500', true, false, null, {}, [1500], 0, -1, Number.NaN]) {
      const h = page('onglet', { appel_permis: true, appel_micro: v });
      assert.ok(entree(h).includes(SPAN_LIBRE), JSON.stringify(v));
      assert.doesNotMatch(h, /micro-btn|micro-groupe|micro-ligne/, JSON.stringify(v));
      assert.equal(appelMicro({ appel_permis: true, appel_micro: v }), null, JSON.stringify(v));
    }
    for (const v of [500, 1500, 5000]) assert.equal(appelMicro({ appel_permis: true, appel_micro: v }), v);
  });

  it('sans `appel_permis: true`, un `appel_micro` n’offre rien : ni bouton, ni emplacement', (t) => {
    if (!charge) return t.skip('vite absent');
    for (const plus of [{ appel_micro: 1500 }, { appel_permis: 'true', appel_micro: 1500 }, { appel_permis: false, appel_micro: 1500 }]) {
      assert.doesNotMatch(page('onglet', plus), /micro-btn|micro-groupe|appel-place-micro|appel-btn/, JSON.stringify(plus));
    }
    assert.equal(appelMicro({ appel_micro: 1500 }), null);
  });

  it('deux maires : la vue de `maire-1` (avec réglage) offre le micro, celle de `maire-2` (sans) rend l’emplacement libre, dans les deux ordres', (t) => {
    if (!charge) return t.skip('vite absent');
    const m1 = { appel_permis: true, appel_micro: 1200 };
    const m2 = { appel_permis: true };
    for (const [vue, offert] of [[m1, true], [m2, false], [m1, true], [m2, false]] as const) {
      const h = page('onglet', vue);
      assert.equal(/micro-btn/.test(h), offert);
      assert.equal(entree(h).includes(SPAN_LIBRE), !offert);
    }
  });

  it('aucun écouteur de touche dans le rendu du bouton (REQ-014) : ni `onKeyDown`, ni `accesskey`, ni raccourci dans l’aide', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = page('onglet', { appel_permis: true, appel_micro: 1500 });
    const b = h.slice(h.indexOf('micro-groupe'), h.indexOf('appel-btn'));
    assert.doesNotMatch(b, /key|accesskey|Ctrl|Alt\+/i);
  });
});

// LECTURE DE CODE : un rendu statique ne clique pas, ne lance aucun effet et ne tape rien. Ce que fait `Chat` du micro est jugé sur ses sources, à la lettre ;
// l'hôte est joué par `micro-sorties.test.ts`, le contrôleur par `micro-etat.test.ts`.
describe('le câblage de `Chat` et de `useMicro`, lu dans le code (REQ-013, REQ-017, REQ-020)', () => {
  const lire = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
  const sansCommentaires = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  const index = sansCommentaires(lire('../web/index.tsx'));
  const hook = sansCommentaires(lire('../web/micro.tsx'));

  it('un texte reconnu ne vide pas le champ ; Entrée arrête le micro ; la mesure reçoit l’instant de fin de parole ; la fin de l’envoi lève la suspension', () => {
    assert.match(index, /const envoyer = \(force\?: string, parole\?: number\) => \{/);
    assert.match(index, /if \(parole === undefined\) \{\s*micro\.arreter\(\);[^\n]*\n\s*setMsg\(''\);\s*setRappel\(null\);\s*\}/);
    assert.match(index, /if \(vocal\) appel\.envoi\(m\?\.repos !== true, parole\);/);
    assert.match(index, /cmd: parole === undefined \? cmd : micro\.suivre\(cmd\),/);
  });

  it('le bouton ne remplace l’emplacement que si le micro est offert ; la ligne « en cours » seulement alors', () => {
    assert.match(index, /\{micro\.offert \? <BoutonMicro lecture=\{micro\.lecture\} cliquer=\{micro\.cliquer\} \/> : <span className="appel-place-micro" aria-hidden="true" \/>\}/);
    assert.match(index, /\{micro\.offert \? <LigneMicro texte=\{micro\.lecture\.enCours\} \/> : null\}/);
  });

  it('C-2 : l’hôte est relu par une référence tenue à jour à chaque commit, jamais figé au clic ; le micro s’arrête au démontage, au changement de maire et au réglage retiré', () => {
    assert.match(hook, /useLayoutEffect\(\(\) => \{\s*ref\.current = hote;\s*\}\);/);
    assert.match(hook, /micro\.cliquer\(cle, mode, delai, creerSorties\(\(\) => ref\.current, occ\)\)/);
    assert.match(hook, /useEffect\(\(\) => \(\) => micro\?\.arreter\(cle\), \[micro, cle, offert\]\)/);
    assert.match(hook, /micro\?\.changerMode\(cle, mode\)/);
  });

  it('B-1 : l’Occupation de ce Chat se ferme au démontage, au changement de maire et quand le micro change', () => {
    assert.match(hook, /useEffect\(\(\) => \{\s*occ\?\.ouvrir\(\);\s*return \(\) => occ\?\.fermer\(\);\s*\}, \[occ\]\)/); // rouverte au remontage du même Chat (N-2), fermée à son démontage (B-1)
  });
});
