// Textes du suivi des agents (gc-cockpit#40), purs, testés sous node : la barre « étape · n points sur N · en cours : … »
// et la ligne « En ce moment » sous chaque chaîne, les lignes des sessions actives de l'onglet City. Ne lit que des vues
// publiées (`city.chaines`, `city.etat`) : jamais un chemin, jamais une ligne de commande.
import type { Avancement, VueJournal } from '../suivi.ts';
import { duree, type ChaineVue } from './chaines.ts';

// Une session de la vue City (`city.etat`), telle que le suivi la lit.
export interface SessionVue {
  id: string;
  alias?: string | null;
  template?: string | null;
  projet?: string | null; // #95 : le projet du rig de la session ; null : sans rig ou rig sans projet
  title: string;
  activity: string | null;
  active_bead: string | null;
  suivi?: VueJournal | null;
}
export interface BeadVue {
  id: string;
  title?: string | null;
  assignee?: string | null;
}
export interface EtapeVue {
  id: string;
  step: string | null;
  title: string | null;
  titre_racine: string | null;
}

const majuscule = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;

// « Faire · 3 points sur 7 · en cours : Écrire le serveur » ; pour les lots d'un pack (pas d'heure d'écriture de fichier),
// « Implémentation · 2 lots sur 5 · en cours : … ». Rien sans liste.
export function barreSuivi(c: Pick<ChaineVue, 'enCours' | 'suivi'>): string | null {
  const a = c.suivi?.avancement;
  if (!a || !a.points.length) return null;
  const lots = c.suivi?.maj == null;
  const etape = lots ? (c.enCours?.phase ?? c.enCours?.etape ?? '') : (c.enCours?.etape ?? '');
  const faits = a.points.filter((p) => p.fait).length;
  const n = a.points.length;
  const encours = a.courant != null ? a.points[a.courant]?.texte : null;
  return [majuscule(etape), `${pluriel(faits, lots ? 'lot' : 'point')} sur ${n}`, encours ? `en cours : ${encours}` : null].filter(Boolean).join(' · ');
}

export const fraction = (a: Avancement | null | undefined): number => (a && a.points.length ? a.points.filter((p) => p.fait).length / a.points.length : 0);

// Le journal à montrer quand plusieurs sessions tiennent le même travail : celle qui a une commande qui tourne, sinon la
// dernière à avoir parlé.
export function journalPrincipal(js: (VueJournal | null | undefined)[]): VueJournal | null {
  const vrais = js.filter((j): j is VueJournal => !!j);
  const tourne = (j: VueJournal) => (j.commande ? 2 : j.fond.length ? 1 : 0);
  return [...vrais].sort((p, q) => tourne(q) - tourne(p) || (q.phrase?.a ?? 0) - (p.phrase?.a ?? 0))[0] ?? null;
}

const suffixeFond = (j: VueJournal | null) => (j && j.fond.length ? ` · ${j.fond.length} en arrière-plan` : '');

// La ligne « en ce moment », par priorité : ce que l'agent écrit lui-même (avancement.md), sinon la commande qui tourne
// (sa description, depuis quand), sinon une commande d'arrière-plan, sinon sa dernière phrase avec son âge — jamais
// présentée comme un « en ce moment », elle peut dater.
export function ligneEnCeMoment(a: Avancement | null | undefined, j: VueJournal | null | undefined, maintenant: number): string | null {
  const fond = suffixeFond(j ?? null);
  if (a?.enCeMoment) return `En ce moment : ${a.enCeMoment}${fond}`;
  if (j?.commande) return `En ce moment : ${j.commande.texte} · depuis ${duree(maintenant - j.commande.depuis)}${fond}`;
  if (j?.fond.length) return `En ce moment : ${j.fond[0].texte} (en arrière-plan) · depuis ${duree(maintenant - j.fond[0].depuis)}${j.fond.length > 1 ? ` · ${j.fond.length - 1} autre${j.fond.length > 2 ? 's' : ''}` : ''}`;
  if (j?.phrase) return `Dernier message, il y a ${duree(maintenant - j.phrase.a)} : ${j.phrase.texte}`;
  return null;
}

// Les lignes retenues du journal, pour le dépliement : phrase, commande, arrière-plan, dernières descriptions.
export function lignesJournal(j: VueJournal | null | undefined, maintenant: number): string[] {
  if (!j) return [];
  return [
    ...(j.phrase ? [`Dernier message, il y a ${duree(maintenant - j.phrase.a)} : ${j.phrase.texte}`] : []),
    ...(j.commande ? [`Commande en cours : ${j.commande.texte} · depuis ${duree(maintenant - j.commande.depuis)}`] : []),
    ...j.fond.map((f) => `En arrière-plan : ${f.texte} · depuis ${duree(maintenant - f.depuis)}`),
    ...(j.recentes.length ? [`Dernières commandes : ${j.recentes.join(' → ')}`] : []),
  ];
}

// ---------------------------------------------------------------------------------------------- onglet City

export interface LigneSession {
  id: string;
  nom: string;
  porte: string; // ce qu'elle porte : étape et ticket de la chaîne, sinon le bead, sinon « maire » / « aucun bead »
  barre: string | null;
  moment: string | null;
  actif: boolean;
}

const estMaire = (s: SessionVue) => s.template === 'mayor';
const travaille = (s: SessionVue) => s.activity === 'in-turn' || !!s.active_bead || !!s.suivi?.commande || !!s.suivi?.fond.length;

// Une ligne par session active : en tour, ou portant un bead, ou avec une commande en cours ou en arrière-plan ; le maire
// toujours. Un dispatcher inactif n'en a pas. `porte` et la barre viennent de la chaîne que la session tient.
export function lignesSession(sessions: SessionVue[], chaines: ChaineVue[], beads: BeadVue[], etapes: EtapeVue[], maintenant: number): LigneSession[] {
  return sessions
    .filter((s) => estMaire(s) || travaille(s))
    .map((s) => {
      const c = chaines.find((x) => x.ouverte && x.suivi?.sessions.some((y) => y.id === s.id));
      const e = etapes.find((x) => x.id === s.active_bead);
      const b = beads.find((x) => x.id === s.active_bead || (x.assignee && x.assignee === s.id));
      const porte = c
        ? `${c.ticket ?? c.titre}${c.enCours ? ` · ${c.enCours.etape || c.enCours.phase || ''}` : ''}`
        : e
          ? `${e.titre_racine ?? e.title ?? ''}${e.step ? ` · ${e.step}` : ''}`
          : (b?.title ?? (estMaire(s) ? 'maire' : s.active_bead ? s.active_bead : 'aucun bead'));
      const j = s.suivi ?? null;
      const rien = !j?.commande && !j?.fond.length;
      // au repos et sans commande : « au repos », pas une vieille phrase présentée comme un « en ce moment »
      const moment = s.activity === 'idle' && rien ? 'au repos' : (ligneEnCeMoment(c?.suivi?.avancement, j, maintenant) ?? (s.activity === 'in-turn' ? 'au travail' : null));
      return { id: s.id, nom: s.alias || s.title, porte: porte.trim(), barre: c ? barreSuivi(c) : null, moment, actif: s.activity === 'in-turn' || !rien };
    });
}
