// Commande `statusLine` de Claude Code : garde les fenêtres d'usage de l'abonnement dans le fichier d'état du module `usage` et imprime une ligne courte.
// Usage : node outils/ligne-etat-usage.ts [fichier]. Sort toujours avec 0, ne journalise rien, n'ouvre aucune connexion.
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { fichierParDefaut, fusionner, garderFenetres, ligne, lireEtat, lireFichier, type Etat, type Fenetres } from '../modules/usage/releve.ts';

const MAX_ENTREE = 1024 * 1024;

// Les 1 Mio premiers octets seulement sont gardés ; le reste est lu et jeté (l'écrivain ne doit pas recevoir EPIPE).
async function lireEntree(): Promise<Fenetres> {
  if (process.stdin.isTTY) return {};
  const morceaux: Buffer[] = [];
  let n = 0;
  for await (const m of process.stdin as AsyncIterable<Buffer>) {
    if (n <= MAX_ENTREE) morceaux.push(m);
    n += m.length;
  }
  if (n > MAX_ENTREE) return {};
  try {
    const obj: unknown = JSON.parse(Buffer.concat(morceaux).toString('utf8'));
    return typeof obj === 'object' && obj !== null && !Array.isArray(obj) ? garderFenetres((obj as { rate_limits?: unknown }).rate_limits) : {};
  } catch {
    return {};
  }
}

// Fichier voisin puis rename : un lecteur voit l'ancien contenu ou le nouveau, jamais un fichier tronqué.
function ecrire(chemin: string, etat: Etat): void {
  mkdirSync(dirname(chemin), { recursive: true, mode: 0o700 }); // ne change pas le mode d'un dossier existant
  const tmp = `${chemin}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(etat) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(tmp, chemin);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

async function principal(): Promise<string> {
  const chemin = process.argv[2] || fichierParDefaut();
  const entree = await lireEntree();
  const avant = lireEtat(lireFichier(chemin));
  const maintenant = Math.floor(Date.now() / 1000);
  const apres = fusionner(avant, entree, maintenant);
  if (apres) {
    try {
      ecrire(chemin, apres);
    } catch {
      // écriture impossible : la ligne est imprimée quand même
    }
  }
  return ligne(apres ?? avant, maintenant);
}

// ponytail: pas de verrou entre sessions. Deux écritures simultanées peuvent perdre la fusion de l'une (la dernière renommée gagne), jamais tronquer le fichier ;
// le rafraîchissement suivant de la ligne d'état corrige. Si l'écart se voit, un flock sur un fichier voisin.
process.exitCode = 0;
process.stdout.write((await principal().catch(() => 'usage ?')) + '\n');
