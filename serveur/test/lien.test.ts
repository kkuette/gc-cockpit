// `principal.ts --lien` : l'adresse imprimée suit `ecoute` et ne porte plus de jeton (#88) ; une config d'écoute invalide sort en 1
// sans rien sur stdout. Le processus enfant ne démarre rien (--lien) ; XDG vers un dossier temporaire, sans NODE_TEST_CONTEXT.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';

const racine = mkdtempSync(join(tmpdir(), 'gc-lien-'));
after(() => rmSync(racine, { recursive: true, force: true }));
const PRINCIPAL = join(import.meta.dirname, '..', 'src', 'principal.ts');
const ANCIEN = 'ancien-jeton-de-recette-lien';
// Derrière un relais, `ecoute`, `relais`, `noms`, `relais_jeton_fichier` et `utilisateurs` vont ensemble ; --lien ne lit pas le fichier.
const RELAIS = { relais_jeton_fichier: '/etc/gc-cockpit/relais.jeton', utilisateurs: ['alice'] };

function lien(nom: string, config: object, options: string[] = [], ancienJeton = false) {
  const conf = join(racine, nom, 'config');
  const dossier = join(conf, 'gc-cockpit', 'essai-lien');
  mkdirSync(dossier, { recursive: true });
  writeFileSync(join(dossier, 'config.json'), JSON.stringify({ port: 8791, ...config }));
  if (ancienJeton) writeFileSync(join(dossier, 'jeton'), ANCIEN + '\n');
  const env: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: join(racine, nom, 'home'), LANG: 'C.UTF-8' };
  for (const [v, d] of [['XDG_CONFIG_HOME', conf], ['XDG_DATA_HOME', 'data'], ['XDG_STATE_HOME', 'etat'], ['XDG_CACHE_HOME', 'cache']]) env[v] = v === 'XDG_CONFIG_HOME' ? d : join(racine, nom, d);
  const r = spawnSync(process.execPath, [PRINCIPAL, '--instance', 'essai-lien', '--lien', ...options], { env, encoding: 'utf8', timeout: 30_000 });
  return Object.assign(r, { dossier });
}

