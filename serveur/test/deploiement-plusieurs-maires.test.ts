// L'exemple de déploiement à plusieurs maires (deploiement/config.plusieurs-maires.exemple.json et les manifestes k8s, gc-cockpit#99)
// reste d'accord avec le code qu'il nomme : le cœur l'accepte, le module maire le re-juge sans réseau et sans `kubectl` réel, les
// recettes négatives sont refusées par la liste fermée de textes, et la config, le `Role`, les montages et le Job disent les mêmes noms.
// Noms factices seulement. Un seul processus à la fois : un faux `kubectl`, puis quelques `sh` courts l'un après l'autre.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, before, describe, it } from 'node:test';
import { parseAllDocuments } from 'yaml';
import module from '../../modules/maire/serveur.ts';
import { lireAcces } from '../../modules/maire/maire.ts';
import { ecartsConfig } from '../src/forme-config.ts';
import { ERREURS, normaliserProjets } from '../src/projets.ts';
import { attendre, creerBanc } from './banc-plusieurs-maires.ts';

type Objet = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const RACINE = join(import.meta.dirname, '..', '..');
const lire = (f: string) => readFileSync(join(RACINE, f), 'utf8');
const json = (f: string): Objet => JSON.parse(lire(f));
const EXEMPLE = 'deploiement/config.plusieurs-maires.exemple.json';
const exemple = () => json(EXEMPLE);

// Ce que le cœur lit lui-même ; tout le reste d'une config est la section d'un module.
const CLES_DU_COEUR = ['titre', 'port', 'ecoute', 'relais', 'noms', 'relais_jeton_fichier', 'utilisateurs', 'sources_modules', 'modules', 'onglets', 'accueil', 'projets'];
const MOTIF_JETON = /glpat-|ghp_|github_pat_/;

// La table de D-1 : maire (id du cockpit) → projet, gabarit, pod, claim, dossier personnel, crochets.
const TABLE = [
  { projet: 'projet-a', id: 'maire-1', modele: 'maire-factice-1', pod: 'pod-du-maire', claim: 'maison-maire-1', maison: '/workspace/.home/maire-1', crochets: '/workspace/.cockpit/crochets/maire-1' },
  { projet: 'projet-a', id: 'maire-2', modele: 'maire-factice-2', pod: 'pod-du-maire-2', claim: 'maison-maire-2', maison: '/workspace/.home/maire-2', crochets: '/workspace/.cockpit/crochets/maire-2' },
  { projet: 'projet-b', id: 'maire-3', modele: 'maire-factice-3', pod: 'pod-du-maire-3', claim: 'maison-maire-3', maison: '/workspace/.home/maire-3', crochets: '/workspace/.cockpit/crochets/maire-3' },
];
const PODS = TABLE.map((t) => t.pod);

const maires = (c: Objet): Objet[] => c.projets.flatMap((p: Objet) => p.maires);
const maire = (c: Objet, id: string): Objet => maires(c).find((m) => m.id === id) as Objet;
const unique = (l: readonly unknown[]) => new Set(l).size === l.length;
// Le pod d'un `acces` d'exemple : `kubectl exec -i -n <espace> <pod> -c agent --`.
const podDe = (acces: string[]) => acces[5];

const TMP = mkdtempSync(join(tmpdir(), 'plusieurs-maires-'));
const FERMES: string[] = []; // dossiers passés en 0555 par une recette : rouverts avant le nettoyage, même si elle a échoué
after(() => {
  for (const d of FERMES) chmodSync(d, 0o755);
  rmSync(TMP, { recursive: true, force: true });
});

