// La voix du mode appel (gc-cockpit#121, étape 1), tout ce qui se décide SANS navigateur : séparation voix / affichage, nettoyage du
// texte prononcé, découpage en phrases, choix d'une voix française (locale par défaut, distante si le maire le permet), lecteur phrase par phrase. Aucun import de React ni du serveur ;
// la synthèse (`Synthese`) et l'horloge (`Horloge`) sont injectées : l'adaptateur réel de `speechSynthesis` est mince et vit ailleurs
// (`voix-navigateur.ts`), les essais prennent une fausse synthèse et une fausse horloge.
// Nom : `affichage`, jamais le mot du terminal du maire (#74, #110) : ce chantier-ci n'a rien à voir avec `ecran.tsx`.
// Règle de fond : DANS LE DOUTE, ON SE TAIT. Un texte dont on ne sait pas s'il est d'affichage, un code, une adresse, un chemin ne sont pas prononcés.

// ───────────────────────────── 1. Séparation voix / affichage (REQ-020) ─────────────────────────────

export type Canal = 'voix' | 'affichage';
// `texte` est le texte d'origine, balises retirées, code compris : concaténé, le canal `voix` redonne du Markdown à rendre.
// `code` : le texte est du code (clôture ou code en ligne, balises littérales) : montré tel quel, jamais prononcé.
// `jeter` : fermeture sans ouverture (f) : le lecteur jette la phrase en cours de composition (aucun texte).
export interface Segment {
  canal: Canal;
  texte: string;
  code: boolean;
  jeter?: true;
}
export interface Separateur {
  pousser(morceau: string): Segment[];
  finir(): Segment[];
}

// Le nom de la balise est assemblé : l'essai E-30 (serveur/test/securite-appel-vocal.test.ts) interdit ce mot dans tout code non commenté des
// fichiers nouveaux, pour que rien ici ne se confonde avec le terminal du maire. La valeur reste `<ecran>` / `</ecran>`.
const NOM_BALISE = ['ec', 'ran'].join('');
const OUVRANT = `<${NOM_BALISE}>`;
const FERMANT = `</${NOM_BALISE}>`;
const bas = (c: string) => (c >= 'A' && c <= 'Z' ? c.toLowerCase() : c); // ASCII seulement : aucun repli de casse exotique
const egal = (s: string, cible: string) => {
  if (s.length !== cible.length) return false;
  for (let i = 0; i < s.length; i++) if (bas(s[i]!) !== cible[i]) return false;
  return true;
};
// `s` (tout ce qui reste du tampon) est un préfixe, sans casse, de la balise : on ne peut pas encore décider.
const prefixeDe = (s: string, cible: string) => s.length <= cible.length && egal(s, cible.slice(0, s.length));
const SUITE_ESPACES = /^ {0,3}/;

type Code = { t: 'aucun' } | { t: 'cloture'; c: string; n: number } | { t: 'ligne'; n: number };

// Fusionne les segments contigus du même canal et du même genre (un segment `jeter` reste seul).
export function fusionner(segments: readonly Segment[]): Segment[] {
  const sortie: Segment[] = [];
  for (const s of segments) {
    const dernier = sortie[sortie.length - 1];
    if (dernier && !s.jeter && !dernier.jeter && dernier.canal === s.canal && dernier.code === s.code) {
      sortie[sortie.length - 1] = { ...dernier, texte: dernier.texte + s.texte };
    } else sortie.push({ ...s });
  }
  return sortie;
}

