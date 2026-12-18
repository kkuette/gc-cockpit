// Garde de la CI qui construit l'image du cockpit (gc-cockpit#122, temps 1 de #117), jouée par `npm test` : lecture du texte, sans dépendance ni analyseur YAML.
// PROUVE : la FORME de `.gitlab-ci.yml` et de `deploiement/arguments-image.env` : `image-publiee` ne se déclenche que sur la branche par défaut protégée (pipeline de
// poussée), ne pousse que l'étiquette du commit court, ne porte aucun jeton hors de son seul fichier d'authentification ; `image-essai` n'a ni authentification,
// ni destination (`--no-push`) ; ni l'un ni l'autre n'est manuel, ni `allow_failure`, ni sans borne ; une seule ligne kaniko ; les valeurs de kubectl ne vivent
// que dans le fichier d'arguments ; le nettoyage de `.git/config` précède kaniko ; le fichier d'empreinte lu est celui que kaniko écrit ; la mesure de mémoire et de durée est écrite.
// NE PROUVE PAS que la forge accepte le fichier, que la construction passe, que la poussée, l'authentification, l'empreinte ou l'artefact marchent, ni le pic de
// mémoire : c'est le job `image-essai` de la MR, puis le premier pipeline de `main`, qui le disent.
// Ce fichier n'importe pas `garde-des-modules.test.ts` (sa suite serait rejouée ici) : il a son propre lecteur, qui sait composer un job et son job caché.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { RACINE } from './aide.ts';

const CACHE = '.construction-image';
const JOBS = ['image-publiee', 'image-essai'] as const;
const CHEMINS_ESSAI = ['deploiement/Dockerfile', '.dockerignore', 'deploiement/arguments-image.env', '.gitlab-ci.yml'];

