// Tests du paquet des tâches (gc-cockpit#39) : chaque formule pointe des textes et un contrôle présents dans le paquet,
// chaque étape a sa phase, les scripts passent `bash -n`, et le contrôle des livrables lit celui de chaque étape (avec
// `jq` seulement, comme en service : l'image de la CI n'en a pas).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { TABLE_PHASES } from '../chaines.ts';

const P = join(import.meta.dirname, '..', 'taches');
const CONTROLE = join(P, 'assets', 'scripts', 'checks', 'tache-livrable.sh');
const formules = readdirSync(join(P, 'formulas')).filter((f) => f.endsWith('.formula.toml'));
const etapes = (texte: string) =>
  texte.split('[[steps]]').slice(1).map((b) => ({
    id: /^id = "([^"]+)"/m.exec(b)?.[1] ?? '',
    texte: /^description_file = "([^"]+)"/m.exec(b)?.[1] ?? '',
    controle: /^path = "([^"]+)"/m.exec(b)?.[1] ?? '',
  }));

describe('formules des tâches', () => {
  it('trois gabarits, chacun au nom de son fichier', () => {
    assert.deepEqual(formules.sort(), ['tache-planifiee.formula.toml', 'tache-relue.formula.toml', 'tache.formula.toml']);
    for (const f of formules) assert.match(readFileSync(join(P, 'formulas', f), 'utf8'), new RegExp(`^formula = "${basename(f, '.formula.toml')}"$`, 'm'));
  });
  it('chaque étape pointe un texte et un contrôle du paquet, et a sa phase', () => {
    for (const f of formules) {
      const nom = basename(f, '.formula.toml');
      const es = etapes(readFileSync(join(P, 'formulas', f), 'utf8'));
      assert.ok(es.length > 0, nom);
      for (const e of es) {
        assert.ok(existsSync(join(P, 'formulas', e.texte)), `${nom}.${e.id} : ${e.texte}`);
        assert.equal(e.controle, '.gc/scripts/checks/tache-livrable.sh', `${nom}.${e.id}`);
        assert.ok(TABLE_PHASES[nom]?.[e.id], `${nom}.${e.id} sans phase`);
      }
    }
  });
  it('#40 : faire et corriger demandent avancement.md, que le contrôle des livrables n\'exige pas', () => {
    for (const e of ['faire', 'corriger']) assert.match(readFileSync(join(P, 'assets', 'workflows', 'tache', `${e}.md`), 'utf8'), /\{\{dossier\}\}\/avancement\.md/, e);
    assert.ok(!readFileSync(CONTROLE, 'utf8').includes('avancement'));
  });
  it('les scripts passent bash -n', () => {
    for (const s of [CONTROLE, join(P, 'scripts', 'tache.sh')]) assert.equal(spawnSync('bash', ['-n', s]).status, 0, s);
  });
});

