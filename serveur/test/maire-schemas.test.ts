// Schémas des commandes du module maire (#74, #93). Ici et non dans modules/maire/test : `ajv` vient du cœur, un module installé
// n'importe du cœur que des types. Trois blocs : `image_adresse` et `touches` (#74) ; le champ `maire` des seize commandes qui
// visent un maire (AC-006, EX-003) ; le module chargé avec trois maires factices (AC-008, EX-002, EX-014). Noms factices seulement.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Maire } from '../../modules/maire/maire.ts';
import maire from '../../modules/maire/serveur.ts';
import * as E from '../../modules/maire/test/fixtures-ecrans.ts';
import { creerFauxTmux } from '../../modules/maire/test/fixtures-plusieurs.ts';
import type { Contexte, Description, Projet } from '../src/contrat.ts';
import { ajv, verifierModule } from '../src/modules.ts';
import { RE_SUJET } from '../src/protocole.ts';
import { avecGeste, espionnerMaire, HORS_GESTE, type AppelTmux, type Cible } from './aide-geste-tmux.ts';
import { attendre, creerBanc, type Banc } from './banc-plusieurs-maires.ts';

const DOSSIER_MAIRE = join(import.meta.dirname, '..', '..', 'modules', 'maire');

describe('maire : image_adresse', () => {
  it('la clé est <id>-<rang>, motif strict, rien d’autre', () => {
    const valide = ajv.compile(maire.commandes.image_adresse.schema);
    assert.ok(valide({ cle: 'toolu_01AbC-0' }) && valide({ cle: 'x-12' }));
    for (const mauvais of [{}, { cle: '' }, { cle: 'x' }, { cle: 'x-' }, { cle: 'x-123' }, { cle: '../x-0' }, { cle: 'a/b-0' }, { cle: 'x-0\n' }, { cle: 'x-0 ' }, { cle: 'x y-0' }, { cle: 'x-0', autre: 1 }, { cle: 5 }, { cle: 'a'.repeat(81) + '-0' }]) {
      assert.equal(valide(mauvais), false, JSON.stringify(mauvais));
    }
  });
});

describe('maire : touches', () => {
  const valide = ajv.compile(maire.commandes.touches.schema);
  it('une touche de la liste fermée, ou un texte de 1 à 4 096 caractères sans caractère de contrôle', () => {
    for (const touche of ['Up', 'Down', 'Left', 'Right', 'Enter', 'Escape', 'Tab', 'BTab', 'BSpace', 'Space']) assert.ok(valide({ touche }), touche);
    for (const texte of ['a', 'abc 123', '-X cancel', 'é日本😀', 'x'.repeat(4096), '😀'.repeat(4096), 'https://exemple.invalid/?a=b&c=d#e']) assert.ok(valide({ texte }), texte.slice(0, 20));
  });

  it('refuse C-c, F1, deux touches, une touche et un texte, rien, un objet en plus, un texte vide ou trop long, tout caractère de contrôle', () => {
    const mauvais: unknown[] = [
      { touche: 'C-c' }, { touche: 'F1' }, { touche: 'Enter Enter' }, { touche: 'enter' }, { touche: '' }, { touche: ['Up'] }, { touche: 5 },
      { touche: 'Down', texte: 'a' }, {}, { texte: '' }, { texte: 'x'.repeat(4097) }, { texte: '😀'.repeat(4097) }, { texte: 5 }, { texte: 'a', autre: 1 },
      { texte: 'a\nb' }, { texte: 'a\rb' }, { texte: 'a\tb' }, { texte: '\x1b' }, { texte: '\x7f' }, { texte: '\x80' }, { texte: '\x9b' }, { texte: 'a\0' }, { texte: 'fin\n' },
    ];
    for (const m of mauvais) assert.equal(valide(m), false, JSON.stringify(m));
    assert.equal(valide(null), false);
    assert.equal(valide('Up'), false);
  });

  it('un refus de schéma ne recopie pas la valeur refusée (le message d’erreur du cœur n’en fait pas un journal)', () => {
    for (const texte of ['secret-à-ne-pas-recopier\n', 'x'.repeat(5000) + 'secret-à-ne-pas-recopier']) {
      assert.equal(valide({ texte }), false);
      assert.ok(!ajv.errorsText(valide.errors).includes('secret-à-ne-pas-recopier'));
    }
  });

  it('le module déclare le sujet ecran et vingt et une commandes', () => {
    assert.ok(maire.sujets({}, undefined).ecran);
    assert.equal(Object.keys(maire.commandes).length, 21);
  });
});

// ── Le champ `maire` des seize commandes (AC-006, EX-003, BR-004) ────────────────────────────────
// Arguments valides, sans `maire`, de chacune des seize commandes qui visent un maire.
const VALIDES: Record<string, Record<string, unknown>> = {
  envoyer: { message: 'bonjour' },
  image_adresse: { cle: 'x-0' },
  repondre: { id: 'q1', answers: [{ option: 0 }] },
  approuver: { action: 'allow' },
  commandes: {},
  modifier: { id: 'e1', message: 'autre texte' },
  retirer: { id: 'e1' },
  annuler_claude: { id: 'c1-0123abcd' },
  modifier_claude: { id: 'c1-0123abcd' },
  interrompre: {},
  touches: { touche: 'Up' },
  geste: { nom: 'fond' },
  relancer: {},
  historique: {},
  sous_agent: { id: 'agent-1' },
  precedents: { avant: 1 },
};
const SEIZE = Object.keys(VALIDES);
// #114 : `piece_debut` et `piece_adresse` portent le champ facultatif `maire` (E-7, bloc plus bas) ; les trois autres `piece_*` n'en portent toujours pas.
const PIECES_AVEC_MAIRE = ['piece_debut', 'piece_adresse'];
const PIECES = ['piece_morceau', 'piece_fin', 'piece_annuler'];
const commandes = maire.commandes as Record<string, { schema: object; traiter(args: never, ctx: Contexte): Promise<unknown> }>;

