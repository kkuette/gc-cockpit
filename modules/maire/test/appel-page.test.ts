// Le mode appel côté page (gc-cockpit#121, étape 1 ; WI-3 : E-27, E-28, partie `web/` d'E-30 ; REQ-010 c, REQ-011, REQ-013, REQ-015, REQ-016, REQ-018,
// REQ-019, REQ-023, REQ-024). Rendu statique par le harnais de `reference-101.ts` (Vite, cœur factice : `Markdown` y rend `<span>{texte}</span>`),
// plus la lecture du code là où un rendu statique ne clique pas, plus le magasin d'envois (`creerEnvois`) sous node. Données inventées.
// LIMITES dites : le rendu statique ne clique pas, ne tape pas et n'entend rien. Non vu dans un navigateur, ni à l'oreille (le pod n'a ni l'un ni
// l'autre) : le clic du bouton, le focus, la voix réelle, l'écho, la qualité de la voix, le rendu de l'encadré. Le clic, l'envoi et la fermeture
// sont jugés sur le code de `web/index.tsx` (E-28) et sur les magasins purs (`appel-etat.test.ts`, `envois.test.ts`).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { creerAppel } from '../web/appel-etat.ts';
import { appelPermis } from '../web/appel-vue.ts';
import { creerEnvois, type OptionsEnvoi } from '../web/envois.ts';
import { chargerRendu, type Rendu } from './reference-101.ts';
import { fausseHorloge, fausseSynthese, voixFr } from './fixtures-voix.ts';

const ici = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const lire = (p: string) => readFileSync(ici(p), 'utf8');
const sansCommentaires = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

interface RenduAppel extends Rendu {
  TourBulle: unknown;
  BoutonAppel: unknown;
  LigneAppel: unknown;
  CorpsMaire: unknown;
  Markdown: unknown;
  fournirAppel: (a: unknown) => void;
}

let charge: Awaited<ReturnType<typeof chargerRendu>> = null;
before(async () => {
  charge = await chargerRendu();
});
after(() => charge?.fermer());
const rendu = (): RenduAppel => charge!.rendu as unknown as RenduAppel;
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
const tour = (plus: Record<string, unknown> = {}) => ({ n: 1, role: 'assistant', text: 'Bonjour.', tool: false, ts: '2026-12-16T09:00:00Z', ...plus });
const sansElan = (t: string) => t.replace(/\s+/g, ' ');

describe('E-27 : le bouton du mode appel (REQ-015, REQ-016, REQ-023)', () => {
  it('prêt, fermé : `aria-pressed="false"`, nom « ouvrir le mode appel », SVG en ligne caché des lecteurs d’écran, aucune ressource externe', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = html(rendu().BoutonAppel, { etat: 'prete', ouvert: false, basculer: () => undefined });
    assert.match(h, /<button type="button" class="ghost appel-btn" aria-pressed="false" aria-label="ouvrir le mode appel">/);
    assert.match(h, /<svg [^>]*aria-hidden="true"/);
    assert.doesNotMatch(h, /disabled/);
    assert.doesNotMatch(h, /appel-raison/, 'rien à dire quand la voix est prête');
    assert.doesNotMatch(h, /\b(src|href)=|url\(|<img|<link|<use|@import/);
  });

  it('ouvert : `aria-pressed="true"`, nom « fermer le mode appel », jamais désactivé (on peut toujours fermer)', (t) => {
    if (!charge) return t.skip('vite absent');
    for (const etat of ['prete', 'sans-synthese', 'sans-voix-locale', 'attente'] as const) {
      const h = html(rendu().BoutonAppel, { etat, ouvert: true, basculer: () => undefined });
      assert.match(h, /aria-pressed="true" aria-label="fermer le mode appel"/, etat);
      assert.doesNotMatch(h, /disabled/, etat);
    }
  });

  it('trois raisons en mots, écrites à côté du bouton ET dans son nom accessible ; le bouton est désactivé', (t) => {
    if (!charge) return t.skip('vite absent');
    const attendu = {
      'sans-synthese': 'ce navigateur ne sait pas parler',
      'sans-voix-locale': 'aucune voix française locale sur cet appareil',
      attente: 'recherche des voix…',
    } as const;
    for (const [etat, raison] of Object.entries(attendu)) {
      const h = html(rendu().BoutonAppel, { etat, ouvert: false, basculer: () => undefined });
      assert.match(h, /<button [^>]*disabled=""/, etat);
      assert.ok(h.includes(`<span class="appel-raison">${raison}</span>`), `${etat} : la raison est écrite à côté`);
      assert.ok(h.includes(`aria-label="ouvrir le mode appel : indisponible, ${raison}"`), `${etat} : la raison est dans le nom accessible`);
    }
  });
});

