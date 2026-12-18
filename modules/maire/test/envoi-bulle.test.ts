// La bulle d'un message suivi, rendue (gc-cockpit#109, WI-2 : plan §2.10 et §2.11, REQ-013 à REQ-015 ; US-2, US-3, US-7 ; OQ-009).
// Rendu statique, comme colonne.test.ts : Vite réunit les composants, le cœur est factice (fixtures/coeur-factice.tsx). Pas de DOM : l'ordre réel
// des effets, le focus, la désactivation des boutons pendant un clic en vol et la lecture par un lecteur d'écran se constatent au navigateur
// (non vu dans un navigateur : le pod n'en a pas). Noms factices seulement.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, describe, it } from 'node:test';
import type { ReactElement } from 'react';
import type { Envois } from '../web/envois.ts';
import { libelleElement } from '../web/fil.ts';
import { chargerRendu, type Rendu } from './reference-101.ts';

type RenduBulle = Rendu & { envois: Envois };
const charge = await chargerRendu();
after(() => charge?.fermer());

const g = globalThis as { __sujets?: Record<string, unknown> };
const M1 = 'projet-a/maire-1';
const TEXTE = 'fais le point sur la migration';
const ELEMENT = 'c7-0a1b2c3d';
const magasin = (): Envois => (charge?.rendu as RenduBulle).envois;
const jusqua = async (cond: () => boolean, max = 50) => {
  for (let i = 0; i < max && !cond(); i++) await new Promise((r) => setImmediate(r));
  assert.ok(cond(), 'état attendu non atteint');
};
const unElement = (id: string, texte: string) => ({ id, texte, origine: 'panneau', ts: 1, shell: false });
interface Etat {
  gestes?: string[];
  claude?: ReturnType<typeof unElement>[];
}
const maintenant = () => Math.floor(Date.now() / 1000);
const sujets = (e: Etat = {}) => ({
  'maire.maires': {
    projets: [{ id: 'projet-a', nom: 'Projet A', maires: [{ id: M1, maire: 'maire-1', attend: false, travaille: false, taches: 0, dernier: maintenant(), messages: { e: 'e1', n: 1 } }] }],
  },
  [`maire.etat.${M1.replace('/', '.')}`]: {
    sid: null,
    question: null,
    live: null,
    error: null,
    lo: 0,
    older: false,
    e: 'e',
    now: 1,
    ...(e.gestes ? { gestes: e.gestes } : {}),
    file: { panneau: [], claude: e.claude ?? [] },
  },
});
const rendre = (e: Etat = {}): string => {
  assert.ok(charge, 'bundle de rendu');
  const { rendu } = charge;
  g.__sujets = sujets(e);
  try {
    return rendu.renderToStaticMarkup(rendu.createElement(rendu.onglets.maire) as ReactElement);
  } finally {
    delete g.__sujets;
  }
};
// Une bulle « remis » de ce maire, avec la position que le serveur dit.
const bulleAvec = async (position: { ou: 'collé' | 'en file' | 'pris' | 'issue inconnue'; element?: string } | null, texte = TEXTE): Promise<string> => {
  let suivi = '';
  magasin().envoyer(M1, {
    cmd: (_nom, args) => {
      suivi = (args as { suivi: string }).suivi;
      return Promise.resolve({ status: 'remis', id: suivi });
    },
    texte,
    lot: [],
    bulle: true,
    apres: 0,
    args: { message: texte },
  });
  await jusqua(() => magasin().lire(M1).bulles[0]?.etat === 'remis');
  if (position) magasin().positions(M1, [{ id: suivi, ...position }]);
  return suivi;
};

