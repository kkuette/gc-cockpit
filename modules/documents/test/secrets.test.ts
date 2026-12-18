// La liste des secrets refusés (modules/documents/secrets.ts) : un nom par catégorie du ticket, casse ignorée,
// noms voisins permis, un segment qui correspond refuse tout ce qui est dessous.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dansInstance, estSecret, MOTIFS, segmentSecret } from '../secrets.ts';

describe('secrets du lecteur', () => {
  const refuses: Record<string, string[]> = {
    'fichier d’environnement': ['.env', '.env.local', '.env.production'],
    clé: ['serveur.pem', 'clef.key', 'id_rsa', 'id_rsa.pub', 'id_ed25519', 'id_ecdsa', 'id_dsa', 'magasin.p12', 'cert.pfx', 'app.jks', 'a.keystore', 'coffre.kdbx'],
    jeton: ['token.txt', 'api-token', 'jeton', 'jeton.json', 'secrets.yaml', 'credentials.json', 'password.txt', 'passwd', 'motdepasse.md'],
    'fichier d’identifiants': ['.netrc', '.npmrc', '.pgpass', '.pypirc', '.htpasswd'],
    'dossier de clés': ['.ssh', '.gnupg', '.aws', '.kube', '.docker'],
    '.git': ['.git'],
  };
  for (const [categorie, noms] of Object.entries(refuses)) {
    it(`refuse : ${categorie}`, () => {
      for (const n of noms) assert.equal(segmentSecret(n), true, n);
    });
  }

  it('la casse est ignorée', () => {
    for (const n of ['.ENV', 'ID_RSA', 'Token.TXT', '.Git']) assert.equal(segmentSecret(n), true, n);
  });

  it('des noms voisins passent', () => {
    for (const n of ['environnement.md', 'keynote.txt', 'env.md', 'monkey.txt', 'git.md', 'gitignore', '.gitignore', 'ssh.md', 'README.md', 'notes.txt', 'plan.md']) {
      assert.equal(segmentSecret(n), false, n);
    }
  });

  it('un segment qui correspond refuse tout ce qui est dessous', () => {
    assert.equal(estSecret(['.git', 'objects', 'ab', 'cdef']), true);
    assert.equal(estSecret(['projet', '.ssh', 'config']), true);
    assert.equal(estSecret(['projet', 'src', 'index.ts']), false);
    assert.equal(estSecret([]), false);
  });

  it('dossiers de l’instance du cockpit : `gc-cockpit` sous .config, share, state ou .cache seulement', () => {
    for (const p of [['.config', 'gc-cockpit', 'dev', 'config.json'], ['.local', 'share', 'gc-cockpit', 'dev'], ['.local', 'state', 'GC-Cockpit'], ['x', '.cache', 'gc-cockpit']]) assert.equal(estSecret(p), true, p.join('/'));
    assert.equal(dansInstance(['home', 'u', '.config', 'gc-cockpit', 'essai', 'jeton']), true);
    // le dépôt, un dossier de tâche : ouvrables
    for (const p of [['gc-cockpit'], ['taches', 'gc-cockpit', '65-lecteur-documents', 'plan.md'], ['home', 'u', 'gc-cockpit-wt', 'x'], ['.config', 'autre']]) assert.equal(estSecret(p), false, p.join('/'));
  });

  it('chaque motif écrit refuse bien quelque chose (aucun motif mort)', () => {
    for (const m of MOTIFS) assert.equal(segmentSecret(m.replace(/\*/g, 'x')), true, m);
  });
});