describe('E-27 : la barre de saisie (REQ-015, REQ-004 côté page)', () => {
  const entree = (h: string) => {
    const debut = h.indexOf('class="entree');
    assert.ok(debut >= 0, 'la barre est rendue');
    return h.slice(debut, h.indexOf('class="aide"', debut));
  };

  it('`appel_permis: true` : le champ, puis l’emplacement du micro SANS bouton, puis l’onde à sa droite', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = entree(page('onglet', { appel_permis: true }));
    const champ = h.indexOf('<textarea');
    const place = h.indexOf('appel-place-micro');
    const onde = h.indexOf('appel-btn');
    assert.ok(champ >= 0 && place > champ && onde > place, `ordre : champ ${champ}, emplacement ${place}, onde ${onde}`);
    const entre = h.slice(place, onde);
    assert.doesNotMatch(entre.slice(0, entre.lastIndexOf('<button') < 0 ? entre.length : entre.lastIndexOf('<button')), /<button/, 'aucun bouton dans l’emplacement du micro');
    assert.match(h, /<span class="appel-place-micro" aria-hidden="true"><\/span>/);
  });

  it('sans le champ, ou avec toute autre valeur que `true` : ni bouton, ni emplacement (relecteur strict)', (t) => {
    if (!charge) return t.skip('vite absent');
    for (const plus of [{}, { appel_permis: false }, { appel_permis: 'true' }, { appel_permis: 1 }, { appel_permis: null }, { appel_permis: {} }, { appel_permis: [true] }]) {
      const h = page('onglet', plus);
      assert.doesNotMatch(h, /appel-btn|appel-place-micro|appel-groupe|appel-ligne/, JSON.stringify(plus));
    }
    assert.equal(appelPermis({}), false);
    assert.equal(appelPermis({ appel_permis: 'true' }), false);
    assert.equal(appelPermis({ appel_permis: true }), true);
  });

  it('le panneau latéral n’a jamais le mode appel, même clé allumée', (t) => {
    if (!charge) return t.skip('vite absent');
    assert.doesNotMatch(page('panneau', { appel_permis: true }), /appel-btn|appel-place-micro/);
  });

  it('au repos (mode fermé) : pas de ligne d’appel, la ligne d’aide d’avant, « Joindre » du menu offert', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = page('onglet', { appel_permis: true });
    assert.doesNotMatch(h, /appel-ligne|appel ouvert/);
    assert.match(h, /Entrée : envoyer · Maj\+Entrée : nouvelle ligne · ↑ ↓ : messages précédents · Ctrl\+U : joindre/);
  });

  it('sans synthèse vocale (ce bundle sous node) : le bouton est désactivé et dit pourquoi, en mots', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = page('onglet', { appel_permis: true });
    assert.match(h, /appel-btn[^>]*disabled=""/);
    assert.match(h, /<span class="appel-raison">ce navigateur ne sait pas parler<\/span>/);
  });
});

