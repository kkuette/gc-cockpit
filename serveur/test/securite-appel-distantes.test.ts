// Recette de sécurité des voix distantes (gc-cockpit#126, `maire` 0.23.1), À CÔTÉ de `securite-appel-vocal.test.ts`, qui reste intact (E-17 : le 403 clé éteinte et le
// schéma d'`envoyer` ; E-29 : la politique de contenu figée). Ce fichier importe le VRAI `maire.ts` et les VRAIS `web/voix.ts`, `web/appel-etat.ts`, `web/fil.ts` ; aucun cœur
// n'est lancé : le réglage ne touche ni route, ni en-tête, ni commande (E-54, E-55). Noms factices.
//   E-52 réglage éteint : rien ne sort · E-53 deux maires, la chaîne vue → page → voix · E-54 aucun défaut, aucun exemple, rien d'autre de changé · E-55 aucune trace
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { Maire, MOTS_APPEL, type ConfigMaire } from '../../modules/maire/maire.ts';
import maire from '../../modules/maire/serveur.ts';
import { fausseHorloge, fausseSynthese, tour, voixFr } from '../../modules/maire/test/fixtures-voix.ts';
import { creerAppel } from '../../modules/maire/web/appel-etat.ts';
import { appelDistantes } from '../../modules/maire/web/appel-vue.ts';
import { ATTENTE_VOIX_MS, choisirVoix, creerLecteur, type VoixDispo } from '../../modules/maire/web/voix.ts';
import { RACINE } from './aide.ts';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const M3 = 'projet-a/maire-3';
const G = '/srv/maire-1/gabarit-vocal.md';
const sortie = { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined };
const cfg = (voix: unknown): ConfigMaire => ({ api: 'http://127.0.0.1:1', city: 'essai', modele: 'mayor', tmux: '/nulle/part', crochets: '/nulle/part', transcripts: '/nulle/part', ...(voix === undefined ? {} : { voix }) });
const vue = (voix: unknown, identite: string) => new Maire(cfg(voix), sortie, '', undefined, { identite }).etat();
const v = (id: string, lang: string, local: boolean, defaut = false): VoixDispo => voixFr({ id, nom: id, lang, local, defaut });

// Les trois façons d'être éteint.
const ETEINTES: [string, unknown][] = [
  ['clé absente', undefined],
  ['`{ gabarit }`', { gabarit: G }],
  ['`distantes: false`', { gabarit: G, distantes: false }],
];

describe('E-52 : réglage éteint, aucune voix distante ne parle (REQ-013)', () => {
  for (const [nom, voix] of ETEINTES) {
    describe(nom, () => {
      const etat = vue(voix, M1);

      it('(a) la vue ne porte pas `appel_distantes`', () => assert.equal('appel_distantes' in etat, false));

      it('(b) `choisirVoix` à un argument : une liste toute distante (dont une par défaut) rend null, une liste mêlée jamais une distante', () => {
        assert.equal(choisirVoix([v('a', 'fr-FR', false, true), v('b', 'fr-CA', false)]), null);
        const melee = [v('a', 'fr-FR', false, true), v('b', 'fr-CA', true), v('c', 'fr-FR', false)];
        assert.equal(choisirVoix(melee)!.id, 'b');
      });

      it('(c) un appel ouvert pour ce maire, synthèse toute distante : trois tours, zéro énoncé', () => {
        const s = fausseSynthese([v('a', 'fr-FR', false, true), v('b', 'fr-FR', false)]);
        const appel = creerAppel({ synthese: s, horloge: fausseHorloge() });
        appel.ouvrir(M1, appelDistantes(etat));
        appel.lecteur.ouvrir([], 'e1');
        for (const n of [1, 2, 3]) appel.lecteur.recevoir([tour(n, `Phrase ${n}.`)]);
        assert.equal(s.enonces.length, 0);
        assert.ok(!s.journal.includes('parler'));
      });

      it('(d) l’état du bouton est `sans-voix-locale`, jamais `prete`', () => {
        const h = fausseHorloge();
        const l = creerLecteur({ synthese: fausseSynthese([v('a', 'fr-FR', false)]), horloge: h });
        h.avancer(ATTENTE_VOIX_MS);
        assert.equal(l.etat(appelDistantes(etat)), 'sans-voix-locale');
      });
    });
  }
});