describe('maire : le champ `maire` des seize commandes (AC-006, EX-003)', () => {
  it('exactement seize commandes portent `maire` (plus `piece_debut` et `piece_adresse` depuis #114), les trois autres `piece_*` n’en portent pas, et le total est de vingt et une (#110 : `geste`)', () => {
    const avecMaire = Object.keys(commandes).filter((n) => 'maire' in ((commandes[n]?.schema as { properties?: object }).properties ?? {}));
    assert.deepEqual([...avecMaire].sort(), [...SEIZE, ...PIECES_AVEC_MAIRE].sort());
    assert.deepEqual(Object.keys(commandes).filter((n) => !avecMaire.includes(n)).sort(), [...PIECES].sort());
    assert.equal(Object.keys(commandes).length, 21);
  });

  for (const nom of SEIZE) {
    describe(nom, () => {
      const schema = commandes[nom]?.schema as { properties: { maire: object }; required?: string[] };
      const valide = ajv.compile(schema);
      const args = VALIDES[nom] ?? {};

      it('sans `maire`, les arguments d’avant restent valides (le refus est celui du module, D-4)', () => {
        assert.ok(valide(args), ajv.errorsText(valide.errors));
        assert.ok(!(schema.required ?? []).includes('maire'), '`maire` est facultatif au schéma');
      });

      it('une identité `<projet>/<maire>` valide est acceptée', () => {
        for (const maire of ['projet-a/maire-1', 'projet-b/maire-3', 'principal/maire', 'a/b', `${'p'.repeat(24)}/${'m'.repeat(24)}`]) {
          assert.ok(valide({ ...args, maire }), `${maire} : ${ajv.errorsText(valide.errors)}`);
        }
      });

      it('refuse une identité vide, hors motif, avec `..`, un `/` en trop, des majuscules, 200 caractères ou un type qui n’est pas une chaîne', () => {
        const mauvaises: unknown[] = [
          '', 'projet-a', '/maire-1', 'projet-a/', 'projet-a//maire-1', 'projet-a/maire-1/x', '../maire-1', 'projet-a/..', 'projet-a/../maire-1', '..',
          'Projet-A/maire-1', 'projet-a/Maire-1', 'projet_a/maire-1', 'projet.a/maire-1', '1projet/maire-1', 'projet-a/-maire', 'projet a/maire-1',
          'projet-a/maire-1\n', 'projet-a/maire-1 ', '\0projet-a/maire-1', `${'p'.repeat(25)}/maire-1`, `projet-a/${'m'.repeat(25)}`,
          `${'p'.repeat(100)}/${'m'.repeat(99)}`, 'x'.repeat(200), 5, null, true, ['projet-a/maire-1'], { id: 'projet-a/maire-1' },
        ];
        for (const maire of mauvaises) assert.equal(valide({ ...args, maire }), false, JSON.stringify(maire).slice(0, 60));
      });

      it('refuse un champ inconnu, avec ou sans `maire` (aucun champ de diffusion : pas de liste, pas de « tous »)', () => {
        assert.equal(valide({ ...args, autre: 1 }), false);
        assert.equal(valide({ ...args, maire: 'projet-a/maire-1', autre: 1 }), false);
        assert.equal(valide({ ...args, maires: ['projet-a/maire-1'] }), false);
        assert.equal(valide({ ...args, tous: true }), false);
        assert.equal(valide({ ...args, maire: ['projet-a/maire-1', 'projet-a/maire-2'] }), false);
      });

      it('un refus ne recopie pas la valeur refusée', () => {
        const temoin = 'temoin-a-ne-pas-recopier';
        assert.equal(valide({ ...args, maire: `${temoin}/..` }), false);
        assert.ok(!ajv.errorsText(valide.errors).includes(temoin));
      });
    });
  }

  it('`touches` garde sa règle d’avant : une touche OU un texte, `maire` ne compte pas', () => {
    const valide = ajv.compile(commandes.touches?.schema as object);
    assert.equal(valide({ maire: 'projet-a/maire-1' }), false, 'ni touche ni texte');
    assert.equal(valide({ maire: 'projet-a/maire-1', touche: 'Up', texte: 'a' }), false, 'les deux');
    assert.ok(valide({ maire: 'projet-a/maire-1', touche: 'Up' }));
    assert.ok(valide({ maire: 'projet-a/maire-1', texte: 'a' }));
  });

  it('`commandes`, `interrompre` et `historique` n’admettent rien d’autre que `maire` (aucun chemin, aucun filtre)', () => {
    for (const nom of ['commandes', 'interrompre', 'historique']) {
      const valide = ajv.compile(commandes[nom]?.schema as object);
      assert.ok(valide({}) && valide({ maire: 'projet-a/maire-1' }), nom);
      for (const autre of [{ chemin: '/x' }, { projet: 'projet-a' }, { racine: '/x' }, { maire: 'projet-a/maire-1', chemin: '/x' }]) assert.equal(valide(autre), false, `${nom} ${JSON.stringify(autre)}`);
    }
  });
});