describe('E-27 : le corps d’un message du maire et le repère « vocal » (REQ-013, REQ-016, REQ-023)', () => {
  const corps = (texte: string) => html(rendu().CorpsMaire, { texte });
  const markdown = (texte: string) => html(rendu().Markdown, { texte });

  it('un message sans balise : EXACTEMENT le rendu de `<Markdown>` seul (rien autour, rien en plus)', (t) => {
    if (!charge) return t.skip('vite absent');
    for (const t of ['Bonjour.', '', '# Titre\n\n- a\n- b\n\n| a | b |\n|---|---|\n| 1 | 2 |', 'a < b et c > d', 'une <balise> quelconque', 'x\n```\ncode\n```\n']) {
      assert.equal(corps(t), markdown(t), JSON.stringify(t));
    }
  });

  it('les balises dans un bloc de code ou un code en ligne sont du texte : même rendu que `<Markdown>` seul, rien d’encadré', (t) => {
    if (!charge) return t.skip('vite absent');
    for (const t of ['voici `<ecran>` en ligne', 'v\n```\n<ecran>x</ecran>\n```\nf']) {
      assert.equal(corps(t), markdown(t), JSON.stringify(t));
      assert.doesNotMatch(corps(t), /class="affichage"/);
    }
  });

  it('un message à balise : aucune balise brute dans le HTML, un encadré « à l’écran » qui porte ce qui est entre les balises', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = corps('Tout tourne. <ecran>le tableau complet</ecran> Je te l’affiche.');
    assert.doesNotMatch(h, /<\/?ecran|&lt;\/?ecran/i, 'la balise n’est pas montrée');
    assert.match(h, /<div class="affichage" role="note" aria-label="à l’écran"><p class="affichage-titre">à l’écran<\/p><span>le tableau complet<\/span><\/div>/);
    assert.ok(h.startsWith('<span>Tout tourne. </span>'), 'ce qui précède reste du texte ordinaire');
    assert.ok(h.endsWith('<span> Je te l’affiche.</span>'), 'ce qui suit aussi');
  });

  it('balise non fermée, majuscules, imbriquée, fermeture seule : jamais une balise brute à l’écran', (t) => {
    if (!charge) return t.skip('vite absent');
    for (const t of ['ok <ecran>un tableau', 'x <ECRAN>y</ECRAN> z', 'a<ecran>b<ECRAN>c</ecran>d</Ecran>e', 'a b. c </ecran> d']) {
      assert.doesNotMatch(corps(t), /<\/?ecran|&lt;\/?ecran/i, JSON.stringify(t));
    }
    assert.match(corps('ok <ecran>un tableau'), /class="affichage"/);
    assert.doesNotMatch(corps('a b. c </ecran> d'), /class="affichage"/, 'une fermeture seule n’encadre rien');
  });

  it('`TourBulle` : le maire passe par `CorpsMaire` (encadré), le user garde `<Markdown>` tel quel même avec une balise dans son texte', (t) => {
    if (!charge) return t.skip('vite absent');
    const maire = html(rendu().TourBulle, { t: tour({ text: 'Fait. <ecran>résultat</ecran>' }) });
    assert.match(maire, /class="affichage"/);
    const toi = html(rendu().TourBulle, { t: tour({ role: 'user', text: 'écris <ecran>x</ecran>' }) });
    assert.doesNotMatch(toi, /class="affichage"/);
    assert.match(toi, /&lt;ecran&gt;x&lt;\/ecran&gt;/, 'le texte du user est montré tel quel');
  });

  it('`TourBulle` d’un message sans balise : rendu identique à celui d’avant (aucun repère, aucun encadré)', (t) => {
    if (!charge) return t.skip('vite absent');
    for (const role of ['assistant', 'user']) {
      const h = html(rendu().TourBulle, { t: tour({ role, text: 'Bonjour.' }) });
      assert.doesNotMatch(h, /repere-vocal|affichage/);
      assert.ok(h.includes('<div class="bulle ' + (role === 'user' ? 'toi' : 'maire') + '"><span>Bonjour.</span>'), role);
    }
  });

  it('repère « vocal » sur la bulle d’un message du user marqué `vocal: true`, nulle part ailleurs', (t) => {
    if (!charge) return t.skip('vite absent');
    const vocal = html(rendu().TourBulle, { t: tour({ role: 'user', text: 'Bonjour.', vocal: true }) });
    assert.match(vocal, /<span class="repere-vocal">vocal<\/span>/);
    assert.ok(vocal.indexOf('repere-vocal') < vocal.indexOf('class="bulle toi"'), 'le repère est dans la tête, au-dessus du texte');
    assert.doesNotMatch(html(rendu().TourBulle, { t: tour({ role: 'user', text: 'Bonjour.' }) }), /repere-vocal/);
    assert.doesNotMatch(html(rendu().TourBulle, { t: tour({ role: 'user', text: 'Bonjour.', vocal: false }) }), /repere-vocal/, 'seul `true` compte');
    assert.doesNotMatch(html(rendu().TourBulle, { t: tour({ role: 'assistant', text: 'Bonjour.', vocal: true }) }), /repere-vocal/, 'jamais sur le maire');
  });
});

describe('E-27 : la ligne du mode appel (REQ-024)', () => {
  const copier = (texte: string) => rendu().createElement('button', { type: 'button', 'data-texte': texte, children: 'copier' });
  const unAppel = () => {
    const horloge = fausseHorloge();
    return { horloge, appel: creerAppel({ synthese: fausseSynthese([voixFr()]), horloge }) };
  };

  it('sans mesure : « appel ouvert » seul, pas de bouton de copie', (t) => {
    if (!charge) return t.skip('vite absent');
    const { appel } = unAppel();
    const h = html(rendu().LigneAppel, { appel, copier });
    assert.match(h, /<span class="appel-etat">appel ouvert<\/span>/);
    assert.doesNotMatch(h, /<button|dernier délai/);
  });

  it('avec une mesure : le texte de la dernière et le bouton qui copie `texteCopie()` (tabulations, virgule décimale)', (t) => {
    if (!charge) return t.skip('vite absent');
    const { appel, horloge } = unAppel();
    appel.mesures.debuterMesure();
    horloge.avancer(200);
    appel.mesures.remis();
    horloge.avancer(1300);
    appel.mesures.bloc(1);
    horloge.avancer(300);
    appel.mesures.voix();
    const h = html(rendu().LigneAppel, { appel, copier });
    assert.match(sansElan(h), /dernier délai : 1,8 s \(envoi → remise 0,2 · remise → bloc 1,3 · bloc → voix 0,3\)/);
    assert.ok(h.includes('data-texte="1,8&#9;0,2&#9;1,3&#9;0,3"') || h.includes('data-texte="1,8\t0,2\t1,3\t0,3"'), h);
  });
});

