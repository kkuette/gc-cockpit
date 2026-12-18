// Évolution à chaud : installer, réinstaller, casser, désinstaller un module, changer la
// config ; le cœur suit sans redémarrer et une version cassée ne remplace pas celle qui tourne.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { PALETTES, type ConfigVue } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';
import { desinstallerModule, echanger } from '../../outils/installation.ts';
import { client, lancer, RACINE } from './aide.ts';

describe('évolution à chaud', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-chaud-'));
  const installes = join(tmp, 'modules');
  const fichierConfig = join(tmp, 'config.json');
  const source = join(tmp, 'source', 'demo');
  let c: Cockpit;
  let port: number;

  before(async () => {
    cpSync(join(RACINE, 'modules', 'demo'), source, { recursive: true });
    echanger(source, join(installes, 'demo'));
    writeFileSync(fichierConfig, '{}');
    ({ c, port } = await lancer({ config: {}, chemins: [installes], fichierConfig, veille: true }));
  });
  after(async () => {
    await c.arreter();
    rmSync(tmp, { recursive: true, force: true });
  });

  const vue = (m: { t: string; valeur?: unknown }) => m.valeur as ConfigVue;

  it('sans liste dans la config, tout module installé est chargé', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    const m = await k.attendre((x) => x.t === 'etat');
    assert.ok(vue(m).onglets.some((o) => o.id === 'demo-tableau'));
    k.ws.close();
  });

  it('réinstallation : nouvelle version chargée, journaux remis à zéro sous une nouvelle époque', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'demo.journal' });
    const p1 = await k.attendre((m) => m.t === 'page');
    const f = join(source, 'serveur.ts');
    writeFileSync(f, readFileSync(f, 'utf8').replace("journal: { genre: 'journal', garde: 200 },", "journal: { genre: 'journal', garde: 200 },\n    neuf: { genre: 'etat' },"));
    echanger(source, join(installes, 'demo'));
    const p2 = await k.attendre((m) => m.t === 'page' && m !== p1, 5000);
    assert.ok(p1.t === 'page' && p2.t === 'page' && p1.epoque !== p2.epoque);
    assert.ok(c.bus.existe('demo.neuf'));
    k.ws.close();
  });

  it('une version cassée est refusée et l’ancienne continue de servir', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    await k.attendre((m) => m.t === 'etat');
    writeFileSync(join(source, 'serveur.ts'), 'export default { nom: "demo", sujets: { "MAL": { genre: "etat" } } };\n');
    echanger(source, join(installes, 'demo'));
    const m = await k.attendre((x) => x.t === 'etat' && vue(x).erreurs.some((e) => e.startsWith('demo :')), 5000);
    assert.match(vue(m).erreurs.join('\n'), /nom de sujet invalide : MAL/);
    k.envoyer({ t: 'commande', id: 'i', nom: 'demo.incrementer', args: { pas: 2 } });
    const r = await k.attendre((x) => x.t === 'reponse');
    assert.ok(r.t === 'reponse' && r.ok, JSON.stringify(r));
    k.ws.close();
  });

  it('désinstallation : sujets fermés, onglets retirés', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'demo.compteur' });
    await k.attendre((m) => m.t === 'etat');
    desinstallerModule('demo', installes);
    await k.attendre((m) => m.t === 'fin' && m.sujet === 'demo.compteur', 5000);
    assert.equal(c.registre.modules.has('demo'), false);
    k.ws.close();
  });

  it('config : la liste des modules se change à chaud', async () => {
    cpSync(join(RACINE, 'modules', 'demo'), source, { recursive: true });
    echanger(source, join(installes, 'demo'));
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    await k.attendre((m) => m.t === 'etat' && vue(m).onglets.length > 0, 5000);
    writeFileSync(fichierConfig, JSON.stringify({ modules: [], titre: 'essai' }));
    const m = await k.attendre((x) => x.t === 'etat' && vue(x).titre === 'essai', 5000);
    assert.deepEqual(vue(m).onglets, []);
    assert.equal(c.registre.modules.size, 0);
    k.ws.close();
  });

  // Remplacement atomique, comme sed -i ou un éditeur : fichier temporaire renommé sur la config.
  const remplacer = (contenu: string) => {
    writeFileSync(`${fichierConfig}.tmp`, contenu);
    renameSync(`${fichierConfig}.tmp`, fichierConfig);
  };

  it('config : deux remplacements atomiques successifs sont appliqués', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    remplacer(JSON.stringify({ modules: [], titre: 'premier' }));
    await k.attendre((x) => x.t === 'etat' && vue(x).titre === 'premier', 5000);
    remplacer(JSON.stringify({ modules: [], titre: 'second' }));
    await k.attendre((x) => x.t === 'etat' && vue(x).titre === 'second', 5000);
    k.ws.close();
  });

  it('config illisible : l’ancienne reste, et un remplacement suivant est encore vu', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    remplacer('{ pas du json');
    const m = await k.attendre((x) => x.t === 'etat' && vue(x).erreurs.some((e) => e.startsWith('config illisible')), 5000);
    assert.equal(vue(m).titre, 'second');
    remplacer(JSON.stringify({ modules: [], titre: 'troisième' }));
    const n = await k.attendre((x) => x.t === 'etat' && vue(x).titre === 'troisième', 5000);
    assert.ok(!vue(n).erreurs.some((e) => e.startsWith('config illisible')));
    k.ws.close();
  });

  // #57 : la palette (thème de couleur) par défaut de l'instance, clé `palette` de la config.
  // `attendre` relit tout l'historique du client : après une écriture, on n'attend qu'un état reçu depuis (sinon un état d'avant, déjà vrai, répond à tort).
  const suivant = (k: Awaited<ReturnType<typeof client>>, p: (m: { t: string; valeur?: unknown }) => boolean) => {
    const n = k.recus.length;
    return k.attendre((m) => k.recus.indexOf(m) >= n && p(m), 5000);
  };
  it('config : la palette se change à chaud, une valeur inconnue est refusée avec un message, retirer la clé rend actuel', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    const avant = await k.attendre((x) => x.t === 'etat' && vue(x).titre === 'troisième', 5000);
    assert.equal(vue(avant).palette, 'actuel');
    assert.ok(!vue(avant).erreurs.some((e) => e.includes('palette')));
    remplacer(JSON.stringify({ modules: [], palette: 'nord' }));
    await suivant(k, (x) => x.t === 'etat' && vue(x).palette === 'nord');
    remplacer(JSON.stringify({ modules: [], palette: 'rose' }));
    const m = await suivant(k, (x) => x.t === 'etat' && vue(x).erreurs.some((e) => e.includes('palette')));
    assert.equal(vue(m).palette, 'nord');
    const e = vue(m).erreurs.find((x) => x.includes('palette')) as string;
    assert.ok(e.includes('« rose »'), e);
    for (const p of PALETTES) assert.ok(e.includes(p), `${p} absent de : ${e}`);
    remplacer(JSON.stringify({ modules: [], palette: 'tokyo-night' }));
    const n = await suivant(k, (x) => x.t === 'etat' && vue(x).palette === 'tokyo-night');
    assert.ok(!vue(n).erreurs.some((x) => x.includes('palette')));
    remplacer(JSON.stringify({ modules: [], palette: 'rose' }));
    await suivant(k, (x) => x.t === 'etat' && vue(x).erreurs.some((y) => y.includes('palette')));
    remplacer(JSON.stringify({ modules: [] }));
    const o = await suivant(k, (x) => x.t === 'etat' && vue(x).palette === 'actuel');
    assert.ok(!vue(o).erreurs.some((x) => x.includes('palette')));
    k.ws.close();
  });

  it('config : une valeur qui n\'est pas une chaîne est refusée comme une valeur inconnue', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    remplacer(JSON.stringify({ modules: [], palette: 7 }));
    const m = await suivant(k, (x) => x.t === 'etat' && vue(x).erreurs.some((e) => e.includes('palette')));
    assert.equal(vue(m).palette, 'actuel');
    remplacer(JSON.stringify({ modules: [] }));
    await suivant(k, (x) => x.t === 'etat' && !vue(x).erreurs.some((e) => e.includes('palette')));
    k.ws.close();
  });

  it('config : une palette inconnue dès le démarrage donne actuel et le message', async () => {
    const { c: autre, port: p } = await lancer({ config: { modules: [], palette: 'rose' } });
    try {
      const k = await client(p);
      k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
      const m = await k.attendre((x) => x.t === 'etat', 5000);
      assert.equal(vue(m).palette, 'actuel');
      assert.ok(vue(m).erreurs.some((e) => e.includes('« rose »')));
      k.ws.close();
    } finally {
      await autre.arreter();
    }
  });
});