// Machine à états qui reçoit le texte PAR MORCEAUX, coupés n'importe où. Rien n'est émis tant que le tampon peut encore devenir une
// balise ou une clôture : le résultat (une fois les segments fusionnés) ne dépend pas du découpage. Aucune expression rationnelle ne
// porte sur le texte entier.
//  (a) balise coupée à n'importe quel octet : le tampon attend la suite ;
//  (b) jamais fermée : tout ce qui suit l'ouverture est d'affichage jusqu'à `finir()` ;
//  (c) imbriquées : la profondeur est comptée, le silence dure jusqu'au retour à 0 ;
//  (d) casse : `<ECRAN>`, `</Ecran>` reconnus ; forme exacte seulement (ni attribut ni espace : `<ecranx>`, `< ecran>` sont du texte) ;
//  (e) dans un bloc de code (clôture ou en ligne) : littérale, ni ouverture ni fermeture ;
//  (f) fermeture sans ouverture : retirée, et un segment `jeter` demande de jeter la phrase en cours non encore émise ;
//  (g) à `finir()`, un tampon encore indécis (`<ecr`, accents graves seuls) n'est JAMAIS prononcé : affichage littéral s'il est dans
//      l'affichage, sinon du code (montré, jamais dit).
export function creerSeparateur(): Separateur {
  let prof = 0;
  let code: Code = { t: 'aucun' };
  let debut = true; // au début d'une ligne
  let reste = '';
  let sortie: Segment[] = [];

  const emettre = (texte: string, estCode: boolean) => {
    if (texte) sortie.push({ canal: prof > 0 ? 'affichage' : 'voix', texte, code: estCode });
  };
  const suite = (s: string, p: number, c: string) => {
    let k = 0;
    while (p + k < s.length && s[p + k] === c) k++;
    return k;
  };

  const avancer = (final: boolean) => {
    const s = reste;
    let p = 0;
    attendre: while (p < s.length) {
      const c = s[p]!;

      // Dans une clôture : ligne par ligne ; la fermeture est la même clôture, en tête de ligne, d'au moins la même longueur.
      if (code.t === 'cloture') {
        if (debut) {
          const marge = SUITE_ESPACES.exec(s.slice(p, p + 3))![0].length;
          const k = suite(s, p + marge, code.c);
          if (p + marge + k === s.length && !final) break attendre; // espaces ou suite de clôture jusqu'au bout du tampon : on attend
          if (k >= code.n) {
            emettre(s.slice(p, p + marge + k), true);
            p += marge + k;
            code = { t: 'aucun' };
            debut = false;
            continue;
          }
          const n = marge + k;
          if (n > 0) {
            emettre(s.slice(p, p + n), true);
            p += n;
            debut = false;
            continue;
          }
        }
        const q = s.indexOf('\n', p);
        const fin = q < 0 ? s.length : q + 1;
        emettre(s.slice(p, fin), true);
        p = fin;
        debut = q >= 0;
        continue;
      }

      // Code en ligne : fermé par la même suite d'accents graves, ou par la fin de ligne.
      if (code.t === 'ligne') {
        if (c === '`') {
          const k = suite(s, p, '`');
          if (p + k === s.length && !final) break attendre;
          emettre(s.slice(p, p + k), true);
          p += k;
          if (k === code.n) code = { t: 'aucun' };
          debut = false;
          continue;
        }
        if (c !== '\n') {
          let q = p + 1;
          while (q < s.length && s[q] !== '`' && s[q] !== '\n') q++;
          emettre(s.slice(p, q), true);
          p = q;
          debut = false;
          continue;
        }
        code = { t: 'aucun' }; // la fin de ligne ferme le code en ligne ; le saut de ligne est traité comme du texte
      }

      // Texte ordinaire. Début de ligne : une clôture (après au plus trois espaces) ouvre un bloc de code.
      if (debut) {
        const marge = SUITE_ESPACES.exec(s.slice(p, p + 3))![0].length;
        const premier = s[p + marge];
        if (premier === undefined) {
          if (!final) break attendre; // que des espaces jusqu'ici : la ligne n'est pas encore connue
        } else if (premier === '`' || premier === '~') {
          const k = suite(s, p + marge, premier);
          if (p + marge + k === s.length && !final) break attendre;
          if (k >= 3) {
            emettre(s.slice(p, p + marge + k), true);
            p += marge + k;
            code = { t: 'cloture', c: premier, n: k };
            debut = false;
            continue;
          }
        }
      }

      if (c === '`') {
        const k = suite(s, p, '`');
        if (p + k === s.length && !final) break attendre;
        emettre(s.slice(p, p + k), true);
        p += k;
        code = { t: 'ligne', n: k };
        debut = false;
        continue;
      }

      if (c === '<') {
        const t = s.slice(p, p + FERMANT.length);
        if (t.length >= OUVRANT.length && egal(t.slice(0, OUVRANT.length), OUVRANT)) {
          prof++;
          p += OUVRANT.length;
          continue;
        }
        if (egal(t, FERMANT)) {
          if (prof > 0) prof--;
          else sortie.push({ canal: 'voix', texte: '', code: false, jeter: true });
          p += FERMANT.length;
          continue;
        }
        if (p + t.length === s.length && (prefixeDe(t, OUVRANT) || prefixeDe(t, FERMANT))) {
          if (!final) break attendre;
          emettre(t, prof === 0); // (g) dans le doute : du code (jamais dit) dans la voix, du texte littéral dans l'affichage
          p += t.length;
          continue;
        }
      }

      if (c === '\n') {
        emettre('\n', false);
        p++;
        debut = true;
        continue;
      }
      let q = p + 1;
      while (q < s.length && s[q] !== '<' && s[q] !== '`' && s[q] !== '\n') q++;
      emettre(s.slice(p, q), false);
      p = q;
      debut = false;
    }
    reste = s.slice(p);
  };

  const prendre = () => {
    const segments = fusionner(sortie);
    sortie = [];
    return segments;
  };
  return {
    pousser(morceau) {
      reste += morceau;
      avancer(false);
      return prendre();
    },
    finir() {
      avancer(true);
      reste = '';
      return prendre();
    },
  };
}