// ── #114, E-7 : le champ `maire` de `piece_debut` et de `piece_adresse` (REQ-004, AC-5) ───────────────────────────
const ARGS_PIECES: Record<string, Record<string, unknown>> = {
  piece_debut: { nom: 'note.txt', type: 'text/plain', taille: 3 },
  piece_adresse: { id: '0123456789abcdef', jour: '2026-12-15' },
};
describe('maire : le champ `maire` de piece_debut et piece_adresse (#114, E-7)', () => {
  for (const nom of PIECES_AVEC_MAIRE) {
    describe(nom, () => {
      const schema = commandes[nom]?.schema as { required?: string[] };
      const valide = ajv.compile(schema);
      const args = ARGS_PIECES[nom] as Record<string, unknown>;
      it('sans `maire`, les arguments d’avant restent valides ; `maire` est facultatif', () => {
        assert.ok(valide(args), ajv.errorsText(valide.errors));
        assert.ok(!(schema.required ?? []).includes('maire'));
      });
      it('une identité valide est acceptée', () => {
        for (const maire of ['projet-a/maire-1', 'principal/maire', 'a/b']) assert.ok(valide({ ...args, maire }), maire);
      });
      it('une identité forgée (`..`, hors motif, type faux) est refusée par le schéma, sans recopier la valeur', () => {
        for (const maire of ['', '../maire-2', 'projet-a/maire-1/../maire-2', 'projet-a', 'projet-a/..', 'Projet-A/maire-1', 5, null, ['projet-a/maire-1']]) assert.equal(valide({ ...args, maire }), false, JSON.stringify(maire));
        assert.equal(valide({ ...args, maire: 'temoin-a-ne-pas-recopier/..' }), false);
        assert.ok(!ajv.errorsText(valide.errors).includes('temoin-a-ne-pas-recopier'));
      });
      it('refuse toujours un champ inconnu, avec ou sans `maire` (`additionalProperties: false`), et toute liste de maires', () => {
        assert.equal(valide({ ...args, autre: 1 }), false);
        assert.equal(valide({ ...args, maire: 'projet-a/maire-1', autre: 1 }), false);
        assert.equal(valide({ ...args, maires: ['projet-a/maire-1'] }), false);
        assert.equal(valide({ ...args, dossier: '/partage/x' }), false, 'aucun chemin ne vient de la page');
      });
    });
  }

  it('`piece_morceau`, `piece_fin` et `piece_annuler` refusent `maire` : la pièce est liée à son maire dès `piece_debut`', () => {
    const exemples: Record<string, Record<string, unknown>> = {
      piece_morceau: { id: '0123456789abcdef', rang: 0, donnees: 'QQ==' },
      piece_fin: { id: '0123456789abcdef', sha256: 'a'.repeat(64) },
      piece_annuler: { id: '0123456789abcdef' },
    };
    for (const nom of PIECES) {
      const valide = ajv.compile(commandes[nom]?.schema as object);
      assert.ok(valide(exemples[nom]), `${nom} sans maire`);
      assert.equal(valide({ ...exemples[nom], maire: 'projet-a/maire-1' }), false, `${nom} avec maire`);
    }
  });
});

// ── Le module chargé, trois maires factices (EX-002, EX-014, AC-008) ───────────────────────────────
const TMP = mkdtempSync(join(tmpdir(), 'maire-schemas-'));
const tmux = creerFauxTmux(TMP);
const espion = espionnerMaire(); // espions du prototype de `Maire` pour tout le fichier ; remis en état dans `after`
const ETAT = join(TMP, 'etat');
// Racines et historiques propres aux deux maires de `projetsOrigine` (écrits dans le `before` ci-dessous).
const RACINE_PRINCIPAL = join(TMP, 'maire', 'racine-principal');
const RACINE_PROJET_A = join(TMP, 'maire-1', 'racine-projet-a');
const RAPPEL_PRINCIPAL = 'rappel du maire principal';
const RAPPEL_PROJET_A = 'rappel de projet-a maire-1';
// Config du projet implicite (sans `projets`) : supervision sur un port où rien n'écoute, sockets et dossiers dans le dossier de test.
const CONFIG = { api: 'http://127.0.0.1:9', city: 'essai', tmux: join(TMP, 'historique.sock'), crochets: join(TMP, 'crochets'), transcripts: join(TMP, 'projets') };
const projets3: Projet[] = [
  { id: 'projet-a', nom: 'Projet A', maires: [maireCfg('maire-1'), maireCfg('maire-2')], rigs: [], sources: [], racines: [] },
  { id: 'projet-b', nom: 'Projet B', maires: [maireCfg('maire-3')], rigs: [], sources: [], racines: [] },
];
// Config d'un maire factice : sockets et dossiers dans le dossier de test, supervision sur un port où rien n'écoute.
function maireCfg(id: string, opts: { modele?: string; racine?: string } = {}): Projet['maires'][number] {
  const base = join(TMP, id);
  return {
    id,
    api: 'http://127.0.0.1:9',
    city: 'essai',
    modele: opts.modele ?? 'mayor',
    tmux: join(TMP, `${id}.sock`),
    crochets: join(base, 'crochets'),
    transcripts: join(base, 'projets'),
    historique: join(base, 'historique.jsonl'),
    sessions: join(base, 'sessions'),
    ...(opts.racine ? { racine: opts.racine } : {}),
  };
}