// ── 1. L'exemple accepté par le cœur (BR-027, AC-006, AC-007) ───────────────────────────────────
describe('l\'exemple à plusieurs maires : accepté par le cœur', () => {
  const conf = exemple();

  it('`ecartsConfig` ne trouve rien à redire', () => {
    assert.deepEqual(ecartsConfig(conf), []);
  });

  it('`normaliserProjets` : deux projets, trois maires, aucune erreur', () => {
    const r = normaliserProjets(conf);
    assert.deepEqual(r.erreurs, []);
    assert.deepEqual(r.projets.map((p) => p.id), ['projet-a', 'projet-b']);
    assert.deepEqual(r.projets.map((p) => p.maires.map((m) => m.id)), [['maire-1', 'maire-2'], ['maire-3']]);
    const tous = r.projets.flatMap((p) => [...p.maires]) as unknown as Objet[];
    assert.equal(new Set(tous.map((m) => m.modele)).size, 3, 'trois gabarits distincts');
    assert.equal(new Set(tous.map((m) => m.api)).size, 1, 'une seule api');
    assert.equal(new Set(tous.map((m) => m.city)).size, 1, 'une seule city');
    assert.deepEqual(r.projets.map((p) => [...p.rigs]), [['rig-a1', 'rig-a2'], ['rig-b']]);
    const sources = r.projets.flatMap((p) => p.sources) as Objet[];
    assert.equal(sources.length, 2);
    assert.ok(unique(sources.map((s) => s.nom)), 'noms de source uniques');
    for (const s of sources) {
      assert.match(s.jeton, /^\/secrets\/[\w./-]+$/, 'jeton : un chemin sous /secrets, pas une valeur');
      assert.doesNotMatch(s.jeton, MOTIF_JETON);
    }
    assert.deepEqual(r.projets.map((p) => [...p.racines]), [['/workspace/docs/projet-a'], ['/workspace/docs/projet-b']]);
  });

  it('pas de clé `maire`, pas de section `tickets` ni `documents` : leurs réglages vivent dans les projets', () => {
    for (const cle of ['maire', 'tickets', 'documents']) assert.ok(!(cle in conf), cle);
    assert.ok(Array.isArray(conf.projets));
  });

  it('chaque section hors cœur est celle d\'un module listé ; `tickets` et `documents` sont listés', () => {
    const modules: string[] = conf.modules;
    assert.ok(unique(modules));
    for (const s of Object.keys(conf).filter((k) => !CLES_DU_COEUR.includes(k))) assert.ok(modules.includes(s), `section ${s} : aucun module de ce nom dans « modules »`);
    for (const m of ['city', 'maire', 'planches', 'tickets', 'documents']) assert.ok(modules.includes(m), m);
  });

  it('trois `transcripts` et trois `crochets` distincts, égaux à la table de D-1 (BR-008)', () => {
    const ms = maires(conf);
    assert.equal(ms.length, 3);
    assert.ok(unique(ms.map((m) => m.transcripts)));
    assert.ok(unique(ms.map((m) => m.crochets)));
    for (const t of TABLE) {
      const m = maire(conf, t.id);
      assert.equal(m.modele, t.modele, t.id);
      assert.equal(m.transcripts, `${t.maison}/.claude/projects`, t.id);
      assert.equal(m.crochets, t.crochets, t.id);
      assert.equal(podDe(m.acces), t.pod, t.id);
    }
  });
});

// ── 2. L'exemple re-jugé par le module maire (BR-027, AC-008) ───────────────────────────────────
// D-4 : aucun vrai `kubectl`, aucun réseau, aucun chemin réel. La valeur d'origine de chaque `acces` est jugée par `lireAcces` ;
// `demarrer` ne tourne que sur une copie rebasée dans le dossier temporaire, dont `acces[0]` est un exécutable factice.
function fauxKubectl(dossier: string): { chemin: string; appels(): string[] } {
  mkdirSync(dossier, { recursive: true });
  const chemin = join(dossier, 'faux-kubectl');
  const journal = join(dossier, 'appels.log');
  writeFileSync(journal, '');
  writeFileSync(chemin, `#!/bin/sh\nprintf '%s\\n' "$*" >> '${journal}'\nexit 1\n`);
  chmodSync(chemin, 0o755);
  return { chemin, appels: () => readFileSync(journal, 'utf8').split('\n').filter(Boolean) };
}

// La copie rebasée de l'exemple : seuls changent l'api (un port où rien n'écoute), `acces[0]` et les chemins, préfixés par `dir`.
function rebaser(conf: Objet, dir: string, faux: string): Objet {
  const c = structuredClone(conf);
  const api = 'http://127.0.0.1:9';
  c.city.api = api;
  for (const m of maires(c)) {
    m.api = api;
    m.acces = [faux, ...m.acces.slice(1)];
    for (const cle of ['tmux', 'crochets', 'transcripts', 'racine']) m[cle] = join(dir, m[cle]);
    m.historique = join(dir, 'historique', `${m.id}.jsonl`);
    m.sessions = join(dir, 'sessions', m.id);
  }
  return c;
}