const jq = spawnSync('jq', ['--version']).status === 0;
describe('contrôle des livrables', { skip: !jq && 'jq absent' }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'taches-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const bin = join(tmp, 'bin');
  const dossier = join(tmp, 'tache');
  for (const d of [bin, dossier]) mkdirSync(d, { recursive: true });
  // `bd show <id> --json` factice ; sans STUB_DOSSIER sur l'étape, le dossier ne vit que sur la racine
  writeFileSync(
    join(bin, 'bd'),
    `#!/usr/bin/env bash
if [ "$2" = racine ]; then printf '[{"metadata":{"gc.var.dossier":"%s"}}]\\n' "$DOSSIER"
elif [ -n "\${SUR_RACINE:-}" ]; then printf '[{"metadata":{"gc.root_bead_id":"racine","gc.step_id":"%s"}}]\\n' "$ETAPE"
else printf '[{"metadata":{"gc.var.dossier":"%s","gc.step_id":"%s"}}]\\n' "$DOSSIER" "$ETAPE"; fi
`,
  );
  chmodSync(join(bin, 'bd'), 0o755);
  const controle = (etape: string, fichiers: Record<string, string>, env: Record<string, string> = {}) => {
    for (const f of readdirSync(dossier)) rmSync(join(dossier, f));
    for (const [f, t] of Object.entries(fichiers)) writeFileSync(join(dossier, f), t);
    return spawnSync('bash', [CONTROLE], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, LC_ALL: 'C.UTF-8', GC_BEAD_ID: 'etape', DOSSIER: dossier, ETAPE: etape, ...env },
    }).status;
  };

  it('faire, planifier : le livrable est exigé', () => {
    assert.equal(controle('faire', {}), 1);
    assert.equal(controle('faire', { 'rapport.md': 'fait\n' }), 0);
    assert.equal(controle('tache-planifiee.planifier', {}), 1);
    assert.equal(controle('tache-planifiee.planifier', { 'plan.md': 'plan\n' }), 0);
  });
  it('relire : un verdict en tête, gras, titre et espace insécable tolérés', () => {
    assert.equal(controle('relire', { 'relecture.md': 'Verdict : bon\n' }), 0);
    assert.equal(controle('relire', { 'relecture.md': '# Relecture\n\n**Verdict : à corriger**\n' }), 0);
    assert.equal(controle('relire', { 'relecture.md': 'Verdict : bon.\n' }), 0);
    assert.equal(controle('relire', { 'relecture.md': 'Verdict : peut-être\n' }), 1);
    assert.equal(controle('relire', { 'relecture.md': 'a\nb\nc\nd\ne\nVerdict : bon\n' }), 1);
  });
  it('relire-plan : son propre verdict, pas celui de relire', () => {
    assert.equal(controle('relire-plan', { 'relecture-plan.md': 'Verdict : à revoir\n' }), 0);
    assert.equal(controle('relire-plan', { 'relecture-plan.md': 'Verdict : à corriger\n' }), 1);
  });
  it('corriger : une section Relecture ou Corrections après relecture', () => {
    assert.equal(controle('corriger', { 'rapport.md': 'fait\n' }), 1);
    assert.equal(controle('corriger', { 'rapport.md': 'fait\n\n## Corrections après relecture\n' }), 0);
  });
  it('le dossier lu sur la racine ; une étape inconnue refusée', () => {
    assert.equal(controle('faire', { 'rapport.md': 'fait\n' }, { SUR_RACINE: '1' }), 0);
    assert.equal(controle('publier', { 'rapport.md': 'fait\n' }), 1);
  });
  it('un long fichier ne fait jamais échouer le verdict (SIGPIPE sous pipefail)', () => {
    const long = 'Verdict : bon\n' + 'ligne de relecture\n'.repeat(5000);
    for (let i = 0; i < 10; i++) assert.equal(controle('relire', { 'relecture.md': long }), 0, `essai ${i}`);
  });
});