const retirerCommentaires = (texte: string): string => texte.split('\n').map((l) => l.replace(/(^|\s)#.*$/, '')).join('\n');

// Les blocs de premier niveau (clé en colonne 0) : le texte du bloc commence par ce qui suit les deux-points sur la ligne de la clé.
function blocs(ci: string): Map<string, string> {
  const rendu = new Map<string, string>();
  let cle: string | null = null;
  let corps: string[] = [];
  const clore = (): void => { if (cle !== null) rendu.set(cle, corps.join('\n')); };
  for (const l of retirerCommentaires(ci).split('\n')) {
    const m = /^(\S[^:]*):(.*)$/.exec(l);
    if (m) { clore(); cle = m[1]!; corps = [m[2]!.trim()]; } else if (cle !== null) corps.push(l);
  }
  clore();
  return rendu;
}

// Les commandes de la liste `cle:` d'un bloc : un élément `- |` donne une commande par ligne, un élément simple ou plié une seule (ses lignes jointes).
function commandes(bloc: string, cle: string): string[] {
  interface Element { marque: string; lignes: string[]; indentation: number }
  const lignes = bloc.split('\n');
  const debut = lignes.findIndex((l) => new RegExp(`^\\s+${cle}:\\s*$`).test(l));
  if (debut < 0) return [];
  const creux = /^(\s*)/.exec(lignes[debut]!)![1]!.length;
  const elements: Element[] = [];
  for (const l of lignes.slice(debut + 1)) {
    if (l.trim() === '') continue;
    const indent = /^(\s*)/.exec(l)![1]!.length;
    if (indent <= creux) break;
    const dernier = elements[elements.length - 1];
    const m = /^\s*- (.*)$/.exec(l);
    if (m && (dernier === undefined || indent <= dernier.indentation)) elements.push({ marque: m[1]!.trim(), lignes: [], indentation: indent });
    else if (dernier !== undefined) dernier.lignes.push(l);
  }
  return elements.flatMap((e) => {
    const bloc = /^[|>][-+]?$/.test(e.marque);
    const corps = e.lignes.map((l) => l.trim()).filter((l) => l !== '');
    if (bloc && e.marque.startsWith('|')) return corps;
    return [[bloc ? '' : e.marque, ...corps].filter((l) => l !== '').join(' ')];
  });
}

interface Definition { texte: string; script: string[]; apres: string[]; propre: string }

// Un job vu composé : le texte du job caché, puis celui du job ; son script remplace `!reference [.construction-image, script]` par le script du caché.
function definition(ci: string, nom: string): Definition | null {
  const b = blocs(ci);
  const propre = b.get(nom);
  if (propre === undefined) return null;
  const etend = /^\s+extends:\s*(\S+)\s*$/m.exec(propre)?.[1];
  const parent = etend === undefined ? undefined : b.get(etend);
  if (etend !== undefined && (etend !== CACHE || parent === undefined)) return null;
  const scriptCache = parent === undefined ? [] : commandes(parent, 'script');
  const script = commandes(propre, 'script').flatMap((c) => (/!reference\s*\[\s*\.construction-image\s*,\s*script\s*\]/.test(c) ? scriptCache : [c]));
  const apres = [...(parent === undefined ? [] : commandes(parent, 'after_script')), ...commandes(propre, 'after_script')];
  return { texte: `${parent ?? ''}\n${propre}`, script: nom === CACHE ? commandes(propre, 'script') : script, apres, propre };
}

const valeur = (texte: string, cle: string): string | undefined => new RegExp(`^\\s+${cle}:\\s*(.*?)\\s*$`, 'm').exec(texte)?.[1];
const memes = (a: string[], b: string[]): boolean => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
// Les lignes d'une clé de job (indentée de deux espaces) : de `  cle:` jusqu'à la prochaine clé du même niveau.
const sousBloc = (propre: string, cle: string): string => {
  const lignes = propre.split('\n');
  const debut = lignes.findIndex((l) => l.startsWith(`  ${cle}:`));
  if (debut < 0) return '';
  const fin = lignes.findIndex((l, i) => i > debut && /^ {0,2}\S/.test(l));
  return lignes.slice(debut, fin < 0 ? undefined : fin).join('\n');
};
const regles = (propre: string): string[] => [...propre.matchAll(/^\s+- if:\s*(.+?)\s*$/gm)].map((m) => m[1]!);
const conjoints = (regle: string): string[] => regle.split(/\s+&&\s+/).map((c) => c.trim());
const LIGNE_KANIKO = '/kaniko/executor';
const MOTS_GLOBAUX = new Set(['image', 'services', 'cache', 'before_script', 'after_script', 'artifacts', 'retry', 'timeout', 'interruptible', 'tags']);

// Tout ce qui ne va pas dans `.gitlab-ci.yml` et le fichier d'arguments : liste vide quand tout va bien. Chaque message commence par le numéro de la vérification.
function problemes(ci: string, args: string): string[] {
  const p: string[] = [];
  const b = blocs(ci);
  const caché = definition(ci, CACHE);
  const defs = new Map<string, Definition | null>(JOBS.map((n) => [n, definition(ci, n)]));
  for (const [nom, d] of [[CACHE, caché], ...defs] as [string, Definition | null][]) {
    if (d === null) p.push(`V20 le job \`${nom}\` manque, ou son \`extends\` ne nomme pas \`${CACHE}\``);
  }
  // V21 : la forge lit un job nommé comme un mot-clé global (`image:`, `services:`…) comme ce mot-clé, et refuse le fichier quand `default:` existe aussi (constaté sur
  // la forge de la maison au pipeline de la MR de #122 : « image is defined in top-level and `default:` entry »). Aucun essai du dépôt ne le voyait.
  for (const cle of b.keys()) {
    if (MOTS_GLOBAUX.has(cle)) p.push(`V21 le job \`${cle}\` porte le nom d'un mot-clé global de la CI : la forge refuserait le fichier`);
  }
  const image = defs.get('image-publiee') ?? null;
  const essai = defs.get('image-essai') ?? null;
  if (caché === null || image === null || essai === null) return p;
  const sans = retirerCommentaires(ci);
  const imagePropre = b.get('image-publiee')!;
  const essaiPropre = b.get('image-essai')!;

  // V1
  const etapes = (b.get('stages') ?? '').replace(/[[\]]/g, '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  if (etapes.indexOf('verifier') < 0 || etapes.indexOf('image') <= etapes.indexOf('verifier')) p.push('V1 `stages:` doit contenir `verifier` puis `image`');
  for (const [nom, d] of [['image-publiee', image], ['image-essai', essai]] as const) {
    if (!/^\s+stage:\s*image\s*$/m.test(d.texte)) p.push(`V1 le job \`${nom}\` doit être du stage \`image\``);
  }

  // V2
  const reglesImage = regles(imagePropre);
  if (reglesImage.length !== 1) p.push(`V2 \`image-publiee\` doit avoir une seule règle \`if:\` (il en a ${reglesImage.length})`);
  else {
    const attendus = ['$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH', '$CI_COMMIT_REF_PROTECTED == "true"', '$CI_PIPELINE_SOURCE == "push"'];
    if (reglesImage[0]!.includes('||') || !memes(conjoints(reglesImage[0]!), attendus)) p.push(`V2 la règle d'\`image-publiee\` doit être exactement : ${attendus.join(' && ')}`);
  }
  if (/^\s+(changes|when):/m.test(sousBloc(imagePropre, 'rules'))) p.push('V2 `image-publiee` n\'a ni `changes:` ni `when:`');

  // V3 : `image-essai` vit dans la pipeline de MR (#123 : plus de pipeline de branche hors `main`).
  const reglesEssai = regles(essaiPropre);
  if (reglesEssai.length !== 1) p.push(`V3 \`image-essai\` doit avoir une seule règle \`if:\` (il en a ${reglesEssai.length})`);
  else if (!memes(conjoints(reglesEssai[0]!), ['$CI_PIPELINE_SOURCE == "merge_request_event"', '$CI_MERGE_REQUEST_SOURCE_BRANCH_NAME != $CI_DEFAULT_BRANCH', '$CI_MERGE_REQUEST_SOURCE_BRANCH_PROTECTED != "true"'])) {
    p.push('V3 la règle d\'`image-essai` doit être : une pipeline de MR, branche source ni la branche par défaut ni protégée');
  }
  const chemins = /^\s+paths:\s*\[(.*)\]\s*$/m.exec(essaiPropre)?.[1]?.split(',').map((s) => s.trim()) ?? [];
  if (!memes(chemins, CHEMINS_ESSAI)) p.push(`V3 \`changes\` d'\`image-essai\` doit lister exactement : ${CHEMINS_ESSAI.join(', ')}`);
  if (valeur(essaiPropre, 'compare_to') !== 'refs/heads/main') p.push('V3 `compare_to` d\'`image-essai` doit être `refs/heads/main`');
  if (/CI_COMMIT_BRANCH|CI_COMMIT_REF_PROTECTED/.test(essaiPropre)) p.push('V3 `image-essai` n\'emploie ni `CI_COMMIT_BRANCH` ni `CI_COMMIT_REF_PROTECTED` (absentes d\'une pipeline de MR)');

  // V4
  for (const [nom, d] of [['image-publiee', image], ['image-essai', essai]] as const) {
    if (/^\s+allow_failure:/m.test(d.texte)) p.push(`V4 \`${nom}\` ne doit pas porter \`allow_failure\``);
    if (/^\s+when:\s*manual/m.test(d.texte) || /^\s+when:\s*manual/m.test(sans.slice(sans.indexOf(`${nom}:`)))) p.push(`V4 \`${nom}\` ne doit pas être manuel`);
    if (/^\s+needs:/m.test(d.texte)) p.push(`V4 \`${nom}\` ne doit pas porter \`needs:\``);
    if (/^\s+(only|except):/m.test(d.texte)) p.push(`V4 \`${nom}\` n'emploie ni \`only:\` ni \`except:\``);
  }

  // V5
  if (!/^\s+name:\s*gcr\.io\/kaniko-project\/executor:v\d+\.\d+\.\d+-debug\s*$/m.test(caché.texte)) p.push('V5 l\'image du job caché doit être gcr.io/kaniko-project/executor:vX.Y.Z-debug (version exacte, variante à shell)');
  if (!/^\s+entrypoint:\s*\[""\]\s*$/m.test(caché.texte)) p.push('V5 le job caché doit vider l\'`entrypoint`');
  for (const [nom, d] of [['image-publiee', image], ['image-essai', essai]] as const) if (/^\s+services:|privileged/m.test(d.texte)) p.push(`V5 \`${nom}\` n'a ni \`services:\` ni privilège`);

  // V6
  if (!/^\s+inherit:\s*$/m.test(caché.texte) || valeur(caché.texte, 'default') !== 'false') p.push('V6 le job caché doit porter `inherit: default: false`');
  for (const [nom, d] of [['image-publiee', image], ['image-essai', essai]] as const) if (/^\s+cache:/m.test(d.texte)) p.push(`V6 \`${nom}\` ne doit pas avoir de \`cache:\``);
  const toutesLesCommandes = [...b.keys()].flatMap((cle) => commandes(b.get(cle)!, 'script'));
  const kaniko = toutesLesCommandes.filter((c) => c.includes(LIGNE_KANIKO));
  if (kaniko.length !== 1 || !/--cache=false(\s|$)/.test(kaniko[0] ?? '')) p.push('V6 la ligne kaniko doit porter `--cache=false`');

  // V22 : sans `--ignore-path /workspace`, kaniko défait le répertoire de travail du conteneur et l'`after_script` (la mesure) ne démarre pas (REQ-008)
  if (kaniko.length === 1 && !/--ignore-path \/workspace(\s|$)/.test(kaniko[0] ?? '')) p.push('V22 la ligne kaniko doit porter `--ignore-path /workspace` (sinon la mesure de fin de job ne part pas)');
  // V7
  if (kaniko.length !== 1) p.push(`V7 la ligne kaniko doit apparaître une seule fois dans le fichier (${kaniko.length})`);
  else {
    const k = kaniko[0]!;
    const exige = ['--context "$CI_PROJECT_DIR"', 'deploiement/Dockerfile', '--label "org.opencontainers.image.revision=$CI_COMMIT_SHA"', '--label "org.opencontainers.image.created=$CI_PIPELINE_CREATED_AT"', '$KANIKO_SORTIE'];
    for (const e of exige) if (!k.includes(e)) p.push(`V7 la ligne kaniko doit contenir ${e}`);
  }

  // V8
  const sortieImage = valeur(imagePropre, 'KANIKO_SORTIE');
  if (sortieImage === undefined || !/^--destination \$CI_REGISTRY_IMAGE:\$CI_COMMIT_SHORT_SHA --digest-file \S+$/.test(sortieImage)) p.push('V8 `KANIKO_SORTIE` d\'`image-publiee` doit être `--destination $CI_REGISTRY_IMAGE:$CI_COMMIT_SHORT_SHA --digest-file <fichier>`');
  if (valeur(essaiPropre, 'KANIKO_SORTIE') !== '--no-push') p.push('V8 `KANIKO_SORTIE` d\'`image-essai` doit être exactement `--no-push`');
  for (const m of sans.matchAll(/--destination\s+(\S+)/g)) if (!m[1]!.endsWith(':$CI_COMMIT_SHORT_SHA')) p.push(`V8 une destination ne se termine pas par :$CI_COMMIT_SHORT_SHA (${m[1]})`);
  if (/:(latest|main|stable)(\s|$|-)/m.test(sans)) p.push('V8 aucune étiquette mobile (latest, main, stable)');

  // V9
  if (/CI_REGISTRY_PASSWORD|CI_JOB_TOKEN|CI_REGISTRY_USER|\.docker\/config\.json|--destination|--digest-file/.test(essai.texte)) p.push('V9 `image-essai` ne porte ni jeton, ni identifiant, ni fichier d\'authentification, ni destination');
  if (/^\s+before_script:/m.test(essai.texte)) p.push('V9 `image-essai` n\'a pas de `before_script`');

  // V10
  const toutes = [...b.keys()].flatMap((cle) => ['script', 'before_script', 'after_script'].flatMap((s) => commandes(b.get(cle)!, s)));
  if (toutes.some((c) => /\bset\s+(-\w*x|-o\s+xtrace)/.test(c) || /\bprintenv\b/.test(c) || c === 'env')) p.push('V10 ni `set -x`, ni `printenv`, ni `env` seul');
  if (toutes.some((c) => /\b(cat|echo)\b[^|;&]*(CI_REGISTRY_PASSWORD|CI_JOB_TOKEN|\.docker\/config\.json)/.test(c))) p.push('V10 aucun affichage du jeton ni du fichier d\'authentification');
  const jeton = toutes.filter((c) => c.includes('CI_REGISTRY_PASSWORD'));
  if (jeton.length > 1 || jeton.some((c) => !c.includes('> /kaniko/.docker/config.json')) || (jeton.length === 1 && !commandes(imagePropre, 'before_script').includes(jeton[0]!))) {
    p.push('V10 `CI_REGISTRY_PASSWORD` ne doit apparaître que dans la ligne qui écrit /kaniko/.docker/config.json, dans le `before_script` d\'`image-publiee`');
  }

  // V11
  if (valeur(imagePropre, 'interruptible') !== 'false') p.push('V11 `image-publiee` doit être `interruptible: false`');
  for (const [nom, d] of [['image-publiee', image], ['image-essai', essai]] as const) if (!/^\s+timeout:\s*\d+ (minutes|hours)\s*$/m.test(d.texte)) p.push(`V11 \`${nom}\` doit avoir un \`timeout:\` borné`);

  // V12
  if (valeur(caché.texte, 'KUBERNETES_MEMORY_LIMIT') === undefined || valeur(caché.texte, 'KUBERNETES_MEMORY_REQUEST') === undefined) p.push('V12 le job caché doit déclarer KUBERNETES_MEMORY_LIMIT et KUBERNETES_MEMORY_REQUEST');
  if (/KUBERNETES_\w*VOLUME|^\s+volumes:/m.test(sans)) p.push('V12 aucun volume demandé');

  // V13
  const apres = caché.apres.join('\n');
  if (!/memory\.peak/.test(apres) || !/memory\.max_usage_in_bytes/.test(apres) || !/non lu/.test(apres) || !/debut-du-job/.test(apres) || !/date \+%s/.test(apres) || /date -d/.test(sans)) {
    p.push('V13 l\'`after_script` doit lire memory.peak et memory.max_usage_in_bytes, dire « non lu » et écrire une durée tirée de /kaniko/debut-du-job et de `date +%s` (jamais `date -d`)');
  }

  // V14
  const scriptCache = caché.script;
  for (const cle of ['KUBECTL_VERSION', 'KUBECTL_SHA256']) {
    const lectures = scriptCache.filter((c) => c.includes(`'s/^${cle}=//p' deploiement/arguments-image.env`));
    if (lectures.length !== 1) p.push(`V14 ${cle} doit être lu une fois dans deploiement/arguments-image.env`);
    if (!kaniko.some((c) => c.includes(`--build-arg "${cle}=$${cle}"`))) p.push(`V14 ${cle} doit passer par --build-arg "${cle}=$${cle}"`);
    if (!scriptCache.some((c) => c.startsWith(`test -n "$${cle}" ||`))) p.push(`V14 la construction doit s'arrêter si ${cle} est vide`);
  }
  // V14 : les images de la CI peuvent être épinglées par leur empreinte (`@sha256:…`, règle 13) ; aucune valeur de kubectl en dur.
  const sansKaniko = sans.replace(/executor:v\d+\.\d+\.\d+-debug/g, '').replace(/@sha256:[0-9a-f]{64}/g, '');
  if (/\bv\d+\.\d+\.\d+\b/.test(sansKaniko) || /\b[0-9a-f]{64}\b/.test(sansKaniko)) p.push('V14 aucune valeur de kubectl (version, empreinte) en dur dans .gitlab-ci.yml');
  for (const [nom, propre] of [['image-publiee', imagePropre], ['image-essai', essaiPropre]]) if (/KUBECTL_/.test(propre)) p.push(`V14 \`KUBECTL_\` n'apparaît que dans le job caché (vu dans \`${nom}\`)`);

  // V15
  const lignesArgs = args.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));
  const paires = lignesArgs.map((l) => /^([A-Z0-9_]+)=(\S*)$/.exec(l));
  if (paires.some((m) => m === null) || !memes(paires.map((m) => m?.[1] ?? '?'), ['KUBECTL_VERSION', 'KUBECTL_SHA256'])) p.push('V15 le fichier d\'arguments a exactement les clés KUBECTL_VERSION et KUBECTL_SHA256, une fois chacune, `CLE=valeur`');
  else {
    const dict = new Map(paires.map((m) => [m![1]!, m![2]!]));
    if (!/^v\d+\.\d+\.\d+$/.test(dict.get('KUBECTL_VERSION')!)) p.push('V15 KUBECTL_VERSION doit être de la forme vX.Y.Z');
    if (!/^[0-9a-f]{64}$/.test(dict.get('KUBECTL_SHA256')!)) p.push('V15 KUBECTL_SHA256 doit être 64 chiffres hexadécimaux');
  }

  // V16
  const iSed = scriptCache.findIndex((c) => /\bsed -i\b.*\.git\/config/.test(c));
  const iKaniko = scriptCache.findIndex((c) => c.includes(LIGNE_KANIKO));
  const iGrep = scriptCache.findIndex((c) => /\bgrep\b.*\.git\/config/.test(c));
  if (iSed < 0 || iKaniko < 0 || iSed > iKaniko) p.push('V16 le nettoyage de `.git/config` doit précéder la ligne kaniko');
  if (iGrep < 0 || iGrep > iKaniko || !/\bgrep -q/.test(scriptCache[iGrep]!)) p.push('V16 la vérification de `.git/config` doit précéder kaniko et être muette (`grep -q`)');

  // V17
  for (const [nom, d] of [['image-publiee', image], ['image-essai', essai]] as const) if (/\bkubectl\b|\bcurl\b|\bwget\b|^\s+services:/m.test(d.texte + '\n' + d.script.join('\n'))) p.push(`V17 \`${nom}\` n'appelle ni kubectl, ni curl, ni wget, ni service`);

  // V18
  if (!/^\s+paths:\s*\[image-publiee\.txt\]\s*$/m.test(/artifacts:[\s\S]*$/.exec(imagePropre)?.[0] ?? '') || valeur(imagePropre, 'expire_in') === undefined) p.push('V18 `image-publiee` publie `image-publiee.txt` seul, avec `expire_in:`');
  const iKanikoImage = image.script.findIndex((c) => c.includes(LIGNE_KANIKO));
  const iEcho = image.script.findIndex((c) => c.startsWith('echo "empreinte : '));
  if (iKanikoImage < 0 || iEcho <= iKanikoImage) p.push('V18 `image-publiee` doit afficher « empreinte : » après la ligne kaniko');

  // Le fichier où kaniko écrit l'empreinte est celui que le job lit : deux chemins écrits à la main, que rien d'autre ne lie.
  const fichierEcrit = /--digest-file (\S+)/.exec(sortieImage ?? '')?.[1];
  const fichierLu = image.script.map((c) => /^read -r EMPREINTE < (\S+)( \|\| true)?$/.exec(c)?.[1]).find((f) => f !== undefined);
  if (fichierEcrit === undefined || fichierLu !== fichierEcrit) p.push('V18 `image-publiee` doit lire l\'empreinte dans le fichier que kaniko écrit (`--digest-file`)');
  // L'artefact sert à poser l'image par empreinte : une empreinte mal lue ne s'y écrit pas, le job tombe avant.
  const iForme = image.script.findIndex((c) => c.includes("grep -qE '^sha256:[0-9a-f]{64}$'") && /\|\| \{.*exit 1; \}$/.test(c));
  const iArtefact = image.script.findIndex((c) => c.includes('image-publiee.txt'));
  if (iForme < 0 || iArtefact < 0 || iForme > iArtefact) p.push('V18 `image-publiee` doit juger la forme de l\'empreinte (sha256 et 64 chiffres hexadécimaux, sinon échec) avant d\'écrire `image-publiee.txt`');

  // V19
  if (/service-/.test(sans)) p.push('V19 la CI ne pose jamais d\'étiquette `service-…`');
  return p;
}

const CI = readFileSync(join(RACINE, '.gitlab-ci.yml'), 'utf8');
const ARGS = readFileSync(join(RACINE, 'deploiement', 'arguments-image.env'), 'utf8');

// Une copie fabriquée du texte réel : l'ancre doit exister (sinon l'essai ne prouverait rien).
const remplacer = (texte: string, avant: string, apres: string, tout = false): string => {
  assert.ok(texte.includes(avant), `ancre absente du texte réel : ${avant}`);
  return tout ? texte.split(avant).join(apres) : texte.replace(avant, () => apres);
};
const inserer = (ci: string, apresLigne: string, ligne: string): string => remplacer(ci, apresLigne, `${apresLigne}\n${ligne}`);
const SED = "    - |\n      sed -i -e 's#://[^/@ ]*@#://#' -e '/[Ee]xtra[Hh]eader/d' .git/config\n";
const DEBUT = '    - date +%s > /kaniko/debut-du-job';

describe('la CI de l\'image du cockpit (#122)', () => {
  it('E-1 : le fichier réel et ses arguments ne posent aucun problème', () => {
    assert.deepEqual(problemes(CI, ARGS), []);
  });

  it('E-2 : les jobs de vérification existent toujours, du stage `verifier`, sans règle, sans échec permis, sans manuel', () => {
    const b = blocs(CI);
    for (const nom of ['lint', 'tests', 'modules-isoles', 'construction']) {
      const bloc = b.get(nom);
      assert.ok(bloc !== undefined, `le job ${nom} manque`);
      assert.match(bloc, /^\s+stage:\s*verifier\s*$/m, nom);
      assert.doesNotMatch(bloc, /^\s+(rules|allow_failure):|^\s+when:\s*manual/m, nom);
    }
    assert.ok(b.has('default'));
  });

  const defauts: { nom: string; muter: (ci: string, args: string) => [string, string]; attendu: string }[] = [
    { nom: 'E-3 destination `:latest`', attendu: 'V8', muter: (ci, a) => [remplacer(ci, '$CI_REGISTRY_IMAGE:$CI_COMMIT_SHORT_SHA --digest-file', '$CI_REGISTRY_IMAGE:latest --digest-file'), a] },
    { nom: 'E-4 destination `:main`', attendu: 'V8', muter: (ci, a) => [remplacer(ci, '$CI_REGISTRY_IMAGE:$CI_COMMIT_SHORT_SHA --digest-file', '$CI_REGISTRY_IMAGE:main --digest-file'), a] },
    { nom: 'E-5 `allow_failure: true` dans image-essai', attendu: 'V4', muter: (ci, a) => [inserer(ci, 'image-essai:\n  extends: .construction-image', '  allow_failure: true'), a] },
    { nom: 'E-6 `when: manual` dans image-publiee', attendu: 'V4', muter: (ci, a) => [inserer(ci, 'image-publiee:\n  extends: .construction-image', '  when: manual'), a] },
    { nom: 'E-7 `needs: []` dans image-publiee', attendu: 'V4', muter: (ci, a) => [inserer(ci, 'image-publiee:\n  extends: .construction-image', '  needs: []'), a] },
    { nom: 'E-8 règle d\'image-publiee élargie à toute branche', attendu: 'V2', muter: (ci, a) => [remplacer(ci, '- if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH && $CI_COMMIT_REF_PROTECTED == "true" && $CI_PIPELINE_SOURCE == "push"', '- if: $CI_COMMIT_BRANCH'), a] },
    { nom: 'E-9 conjoint `$CI_COMMIT_REF_PROTECTED` retiré', attendu: 'V2', muter: (ci, a) => [remplacer(ci, ' && $CI_COMMIT_REF_PROTECTED == "true" && $CI_PIPELINE_SOURCE == "push"', ' && $CI_PIPELINE_SOURCE == "push"'), a] },
    { nom: 'E-10 `|| $CI_PIPELINE_SOURCE == "schedule"` ajouté', attendu: 'V2', muter: (ci, a) => [remplacer(ci, '$CI_PIPELINE_SOURCE == "push"', '$CI_PIPELINE_SOURCE == "push" || $CI_PIPELINE_SOURCE == "schedule"'), a] },
    { nom: 'E-11 `--no-push` retiré d\'image-essai', attendu: 'V8', muter: (ci, a) => [remplacer(ci, 'KANIKO_SORTIE: --no-push', 'KANIKO_SORTIE: --cache-ttl=1h'), a] },
    { nom: 'E-12 `CI_REGISTRY_PASSWORD` dans image-essai', attendu: 'V9', muter: (ci, a) => [inserer(ci, 'image-essai:\n  extends: .construction-image', '  before_script:\n    - echo "$CI_REGISTRY_PASSWORD" > /tmp/j'), a] },
    { nom: 'E-13 `CI_JOB_TOKEN` dans le job caché', attendu: 'V9', muter: (ci, a) => [inserer(ci, DEBUT, '    - test -n "$CI_JOB_TOKEN"'), a] },
    { nom: 'E-14 `set -x` ajouté au script', attendu: 'V10', muter: (ci, a) => [inserer(ci, DEBUT, '    - set -x'), a] },
    { nom: 'E-15 `cat /kaniko/.docker/config.json` ajouté', attendu: 'V10', muter: (ci, a) => [inserer(ci, DEBUT, '    - cat /kaniko/.docker/config.json'), a] },
    { nom: 'E-16 `cache:` rétabli dans le job caché', attendu: 'V6', muter: (ci, a) => [inserer(ci, '.construction-image:\n  stage: image', '  cache:\n    paths: [.npm/]'), a] },
    { nom: 'E-17 `inherit` retiré', attendu: 'V6', muter: (ci, a) => [remplacer(ci, '  inherit:\n    default: false', ''), a] },
    { nom: 'E-18 `--cache=false` retiré', attendu: 'V6', muter: (ci, a) => [remplacer(ci, '--cache=false $KANIKO_SORTIE', '$KANIKO_SORTIE'), a] },
    { nom: 'E-19 image kaniko `:latest`', attendu: 'V5', muter: (ci, a) => [remplacer(ci, 'executor:v1.23.2-debug', 'executor:latest'), a] },
    { nom: 'E-20 image kaniko sans `-debug`', attendu: 'V5', muter: (ci, a) => [remplacer(ci, 'executor:v1.23.2-debug', 'executor:v1.23.2'), a] },
    { nom: 'E-21 `interruptible: false` retiré d\'image-publiee', attendu: 'V11', muter: (ci, a) => [remplacer(ci, '  interruptible: false', '  interruptible: true'), a] },
    { nom: 'E-22 `timeout` retiré du job caché', attendu: 'V11', muter: (ci, a) => [remplacer(ci, '  timeout: 30 minutes', ''), a] },
    { nom: 'E-23 version de kubectl en dur dans .gitlab-ci.yml', attendu: 'V14', muter: (ci, a) => [inserer(ci, DEBUT, '    - echo v1.99.9'), a] },
    { nom: 'E-24 fichier d\'arguments sans KUBECTL_SHA256', attendu: 'V15', muter: (ci, a) => [ci, a.split('\n').filter((l) => !l.startsWith('KUBECTL_SHA256')).join('\n')] },
    { nom: 'E-25 `kubectl version` ajouté au script', attendu: 'V17', muter: (ci, a) => [inserer(ci, DEBUT, '    - kubectl version'), a] },
    { nom: 'E-26 nettoyage de `.git/config` déplacé après kaniko', attendu: 'V16', muter: (ci, a) => {
      const sans = remplacer(ci, SED, '    - |\n');
      return [remplacer(sans, '      --ignore-path /workspace --cache=false $KANIKO_SORTIE', `      --ignore-path /workspace --cache=false $KANIKO_SORTIE\n    - sed -i -e 's#a#b#' .git/config`), a];
    } },
    { nom: 'E-27 `grep` de vérification sans `-q`', attendu: 'V16', muter: (ci, a) => [remplacer(ci, 'if grep -qiE', 'if grep -iE'), a] },
    { nom: 'E-28 `after_script` sans `memory.peak`', attendu: 'V13', muter: (ci, a) => [remplacer(ci, 'memory.peak', 'memoire.pic', true), a] },
    { nom: 'E-29 artefact `config.json` ajouté', attendu: 'V18', muter: (ci, a) => [remplacer(ci, 'paths: [image-publiee.txt]', 'paths: [image-publiee.txt, /kaniko/.docker/config.json]'), a] },
    { nom: 'E-35 lecture de l\'empreinte dans un autre fichier que celui de `--digest-file`', attendu: 'V18', muter: (ci, a) => [remplacer(ci, 'read -r EMPREINTE < /kaniko/empreinte', 'read -r EMPREINTE < /kaniko/autre'), a] },
    { nom: 'E-36 forme de l\'empreinte non jugée avant l\'artefact', attendu: 'V18', muter: (ci, a) => [ci.split('\n').filter((l) => !l.includes("grep -qE '^sha256:")).join('\n'), a] },
    { nom: 'E-30 job `image-essai` retiré', attendu: 'V20', muter: (ci, a) => [ci.slice(0, ci.indexOf('image-essai:\n  extends')), a] },
    { nom: 'E-34 `--ignore-path /workspace` retiré', attendu: 'V22', muter: (ci, a) => [remplacer(ci, '--ignore-path /workspace --cache=false', '--cache=false'), a] },
    { nom: 'E-31 `changes` élargi à `**/*`', attendu: 'V3', muter: (ci, a) => [remplacer(ci, 'paths: [deploiement/Dockerfile, .dockerignore, deploiement/arguments-image.env, .gitlab-ci.yml]', 'paths: ["**/*"]'), a] },
    { nom: 'E-37 conjoint « branche source non par défaut » retiré d\'image-essai', attendu: 'V3', muter: (ci, a) => [remplacer(ci, ' && $CI_MERGE_REQUEST_SOURCE_BRANCH_NAME != $CI_DEFAULT_BRANCH', ''), a] },
    { nom: 'E-38 conjoint « branche source non protégée » retiré d\'image-essai', attendu: 'V3', muter: (ci, a) => [remplacer(ci, ' && $CI_MERGE_REQUEST_SOURCE_BRANCH_PROTECTED != "true"', ''), a] },
    { nom: 'E-39 règle de branche d\'image-essai rétablie', attendu: 'V3', muter: (ci, a) => [remplacer(ci, '$CI_PIPELINE_SOURCE == "merge_request_event" && $CI_MERGE_REQUEST_SOURCE_BRANCH_NAME != $CI_DEFAULT_BRANCH && $CI_MERGE_REQUEST_SOURCE_BRANCH_PROTECTED != "true"', '$CI_COMMIT_BRANCH && $CI_COMMIT_BRANCH != $CI_DEFAULT_BRANCH && $CI_COMMIT_REF_PROTECTED != "true"'), a] },
    { nom: 'E-33 job nommé `image` (mot-clé global de la CI)', attendu: 'V21', muter: (ci, a) => [remplacer(ci, '\nimage-publiee:\n  extends', '\nimage:\n  extends'), a] },
  ];
  for (const d of defauts) {
    it(`${d.nom} : la garde le voit (${d.attendu})`, () => {
      const [ci, args] = d.muter(CI, ARGS);
      const vus = problemes(ci, args);
      assert.ok(vus.some((m) => m.startsWith(d.attendu)), `aucun message ${d.attendu} ; vu : ${JSON.stringify(vus)}`);
    });
  }

  it('E-32 : un commentaire qui dit « jamais allow_failure, jamais set -x » n\'est pas un défaut', () => {
    const ci = inserer(inserer(CI, 'image-publiee:\n  extends: .construction-image', '  # jamais allow_failure: true, jamais when: manual, jamais needs: [], jamais set -x, jamais :latest'), DEBUT, '    # set -x et cat /kaniko/.docker/config.json sont interdits');
    assert.deepEqual(problemes(ci, ARGS), []);
  });
});
