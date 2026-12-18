#!/usr/bin/env node
// Faux `questions-du-maire` des tests : le contrat du ticket (gc-cockpit#60) contre le fichier désigné par QUESTIONS_DONNEES.
//   etat --json                          → une ligne JSON
//   valider <n> [--lettre L] --ecran cockpit, le commentaire sur l'entrée standard
//        → 0 (question rangée, JSON), 3 (plus en attente), 2 (lettre inconnue / rien), 1 (autre)
// Commandes d'essai : FAUX_JOURNAL (une ligne JSON par appel : argv et entrée standard), FAUX_PID (écrit le pid), FAUX_CODE (code forcé),
// FAUX_ENV (une ligne JSON par appel : la valeur de QUESTIONS_MAIRE, `null` si la variable n'est pas posée), FAUX_ATTENTE_MS (dort avant de répondre), FAUX_SANS_LIRE (ne lit pas l'entrée), FAUX_GROS (imprime plus que le plafond), FAUX_ECOUTE=0 (le maire n'écoute pas).
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const env = process.env;
const argv = process.argv.slice(2);
const fichier = env.QUESTIONS_DONNEES;
const lire = () => JSON.parse(readFileSync(fichier, 'utf8'));
const ecoute = env.FAUX_ECOUTE !== '0';
const sortir = (code, erreur) => {
  if (erreur) process.stderr.write(`${erreur}\n`);
  process.exit(code);
};

if (env.FAUX_PID) writeFileSync(env.FAUX_PID, String(process.pid));
let entree = '';
if (!env.FAUX_SANS_LIRE) {
  process.stdin.setEncoding('utf8');
  for await (const c of process.stdin) entree += c;
}
if (env.FAUX_JOURNAL) appendFileSync(env.FAUX_JOURNAL, `${JSON.stringify({ argv, entree })}\n`);
if (env.FAUX_ENV) appendFileSync(env.FAUX_ENV, `${JSON.stringify({ maire: env.QUESTIONS_MAIRE ?? null, posee: 'QUESTIONS_MAIRE' in env })}\n`);
if (env.FAUX_ATTENTE_MS) await new Promise((ok) => setTimeout(ok, Number(env.FAUX_ATTENTE_MS)));
if (env.FAUX_GROS) await new Promise((ok) => process.stdout.write('x'.repeat(Number(env.FAUX_GROS)), ok));
if (env.FAUX_CODE) sortir(Number(env.FAUX_CODE), `erreur forcée ${env.FAUX_CODE}\nsuite`);

if (argv[0] === 'etat' && argv[1] === '--json') {
  const d = lire();
  console.log(JSON.stringify({ en_attente: d.questions.length, presse: d.questions.filter((q) => q.presse).length, maire_ecoute: ecoute, a_lire: 0, mise_a_jour: d.mise_a_jour ?? 0 }));
  process.exit(0);
}

if (argv[0] === 'valider') {
  const n = Number(argv[1]);
  const i = argv.indexOf('--lettre');
  const lettre = i >= 0 ? argv[i + 1] : '';
  const d = lire();
  const q = d.questions.find((x) => x.n === n);
  if (!q) sortir(3, `la question ${n} n'attend plus`);
  if (lettre && !q.choix.some((c) => c[0] === lettre)) sortir(2, `lettre inconnue : ${lettre}`);
  if (!lettre && !entree.trim()) sortir(2, 'ni lettre ni commentaire');
  const commentaire = entree.trim();
  const reponse = lettre ? (commentaire ? `${n} = ${lettre} — ${commentaire}` : `${n} = ${lettre}`) : `${n} : réponse libre`;
  const quand = Math.floor(Date.now() / 1000);
  const rangee = { ...q, lettre, commentaire, reponse, par: 'vue', ecran: 'cockpit', quand };
  d.questions = d.questions.filter((x) => x.n !== n);
  d.repondues = [...(d.repondues ?? []), rangee];
  writeFileSync(`${fichier}.tmp`, JSON.stringify(d));
  renameSync(`${fichier}.tmp`, fichier);
  console.log(JSON.stringify({ ...rangee, maire_ecoute: ecoute }));
  process.exit(0);
}

sortir(1, 'commande inconnue');