describe('page : la bulle dit où est le message, et offre les gestes que le serveur sait permis (#109)', { skip: !charge && 'vite absent' }, () => {
  const nativeSetTimeout = globalThis.setTimeout;
  afterEach(() => {
    globalThis.setTimeout = nativeSetTimeout;
    magasin().oublier(M1, TEXTE);
    magasin().oublier(M1, 'autre texte');
    for (const e of [...(magasin().lire(M1).bulles ?? [])]) magasin().oublier(M1, e.text);
    magasin().prendre(M1);
    magasin().monter(M1)();
  });
  // Les minuteries du magasin du bundle (150 s, 60 s) : aucune ne doit rester réelle.
  const sansMinuteries = () => {
    globalThis.setTimeout = ((_f: () => void, _ms: number) => undefined) as unknown as typeof setTimeout;
  };

  it('« en file chez le maire » avec un élément : le mot, le nom accessible, « Reprendre » et « Modifier » nommés par le message, aucun raccourci', async () => {
    sansMinuteries();
    await bulleAvec({ ou: 'en file', element: ELEMENT });
    const html = rendre({ claude: [unElement(ELEMENT, TEXTE)] });
    assert.match(html, /<p class="tete">toi · <span role="img" aria-label="en file chez le maire : il le prendra au prochain outil">en file chez le maire<\/span><\/p>/);
    assert.match(html, new RegExp(`<button type="button" class="ghost" aria-label="${libelleElement('reprendre', TEXTE)}">Reprendre</button>`));
    assert.match(html, new RegExp(`<button type="button" class="ghost" aria-label="${libelleElement('modifier', TEXTE)}">Modifier</button>`));
    assert.doesNotMatch(html, /accesskey|tabindex/i, 'atteignables à la tabulation ordinaire, aucun raccourci');
    assert.doesNotMatch(html, /<button[^>]*disabled[^>]*>(Reprendre|Modifier)/, 'aucun clic en vol : les deux boutons sont actifs');
  });

  it('la file n’affiche pas deux fois l’élément qui est sur la bulle ; sans bulle (un autre onglet), elle le montre comme avant', async () => {
    sansMinuteries();
    await bulleAvec({ ou: 'en file', element: ELEMENT });
    const surBulle = rendre({ claude: [unElement(ELEMENT, TEXTE)] });
    assert.doesNotMatch(surBulle, /class="file"/, 'la file est vide une fois l’élément sur la bulle');
    assert.doesNotMatch(surBulle, /remis au maire au prochain outil/);
    const autre = rendre({ claude: [unElement(ELEMENT, TEXTE), unElement('c8-ffffffff', 'autre texte')] });
    assert.match(autre, /class="file"/, 'un autre élément reste dans la file');
    assert.match(autre, /autre texte/);
    assert.doesNotMatch(autre, /<code class="mono">fais le point/, 'seulement l’élément qui n’est pas sur la bulle');
    magasin().oublier(M1, TEXTE);
    const sansBulle = rendre({ claude: [unElement(ELEMENT, TEXTE)] });
    assert.match(sansBulle, /class="file"/, 'sans la bulle, la file garde l’élément et son « annuler » / « modifier »');
    assert.match(sansBulle, /remis au maire au prochain outil/);
  });

  it('aucun bouton quand le serveur ne sait pas : position absente, « collé », élément manquant (doublon de texte), « issue inconnue »', async () => {
    sansMinuteries();
    const cas: [string, { ou: 'collé' | 'en file' | 'pris' | 'issue inconnue'; element?: string } | null][] = [
      ['rien publié (voie Gas City, doublon de texte, commande `!`)', null],
      ['collé', { ou: 'collé' }],
      ['en file sans élément', { ou: 'en file' }],
      ['issue inconnue', { ou: 'issue inconnue' }],
    ];
    for (const [nom, position] of cas) {
      await bulleAvec(position);
      const html = rendre({ gestes: ['interrompre'] });
      assert.doesNotMatch(html, />Reprendre<|>Modifier<|geste sur le message/, nom);
      magasin().oublier(M1, TEXTE);
    }
  });

  it('« collé » et « issue inconnue » se disent en mots, jamais la couleur seule', async () => {
    sansMinuteries();
    await bulleAvec({ ou: 'collé' });
    assert.match(rendre(), /<span role="img" aria-label="collé dans la saisie du maire, en attente d’Entrée">collé<\/span>/);
    magasin().oublier(M1, TEXTE);
    await bulleAvec({ ou: 'issue inconnue' });
    assert.match(rendre(), /toi · <span role="img" aria-label="remis, issue inconnue : vérifie le terminal du maire">remis, issue inconnue : vérifie le terminal du maire<\/span>/);
  });

  it('« pris » : « Interrompre » seulement si le serveur offre `interrompre`, son nom dit qu’il interrompt le tour du maire', async () => {
    sansMinuteries();
    await bulleAvec({ ou: 'pris' });
    const avec = rendre({ gestes: ['interrompre', 'fond'] });
    assert.match(avec, /<span role="img" aria-label="pris par le maire">pris<\/span>/);
    assert.match(avec, /<span class="actions" role="group" aria-label="geste sur le message pris"><button type="button" class="ghost" aria-label="interrompre le tour en cours du maire">Interrompre<\/button><\/span>/);
    assert.doesNotMatch(avec, />Reprendre<|>Modifier</, 'un message pris ne se reprend plus');
    const sans = rendre({ gestes: ['fond'] });
    assert.doesNotMatch(sans, /geste sur le message pris/);
    assert.doesNotMatch(rendre(), /geste sur le message pris/, 'serveur d’avant #110 (champ absent) : aucun bouton');
    assert.match(sans, /<p class="interrompre" role="group" aria-label="gestes du terminal du maire">/, 'la barre de #110 reste là');
  });

  it('l’état de #105 et #106 sans position est inchangé : « remis » garde son nom accessible, « reçu ✓ » son mot', async () => {
    sansMinuteries();
    const suivi = await bulleAvec(null);
    assert.match(rendre(), /<p class="tete">toi · <span role="img" aria-label="remis, livraison en cours">remis<\/span><\/p>/);
    magasin().issues(M1, [{ id: suivi, etat: 'livre' }]);
    assert.match(rendre(), /<p class="tete">toi · reçu ✓<\/p>/);
  });

  it('au repos (aucune bulle), le rendu ne porte ni zone ni attribut de plus', () => {
    const html = rendre({ gestes: ['interrompre'] });
    assert.doesNotMatch(html, /geste sur le message|role="img" aria-label="(collé|en file|pris)/);
  });

  it('la page ne pose aucun écouteur de touche pour ces boutons', () => {
    const src = ['index.tsx', 'gestes.tsx', 'suivi.tsx', 'envois.ts'].map((f) => readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8')).join('\n');
    const sansCommentaires = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
    const bulle = sansCommentaires.slice(sansCommentaires.indexOf('function ActionsBulle'), sansCommentaires.indexOf('function File('));
    assert.ok(bulle.length > 200, 'ActionsBulle est lue');
    assert.doesNotMatch(bulle, /onKey|keydown|keyup|addEventListener|accessKey/);
    const interr = sansCommentaires.slice(sansCommentaires.indexOf('export function InterrompreBulle'));
    assert.doesNotMatch(interr, /onKey|keydown|keyup|addEventListener|accessKey/);
  });
});
