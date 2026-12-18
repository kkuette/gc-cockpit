// Version du cœur (#62) : lireVersion borne ce qu'il lit ; coeur.config porte `version` et `modules`, après le bonjour seulement.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import type { ConfigVue, VersionCockpit } from '../src/protocole.ts';
import { lireVersion } from '../src/version.ts';
import { client, lancer } from './aide.ts';

const BONNE: VersionCockpit = { commit: 'c130a0d', date: '2026-11-08T14:48:00+01:00', branche: 'main', installe: '2026-11-08T15:00:00.000Z', modifie: false };

describe('lireVersion', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-version-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const avec = (contenu: string) => {
    writeFileSync(join(tmp, 'version.json'), contenu);
    return lireVersion(tmp);
  };

  it('fichier valide : rendu tel quel, avec ou sans branche, fuseaux non nuls compris', () => {
    assert.deepEqual(avec(JSON.stringify(BONNE)), BONNE);
    const sans: Partial<VersionCockpit> = { ...BONNE };
    delete sans.branche;
    assert.deepEqual(avec(JSON.stringify(sans)), sans);
    const f = { ...BONNE, date: '2026-11-08T09:00:00-05:30', modifie: true };
    assert.deepEqual(avec(JSON.stringify(f)), f);
  });

  it('absent, vide, JSON cassé, champ manquant ou en trop, valeurs hors motif : null, sans exception', () => {
    assert.equal(lireVersion(join(tmp, 'nexiste-pas')), null);
    const mauvais: unknown[] = [
      '',
      '{pas du json',
      '[]',
      'null',
      { ...BONNE, commit: undefined },
      { ...BONNE, chemin: '/home/quelquun/source' },
      { ...BONNE, commit: 'zzzzzzz' },
      { ...BONNE, commit: 'abc' },
      { ...BONNE, date: 'hier' },
      { ...BONNE, installe: '2026-11-08' },
      { ...BONNE, branche: 'une branche' },
      { ...BONNE, branche: 'x'.repeat(101) },
      { ...BONNE, modifie: 'non' },
    ];
    for (const m of mauvais) assert.equal(avec(typeof m === 'string' ? m : JSON.stringify(m)), null, JSON.stringify(m));
  });

  it('fichier démesuré : null', () => {
    assert.equal(avec(JSON.stringify({ ...BONNE, branche: 'x'.repeat(5000) })), null);
  });
});

describe('coeur.config et la version', () => {
  const vue = async (port: number) => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    const m = await k.attendre((x) => x.t === 'etat' && x.sujet === 'coeur.config');
    k.ws.close();
    return (m as { valeur: ConfigVue }).valeur;
  };

  it('Options.version posée : version et modules (nom et version du manifeste) dans coeur.config', async () => {
    const { c, port } = await lancer({ version: BONNE });
    try {
      const v = await vue(port);
      assert.deepEqual(v.version, BONNE);
      assert.deepEqual(v.modules, [{ nom: 'demo', version: v.modules?.[0].version }]);
      assert.match(v.modules?.[0].version ?? '', /^\d+\.\d+\.\d+$/);
    } finally {
      await c.arreter();
    }
  });

  it('sans option : version null (inconnue), pas absente', async () => {
    const { c, port } = await lancer();
    try {
      assert.equal((await vue(port)).version, null);
    } finally {
      await c.arreter();
    }
  });

  it('sans bonjour ou avec une autre version du protocole : fermeture 1008, aucune trame ne porte la version', async () => {
    const { c, port } = await lancer({ version: BONNE });
    try {
      for (const version of [null, 1]) {
        const k = await client(port, { bonjour: false });
        if (version) k.envoyer({ t: 'bonjour', v: version });
        const f = await k.fermeture;
        assert.equal(f.code, 1008);
        assert.ok(!JSON.stringify(k.recus).includes(BONNE.commit), 'la version part avant le bonjour');
      }
    } finally {
      await c.arreter();
    }
  });
});