describe('principal.ts --lien', () => {
  it('EX-010 sans ecoute : localhost, sans fragment', () => {
    const r = lien('defaut', {});
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'http://localhost:8791/\n');
  });

  it('EX-010 ecoute IPv4 derrière un relais : son adresse', () => {
    const r = lien('v4', { ecoute: '192.0.2.10', relais: ['192.0.2.20'], noms: ['cockpit.example.internal'], ...RELAIS });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'https://cockpit.example.internal/\n'); // avec des noms, le lien est celui du relais
    const bouclage = lien('v4-boucle', { ecoute: '127.0.0.2' });
    assert.equal(bouclage.stdout, 'http://127.0.0.2:8791/\n');
  });

  it('EX-010 ecoute IPv6 : adresse canonique entre crochets', () => {
    const r = lien('v6', { ecoute: '::1' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'http://[::1]:8791/\n');
  });

  it('EX-018 noms : https://<premier nom>/, sans port, sans adresse ni fragment', () => {
    const r = lien('nomme', {
      ecoute: '192.0.2.30',
      relais: ['192.0.2.40'],
      noms: ['cockpit.example.internal', 'autre.example.internal'],
      ...RELAIS,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'https://cockpit.example.internal/\n');
  });

  it('#88 aucun lien ne porte de fragment ; un fichier `jeton` d\'avant n\'est ni lu, ni imprimé, ni supprimé, ni créé quand il manque', () => {
    for (const [nom, config] of [['f-boucle', {}], ['f-relais', { ecoute: '192.0.2.30', relais: ['192.0.2.40'], noms: ['cockpit.example.internal'], ...RELAIS }]] as const) {
      const sans = lien(`${nom}-sans`, config);
      assert.equal(sans.status, 0, sans.stderr);
      assert.ok(!sans.stdout.includes('#') && !sans.stdout.includes('jeton'), sans.stdout);
      assert.ok(!existsSync(join(sans.dossier, 'jeton')), 'le cockpit ne crée plus de fichier de jeton');
      const avec = lien(`${nom}-avec`, config, [], true);
      assert.equal(avec.status, 0, avec.stderr);
      assert.equal(avec.stdout, sans.stdout);
      assert.ok(!avec.stdout.includes(ANCIEN) && !avec.stderr.includes(ANCIEN));
      assert.equal(readFileSync(join(avec.dossier, 'jeton'), 'utf8'), ANCIEN + '\n', 'jamais supprimé ni modifié');
    }
  });

  it('#88 `clients` : sortie 1, stdout vide, le message renvoie au relais', () => {
    const r = lien('clients', { ecoute: '192.0.2.10', clients: ['192.0.2.20'] });
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /`clients` n'existe plus.*relais inverse de confiance/);
  });

  it('#88 ecoute hors bouclage sans relais : sortie 1, stdout vide', () => {
    const r = lien('hors-boucle', { ecoute: '192.0.2.10' });
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /pas une adresse de bouclage/);
  });

  it('#88 derrière un relais, sans utilisateurs ou sans jeton du relais : sortie 1, stdout vide, le message dit quoi poser', () => {
    const entree = { ecoute: '192.0.2.30', relais: ['192.0.2.40'], noms: ['cockpit.example.internal'] };
    const a = lien('sans-utilisateurs', { ...entree, relais_jeton_fichier: RELAIS.relais_jeton_fichier });
    assert.equal(a.status, 1);
    assert.equal(a.stdout, '');
    assert.match(a.stderr, /`relais` sans `utilisateurs` : poser `utilisateurs`/);
    const b = lien('sans-jeton-relais', { ...entree, utilisateurs: ['alice'] });
    assert.equal(b.status, 1);
    assert.equal(b.stdout, '');
    assert.match(b.stderr, /`relais` sans `relais_jeton_fichier` : poser/);
  });

  it('EX-018 noms avec joker : sortie 1, stdout vide, stderr nomme noms[0]', () => {
    const r = lien('joker', { ecoute: '192.0.2.30', relais: ['192.0.2.40'], noms: ['*.example.internal'], ...RELAIS });
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /noms\[0\]/);
  });

  it('EX-018 noms sans relais : sortie 1, stdout vide', () => {
    const r = lien('sans-relais', { ecoute: '192.0.2.30', noms: ['cockpit.example.internal'] });
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /noms.*relais/);
  });

  it('EX-009 ecoute 0.0.0.0 : sortie 1, stdout vide', () => {
    const r = lien('toutes', { ecoute: '0.0.0.0', ...{ relais: ['192.0.2.40'], noms: ['cockpit.example.internal'], ...RELAIS } });
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /toutes les interfaces/);
  });

  it('--ecoute (gc-cockpit#76) : l’adresse du lancement l’emporte sur la clé ; avec noms, le lien reste https://<nom>/', () => {
    const r = lien('lancement', {}, ['--ecoute', '127.0.0.3']);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'http://127.0.0.3:8791/\n');
    const k = lien('lancement-cle', { ecoute: '127.0.0.11' }, ['--ecoute', '127.0.0.3']);
    assert.equal(k.stdout, 'http://127.0.0.3:8791/\n');
    const n = lien('lancement-noms', { relais: ['127.0.0.1'], noms: ['cockpit.example.internal'], ...RELAIS }, ['--ecoute', '127.0.0.1']);
    assert.equal(n.status, 0, n.stderr);
    assert.equal(n.stdout, 'https://cockpit.example.internal/\n');
  });

  it('--ecoute 0.0.0.0 ou vide : sortie 1, stdout vide', () => {
    for (const v of ['0.0.0.0', '']) {
      const r = lien(`lancement-refus-${v || 'vide'}`, {}, ['--ecoute', v]);
      assert.equal(r.status, 1, v);
      assert.equal(r.stdout, '');
      assert.match(r.stderr, /^config\.json : `ecoute`/);
    }
  });
});