const ancien: Record<string, string | undefined> = {};
before(() => {
  mkdirSync(join(TMP, 'etat'), { recursive: true });
  // Un historique propre à chaque maire de `projetsOrigine` : le rappel ↑ rend un tableau distinct selon le maire visé.
  for (const [id, racine, rappel] of [
    ['maire', RACINE_PRINCIPAL, RAPPEL_PRINCIPAL],
    ['maire-1', RACINE_PROJET_A, RAPPEL_PROJET_A],
  ] as const) {
    mkdirSync(join(TMP, id), { recursive: true });
    writeFileSync(join(TMP, id, 'historique.jsonl'), `${JSON.stringify({ project: racine, display: rappel, timestamp: 1 })}\n`);
  }
  for (const [k, v] of Object.entries(tmux.env())) {
    ancien[k] = process.env[k];
    process.env[k] = v;
  }
});
after(() => {
  espion.restaurer();
  for (const [k, v] of Object.entries(ancien)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(TMP, { recursive: true, force: true });
});

describe('maire chargé avec trois maires (EX-002, D-4, BR-002, BR-003)', () => {
  let b: Banc;
  before(async () => {
    tmux.vider();
    b = creerBanc({ projets: projets3, etat: ETAT, config: CONFIG });
    await maire.demarrer(b.ctx);
    await b.arreter(); // plus de minuterie : le journal de tmux ne bougera plus que par une commande
  });
  after(() => b.arreter());

  it('sans `maire` : 400 « champ maire requis » pour chacune des seize commandes, aucun tmux lancé', async () => {
    espion.vider();
    for (const nom of SEIZE) {
      await assert.rejects(
        avecGeste('refus-400', () => commandes[nom]?.traiter(VALIDES[nom] as never, b.ctx)),
        (e: Error) => e.message === '400 champ maire requis : plusieurs maires configurés',
        nom,
      );
    }
    assert.deepEqual(espion.appelsTmux('refus-400'), [], 'aucun appel à tmux');
    assert.deepEqual(espion.cibles('refus-400'), [], 'aucune instance touchée');
  });

  it('identité inconnue : 404 « maire inconnu » au texte fixe, sans la valeur, aucun tmux lancé', async () => {
    espion.vider();
    const inconnues = ['projet-z/maire-9', 'projet-a/maire-3', 'projet-b/maire-1', 'principal/maire', 'projet-a/temoin-inconnu-7c1'];
    for (const nom of SEIZE) {
      for (const cle of inconnues) {
        await assert.rejects(
          avecGeste('refus-404', () => commandes[nom]?.traiter({ ...VALIDES[nom], maire: cle } as never, b.ctx)),
          (e: Error) => e.message === '404 maire inconnu' && !e.message.includes(cle),
          `${nom} ${cle}`,
        );
      }
    }
    assert.deepEqual(espion.appelsTmux('refus-404'), [], 'aucun appel à tmux');
    assert.deepEqual(espion.cibles('refus-404'), [], 'aucune instance touchée');
  });

  it('une clé qui n’en est pas une (hérité de Object, non-chaîne) tombe dans « inconnu » : jamais un accès à un prototype', async () => {
    for (const cle of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 5, null, {}, ['projet-a/maire-1']]) {
      await assert.rejects(commandes.historique?.traiter({ maire: cle } as never, b.ctx), (e: Error) => /^(404 maire inconnu|400 champ maire requis)/.test(e.message), String(cle));
    }
  });

  it('une identité connue est servie, chacune par son maire (lecture seule : `historique` et `commandes`)', async () => {
    for (const cle of ['projet-a/maire-1', 'projet-a/maire-2', 'projet-b/maire-3']) {
      assert.ok(Array.isArray(await commandes.historique?.traiter({ maire: cle } as never, b.ctx)), cle);
      assert.ok(Array.isArray(await commandes.commandes?.traiter({ maire: cle } as never, b.ctx)), cle);
    }
  });

  it('`image_adresse` : image inconnue du maire visé, 404 ; l’adresse d’un autre maire ne se devine pas', async () => {
    for (const cle of ['projet-a/maire-1', 'projet-b/maire-3']) {
      await assert.rejects(commandes.image_adresse?.traiter({ cle: 'x-0', maire: cle } as never, b.ctx), (e: Error) => e.message === '404 image plus en mémoire', cle);
    }
  });

  it('`document` : une adresse d’image à identité inconnue ou à forme invalide est introuvable', async () => {
    for (const chemin of ['images/projet-z.maire-9.x-0', 'images/projet-a.maire-1.x-0', 'images/x-0', 'images/..%2Fx', 'images/projet-a.maire-1.a/b', 'images/projet-a.maire-1.', 'images/']) {
      assert.equal(await maire.document?.(chemin), null, chemin);
    }
  });
});