// `projets` (#96) : changer la clé dans config.json recharge les seuls modules dont le manifeste déclare `projets: true` ;
// les autres gardent leur processus (leur état en mémoire) ; une config de projets invalide ne recharge personne.
describe('évolution à chaud : projets', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-chaud-projets-'));
  const fichierConfig = join(tmp, 'config.json');
  const lecteur = join(tmp, 'lecteur.txt');
  const sourd = join(tmp, 'sourd.txt');
  let c: Cockpit;
  const projet = (id: string, n: number) => ({ id, maires: [{ id: 'maire-1', modele: `mayor-${n}`, city: 'ville-x' }] });
  const config = (projets?: unknown) => JSON.stringify({ modules: ['lecteur', 'sourd'], lecteur: { journal: lecteur }, sourd: { journal: sourd }, ...(projets === undefined ? {} : { projets }) });
  const compte = (f: string): number => { try { return readFileSync(f, 'utf8').length; } catch { return 0; } };
  const attendre = async (ok: () => boolean) => {
    for (const fin = Date.now() + 8000; !ok(); await new Promise((r) => setTimeout(r, 25))) assert.ok(Date.now() < fin, 'état attendu non atteint');
  };
  const sujets = () => c.bus.noms().filter((n) => n.startsWith('lecteur.etat.')).sort();

  before(async () => {
    writeFileSync(fichierConfig, config([projet('projet-a', 1)]));
    ({ c } = await lancer({ config: JSON.parse(readFileSync(fichierConfig, 'utf8')) as Record<string, unknown>, chemins: [join(RACINE, 'serveur', 'test', 'modules')], fichierConfig, veille: true }));
    await attendre(() => compte(lecteur) === 1 && compte(sourd) === 1);
  });
  after(async () => {
    await c.arreter();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('une liste de projets changée recharge le module à `projets: true` seul, et ses sujets calculés suivent', async () => {
    assert.deepEqual(sujets(), ['lecteur.etat.projet-a']);
    writeFileSync(fichierConfig, config([projet('projet-a', 1), projet('projet-b', 2)]));
    await attendre(() => compte(lecteur) === 2);
    assert.deepEqual(sujets(), ['lecteur.etat.projet-a', 'lecteur.etat.projet-b']);
    assert.equal(compte(sourd), 1, 'le module sans `projets: true` garde son processus');
  });

  it('une config de projets invalide ne recharge personne', async () => {
    writeFileSync(fichierConfig, config([projet('projet-a', 1), projet('projet-a', 2)])); // id en double
    await attendre(() => (c.bus.lire('coeur.config') as ConfigVue).erreurs.length > 0);
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual([compte(lecteur), compte(sourd)], [2, 1]);
    assert.deepEqual(sujets(), ['lecteur.etat.projet-a', 'lecteur.etat.projet-b'], 'l’ancienne config reste en vigueur');
  });

  it('retirer `projets` recharge le module à `projets: true` (projet implicite), pas l’autre', async () => {
    writeFileSync(fichierConfig, config());
    await attendre(() => compte(lecteur) === 3);
    assert.deepEqual(sujets(), ['lecteur.etat.principal']);
    assert.equal(compte(sourd), 1);
    assert.deepEqual((c.bus.lire('coeur.config') as ConfigVue).erreurs, []);
  });
});