describe('l\'exemple à plusieurs maires : re-jugé par le module maire', () => {
  it('`lireAcces` accepte la valeur d\'origine de chaque `acces`', () => {
    const conf = exemple();
    for (const t of TABLE) {
      const m = maire(conf, t.id);
      assert.deepEqual(lireAcces(m.acces, `\`acces\` du maire ${t.projet}/${t.id}`), m.acces, t.id);
    }
  });

  it('`demarrer` sur la copie rebasée : trois identités, des sujets par maire, arrêt propre, le faux `kubectl` appelé comme le Role le permet', async () => {
    const dir = join(TMP, 'module');
    const etat = join(dir, 'etat');
    mkdirSync(etat, { recursive: true });
    const faux = fauxKubectl(join(dir, 'faux'));
    const copie = rebaser(exemple(), dir, faux.chemin);
    const { projets, erreurs } = normaliserProjets(copie);
    assert.deepEqual(erreurs, [], 'la copie rebasée garde la structure de l\'exemple');
    const b = creerBanc({ projets, etat });
    const cles = () => [...b.publie.keys()];
    const parMaire = (t: (typeof TABLE)[number]) => cles().some((k) => k.includes(t.projet) && k.includes(t.id));
    try {
      module.demarrer(b.ctx);
      // `maire.maires` part dans `demarrer`, les sujets par maire un tour de boucle plus tard (`Maire.bump`) : on attend l'état lu plus bas, pas un délai.
      // Le faux `kubectl` est appelé par `base()` dans `follow()` : sans cette garde, la boucle sur ses appels (plus bas) pourrait passer à vide.
      await attendre(
        () => b.publie.has('maires') && TABLE.every(parMaire) && faux.appels().length > 0,
        () => `maire.maires, un sujet par maire et un appel du faux kubectl (sujets publiés : ${cles().join(', ')} ; appels : ${faux.appels().length})`,
        5000,
      );
    } finally {
      await b.arreter();
    }
    const liste = b.publie.get('maires') as { projets: { id: string; maires: { id: string; maire: string }[] }[] };
    assert.ok(liste, `maire.maires publié (sujets : ${[...b.publie.keys()].join(', ')})`);
    assert.deepEqual(
      liste.projets.flatMap((p) => p.maires.map((m) => m.id)),
      ['projet-a/maire-1', 'projet-a/maire-2', 'projet-b/maire-3'],
    );
    for (const t of TABLE) {
      assert.ok([...b.publie.keys()].some((k) => k.includes(t.projet) && k.includes(t.id)), `un sujet de ${t.projet}/${t.id}`);
    }
    // Chaque appel du faux commence par l'`exec` du Role : `exec -i -n miroir <un pod de la liste> -c agent --`.
    for (const ligne of faux.appels()) {
      const r = /^exec -i -n miroir (\S+) -c agent -- /.exec(ligne);
      assert.ok(r, `ligne du faux kubectl : ${ligne}`);
      assert.ok(PODS.includes(r[1] as string), `pod hors de la liste du Role : ${r[1]}`);
    }
  });
});