// ── L'identité d'origine et un second maire (#104) : sans `maire`, la commande vise l'origine, jamais un autre ────────────────────
// Les deux maires se distinguent : gabarits, racines et historiques propres, sessions et écrans distincts au faux tmux.
const projetsOrigine: Projet[] = [
  { id: 'principal', nom: 'Principal', maires: [maireCfg('maire', { modele: 'gabarit-principal', racine: RACINE_PRINCIPAL })], rigs: [], sources: [], racines: [] },
  { id: 'projet-a', nom: 'Projet A', maires: [maireCfg('maire-1', { modele: 'gabarit-projet-a', racine: RACINE_PROJET_A })], rigs: [], sources: [], racines: [] },
];
// Un gabarit propre à chaque maire (le faux tmux partage sessions et environnement entre sockets : deux gabarits égaux rendraient
// l'exploration ambiguë) et un écran propre à chacun : `geste` et `interrompre` ont un effet sur l'un et sont refusés sur l'autre.
const SESSIONS_ORIGINE = [
  { nom: 'principal.maire', gabarit: 'gabarit-principal', id: 's-0', ecran: E.PREMIER_PLAN },
  { nom: 'projet-a.maire-1', gabarit: 'gabarit-projet-a', id: 's-1', ecran: E.SAISIE_TEXTE },
] as const;
function declarerOrigine(): void {
  for (const s of SESSIONS_ORIGINE) {
    tmux.session(s.nom, { gabarit: s.gabarit, id: s.id });
    tmux.ecran(s.ecran, s.nom);
  }
}
type Issue = { ok: string } | { erreur: string };
const issueDe = async (nom: string, args: Record<string, unknown>, ctx: Contexte): Promise<Issue> => {
  try {
    // l'époque de `precedents` (`"e":"<hex>:<rang>"`) est tirée au sort à chaque instance : on ne compare que le rang
    return { ok: (JSON.stringify(await commandes[nom]?.traiter(args as never, ctx)) ?? 'undefined').replace(/"e":"[0-9a-f]+:/g, '"e":"<époque>:') };
  } catch (e) {
    return { erreur: (e as Error).message };
  }
};
// Appels tmux du geste (#142) : un contexte `AsyncLocalStorage` posé autour de la commande (`avecGeste`, aide `aide-geste-tmux.ts`,
// piège #112 de CLAUDE.md) et un espion de `spawn` attribuent au geste les tmux qu'il lance, lectures comprises (`capture-pane`,
// `show-environment`, `display-message`, `list-sessions` comme `send-keys`, `paste-buffer`, `load-buffer`, `delete-buffer`), sur
// l'argv réellement passé : le `-S` est `argv[1]`. Les captures d'invite, la veille, les tâches et le suivi d'un autre fil, lancés
// hors geste, ne sont jamais comptés ; jamais le journal global du faux tmux. Les effets du geste sont comparés entre « sans » et
// « avec » ; les lectures ne sont pas comparées entre eux (une lecture lancée dans le contexte du geste peut partir avant ou après
// le retour de la commande), toutes sont jugées sur l'invariant « socket de l'origine, jamais `maire-1.sock` ». Dans ce banc, les
// lectures ne sont jugées que pour les commandes qui en font (aujourd'hui `envoyer`, `interrompre`, `geste`) ; pour les douze
// autres, seul le jugement de la cible (`tenir` / `gardeCleRelance`) fait rougir M1.
const EFFETS_TMUX = new Set(['send-keys', 'paste-buffer', 'load-buffer', 'delete-buffer']);
const effets = (appels: AppelTmux[]): { socket: string; commande: string; args: string[] }[] =>
  appels.filter((a) => EFFETS_TMUX.has(a.commande)).map(({ socket, commande, args }) => ({ socket, commande, args }));
let nGeste = 0;
// Un maire neuf à chaque appel : l'état d'une instance (délai du second Échap, file) ne passe pas d'un appel à l'autre.
async function appeler(
  projets: readonly Projet[],
  nom: string,
  args: Record<string, unknown>,
  declarer?: () => void,
): Promise<{ issue: Issue; appels: AppelTmux[]; cibles: Cible[] }> {
  tmux.vider();
  declarer?.();
  const b = creerBanc({ projets, etat: ETAT, config: CONFIG });
  await maire.demarrer(b.ctx);
  await b.arreter();
  espion.vider();
  const geste = `${nom}#${++nGeste}`;
  const issue = await avecGeste(geste, () => issueDe(nom, args, b.ctx));
  return { issue, appels: espion.appelsTmux(geste), cibles: espion.cibles(geste) };
}

describe('maire chargé avec l’identité d’origine et un second maire (#104)', () => {
  it('sans `maire`, chacune des seize commandes se comporte comme `maire: principal/maire` : jamais le 400, jamais le socket de l’autre', async () => {
    const socketOrigine = tmux.socket('maire');
    for (const nom of SEIZE) {
      const sans = await appeler(projetsOrigine, nom, VALIDES[nom] as Record<string, unknown>, declarerOrigine);
      const avec = await appeler(projetsOrigine, nom, { ...VALIDES[nom], maire: 'principal/maire' }, declarerOrigine);
      assert.ok(!('erreur' in sans.issue) || !/champ maire requis/.test(sans.issue.erreur), `${nom} : ${JSON.stringify(sans.issue)}`);
      assert.deepEqual(sans.issue, avec.issue, nom);
      assert.deepEqual(effets(sans.appels), effets(avec.appels), `${nom} : mêmes effets à tmux`);
      // La cible : l'appel d'entrée (`tenir`, ou `gardeCleRelance` pour `relancer`, qui refuse avant `tenir` clé éteinte) vise le maire d'origine.
      const entree = nom === 'relancer' ? 'gardeCleRelance' : 'tenir';
      assert.deepEqual(sans.cibles.map((c) => c.methode), [entree], `${nom} : la commande entre dans une instance`);
      for (const c of [...sans.cibles, ...avec.cibles]) assert.equal(c.socket, socketOrigine, `${nom} : l'instance visée est celle de l'origine`);
      // Tous les appels tmux du geste, lectures comprises, partent du socket de l'origine, jamais de celui de l'autre maire.
      for (const appel of [...sans.appels, ...avec.appels]) {
        assert.equal(appel.socket, socketOrigine, `${nom} : ${appel.commande} part du socket du maire visé`);
        assert.ok(![appel.socket, ...appel.args].some((x) => x.includes('maire-1.sock')), `${nom} : le socket de l’autre maire n’est pas touché`);
      }
      if (nom === 'geste') {
        const tapes = effets(sans.appels);
        assert.ok(tapes.length >= 1, 'geste tape : la comparaison porte sur des effets');
        for (const a of tapes) assert.equal(a.socket, socketOrigine, `${nom} : geste tape sur le socket du maire visé`);
      }
      if (nom === 'historique') {
        const autre = await appeler(projetsOrigine, nom, { maire: 'projet-a/maire-1' }, declarerOrigine);
        assert.notDeepEqual(sans.issue, autre.issue, 'historique distingue les deux maires');
      }
    }
  });

  // Ce que la recette « plusieurs maires (#104) » de securite.test.ts prouve vraiment (#142) : `memeQueExplicite` (même issue normalisée
  // que `maire: principal/maire`) et `seulementChezLOrigine` (les écritures `send-keys`/`load-buffer`/`paste-buffer` partent du socket de
  // l'origine, rien de collé chez maire-1/maire-2, `POST` et `submit` vers Gas City portent `s-0`) ; elle n'attribue aucune lecture par
  // socket, et ne joue ni `geste` ni `relancer`. S-10 de securite-reponse.test.ts n'attribue des `display-message` par socket que pour `repondre`.
  it('sans `maire`, `historique` rend le rappel de l’origine, comme `maire: principal/maire` ; la recette « plusieurs maires (#104) » de securite.test.ts prouve la même issue et que les écritures ne partent que chez l’origine (les lectures n’y sont pas attribuées par socket)', async () => {
    tmux.vider();
    const b = creerBanc({ projets: projetsOrigine, etat: ETAT, config: CONFIG });
    await maire.demarrer(b.ctx);
    await b.arreter();
    const origine = await commandes.historique?.traiter({ maire: 'principal/maire' } as never, b.ctx);
    const autre = await commandes.historique?.traiter({ maire: 'projet-a/maire-1' } as never, b.ctx);
    assert.ok(Array.isArray(origine) && Array.isArray(autre));
    assert.deepEqual(origine, [RAPPEL_PRINCIPAL]);
    assert.deepEqual(autre, [RAPPEL_PROJET_A]);
    assert.deepEqual(await commandes.historique?.traiter({} as never, b.ctx), origine);
  });

  it('`maire` explicite : l’autre maire est visé tel quel ; une identité inconnue : 404 sans la valeur, rien lancé', async () => {
    tmux.vider();
    const b = creerBanc({ projets: projetsOrigine, etat: ETAT, config: CONFIG });
    await maire.demarrer(b.ctx);
    await b.arreter();
    assert.ok(Array.isArray(await commandes.historique?.traiter({ maire: 'projet-a/maire-1' } as never, b.ctx)));
    assert.ok(Array.isArray(await commandes.commandes?.traiter({ maire: 'projet-a/maire-1' } as never, b.ctx)));
    espion.vider();
    for (const nom of SEIZE) {
      await assert.rejects(
        avecGeste('refus-404-explicite', () => commandes[nom]?.traiter({ ...VALIDES[nom], maire: 'projet-z/maire-9' } as never, b.ctx)),
        (e: Error) => e.message === '404 maire inconnu' && !e.message.includes('projet-z'),
        nom,
      );
    }
    assert.deepEqual(espion.appelsTmux('refus-404-explicite'), [], 'aucun appel à tmux');
    assert.deepEqual(espion.cibles('refus-404-explicite'), [], 'aucune instance touchée');
  });

  it('sans `maire`, l’origine est visée même quand elle n’est pas la première du premier projet', async () => {
    tmux.vider();
    const b = creerBanc({ projets: [...projetsOrigine].reverse(), etat: ETAT, config: CONFIG });
    await maire.demarrer(b.ctx);
    await b.arreter();
    assert.deepEqual(await commandes.historique?.traiter({} as never, b.ctx), await commandes.historique?.traiter({ maire: 'principal/maire' } as never, b.ctx));
  });
});

describe('maire chargé avec un seul maire (D-4)', () => {
  it('sans `projets` (projet implicite) : sans `maire`, le maire unique est visé ; `principal/maire` aussi ; tout autre est inconnu', async () => {
    tmux.vider();
    const b = creerBanc({ etat: ETAT, config: CONFIG });
    await maire.demarrer(b.ctx);
    await b.arreter();
    espion.vider();
    await avecGeste('un-seul', async () => {
      assert.ok(Array.isArray(await commandes.historique?.traiter({} as never, b.ctx)));
      assert.ok(Array.isArray(await commandes.historique?.traiter({ maire: 'principal/maire' } as never, b.ctx)));
    });
    await assert.rejects(
      avecGeste('un-seul-refus', () => commandes.historique?.traiter({ maire: 'projet-a/maire-1' } as never, b.ctx)),
      (e: Error) => e.message === '404 maire inconnu',
    );
    assert.deepEqual(espion.appelsTmux('un-seul'), [], 'aucun appel à tmux');
    assert.deepEqual(espion.appelsTmux('un-seul-refus'), [], 'aucun appel à tmux');
    assert.deepEqual(espion.cibles('un-seul-refus'), [], 'aucune instance touchée');
  });

  it('un projet explicite à un seul maire : `maire` facultatif, comme avant', async () => {
    const b = creerBanc({ projets: [{ id: 'projet-a', nom: 'Projet A', maires: [maireCfg('maire-1')], rigs: [], sources: [], racines: [] }], etat: ETAT, config: CONFIG });
    await maire.demarrer(b.ctx);
    await b.arreter();
    assert.ok(Array.isArray(await commandes.historique?.traiter({} as never, b.ctx)));
    assert.ok(Array.isArray(await commandes.historique?.traiter({ maire: 'projet-a/maire-1' } as never, b.ctx)));
  });
});

// ── Aide des appels du geste (#142) : le contexte distingue ce qui est lancé pendant le geste de ce qui l'est hors geste ────────────
describe('aide-geste-tmux : le contexte du geste', () => {
  it('un appel tmux hors geste n’est attribué à aucun geste ; un appel dans le geste l’est, avec le socket effectif', async () => {
    const socket = join(TMP, 'aide.sock');
    const m = new Maire(
      { api: 'http://127.0.0.1:9', city: 'essai', modele: 'mayor', tmux: socket, crochets: join(TMP, 'aide', 'crochets'), transcripts: join(TMP, 'aide', 'projets') },
      { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined },
    );
    espion.vider();
    await m.tmux(['list-sessions']);
    assert.deepEqual(espion.appelsTmux('garde'), [], 'un appel hors geste n’est attribué à aucun geste');
    await avecGeste('garde', () => m.tmux(['list-sessions']));
    assert.deepEqual(espion.appelsTmux('garde').map((a) => [a.commande, a.socket]), [['list-sessions', socket]]);
  });

  it('un appel tmux créé hors geste et parti pendant le geste n’est pas attribué au geste ; celui du geste l’est', async () => {
    const factice = (nom: string): Maire =>
      new Maire(
        { api: 'http://127.0.0.1:9', city: 'essai', modele: 'mayor', tmux: join(TMP, `${nom}.sock`), crochets: join(TMP, nom, 'crochets'), transcripts: join(TMP, nom, 'projets') },
        { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined },
      );
    const m = factice('croise-m');
    const autre = factice('croise-autre');
    espion.vider();
    // La barrière retient un appel créé hors geste (sa continuation hérite du contexte de sa création : pas de geste) ; le geste la
    // libère et attend que l'appel du dehors soit parti avant le sien.
    let liberer!: () => void;
    const barriere = new Promise<void>((ok) => (liberer = ok));
    const dehors = (async () => {
      await barriere;
      await autre.tmux(['list-sessions']);
    })();
    await avecGeste('croise', async () => {
      liberer();
      await dehors;
      await m.tmux(['list-sessions']);
    });
    assert.deepEqual(
      espion.appelsTmux('croise').map((a) => [a.commande, a.socket]),
      [['list-sessions', join(TMP, 'croise-m.sock')]],
      'seul l’appel du geste est attribué à `croise`',
    );
    // Sans cette ligne, un appel du dehors qui ne partirait plus laisserait le contrôle vert et sans dents.
    assert.ok(
      espion.appelsTmux(HORS_GESTE).some((a) => a.commande === 'list-sessions' && a.socket === join(TMP, 'croise-autre.sock')),
      'l’appel du dehors est bien parti, noté hors geste',
    );
  });
});

// ── Chargement (AC-008, EX-014) ────────────────────────────────────────────────────────────────────
const description = (projets: readonly Projet[] | undefined): Description => ({
  nom: 'maire',
  sujets: maire.sujets({}, projets as never),
  sujetsCalcules: true,
  commandes: Object.fromEntries(Object.entries(commandes).map(([n, c]) => [n, { schema: c.schema }])),
  document: true,
});

describe('chargement du module maire (AC-008, EX-014)', () => {
  it('le manifeste déclare `projets: true` (un changement de `projets` recharge le module) et l’ancre de l’indicateur', () => {
    const m = JSON.parse(readFileSync(join(DOSSIER_MAIRE, 'module.json'), 'utf8')) as Record<string, unknown>;
    assert.equal(m.projets, true);
    assert.deepEqual(m.indicateur, { sujet: 'indicateur', ancre: 'maire/taches' });
    assert.deepEqual(Object.keys(m.indicateur as object), ['sujet', 'ancre']);
  });

  it('le contrat accepte le module : avec trois maires, avec un projet implicite, et sans projets', () => {
    for (const projets of [projets3, undefined]) assert.deepEqual(verifierModule(DOSSIER_MAIRE, description(projets)), []);
  });

  it('trois maires : quatre sujets par maire, `indicateur` commun et `maires`, tous conformes à RE_SUJET, sans doublon', () => {
    const sujets = maire.sujets({}, projets3 as never);
    const noms = Object.keys(sujets);
    assert.equal(noms.length, 4 * 3 + 2);
    assert.equal(new Set(noms).size, noms.length);
    const re = new RegExp(RE_SUJET);
    for (const n of noms) assert.ok(re.test(`maire.${n}`), `maire.${n}`);
    for (const id of ['projet-a.maire-1', 'projet-a.maire-2', 'projet-b.maire-3']) {
      for (const base of ['etat', 'fil', 'taches', 'ecran']) assert.ok(noms.includes(`${base}.${id}`), `${base}.${id}`);
    }
    assert.ok(noms.includes('indicateur') && noms.includes('maires'));
    for (const n of noms) assert.equal(sujets[n]?.genre, n.startsWith('fil.') ? 'journal' : 'etat', n);
    assert.ok(!noms.some((n) => ['etat', 'fil', 'taches', 'ecran'].includes(n)), 'aucun sujet nu avec des projets explicites');
  });

  it('sans config (ou projet implicite) : les cinq sujets d’aujourd’hui, dans le même ordre, sans `maires`', () => {
    for (const projets of [undefined, [{ id: 'principal', nom: 'principal', maires: [{ id: 'maire' }], rigs: [], sources: [], racines: [], implicite: true }]]) {
      const sujets = maire.sujets({}, projets as never);
      assert.deepEqual(Object.keys(sujets), ['etat', 'fil', 'taches', 'ecran', 'indicateur']);
      assert.equal(sujets.fil?.genre, 'journal');
    }
  });

  it('la plus longue identité tient dans RE_SUJET pour chacun des sujets', () => {
    const long = [{ id: 'p'.repeat(24), nom: 'P', maires: [{ id: 'm'.repeat(24) }], rigs: [], sources: [], racines: [] }];
    const re = new RegExp(RE_SUJET);
    for (const n of Object.keys(maire.sujets({}, long as never))) assert.ok(re.test(`maire.${n}`), n);
  });

  it('démarrage : `maire.maires` est publié sans chemin, socket ni clé de config ; l’indicateur est additionné sur les trois maires', async () => {
    tmux.vider();
    const b = creerBanc({ projets: projets3, etat: ETAT, config: CONFIG });
    try {
      await maire.demarrer(b.ctx);
      await attendre(() => b.publie.has('maires'), 'maire.maires publié');
      const liste = b.publie.get('maires') as { projets: { id: string; nom: string; maires: Record<string, unknown>[] }[] };
      assert.deepEqual(
        liste.projets.map((p) => [p.id, p.nom, p.maires.map((m) => m.id)]),
        [['projet-a', 'Projet A', ['projet-a/maire-1', 'projet-a/maire-2']], ['projet-b', 'Projet B', ['projet-b/maire-3']]],
      );
      for (const m of liste.projets.flatMap((p) => p.maires)) assert.deepEqual(Object.keys(m).sort(), ['attend', 'id', 'maire', 'taches', 'travaille']);
      const json = JSON.stringify(b.publie.get('maires'));
      for (const interdit of [TMP, '.sock', 'tmux', 'crochets', 'transcripts', 'historique', '127.0.0.1', 'essai', 'mayor']) assert.ok(!json.includes(interdit), `maire.maires ne doit pas contenir ${interdit}`);
      // chaque maire publie sur ses propres sujets, jamais sur les noms nus
      await attendre(() => ['etat', 'taches'].every((base) => ['projet-a.maire-1', 'projet-a.maire-2', 'projet-b.maire-3'].every((id) => b.publie.has(`${base}.${id}`))), 'sujets par maire');
      assert.ok(!b.publie.has('etat') && !b.publie.has('taches'), 'aucun sujet nu');
      await attendre(() => b.publie.has('indicateur'), 'indicateur publié');
      const indicateur = b.publie.get('indicateur') as { compte: number; texte: string };
      assert.equal(indicateur.compte, 0);
      assert.equal(indicateur.texte, '⚙ 0 en fond');
    } finally {
      await b.arreter();
    }
  });

  it('un refus de config nomme le maire et la clé, jamais la valeur, et le module ne se charge pas (D-3)', () => {
    const secret = 'valeur-secrete-a-ne-pas-citer';
    const mauvais: Projet[] = [
      { id: 'projet-a', nom: 'Projet A', maires: [maireCfg('maire-1')], rigs: [], sources: [], racines: [] },
      { id: 'projet-b', nom: 'Projet B', maires: [{ ...maireCfg('maire-3'), acces: ['relatif', secret] }], rigs: [], sources: [], racines: [] },
    ];
    const b = creerBanc({ projets: mauvais, etat: ETAT, config: CONFIG });
    assert.throws(() => maire.demarrer(b.ctx), (e: Error) => /^Error: `acces` du maire projet-b\/maire-3 /.test(`Error: ${e.message}`) && !e.message.includes(secret));
    const b2 = creerBanc({ projets: [{ id: 'projet-a', nom: 'Projet A', maires: [{ ...maireCfg('maire-9'), tmux: 5 }], rigs: [], sources: [], racines: [] }], etat: ETAT, config: CONFIG });
    assert.throws(() => maire.demarrer(b2.ctx), (e: Error) => e.message.startsWith('maire projet-a/maire-9 : `tmux` doit être une chaîne'));
  });
});

// #114, E-7 : une identité qui n'est pas dans la table est refusée AVANT toute lecture ou écriture (le module la juge seul, comme tout `maire`).
describe('maire chargé avec trois maires : `maire` forgé sur piece_debut et piece_adresse (#114, E-7)', () => {
  for (const nom of PIECES_AVEC_MAIRE) {
    for (const maire of ['projet-a/maire-9', '../maire-2', 'projet-a/maire-1/../maire-2']) {
      it(`${nom} avec maire = ${maire} : 404 maire inconnu, aucun tmux`, async () => {
        const { issue, appels } = await appeler(projets3, nom, { ...ARGS_PIECES[nom], maire });
        assert.deepEqual(issue, { erreur: '404 maire inconnu' });
        assert.deepEqual(appels, []);
      });
    }
  }
});
