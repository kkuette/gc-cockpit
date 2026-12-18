// Faux `tmux -C attach-session` (gc-cockpit#108) : parle le protocole du mode contrôle comme tmux 3.4 l'a montré à l'essai.
// Lancé par `faux-tmux.sh` quand son 3ᵉ argument est `-C` (argv : -S <socket> -C attach-session -t =<cible> -f <drapeaux>), ou directement.
//
// État lu (le même que le faux d'avant) dans $FAUX_ETAT : `sessions` (« nom créé » par ligne), `ecrans/<session>`, `ecran-defaut`,
// `env/<session>/<VARIABLE>`, `hauteur`. Dans un écran, `@T@` et `@N@` valent le temps et le numéro du bloc en cours (pour imiter
// une fin de bloc).
// Enregistre : son argv dans `journal` (une ligne, une écriture), chaque octet reçu dans `controle/<pid>.recu` (une écriture par morceau).
// Modes : `mode-controle.json`, relu à chaque ligne reçue :
//   refuser (attache refusée), muet (ne répond à rien), lentMs (délai avant chaque réponse), tomberApres N (sort à la ligne N+1, sans
//   répondre), flot { octets } (un flot de %output avant la première réponse), ligneDemesuree N (une ligne de N caractères, sans
//   saut de ligne, avant la première réponse), tomberSur <mot> (sort, sans répondre, à la première ligne qui commence par ce mot), echec [commandes] (ces commandes répondent %error), sourd 1|2 (1 : la fin d'entrée
//   n'arrête pas le processus ; 2 : SIGTERM non plus), taille N (le nombre de lignes de l'écran défaut).
// Comme tmux : le numéro d'un bloc est strictement croissant mais pas consécutif (pas de 1 à 5) ; dans une liste séparée par `;`,
// un bloc par commande JUSQU'À la première qui échoue : elle rend UN %error et le reste de la liste (témoin compris) n'est pas
// exécuté ; une ligne qu'on ne sait pas analyser rend UN %error sans rien exécuter ; `display-message -t <absente>` ne fait pas
// d'erreur ; `show-environment` d'une variable absente rend %error ; une cible de panneau `=<nom>` est refusée.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const etat = process.env.FAUX_ETAT ?? '';
const argv = process.argv.slice(2);
const lire = (f) => {
  try {
    return readFileSync(join(etat, f), 'utf8');
  } catch {
    return null;
  }
};
const mode = () => {
  try {
    return JSON.parse(lire('mode-controle.json') ?? '{}');
  } catch {
    return {};
  }
};
const sessions = () =>
  (lire('sessions') ?? '')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(' ')[0]);

appendFileSync(join(etat, 'journal'), `tmux\x1f${argv.join('\x1f')}\n`);
mkdirSync(join(etat, 'controle'), { recursive: true });
const recu = join(etat, 'controle', `${process.pid}.recu`);

let graine = Number(process.env.FAUX_GRAINE ?? 7);
const hasard = () => {
  graine = (graine * 1103515245 + 12345) & 0x7fffffff;
  return graine;
};
let numero = 270 + (hasard() % 5);
const t = () => 1797000000;
const sortir = (code) => {
  process.stdout.write('', () => process.exit(code));
};
const ecrire = (s) => process.stdout.write(s);

// Ligne d'attache : -t =<cible> obligatoire, cible listée.
const i = argv.indexOf('-t');
const cible = i >= 0 ? (argv[i + 1] ?? '').replace(/^=/, '') : '';
let m = mode();
const bloc = (donnees, erreur = false) => {
  numero += 1 + (hasard() % 5);
  const sub = (l) => l.replaceAll('@T@', String(t())).replaceAll('@N@', String(numero));
  ecrire(`%begin ${t()} ${numero} 1\n${donnees.map(sub).map((l) => `${l}\n`).join('')}%${erreur ? 'error' : 'end'} ${t()} ${numero} 1\n`);
};

if (m.refuser || !sessions().includes(cible)) {
  numero += 1;
  ecrire(`%begin ${t()} ${numero} 0\ncan't find session: ${cible}\n%error ${t()} ${numero} 0\n`);
  sortir(1);
} else {
  numero += 1;
  ecrire(`%begin ${t()} ${numero} 0\n%end ${t()} ${numero} 0\n%session-changed $0 ${cible}\n`);
}
if (m.sourd === 2) process.on('SIGTERM', () => undefined);

const hauteur = () => (lire('hauteur') ?? '40').trim();
const ecran = (session) => {
  let c = lire(`ecrans/${session}`);
  if (c === null) c = lire('ecran-defaut') ?? '';
  let l = c.split('\n');
  if (l.length > 0 && l[l.length - 1] === '') l.pop();
  // #109 : le texte collé (`paste-buffer` du faux par processus) est visible dans la zone entre les deux derniers filets, comme dans le vrai programme.
  const collage = lire(`collage/${session}`);
  if (collage !== null) {
    const filet = (x) => x.includes('───') && x.replace(/[─│\s]/g, '') === '';
    const idx = l.flatMap((x, i) => (filet(x) ? [i] : []));
    if (idx.length >= 2) l = [...l.slice(0, idx[idx.length - 2] + 1), `❯ ${collage}`, ...l.slice(idx[idx.length - 1])];
  }
  return l;
};