describe('E-53 : deux maires réels, la chaîne vue → `appelDistantes` → `appel.ouvrir` → énoncé (REQ-014)', () => {
  const ouvrirEtParler = (voix: unknown, identite: string) => {
    const s = fausseSynthese([v('voix-b', 'fr-FR', false)]);
    const appel = creerAppel({ synthese: s, horloge: fausseHorloge() });
    appel.ouvrir(identite, appelDistantes(vue(voix, identite)));
    appel.lecteur.ouvrir([], 'e1');
    appel.lecteur.recevoir([tour(1, 'Bonjour.')]);
    return s.enonces.length;
  };

  it('seule la vue du maire allumé porte le booléen, dans les deux ordres ; `maire-3`, sans clé `voix`, n’a rien et `appelDistantes` le dit faux', () => {
    const allume = { gabarit: G, distantes: true };
    const eteint = { gabarit: G };
    assert.equal(appelDistantes(vue(allume, M1)), true);
    assert.equal(appelDistantes(vue(eteint, M2)), false);
    assert.equal(appelDistantes(vue(eteint, M1)), false);
    assert.equal(appelDistantes(vue(allume, M2)), true);
    const sans = vue(undefined, M3);
    assert.equal('appel_permis' in sans || 'appel_distantes' in sans, false);
    assert.equal(appelDistantes(sans), false);
  });

  it('le réglage du maire ouvert s’applique : la voix distante parle pour le maire allumé et jamais pour l’éteint', () => {
    assert.equal(ouvrirEtParler({ gabarit: G, distantes: true }, M1), 1);
    assert.equal(ouvrirEtParler({ gabarit: G }, M2), 0);
    assert.equal(ouvrirEtParler(undefined, M3), 0);
  });

  it('la bascule d’un maire allumé à un maire éteint, puis l’inverse, sur une même instance', () => {
    const s = fausseSynthese([v('voix-b', 'fr-FR', false)]);
    const appel = creerAppel({ synthese: s, horloge: fausseHorloge() });
    const ouvrir = (voix: unknown, id: string, e: string, n: number) => {
      appel.ouvrir(id, appelDistantes(vue(voix, id)));
      appel.lecteur.ouvrir([], e);
      appel.lecteur.recevoir([tour(n, 'Phrase.', { e })]);
      return s.enonces.length;
    };
    assert.equal(ouvrir({ gabarit: G, distantes: true }, M1, 'e1', 1), 1);
    assert.equal(ouvrir({ gabarit: G }, M2, 'e2', 1), 1, 'maire-2 éteint : aucun énoncé de plus');
    assert.equal(ouvrir({ gabarit: G, distantes: true }, M1, 'e1', 2), 2);
    assert.equal(ouvrir({ gabarit: G }, M2, 'e2', 2), 2);
    assert.equal(ouvrir({ gabarit: G }, M1, 'e1', 3), 2, 'la config inversée : maire-1 éteint ne parle plus');
    assert.equal(ouvrir({ gabarit: G, distantes: true }, M2, 'e2', 3), 3);
  });
});

describe('E-54 : aucun défaut, aucun exemple, rien d’autre de changé (REQ-002)', () => {
  const textes = (dossier: string): string[] =>
    readdirSync(dossier).flatMap((f) => {
      const p = join(dossier, f);
      return statSync(p).isDirectory() ? textes(p) : [readFileSync(p, 'utf8')];
    });

  it('`distantes` n’est ni dans les défauts du module, ni dans `module.json`, ni dans un fichier de `deploiement/`', () => {
    assert.doesNotMatch(JSON.stringify(maire.defauts), /distantes/);
    assert.doesNotMatch(readFileSync(join(RACINE, 'modules/maire/module.json'), 'utf8'), /distantes/);
    for (const t of textes(join(RACINE, 'deploiement'))) assert.doesNotMatch(t, /distantes/);
  });

  it('le schéma d’`envoyer` et la liste des commandes sont ceux de 0.23.0', () => {
    const commandes = maire.commandes as unknown as Record<string, { schema: unknown }>;
    assert.deepEqual(Object.keys(commandes), [
      'envoyer', 'piece_debut', 'piece_morceau', 'piece_fin', 'piece_annuler', 'piece_adresse', 'image_adresse', 'repondre', 'approuver', 'commandes', 'modifier', 'retirer',
      'annuler_claude', 'modifier_claude', 'relancer', 'interrompre', 'touches', 'geste', 'historique', 'sous_agent', 'precedents',
    ]);
    assert.deepEqual(commandes.envoyer!.schema, {
      type: 'object',
      properties: {
        message: { type: 'string', maxLength: 20000 },
        pieces: { type: 'array', maxItems: 10, items: { type: 'string', pattern: '^[0-9a-f]{16}$' } },
        suivi: { type: 'string', pattern: '^[0-9a-f]{8}$' },
        vocal: { type: 'boolean' },
        maire: { type: 'string', maxLength: 49, pattern: '^[a-z][a-z0-9-]{0,23}\\/[a-z][a-z0-9-]{0,23}$' },
      },
      required: ['message'],
      additionalProperties: false,
    });
  });
});

describe('E-55 : aucune trace de la voix (REQ-016)', () => {
  it('`MOTS_APPEL` est celui de 0.23.0 et `maire.ts` n’écrit aucune ligne de journal qui contienne `distantes`', () => {
    assert.deepEqual([...MOTS_APPEL], ['appel : refusé (voix éteinte)', 'appel : refusé (pièce jointe)', 'appel : refusé (marque imitée)']);
    const lignes = readFileSync(join(RACINE, 'modules/maire/maire.ts'), 'utf8').split('\n').filter((l) => /journal\(/.test(l));
    assert.ok(lignes.length > 10);
    for (const l of lignes) assert.doesNotMatch(l, /distantes/, l.trim());
  });

  it('le refus d’un `distantes` fautif ne porte ni la valeur, ni un champ reçu, ni un chemin', () => {
    for (const x of [{ gabarit: G, distantes: 'temoin-valeur-secrete' }, { gabarit: G, distantes: { 'temoin-champ': G } }]) {
      assert.throws(
        () => new Maire(cfg(x), sortie, '', undefined, { identite: M1 }),
        (e: Error) => e.message === '`voix` du maire projet-a/maire-1 : distantes doit être un booléen' && !/temoin|\//.test(e.message.replace('projet-a/maire-1', '')),
      );
    }
  });
});