const python = spawnSync('python3', ['--version']).status === 0;
describe('#42 : tache.sh arrete', { skip: !python && 'python3 absent' }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'taches-arret-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const [bin, dossiers, dossier] = [join(tmp, 'bin'), join(tmp, 'dossiers'), join(tmp, 'dossiers', 'essai')];
  for (const d of [bin, dossier]) mkdirSync(d, { recursive: true });
  writeFileSync(join(dossier, '.racine'), 'rac\n');
  const conf = join(tmp, 'taches.env');
  writeFileSync(conf, `TACHES_RIG=r\nTACHES_DEPOT=${tmp}\nTACHES_DOSSIERS=${dossiers}\nTACHES_TRAVAIL=${tmp}\nTACHES_TICKET=g/p\n`);
  // bd factice : la liste des étapes et l'état de la racine viennent de l'environnement, chaque close s'écrit au journal
  writeFileSync(
    join(bin, 'bd'),
    `#!/usr/bin/env bash
case "$1" in
list) cat "$LISTE" ;;
show) printf '[{"status":"%s"}]\\n' "$RACINE" ;;
close) shift; printf '%s\\n' "$*" >> "$JOURNAL" ;;
esac
`,
  );
  chmodSync(join(bin, 'bd'), 0o755);
  const b = (id: string, status: string, kind = '', t = '1') =>
    ({ id, status, title: id, created_at: t, metadata: { 'gc.root_bead_id': 'rac', ...(kind && { 'gc.kind': kind }) } });
  const arrete = (etapes: object[], racine: string) => {
    const [liste, journal] = [join(tmp, 'liste.json'), join(tmp, 'journal.txt')];
    writeFileSync(liste, JSON.stringify(etapes));
    rmSync(journal, { force: true });
    const r = spawnSync('bash', [join(P, 'scripts', 'tache.sh'), 'arrete', dossier, 'motif'], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, TACHES_ENV: conf, LISTE: liste, RACINE: racine, JOURNAL: journal },
    });
    return { ...r, journal: existsSync(journal) ? readFileSync(journal, 'utf8') : '' };
  };

  it('ferme les étapes suivantes et leurs contrôles, travail avant contrôles, racine en dernier ; le travail en cours finit', () => {
    const r = arrete(
      [
        b('faire-it', 'in_progress'),
        b('faire-ctl', 'open', 'ralph', '1'),
        b('relire-spec', 'closed', 'spec'),
        b('relire-ctl', 'open', 'ralph', '2'),
        b('relire-it', 'open', '', '3'),
        b('fin', 'open', 'workflow-finalize', '3'),
      ],
      'closed',
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.journal, '--force -r motif relire-it faire-ctl relire-ctl fin\n');
    assert.match(r.stderr, /laissé finir : faire-it/);
  });
  it('racine encore ouverte : fermée avec ; tout fermé : rien à faire', () => {
    assert.equal(arrete([b('x', 'blocked')], 'open').journal, '--force -r motif x rac\n');
    const r = arrete([b('x', 'closed')], 'closed');
    assert.equal(r.status, 0);
    assert.equal(r.journal, '');
    assert.match(r.stdout, /rien à fermer/);
  });
});

describe('#94 : variable maire des formules', () => {
  it('les trois gabarits la déclarent, facultative et vide par défaut, et la citent dans « Launch inputs »', () => {
    for (const f of formules) {
      const texte = readFileSync(join(P, 'formulas', f), 'utf8');
      const bloc = (texte.split('[vars.maire]\n')[1] ?? '').split('\n[')[0] ?? '';
      assert.match(bloc, /^description = ".+"$/m, f);
      assert.match(bloc, /^default = ""$/m, f);
      assert.match(bloc, /^required = false$/m, f);
      assert.match(texte, /^- maire: \{\{maire\}\}$/m, f);
      // les variables d'avant restent obligatoires : la nouvelle ne change rien pour elles
      for (const v of ['nom', 'dossier', 'worktree', 'branche', 'base', 'ticket', 'numero'])
        assert.match(texte, new RegExp(`\\[vars\\.${v}\\]\\n[^\\[]*required = true`), `${f} ${v}`);
    }
  });
  it('les deux skills décrivent la variable', () => {
    assert.match(readFileSync(join(P, 'SKILL.md'), 'utf8'), /--var maire="\$GC_AGENT"/);
    assert.match(readFileSync(join(P, '..', 'skill', 'SKILL.md'), 'utf8'), /gc\.var\.maire/);
  });
});