// ── 3. Recettes négatives (BR-028, AC-009) ──────────────────────────────────────────────────────
describe('l\'exemple à plusieurs maires : recettes négatives', () => {
  const erreursDe = (c: Objet) => normaliserProjets(c).erreurs;

  it('un gabarit repris : deux maires suivent la même session', () => {
    const c = exemple();
    maire(c, 'maire-3').modele = maire(c, 'maire-1').modele;
    assert.ok(erreursDe(c).includes(ERREURS.session));
    assert.ok(ecartsConfig(c).includes(ERREURS.session));
  });

  it('une city différente chez un maire : une instance sert une seule city', () => {
    const c = exemple();
    maire(c, 'maire-2').city = 'autre-ville';
    assert.ok(erreursDe(c).includes(ERREURS.villes));
  });

  it('une section `maire` avec `projets` : refusée', () => {
    const c = exemple();
    c.maire = { modele: 'maire-factice-1' };
    assert.ok(erreursDe(c).includes(ERREURS.exclusionMaire));
  });

  it('un rig dans deux projets : refusé', () => {
    const c = exemple();
    c.projets[1].rigs.push('rig-a1');
    assert.ok(erreursDe(c).includes(ERREURS.rigDouble));
  });

  it('les messages du cœur viennent de la liste fermée et ne recopient aucune valeur', () => {
    const c = exemple();
    maire(c, 'maire-3').modele = maire(c, 'maire-1').modele;
    maire(c, 'maire-2').city = 'temoin-ville-a-ne-pas-recopier';
    c.projets[1].rigs.push('rig-a1');
    const textes = Object.values(ERREURS) as string[];
    const erreurs = erreursDe(c);
    assert.ok(erreurs.length >= 2);
    for (const e of erreurs) {
      assert.ok(textes.includes(e), e);
      assert.ok(!e.includes('temoin-ville-a-ne-pas-recopier') && !e.includes('rig-a1') && !e.includes('maire-factice'));
    }
  });

  // `acces` refusé : le module le juge, au chargement, avant tout processus ; le message nomme le maire, jamais la valeur.
  const MAUVAIS = [
    { quoi: 'un shell en tête', acces: ['/bin/sh', '-c', 'temoin-argument-a-ne-pas-recopier'], temoin: '/bin/sh' },
    { quoi: 'une commande relative', acces: ['kubectl-temoin-relatif', 'exec', '-i', '-n', 'miroir', 'pod-du-maire-2', '-c', 'agent', '--'], temoin: 'kubectl-temoin-relatif' },
  ];
  for (const { quoi, acces, temoin } of MAUVAIS) {
    it(`\`acces\` de maire-2 : ${quoi} refusé par \`lireAcces\` puis par \`demarrer\`, sans appel au faux`, () => {
      const prefixe = '`acces` du maire projet-a/maire-2';
      assert.throws(
        () => lireAcces(acces, prefixe),
        (e: Error) => e.message.startsWith(`${prefixe} `) && !e.message.includes(temoin) && !e.message.includes('temoin-argument'),
      );

      const dir = join(TMP, `refus-${MAUVAIS.findIndex((m) => m.quoi === quoi)}`);
      const etat = join(dir, 'etat');
      mkdirSync(etat, { recursive: true });
      const faux = fauxKubectl(join(dir, 'faux'));
      const copie = rebaser(exemple(), dir, faux.chemin);
      maire(copie, 'maire-2').acces = acces; // la mauvaise valeur, telle quelle
      const { projets, erreurs } = normaliserProjets(copie);
      assert.deepEqual(erreurs, [], 'le cœur ne juge pas `acces` : c\'est le module qui refuse');
      const b = creerBanc({ projets, etat });
      assert.throws(
        () => module.demarrer(b.ctx),
        (e: Error) => e.message.startsWith(`${prefixe} `) && !e.message.includes(temoin) && !e.message.includes('temoin-argument'),
      );
      assert.deepEqual(faux.appels(), [], 'refus synchrone : aucun appel au faux');
    });
  }
});

// ── 4. Cohérence entre fichiers (BR-029, AC-001, AC-003, AC-005, AC-011) ────────────────────────
const docs = (texte: string): Objet[] => parseAllDocuments(texte).map((d) => {
  assert.deepEqual(d.errors, [], 'YAML valide');
  return d.toJS() as Objet;
});