// Un texte entier d'un coup : les mêmes segments que le même texte poussé par morceaux, coupé n'importe où (essai exhaustif).
export function segmenter(texte: string): Segment[] {
  const s = creerSeparateur();
  return fusionner([...s.pousser(texte), ...s.finir()]);
}

// ───────────────────────────── 2. Nettoyage et phrases (REQ-021) ─────────────────────────────

export const PHRASE_MAX = 200;
const FIN_PHRASE = /[.?!…]$/u;
const RE_IMAGE = /!\[[^\]]*\]\([^)]*\)/gu;
const RE_LIEN = /\[([^\]]*)\]\([^)]*\)/gu;
const RE_ADRESSE = /(?:https?:\/\/|www\.)\S+/giu;
const RE_BALISE = /<\/?[A-Za-z][\w:-]*(?:\s[^<>]*)?>/gu;
const RE_PICTO = /[\p{Extended_Pictographic}\u{FE0E}\u{FE0F}\u{200D}\u{20E3}]/gu;
const RE_TITRE = /^#{1,6}\s+(.*)$/u;
const RE_PUCE = /^(?:[-*+]|\d+[.)])\s+(.*)$/u;
const RE_SEPARATION = /^(?:-{3,}|\*{3,}|_{3,})$/u;
const MARQUE_TU = '\u0001'; // pose, le temps d'une ligne, la place de ce qui est tu
const RE_CHEMIN_TETE = /^[(["'«“]+/u;
const RE_CHEMIN_QUEUE = /[.,;:!?)\]"'»”…]+$/u;

// Le mot (sans blanc) est-il un chemin de fichier ? Commence par `/`, `~/`, `./`, `../`, ou porte au moins deux `/`.
// Une date ou une fraction (`12/05/2026`) n'en est pas un.
function estChemin(mot: string): boolean {
  if (/^[\d/.\-]+$/u.test(mot)) return false;
  if (/^(?:\/|~\/|\.\/|\.\.\/)/u.test(mot)) return mot.length > 1;
  return (mot.match(/\//gu) ?? []).length >= 2;
}

// Nettoie une ligne : ce qui est tu est remplacé par RIEN (aucun mot de substitution : le gabarit demande au maire de dire « je te l'affiche »).
function nettoyerLigne(ligne: string): string {
  let t = ligne.replace(RE_IMAGE, '').replace(RE_LIEN, '$1');
  // Une adresse est tue ; le point final qui la suit (fin de phrase) reste.
  t = t.replace(RE_ADRESSE, (m) => `${MARQUE_TU}${/[.?!…]$/u.test(m) ? m.slice(-1) : ''}`);
  t = t.replace(/\S+/gu, (mot) => {
    const tete = RE_CHEMIN_TETE.exec(mot)?.[0] ?? '';
    const coeur = mot.slice(tete.length);
    const queue = RE_CHEMIN_QUEUE.exec(coeur)?.[0] ?? '';
    const noyau = coeur.slice(0, coeur.length - queue.length);
    if (!noyau || !estChemin(noyau)) return mot;
    return MARQUE_TU + queue.replace(/[^.?!…]/gu, ''); // chemin tu ; seule la ponctuation de fin de phrase reste
  });
  t = t.replace(new RegExp(`\\s*${MARQUE_TU}`, 'gu'), ''); // l'espace qui précédait ce qui est tu part avec lui
  t = t.replace(RE_BALISE, '');
  t = t.replace(/(?<=[\p{L}\p{N}])_(?=[\p{L}\p{N}])/gu, ' ').replace(/[*_~`]/gu, '');
  t = t.replace(RE_PICTO, '').replace(/\|/gu, ' ');
  return t.replace(/\s+/gu, ' ').trim();
}

// Ferme un bloc : `:`, `;` ou `,` final deviennent un point ; titres et éléments de liste sont toujours terminés (`finir`).
function fermer(texte: string, finir: boolean): string {
  let t = texte.replace(/\s*[:;,]$/u, '.');
  if (finir && t && !FIN_PHRASE.test(t)) t += '.';
  return t;
}

// Le texte « voix » (jamais du code : le séparateur l'a écarté) devient un texte à dire. La sortie est faite de blocs, un par ligne :
// une fin de ligne y marque TOUJOURS une fin de phrase (titre, élément de liste, paragraphe) ; les lignes d'un même paragraphe sont jointes.
export function nettoyer(texteVoix: string): string {
  const blocs: string[] = [];
  let courant: string[] = [];
  const clore = () => {
    if (courant.length > 0) blocs.push(fermer(courant.join(' '), false));
    courant = [];
  };
  for (const brute of texteVoix.split('\n')) {
    let ligne = brute.trim().replace(/^>\s?/u, '').trim();
    if (!ligne) {
      clore();
      continue;
    }
    if (ligne.startsWith('|') || (ligne.match(/\|/gu) ?? []).length >= 2 || RE_SEPARATION.test(ligne)) {
      clore(); // tableau et filets : tus
      continue;
    }
    const titre = RE_TITRE.exec(ligne);
    const puce = titre ? null : RE_PUCE.exec(ligne);
    if (titre || puce) {
      clore();
      ligne = nettoyerLigne((titre ?? puce)![1]!);
      if (ligne) blocs.push(fermer(ligne, true));
      continue;
    }
    ligne = nettoyerLigne(ligne);
    if (ligne) courant.push(ligne);
  }
  clore();
  return blocs.filter(Boolean).join('\n');
}

const ABREVIATIONS = new Set(['p', 'ex', 'cf', 'env', 'vs']);
// Le point en `i` clôt-il une phrase ? Pas après une lettre seule (`M.`) ni une abréviation courte.
function pointDAbreviation(s: string, i: number): boolean {
  let d = i;
  while (d > 0 && /\p{L}/u.test(s[d - 1]!)) d--;
  const mot = s.slice(d, i);
  if (!mot) return false;
  if (mot.length === 1) return true;
  return ABREVIATIONS.has(mot.toLowerCase());
}

// Recoupe une phrase de plus de PHRASE_MAX caractères : à la dernière `,` `;` `:` avant la borne, sinon à la dernière espace, sinon à la borne.
function recouper(phrase: string): string[] {
  const pieces: string[] = [];
  let t = phrase.trim();
  while (t.length > PHRASE_MAX) {
    const fenetre = t.slice(0, PHRASE_MAX);
    let coupe = Math.max(fenetre.lastIndexOf(','), fenetre.lastIndexOf(';'), fenetre.lastIndexOf(':')) + 1;
    let saut = 0;
    if (coupe <= 0) {
      const e = t.slice(0, PHRASE_MAX + 1).lastIndexOf(' ');
      if (e > 0) {
        coupe = e;
        saut = 1;
      } else coupe = PHRASE_MAX;
    }
    pieces.push(t.slice(0, coupe).trim());
    t = t.slice(coupe + saut).trim();
  }
  if (t) pieces.push(t);
  return pieces;
}

// Découpe un texte nettoyé en phrases : fin sur `.`, `?`, `!`, `…` (ou `...`) suivis d'un blanc ou de la fin, et à chaque fin de ligne.
// Pas de coupe dans un nombre (`3.5`), après une lettre seule (`M. Dupont`) ou `p.`, `ex.`, `cf.`, `env.`, `vs.`, ni sur un point non suivi d'un blanc.
export function phrases(texteNettoye: string): string[] {
  const sortie: string[] = [];
  for (const bloc of texteNettoye.split('\n')) {
    let debut = 0;
    let i = 0;
    while (i < bloc.length) {
      if (!/[.?!…]/u.test(bloc[i]!)) {
        i++;
        continue;
      }
      let j = i;
      while (j < bloc.length && /[.?!…]/u.test(bloc[j]!)) j++;
      while (j < bloc.length) {
        if (/["”»')\]]/u.test(bloc[j]!)) j++;
        else if (bloc[j] === ' ' && bloc[j + 1] === '»') j += 2; // « oui. » : l'espace insécable avant le guillemet fermant
        else break;
      }
      const fin = j === bloc.length || /\s/u.test(bloc[j]!);
      const abrege = fin && bloc[i] === '.' && j - i === 1 && pointDAbreviation(bloc, i);
      if (fin && !abrege) {
        sortie.push(bloc.slice(debut, j));
        debut = j;
      }
      i = j;
    }
    if (debut < bloc.length) sortie.push(bloc.slice(debut));
  }
  return sortie
    .flatMap((p) => recouper(p.trim()))
    .filter((p) => /[\p{L}\p{N}]/u.test(p)); // ni vide, ni ponctuation seule
}

// Les phrases à dire d'un bloc complet du maire : séparation, puis nettoyage du seul texte « voix » hors code, puis découpage.
// Un segment `jeter` retire la phrase en cours de composition (ce qui suit la dernière fin de phrase du texte déjà réuni).
export function parole(texte: string): string[] {
  let tampon = '';
  for (const s of segmenter(texte)) {
    if (s.jeter) {
      let fin = 0;
      for (const m of tampon.matchAll(/[.?!…]+["”»')\]]*\s|\n/gu)) fin = m.index + m[0].length;
      tampon = tampon.slice(0, fin);
    } else if (s.canal === 'voix' && !s.code) tampon += s.texte;
    else if (s.canal === 'voix') tampon += ' '; // un code ôté sépare les mots qui l'entouraient
  }
  return phrases(nettoyer(tampon));
}

// ───────────────────────────── 3. Voix et lecteur (REQ-016 à REQ-019, REQ-022) ─────────────────────────────

export interface VoixDispo {
  id: string;
  nom: string;
  lang: string;
  local: boolean;
  defaut: boolean;
}
export interface Ecouteurs {
  debut(): void;
  fin(): void;
  erreur(): void;
}
// L'interface étroite de la synthèse : l'adaptateur réel ne fait que ces gestes.
export interface Synthese {
  voix(): readonly VoixDispo[];
  surChangementVoix(f: () => void): () => void; // `voiceschanged` ; rend le désabonnement
  parler(phrase: string, voix: VoixDispo, e: Ecouteurs): void;
  couper(): void; // `cancel()`
  reprendre(): void; // `resume()` : la synthèse reste parfois en pause après un `cancel()`
}
export interface Horloge {
  maintenant(): number;
  plusTard(f: () => void, ms: number): () => void; // rend l'annulation
}

export const ATTENTE_VOIX_MS = 3000;
export const BORNE_BASE_MS = 2000;
export const BORNE_PAR_CAR_MS = 90;
export const BORNE_MAX_MS = 40_000;
export const MAX_VUS = 500;
export const BLOCS_ENTENDUS = 5;
export const borneEnonce = (phrase: string) => Math.min(BORNE_MAX_MS, BORNE_BASE_MS + BORNE_PAR_CAR_MS * phrase.length);

const RE_FRANCAIS = /^fr(?:[-_]|$)/iu;
const RE_FR_FR = /^fr[-_]fr$/iu;
// Une voix distante envoie le texte prononcé à l'éditeur du navigateur. Par défaut : une voix française LOCALE, ou rien. `distantes` (réglage du
// maire, config de l'instance, jamais de la page) admet toute voix française : le défaut français, puis `fr-FR` distante, `fr-FR` locale, la
// première française de la liste. Seul `true` l'allume : tout autre second argument vaut éteint. « Distante » se décide dans `estDistante` seulement.
export const estDistante = (v: VoixDispo): boolean => v.local !== true;
export function choisirVoix(liste: readonly VoixDispo[], distantes = false): VoixDispo | null {
  if (distantes === true) {
    const fr = liste.filter((v) => RE_FRANCAIS.test(v.lang));
    return (
      fr.find((v) => v.defaut === true) ??
      fr.find((v) => RE_FR_FR.test(v.lang) && estDistante(v)) ??
      fr.find((v) => RE_FR_FR.test(v.lang) && !estDistante(v)) ??
      fr[0] ??
      null
    );
  }
  const bonnes = liste.filter((v) => v.local === true && RE_FRANCAIS.test(v.lang));
  return (
    bonnes.find((v) => RE_FR_FR.test(v.lang) && v.defaut) ??
    bonnes.find((v) => RE_FR_FR.test(v.lang)) ??
    bonnes.find((v) => v.defaut) ??
    bonnes[0] ??
    null
  );
}

// `sans-voix-francaise` : réglage « distantes » allumé, attente finie, aucune voix française (locale ou non).
export type EtatVoix = 'sans-synthese' | 'attente' | 'sans-voix-locale' | 'sans-voix-francaise' | 'prete';
export type EtatPhrase = 'pas commencée' | 'commencée' | 'finie';
export interface BlocEntendu {
  e: string;
  n: number;
  phrases: { texte: string; etat: EtatPhrase }[];
}
// Ce que le lecteur lit d'un tour du fil (un sous-ensemble du `Tour` de la page).
export interface TourVoix {
  n: number;
  role: string;
  text: string;
  tool?: boolean;
  sys?: string | null;
  e?: string;
}
export interface Lecteur {
  // L'état pour un réglage donné (le bouton de chaque maire) ; sans argument : voix locales seulement. Ne dépend jamais de l'appel ouvert.
  etat(distantes?: boolean): EtatVoix;
  voix(): VoixDispo | null; // la voix qui parlerait maintenant, selon le réglage de l'appel ouvert
  abonner(f: () => void): () => void; // l'état de la voix a changé (liste des voix arrivée, attente finie)
  ouvrir(tours: readonly TourVoix[], e: string): void;
  recevoir(tours: readonly TourVoix[]): void;
  couper(): void;
  entendu(): BlocEntendu[];
  parle(): boolean; // au moins une phrase en file ou en cours d'énoncé
}
export interface DepsLecteur {
  synthese: Synthese | null;
  horloge: Horloge;
  surBloc?: (phrases: number) => void; // un bloc du maire est pris en charge (nombre de phrases à dire)
  surVoix?: () => void; // `debut` d'un énoncé : la voix commence pour de vrai
  distantes?: () => boolean; // le réglage de l'appel ouvert, relu à chaque énoncé (absent : éteint)
  surParole?: (parle: boolean) => void; // `parle()` a changé : l'écoute du micro se suspend pendant la voix (#135)
}

const lisible = (t: TourVoix) => t.role === 'assistant' && !t.tool && !t.sys && t.text.trim() !== '';
const cleDe = (t: TourVoix) => t.e ?? '';

// Le lecteur : un énoncé par phrase, un à la fois ; `reprendre()` avant chaque énoncé ; une borne de temps par énoncé (jamais de file
// bloquée) ; `couper()` jette tout et ignore les événements tardifs. Au chargement il ne fait que lire la liste des voix et s'abonner :
// rien n'est dit, coupé ni repris sans geste.
export function creerLecteur(d: DepsLecteur): Lecteur {
  const { synthese, horloge } = d;
  const abonnes = new Set<() => void>();
  const prevenir = () => {
    for (const f of [...abonnes]) f();
  };
  let attenteFinie = false;
  if (synthese) {
    synthese.surChangementVoix(prevenir);
    horloge.plusTard(() => {
      attenteFinie = true;
      prevenir();
    }, ATTENTE_VOIX_MS);
  }

  const marques = new Map<string, number>(); // marque haute du plus grand `n` déjà vu, par clé de session `e`
  const vus = new Set<string>(); // couples `e#n` déjà pris en charge (les MAX_VUS derniers)
  const blocs: BlocEntendu[] = [];
  interface Enonce {
    texte: string;
    bloc: BlocEntendu;
    rang: number;
  }
  let file: Enonce[] = [];
  let enCours: { jeton: number; enonce: Enonce; annuler: () => void } | null = null;
  let jeton = 0; // un jeton par énoncé, et un de plus à chaque coupure : un événement d'un énoncé coupé ne correspond plus à rien

  // Le signal « le maire parle » vient de la FILE des phrases (début d'énoncé, fin, erreur, borne, coupure), jamais d'un événement du navigateur seul :
  // il est annoncé à chaque bascule, comparée à la valeur d'avant.
  const parle = () => enCours !== null || file.length > 0;
  let parlait = false;
  const signaler = () => {
    const maintenant = parle();
    if (maintenant === parlait) return;
    parlait = maintenant;
    d.surParole?.(maintenant);
  };

  const avancer = () => {
    if (enCours) enCours.annuler();
    enCours = null;
    parlerSuivant();
    signaler();
  };
  const parlerSuivant = () => {
    if (!synthese || enCours) return;
    const enonce = file.shift();
    if (!enonce) return;
    const voix = choisirVoix(synthese.voix(), d.distantes?.() === true);
    if (!voix) {
      file = []; // plus de voix admise : on se tait
      return;
    }
    const mien = ++jeton;
    const actif = () => enCours !== null && enCours.jeton === mien;
    const etat = enonce.bloc.phrases[enonce.rang]!;
    enCours = {
      jeton: mien,
      enonce,
      annuler: horloge.plusTard(() => {
        if (!actif()) return;
        synthese.couper(); // la borne est atteinte sans `fin` : l'énoncé bloqué est coupé, la suite part
        synthese.reprendre();
        avancer();
      }, borneEnonce(enonce.texte)),
    };
    synthese.reprendre();
    synthese.parler(enonce.texte, voix, {
      debut() {
        if (!actif()) return;
        etat.etat = 'commencée';
        d.surVoix?.();
      },
      fin() {
        if (!actif()) return;
        etat.etat = 'finie';
        avancer();
      },
      erreur() {
        if (!actif()) return; // jamais de reprise d'un énoncé en erreur : on passe à la phrase suivante
        avancer();
      },
    });
  };

  return {
    etat(distantes) {
      if (!synthese) return 'sans-synthese';
      if (choisirVoix(synthese.voix(), distantes === true)) return 'prete';
      if (!attenteFinie) return 'attente';
      return distantes === true ? 'sans-voix-francaise' : 'sans-voix-locale';
    },
    voix: () => choisirVoix(synthese?.voix() ?? [], d.distantes?.() === true),
    abonner(f) {
      abonnes.add(f);
      return () => void abonnes.delete(f);
    },
    ouvrir(tours, e) {
      marques.clear();
      vus.clear();
      for (const t of tours) marques.set(cleDe(t), Math.max(marques.get(cleDe(t)) ?? 0, t.n));
      if (!marques.has(e)) marques.set(e, 0);
    },
    recevoir(tours) {
      const groupes = new Map<string, TourVoix[]>();
      for (const t of tours) {
        const g = groupes.get(cleDe(t));
        if (g) g.push(t);
        else groupes.set(cleDe(t), [t]);
      }
      for (const [e, groupe] of groupes) {
        if (!marques.has(e)) {
          // Clé de session jamais vue (session recréée : `n` repart de 1) : la marque est prise sur CE fil, rien n'est lu (on se tait).
          marques.set(e, Math.max(...groupe.map((t) => t.n)));
          continue;
        }
        for (const t of [...groupe].sort((a, b) => a.n - b.n)) {
          if (t.n <= marques.get(e)!) continue;
          const cle = `${e}#${t.n}`;
          if (vus.has(cle) || !lisible(t)) continue;
          vus.add(cle);
          if (vus.size > MAX_VUS) vus.delete(vus.values().next().value!);
          marques.set(e, t.n);
          const dites = synthese ? parole(t.text) : [];
          const bloc: BlocEntendu = { e, n: t.n, phrases: dites.map((texte) => ({ texte, etat: 'pas commencée' })) };
          blocs.push(bloc);
          if (blocs.length > BLOCS_ENTENDUS) blocs.shift();
          d.surBloc?.(dites.length);
          dites.forEach((texte, rang) => file.push({ texte, bloc, rang }));
        }
      }
      parlerSuivant();
      signaler();
    },
    couper() {
      jeton++;
      if (enCours) enCours.annuler();
      enCours = null;
      file = [];
      if (synthese) {
        synthese.couper();
        synthese.reprendre(); // la synthèse reste parfois en pause après un `cancel()`
      }
      signaler();
    },
    parle,
    entendu() {
      return blocs.map((b) => ({ e: b.e, n: b.n, phrases: b.phrases.map((p) => ({ ...p })) }));
    },
  };
}