const git = spawnSync('git', ['--version']).status === 0;
describe('#94 : tache.sh lance passe --var maire', { skip: !git && 'git absent' }, () => {
  const tmp = mkdtempSync(join(tmpdir(), 'taches-lance-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const [bin, depot, dossiers, travail] = ['bin', 'depot', 'dossiers', 'travail'].map((d) => join(tmp, d));
  for (const d of [bin, depot, dossiers, travail]) mkdirSync(d, { recursive: true });
  const sh = (...args: string[]) => spawnSync('git', ['-C', depot, '-c', 'user.name=t', '-c', 'user.email=t@exemple.invalid', ...args], { encoding: 'utf8' });
  assert.equal(sh('init', '-q', '-b', 'main').status, 0);
  assert.equal(sh('commit', '-q', '--allow-empty', '-m', 'base').status, 0);
  const conf = join(tmp, 'taches.env');
  writeFileSync(conf, `TACHES_RIG=rig-a\nTACHES_DEPOT=${depot}\nTACHES_DOSSIERS=${dossiers}\nTACHES_TRAVAIL=${travail}\nTACHES_TICKET=groupe/projet-a\n`);
  // gc factice : chaque appel s'écrit au journal, un argument par ligne, appels séparés par « -- »
  writeFileSync(
    join(bin, 'gc'),
    `#!/usr/bin/env bash
{ printf '%s\\n' "$@"; echo --; } >> "$JOURNAL"
case "$1" in
bd) echo bead-1 ;;
sling) echo 'Attached workflow rac-1 (formula "tache") to bead-1' ;;
esac
`,
  );
  chmodSync(join(bin, 'gc'), 0o755);
  let n = 0;
  // lance un gabarit ; agent === undefined : GC_AGENT absent de l'environnement
  const lance = (agent: string | undefined, gabarit = 'tache') => {
    const nom = `essai-${++n}`;
    const dossier = join(dossiers, nom);
    mkdirSync(dossier);
    writeFileSync(join(dossier, 'consigne.md'), 'faire\n');
    const journal = join(tmp, `journal-${n}.txt`);
    const env: Record<string, string | undefined> = { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}`, TACHES_ENV: conf, JOURNAL: journal };
    delete env.GC_AGENT;
    if (agent !== undefined) env.GC_AGENT = agent;
    const r = spawnSync('bash', [join(P, 'scripts', 'tache.sh'), 'lance', gabarit, dossier, `branche-${n}`, 'main', '94'], { encoding: 'utf8', env });
    const appels = existsSync(journal) ? readFileSync(journal, 'utf8').split('--\n').filter(Boolean).map((a) => a.split('\n').filter(Boolean)) : [];
    return { ...r, sling: appels.find((a) => a[0] === 'sling') ?? [], appels };
  };
  const vars = (sling: string[]) => sling.flatMap((a, i) => (sling[i - 1] === '--var' ? [a] : []));

  it('GC_AGENT valide : --var maire=<nom nu>, après les variables d\'avant, pour chaque gabarit', () => {
    for (const g of ['tache', 'tache-relue', 'tache-planifiee']) {
      const r = lance('maire-1', g);
      assert.equal(r.status, 0, r.stderr);
      assert.ok(r.sling.includes(g), g);
      assert.deepEqual(vars(r.sling).map((v) => v.split('=')[0]), ['nom', 'dossier', 'worktree', 'branche', 'base', 'ticket', 'numero', 'maire'], g);
      assert.ok(vars(r.sling).includes('maire=maire-1'), g);
      assert.ok(vars(r.sling).includes('ticket=groupe/projet-a#94'), g);
    }
  });
  it('GC_AGENT absent, vide ou hors motif : aucun --var maire, et le lancement continue', () => {
    for (const agent of [undefined, '', 'a b', 'maire;rm', 'x'.repeat(65), 'maire\n1', 'mairé']) {
      const r = lance(agent);
      assert.equal(r.status, 0, `${JSON.stringify(agent)} : ${r.stderr}`);
      assert.ok(r.sling.length > 0, `${JSON.stringify(agent)} : sling lancé`);
      assert.ok(!vars(r.sling).some((v) => v.startsWith('maire')), JSON.stringify(agent));
      assert.equal(vars(r.sling).length, 7, JSON.stringify(agent));
      assert.match(r.stdout, /^lancé : tache sur bead-1, racine rac-1/, JSON.stringify(agent));
    }
  });
  it('limites du motif : 64 caractères et la ponctuation admise passent', () => {
    for (const agent of ['m'.repeat(64), 'projet-a/maire_1.2']) assert.ok(vars(lance(agent).sling).includes(`maire=${agent}`), agent);
  });
});