describe('cohérence : config, Role, montages et Job disent les mêmes noms', () => {
  const conf = exemple();

  it('10-acces.yaml tel quel : trois documents, un Role à deux règles, un seul pod nommé', () => {
    const d = docs(lire('deploiement/k8s/10-acces.yaml'));
    assert.deepEqual(d.map((x) => x.kind), ['ServiceAccount', 'Role', 'RoleBinding']);
    const regles = d[1]?.rules as Objet[];
    assert.equal(regles.length, 2);
    for (const r of regles) assert.deepEqual(r.resourceNames, ['pod-du-maire']);
  });

  it('10-acces.yaml décommenté : les deux règles nomment les mêmes trois pods, ressources et verbes exacts, ceux des `acces` de l\'exemple', () => {
    const texte = lire('deploiement/k8s/10-acces.yaml').replace(/^(\s*)# (- pod-du-maire-\d+)$/gm, '$1$2');
    const role = docs(texte).find((x) => x.kind === 'Role') as Objet;
    const regles = role.rules as Objet[];
    assert.equal(regles.length, 2);
    assert.deepEqual(regles.map((r) => [r.resources, [...r.verbs].sort()]), [[['pods'], ['get']], [['pods/exec'], ['create', 'get']]]);
    for (const r of regles) {
      assert.deepEqual(r.apiGroups, ['']);
      assert.deepEqual(r.resourceNames, ['pod-du-maire', 'pod-du-maire-2', 'pod-du-maire-3']);
    }
    assert.deepEqual(new Set(maires(conf).map((m) => podDe(m.acces))), new Set(regles[0]?.resourceNames));
  });

  it('40-cockpit.yaml décommenté : trois montages en lecture seule, rattachés à des volumes déclarés, aux chemins de l\'exemple', () => {
    const texte = lire('deploiement/k8s/40-cockpit.yaml').replace(/^(\s*)# (- \{name: maison-maire-\d+,.*)$/gm, '$1$2');
    const dep = docs(texte).find((x) => x.kind === 'Deployment') as Objet;
    const spec = dep.spec.template.spec as Objet;
    const cockpit = (spec.containers as Objet[]).find((c) => c.name === 'cockpit') as Objet;
    const volumes = spec.volumes as Objet[];
    const declares = new Set(volumes.map((v) => v.name));
    for (const m of cockpit.volumeMounts as Objet[]) assert.ok(declares.has(m.name), `montage ${m.name} : volume non déclaré`);

    const maisons = (cockpit.volumeMounts as Objet[]).filter((m) => /^maison-maire-\d+$/.test(m.name));
    assert.deepEqual(maisons.map((m) => m.name), TABLE.map((t) => t.claim));
    for (const m of maisons) {
      assert.equal(m.readOnly, true, m.name);
      assert.equal(m.subPath, '.claude/projects', m.name);
      assert.match(m.mountPath, /\/\.claude\/projects$/, m.name);
      assert.match(m.mountPath, /^\/workspace\//, `${m.name} : sous /workspace, donc rattaché au point de montage créé par le Job`);
    }
    assert.ok(unique(maisons.map((m) => m.mountPath)), 'chemins de montage deux à deux distincts');
    for (const t of TABLE) {
      const v = volumes.find((x) => x.name === t.claim) as Objet;
      assert.deepEqual(v.persistentVolumeClaim, { claimName: t.claim, readOnly: true }, t.claim);
      const m = maisons.find((x) => x.name === t.claim) as Objet;
      assert.equal(m.mountPath, maire(conf, t.id).transcripts, `${t.id} : transcripts = chemin de montage`);
    }
    assert.deepEqual(new Set(maisons.map((m) => m.mountPath)), new Set(maires(conf).map((m) => m.transcripts)));
    // Les crochets de chaque maire se lisent par le montage de /workspace : aucun montage de plus.
    for (const t of TABLE) assert.ok(maire(conf, t.id).crochets.startsWith('/workspace/.cockpit/crochets/'), t.id);
  });

  it('40-cockpit.yaml : le bloc `home-maire` reste commenté, aucun montage `ville` de plus en écriture', () => {
    const texte = lire('deploiement/k8s/40-cockpit.yaml');
    assert.match(texte, /^\s*# - \{name: home-maire, mountPath:/m);
    assert.match(texte, /^\s*# - \{name: home-maire, persistentVolumeClaim:/m);
    const dep = docs(texte).find((x) => x.kind === 'Deployment') as Objet;
    const cockpit = (dep.spec.template.spec.containers as Objet[]).find((c) => c.name === 'cockpit') as Objet;
    assert.ok(!(cockpit.volumeMounts as Objet[]).some((m) => m.name === 'home-maire' || /^maison-/.test(m.name)), 'rien n\'est monté tel quel');
    assert.equal((cockpit.volumeMounts as Objet[]).filter((m) => m.name === 'ville' && m.readOnly !== true).length, 2);
  });

  describe('60-installation.yaml : MAIRES', () => {
    const texte = lire('deploiement/k8s/60-installation.yaml');
    const job = docs(texte).find((x) => x.kind === 'Job') as Objet;
    const conteneur = (job.spec.template.spec.containers as Objet[])[0] as Objet;
    const script: string = (conteneur.args as string[]).find((a) => a.includes('MAIRES : début')) as string;
    const bloc = (): string => {
      const lignes = script.split('\n');
      const debut = lignes.findIndex((l) => /# MAIRES : début/.test(l));
      const fin = lignes.findIndex((l) => /# MAIRES : fin/.test(l));
      assert.ok(debut >= 0 && fin > debut, 'repères « MAIRES : début » et « MAIRES : fin »');
      return lignes.slice(debut, fin + 1).join('\n');
    };
    const sh = (args: string[], opts: { input?: string; env?: Record<string, string> } = {}) =>
      spawnSync('sh', args, { encoding: 'utf8', timeout: 10_000, input: opts.input, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...opts.env } });
    // L'essai du bloc : `/volume/` devient un dossier temporaire, `sh -eu` comme le Job, une seule exécution à la fois.
    const essayer = (maires: string, volume: string) => sh(['-eu', '-c', bloc().replaceAll('/volume/', `${volume}/`)], { env: { VILLE: 'ville-miroir', MAIRES: maires } });
    const dossiers = (volume: string, m: string) => join(volume, 'cities', 'ville-miroir', '.home', m, '.claude', 'projects');
    let n = 0;
    const neuf = () => {
      const v = join(TMP, `job-${++n}`);
      mkdirSync(v, { recursive: true });
      return v;
    };

    it('la validation et la variable (défaut vide) sont dans le Job', () => {
      assert.ok(script.includes('MAIRES : nom simple attendu'));
      assert.deepEqual((conteneur.env as Objet[]).find((e) => e.name === 'MAIRES'), { name: 'MAIRES', value: '' });
    });

    it('le corps du script passe `sh -n`', () => {
      const r = sh(['-n'], { input: script });
      assert.equal(r.status, 0, r.stderr);
    });

    it('trois maires : les trois points de montage sont créés', () => {
      const v = neuf();
      const r = essayer('maire-1 maire-2 maire-3', v);
      assert.equal(r.status, 0, r.stderr);
      for (const t of TABLE) assert.ok(existsSync(dossiers(v, t.id)), t.id);
    });

    it('MAIRES vide : rien n\'est créé', () => {
      const v = neuf();
      const r = essayer('', v);
      assert.equal(r.status, 0, r.stderr);
      assert.ok(!existsSync(join(v, 'cities')));
    });

    for (const mauvais of ['../x', '.cache']) {
      it(`un nom refusé (${mauvais}) : code 2, message fermé, aucun dossier créé, même pour les noms valides qui précèdent`, () => {
        const v = neuf();
        const r = essayer(`maire-1 ${mauvais}`, v);
        assert.equal(r.status, 2, r.stderr);
        assert.match(r.stderr, /MAIRES : nom simple attendu/);
        assert.ok(!existsSync(join(v, 'cities')), 'la validation précède toute création');
      });
    }

    it('un point de montage qui ne se crée pas : une ligne nomme le maire, le Job continue, les autres sont créés', { skip: process.getuid?.() === 0 ? 'root : le mode 0555 n\'empêche rien (la CI tourne en root)' : false }, () => {
      const v = neuf();
      const maison = join(v, 'cities', 'ville-miroir', '.home', 'maire-2');
      mkdirSync(maison, { recursive: true });
      chmodSync(maison, 0o555);
      FERMES.push(maison);
      const r = essayer('maire-1 maire-2 maire-3', v);
      assert.equal(r.status, 0, r.stderr);
      const lignes = r.stderr.split('\n').filter(Boolean);
      assert.equal(lignes.length, 1, r.stderr);
      assert.match(lignes[0] as string, /point de montage non créé pour maire-2/);
      assert.ok(!lignes[0]?.includes(v), 'jamais un chemin réel');
      assert.ok(existsSync(dossiers(v, 'maire-1')) && existsSync(dossiers(v, 'maire-3')));
      assert.ok(!existsSync(dossiers(v, 'maire-2')));
    });
  });
});

// ── 5. Garde-fous (BR-015, BR-016) ──────────────────────────────────────────────────────────────
describe('garde-fous de l\'exemple à plusieurs maires', () => {
  before(() => assert.ok(existsSync(join(RACINE, EXEMPLE))));

  it('l\'exemple à un maire reste celui d\'avant : section `maire`, pas de `projets`', () => {
    const un = json('deploiement/config.exemple.json');
    assert.ok(un.maire && typeof un.maire === 'object');
    assert.ok(!('projets' in un));
    assert.deepEqual(ecartsConfig(un), []);
  });

  it('aucun motif de jeton dans le nouvel exemple', () => {
    assert.doesNotMatch(lire(EXEMPLE), MOTIF_JETON);
  });
});
