// Écrans du terminal du maire, retranscrits de ce que Claude Code 2.1.322 affiche (relevé sur une session jetable, 100 colonnes, gc-cockpit#74).
// Contenus inventés : le lien du /login est un exemple coupé à la largeur du terminal, comme la CLI le coupe.
export const LARGEUR = 100;
const F = '─'.repeat(LARGEUR);
const join = (...l: string[]) => l.join('\n');

export const LIEN_LONG = 'https://exemple.invalid/oauth/authorize?code=true&client_id=00000000-0000-0000-0000-000000000000&response_type=code&redirect_uri=https%3A%2F%2Fexemple.invalid%2Fcallback&scope=user%3Aprofile+user%3Ainference&state=etat-inventé-0123456789';
// Coupé en morceaux de la largeur exacte, le dernier plus court, chacun commençant en colonne 0.
export const lienCoupe = (lien = LIEN_LONG, largeur = LARGEUR): string[] => {
  const r: string[] = [];
  for (let i = 0; i < lien.length; i += largeur) r.push(lien.slice(i, i + largeur));
  return r;
};

export const SAISIE = join('● Voilà, c’est fait.', '', F, '❯ ', F, '  ⏵⏵ bypass permissions on (shift+tab to cycle)');
export const SAISIE_TEXTE = join('● Voilà.', '', F, '❯ un message à moitié tapé', F, '  ⏵⏵ bypass permissions on (shift+tab to cycle)');
export const TOUR_EN_COURS = join('● Je regarde.', '', '✻ Réflexion… (12s · esc to interrupt)', '', F, '❯ ', F, '  ⏵⏵ bypass permissions on (shift+tab to cycle)');
// Une commande au premier plan pendant un tour (#110). FORME DÉDUITE du code embarqué de 2.1.322, NON RELEVÉE à l'écran : l'aide « ctrl+b ctrl+b
// to run in background » (le préfixe de tmux doublé, sous tmux). Une forme différente ne peut que laisser le geste « Passer en tâche de fond » inactif.
export const PREMIER_PLAN = join('● Je lance la commande.', '', '  ⏺ Bash(sleep 300)', '    ⎿  Running… (12s · ctrl+b ctrl+b to run in background)', '', '✻ Réflexion… (12s · esc to interrupt)', '', F, '❯ ', F, '  ⏵⏵ bypass permissions on (shift+tab to cycle)');
// Un seul filet, le pied « Esc to interrupt » dans l'état : jamais un écran interactif sans pied d'écran de dialogue.
export const FILET_SEUL = join('● Sortie d’un outil.', F, '  esc to interrupt');

export const MODEL = join(
  F,
  ' Select model',
  ' Switch between Claude models. Applies to this session and future Claude Code sessions.',
  '',
  '   1. Default (recommended)   Modèle inventé · Usage normal',
  ' ❯ 2. Modèle deux ✔            Plus lent, plus fin',
  '   3. Modèle trois             Rapide',
  '',
  ' Enter to set as default · s to use this session only · Esc to cancel',
);
export const MODEL_APRES_FLECHE = MODEL.replace('❯ 2. Modèle deux ✔ ', '  2. Modèle deux ✔ ').replace('  3. Modèle trois  ', '❯ 3. Modèle trois  ');

export const CONFIG = join(
  F,
  '  Settings   Status   Config   Usage   Stats',
  '',
  ' ╭' + '─'.repeat(LARGEUR - 4) + '╮',
  ' │ ⌕ Search settings…' + ' '.repeat(LARGEUR - 24) + '│',
  ' ╰' + '─'.repeat(LARGEUR - 4) + '╯',
  '',
  ' ❯ Auto-compact                      true',
  '   Verbose output                    false',
  '',
  '  Type to filter · Enter/↓ to select · ↑ to tabs · Esc to clear',
);
export const CONFIG_LISTE = CONFIG.replace('Type to filter · Enter/↓ to select · ↑ to tabs · Esc to clear', 'Enter/Space to change · / to search · Esc to close');

export const LOGIN_CHOIX = join(F, ' Login', '', ' Select login method:', '', ' ❯ 1. Compte exemple A', '   2. Compte exemple B', '   3. Fournisseur exemple', '', ' Esc to cancel');
export const LOGIN_LIEN = join(
  F,
  ' Login',
  '',
  " Browser didn't open? Use the url below to sign in (c to copy)",
  '',
  ...lienCoupe(),
  '',
  ' Paste code here if prompted >',
  '',
  ' Esc to cancel',
);
export const ACCUEIL = join(F, ' Welcome', '', ' ❯ 1. Thème sombre', '   2. Thème clair', '', ' Press Enter to continue…');

export const QUESTION = join('● Une question pour toi.', '', F, ' Laquelle ?', '', ' ❯ 1. Option A', '   2. Option B', '', ' Enter to select · ↑/↓ to navigate · Esc to cancel');
export const INVITE = join('● Je lance une commande.', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel');
export const ENQUETE = join('● Fini.', '', ' How is Claude doing this session? (optional)', ' 1: Bad    2: ' + 'Fine   3: Good   0: ' + 'Dismiss', '', F, '❯ ', F);
export const RETOUR_ARRIERE = join(' Rewind', '', ' Restore the code and/or conversation to the point before…', '', ' ❯ (current)', '   un message inventé', '', ' Enter to continue · Esc to cancel');
export const SANS_PIED = join('● Un écran inconnu', '', ' sans zone de saisie ni pied d’aide', '');

// ── Formes de #110 : « forme supposée » = inventée d'après le code embarqué ou le comportement attendu, jamais relevée à l'écran. ──
// Redessin transitoire : une capture prise entre deux saisies, la zone de saisie pas encore retracée (forme supposée).
export const TRANSITOIRE = join('● Voilà, c’est fait.', '');
// Démarrage du programme : bannière, prompt pas encore tracé (forme supposée).
export const DEMARRAGE = join('✻ Bienvenue dans le programme du maire', '', '  /help pour l’aide', '  cwd : /tmp/projet-a');
// Compaction : le tour se redessine avec son indication, la saisie est tracée (forme supposée) ; sans filets, « esc to interrupt » l'exclut aussi.
export const COMPACTION = join('✻ Compacting conversation… (8s · esc to interrupt)', '', F, '❯ ', F, '  ⏵⏵ bypass permissions on (shift+tab to cycle)');
export const COMPACTION_SANS_FILETS = join('✻ Compacting conversation… (8s · esc to interrupt)', '');
// Programme sorti, terminal rendu au shell (forme supposée).
export const SHELL = join('utilisateur@machine-a:~/projet-a$ ');
// Autocomplétion au-dessus du prompt : les deux filets restent à l'écran (forme supposée) → « saisie normale ».
export const AUTOCOMPLETE = join('● Voilà.', '', F, '❯ /mo', F, '  /model    Set the AI model', '  /modèle-a  Commande factice');