// Découpe `a 'b c' ; d` en commandes (le `;` seul sépare ; les apostrophes groupent). `null` si on ne sait pas analyser.
function analyser(ligne) {
  const cmds = [[]];
  let courant = null;
  let dansApos = false;
  for (let k = 0; k < ligne.length; k++) {
    const c = ligne[k];
    if (dansApos) {
      if (c === "'") dansApos = false;
      else courant += c;
      continue;
    }
    if (c === "'") {
      dansApos = true;
      courant ??= '';
    } else if (c === ' ') {
      if (courant === ';') {
        cmds.push([]);
        courant = null;
      } else if (courant !== null) {
        cmds[cmds.length - 1].push(courant);
        courant = null;
      }
    } else courant = (courant ?? '') + c;
  }
  if (dansApos) return null;
  if (courant === ';') cmds.push([]);
  else if (courant !== null) cmds[cmds.length - 1].push(courant);
  return cmds;
}
const CONNUES = new Set(['display-message', 'capture-pane', 'list-sessions', 'show-environment', 'send-keys']);
const opt = (a, nom) => {
  const k = a.indexOf(nom);
  return k >= 0 ? a[k + 1] : undefined;
};
const listee = (s) => s !== undefined && sessions().includes(s);

// Exécute une commande : `{ donnees }` ou `{ erreur: true }`.
function executer(a) {
  const nom = a[0];
  if ((mode().echec ?? []).includes(nom)) return { erreur: true, donnees: ["forced failure: /secret/chemin"] };
  if (nom === 'display-message') {
    const f = a[a.indexOf('-p') + 1];
    if (a.includes('-t') && !listee(opt(a, '-t'))) return { donnees: [''] }; // comme tmux : cible absente, une ligne vide, pas d'erreur
    return { donnees: [f === '#{pane_height}' ? hauteur() : f] };
  }
  if (nom === 'capture-pane') {
    const s = a.includes('-t') ? opt(a, '-t') : cible;
    if (!listee(s)) return { erreur: true, donnees: [`can't find pane: ${s}`] };
    const mm = mode();
    if (mm.taille && !existsSync(join(etat, 'ecrans', s))) return { donnees: Array.from({ length: mm.taille }, (_, n) => `ligne-${n + 1}`) };
    return { donnees: ecran(s) };
  }
  if (nom === 'list-sessions') return { donnees: (lire('sessions') ?? '').split('\n').filter(Boolean) };
  if (nom === 'show-environment') {
    const s = (opt(a, '-t') ?? '').replace(/^=/, '');
    const v = a[a.length - 1];
    const val = lire(`env/${s}/${v}`);
    if (!listee(s) || val === null) return { erreur: true, donnees: [`unknown variable: ${v}`] };
    return { donnees: [`${v}=${val.trim()}`] };
  }
  if (nom === 'send-keys') {
    const s = opt(a, '-t');
    if (!listee(s)) return { erreur: true, donnees: [`can't find pane: ${s}`] };
    if (a.includes('Enter')) rmSync(join(etat, 'collage', s), { force: true }); // Entrée valide la saisie : elle est vide
    return { donnees: [] };
  }
  return { erreur: true, donnees: ['unknown command'] };
}

let lignes = 0;
let flotFait = false;
let tampon = '';
const repondre = (ligne) => {
  const cmds = analyser(ligne);
  if (cmds === null || cmds.some((c) => c.length === 0 || !CONNUES.has(c[0]))) return bloc(['parse error: unknown command'], true);
  for (const c of cmds) {
    const r = executer(c);
    if (r.erreur) return bloc(r.donnees, true); // la suite de la liste, témoin compris, n'est pas exécutée
    bloc(r.donnees);
  }
};
const traiter = (ligne) => {
  lignes++;
  m = mode();
  if (m.tomberApres !== undefined && lignes > m.tomberApres) return sortir(1);
  if (m.tomberSur && ligne.startsWith(m.tomberSur)) return sortir(1); // sort sans répondre à une ligne qui commence par ce mot (#108, WI-2)
  if (m.flot && !flotFait) {
    flotFait = true;
    let n = 0;
    const l = `%output %0 ${'x'.repeat(1000)}\n`;
    while (n < m.flot.octets) {
      ecrire(l);
      n += l.length;
    }
  }
  if (m.ligneDemesuree) ecrire('y'.repeat(m.ligneDemesuree)); // sans saut de ligne : la ligne n'en finit pas
  if (m.muet) return;
  if (m.lentMs) setTimeout(() => repondre(ligne), m.lentMs);
  else repondre(ligne);
};

process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  appendFileSync(recu, d);
  tampon += d;
  let k;
  while ((k = tampon.indexOf('\n')) >= 0) {
    const l = tampon.slice(0, k);
    tampon = tampon.slice(k + 1);
    traiter(l);
  }
});
process.stdin.on('end', () => {
  if (mode().sourd) return setInterval(() => undefined, 1000); // ne s'arrête pas : seul un signal l'arrête
  ecrire('%exit\n');
  sortir(0);
});