describe('E-28 : ce que `envoyer` envoie, lu dans le code (REQ-010 c, REQ-011, REQ-015)', () => {
  const index = sansCommentaires(lire('../web/index.tsx'));
  const appelTsx = sansCommentaires(lire('../web/appel.tsx')); // #135 : les effets du mode appel y sont passés (`useAppelFil`), à la lettre

  it('`vocal: true` n’est posé que par un seul endroit, en mode appel et hors commande', () => {
    assert.equal([...index.matchAll(/vocal:\s*true/g)].length, 1, 'un seul endroit pose `vocal: true`');
    assert.match(index, /const vocal = enAppel && appel !== null && apercuSaisie\(texte\)\.mode === null;/);
    assert.match(index, /\.\.\.\(vocal && \{ vocal: true \}\)/);
  });

  it('les `args` d’avant, à l’octet, sont gardés : `{ message: texte, …pièces }` puis seulement `vocal`', () => {
    assert.match(index, /args: \{ message: texte, \.\.\.\(lot\.length && \{ pieces: lot\.flatMap\(\(p\) => \(p\.piece \? \[p\.piece\.id\] : \[\]\)\) \}\), \.\.\.\(vocal && \{ vocal: true \}\) \}/);
  });

  it('en mode appel : la voix est coupée et la mesure commence AVANT l’envoi ; `remis` et `refuse` sont branchés', () => {
    assert.match(index, /if \(vocal\) appel\.envoi\(m\?\.repos !== true, parole\);[^\n]*\n\s*envois\.envoyer\(/); // #135 : `parole`, l'instant du dernier résultat d'un tour parlé
    assert.match(index, /\.\.\.\(vocal && \{ remis: \(\) => appel\.mesures\.remis\(\), refuse: \(\) => appel\.mesures\.refuse\(\) \}\)/);
  });

  it('REQ-011 : pièces refusées en mode appel, partout où on peut en joindre', () => {
    assert.match(index, /if \(enAppel\) return setErr\(SANS_PIECE_APPEL\);/, 'collage, dépôt, choix de fichiers (joindreFichiers)');
    assert.match(index, /if \(vocal && lot\.length\) return setErr\(SANS_PIECE_APPEL\);/, 'pièces déjà prêtes au moment d’envoyer : refus avant tout envoi');
    assert.match(index, /disabled=\{action === 'joindre' && enAppel\}/, 'menu « Joindre »');
    assert.match(index, /if \(enAppel\) setErr\(SANS_PIECE_APPEL\);\s*else choisir\.current\?\.click\(\);/, 'Ctrl+U');
    assert.match(index, /setSurvol\(!enAppel\)/, 'pas de zone de dépôt affichée');
    assert.match(index, /'appel ouvert · Entrée : envoyer/, 'la ligne d’aide commence par « appel ouvert · »');
    assert.match(index, /pas de pièce en mode appel · ?|pas de pièce en mode appel'/);
    assert.equal(lire('../web/appel.tsx').includes('pas de pièce en mode appel : retire-les ou ferme l’appel'), true);
  });

  it('le mode appel se ferme avec la conversation (démontage, changement de maire) et si la clé disparaît', () => {
    assert.match(index, /useAppelFil\(\{ appel, enAppel, ouvert: appelOuvert, cle: cleP, permis, distantes, journal, tours, e: m\?\.e, repos: m\?\.repos \}\)/);
    assert.match(appelTsx, /useEffect\(\(\) => \(\) => appel\?\.fermer\(cle\), \[appel, cle\]\)/);
    assert.match(appelTsx, /if \(appel && !permis && ouvert === cle\) appel\.fermer\(cle\)/);
  });

  it('la voix prend la marque haute du fil chargé à l’ouverture : rien n’est lu tant que le fil n’est pas arrivé', () => {
    assert.match(appelTsx, /if \(journal === undefined\) return;\s*if \(!lecteurOuvert\.current\) \{\s*lecteurOuvert\.current = true;\s*appel\.lecteur\.ouvrir\(tours, e \?\? ''\);\s*\} else appel\.lecteur\.recevoir\(tours\);/);
  });

  it('aucun stockage du navigateur, aucune commande, aucune ressource externe dans les fichiers du mode appel', () => {
    for (const f of ['appel-etat.ts', 'voix.ts', 'voix-navigateur.ts', 'appel.tsx', 'affichage.tsx']) {
      const t = sansCommentaires(lire(`../web/${f}`));
      assert.doesNotMatch(t, /localStorage|sessionStorage|indexedDB|document\.cookie|\bcommande\s*\(/, f);
    }
    assert.doesNotMatch(sansCommentaires(lire('../web/appel-etat.ts')), /\bimport\b[^;]*['"]@gc-cockpit\/coeur['"]/, 'appel-etat.ts : aucun import du cœur');
  });
});

describe('E-30 (partie web/) : fichiers nouveaux de la page', () => {
  const fichiers = ['voix.ts', 'appel-etat.ts', 'voix-navigateur.ts', 'appel.tsx', 'affichage.tsx', 'appel.css'];

  it('aucun innerHTML, `http(s)://` ni `@import` ; aucun nom de fichier ni symbole ne contient « ecran » ; `web/ecran.tsx` n’est pas touché', () => {
    for (const f of fichiers) {
      const t = lire(`../web/${f}`);
      assert.doesNotMatch(t, /innerHTML|dangerouslySetInnerHTML|https?:\/\/|@import/, f);
      assert.doesNotMatch(f, /ecran/i, f);
      assert.doesNotMatch(sansCommentaires(t), /ecran/i, `${f} : un symbole « ecran »`);
    }
  });

  it('`appel.css` : aucune ressource externe (`url(`), sélecteurs sous `.chat` seulement, `maire.css` laissé à son empreinte', () => {
    const css = lire('../web/appel.css').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(css, /url\(|@import|@font-face/);
    for (const regle of css.split('}').map((r) => r.split('{')[0]!.trim()).filter(Boolean)) {
      for (const sel of regle.split(',')) assert.match(sel.trim(), /^\.chat /, `sélecteur hors de .chat : ${sel}`);
    }
  });
});

describe('le magasin d’envois : `remis` et `refuse` (REQ-024 : un envoi refusé n’est pas une mesure)', () => {
  const options = (plus: Partial<OptionsEnvoi>, cmd: OptionsEnvoi['cmd']): OptionsEnvoi => ({ cmd, texte: 'Bonjour.', lot: [], bulle: true, apres: 0, args: { message: 'Bonjour.', vocal: true }, ...plus });
  const magasin = () => creerEnvois({ minuterie: () => undefined, stockage: () => undefined, pieces: { envoyees: () => undefined, echec: () => undefined } });
  const regler = async () => {
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
  };

  it('réponse « remis » : `remis` appelé une fois, `refuse` jamais ; le `suivi` part avec les args et `vocal` est gardé', async () => {
    const vus: unknown[] = [];
    const appels: string[] = [];
    magasin().envoyer('projet-a/maire-1', options({ remis: () => appels.push('remis'), refuse: () => appels.push('refuse') }, (nom, args) => {
      vus.push([nom, args]);
      return Promise.resolve({ status: 'remis', id: 'a1b2c3d4' }) as never;
    }));
    await regler();
    assert.deepEqual(appels, ['remis']);
    const [nom, args] = vus[0] as [string, { message: string; vocal: boolean; suivi: string }];
    assert.equal(nom, 'maire.envoyer');
    assert.equal(args.vocal, true);
    assert.match(args.suivi, /^[0-9a-f]{8}$/);
  });

  it('commande refusée avant « remis » : `refuse` appelé une fois, `remis` jamais ; le texte revient au brouillon comme avant', async () => {
    const appels: string[] = [];
    const m = magasin();
    m.envoyer('projet-a/maire-1', options({ remis: () => appels.push('remis'), refuse: () => appels.push('refuse') }, () => Promise.reject(new Error('403 refusé'))));
    await regler();
    assert.deepEqual(appels, ['refuse']);
    assert.equal(m.lire('projet-a/maire-1').erreur, '403 refusé');
  });

  it('hors mode appel : aucun rappel posé, rien ne change (le magasin d’avant)', async () => {
    const m = magasin();
    m.envoyer('projet-a/maire-1', options({ args: { message: 'Bonjour.' } }, () => Promise.resolve({ status: 'remis', id: 'a1b2c3d4' }) as never));
    await regler();
    assert.equal(m.lire('projet-a/maire-1').bulles[0]!.etat, 'remis');
  });
});
