// Module usage, côté serveur : relit le fichier de la ligne d'état (releve.ts) et publie l'indicateur du bandeau et le détail de l'onglet.
// Aucun réseau, aucun jeton, rien hors du fichier configuré. Les fonctions de texte sont pures : l'heure vient de l'appelant (secondes Unix).
import type { ModuleServeur } from '../../serveur/src/contrat.ts';
import type { Indicateur } from '../../serveur/src/protocole.ts';
import { fichierParDefaut, lireEtat, lireFichier, type Cle, type Etat } from './releve.ts';

export interface FenetreVue {
  cle: Cle;
  libelle: '5 heures' | 'Semaine';
  pourcentage: number | null; // arrondi ; null si la fenêtre est remise à zéro
  remise: string; // heure locale de remise à zéro (avec le jour pour la semaine)
  passee: boolean;
}
export interface Detail {
  fenetres: FenetreVue[];
  releve: string | null; // heure locale du relevé
  ancien: boolean;
  consigne: string | null; // posée quand il n'y a rien à montrer
}

const ATTENTION = 80; // % arrondis : ce qu'on lit à l'écran décide de la couleur
const ALERTE = 95;
const ANCIEN = 1800; // s : relevé plus vieux que 30 min
const FUTUR = 300; // s : relevé plus de 5 min dans le futur
const MAX_TEXTE = 40; // garde de la coque (lireIndicateur)
const CONSIGNE = "Aucun relevé d'usage. Brancher la ligne d'état de Claude Code : voir le README, section « Usage de l'abonnement ».";

const CLES: readonly Cle[] = ['five_hour', 'seven_day'];
const COURT: Record<Cle, string> = { five_hour: '5 h', seven_day: 'sem.' };
const LIBELLE: Record<Cle, FenetreVue['libelle']> = { five_hour: '5 heures', seven_day: 'Semaine' };

const heure = (d: Date) => `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`;

export function vue(etat: Etat | null, maintenant: number): { indicateur: Indicateur; detail: Detail } {
  const fenetres: FenetreVue[] = [];
  for (const cle of CLES) {
    const f = etat?.rate_limits[cle];
    if (!f) continue;
    const d = new Date(f.resets_at * 1000);
    const jour = cle === 'seven_day' ? `${d.toLocaleDateString('fr-FR', { weekday: 'long' })} ` : '';
    const passee = f.resets_at <= maintenant;
    fenetres.push({ cle, libelle: LIBELLE[cle], pourcentage: passee ? null : Math.round(f.used_percentage), remise: jour + heure(d), passee });
  }
  if (!etat || fenetres.length === 0) {
    const detail: Detail = { fenetres: [], releve: null, ancien: false, consigne: CONSIGNE };
    return { indicateur: { compte: 1, texte: 'usage inconnu', titre: CONSIGNE }, detail };
  }

  const ancien = maintenant - etat.releve > ANCIEN || etat.releve - maintenant > FUTUR;
  const haut = Math.max(-1, ...fenetres.map((f) => f.pourcentage ?? -1));
  const ton = haut >= ALERTE ? 'alerte' : haut >= ATTENTION ? 'attention' : undefined;
  const signe = ton === 'alerte' ? '✗ ' : ton === 'attention' ? '⚠ ' : '';

  const parties = fenetres.map((f) => `${COURT[f.cle]} ${f.pourcentage === null ? 'remise à zéro' : `${f.pourcentage} %`}`);
  let texte = signe + [...parties, ...(ancien ? ['ancien'] : [])].join(' · ');
  if (texte.length > MAX_TEXTE) texte = texte.replaceAll('remise à zéro', 'à zéro'); // PD-1 : le bouton ne doit jamais disparaître

  const releve = heure(new Date(etat.releve * 1000));
  const titre = [
    ...fenetres.map((f) => {
      const quand = `${f.cle === 'five_hour' ? 'à ' : ''}${f.remise}`;
      return f.passee ? `${COURT[f.cle]} : remise à zéro faite ${quand}` : `${COURT[f.cle]} : ${f.pourcentage} %, remise à zéro ${quand}`;
    }),
    `relevé à ${releve}${ancien ? ' (ancien)' : ''}`,
  ].join(' · ');

  return { indicateur: { compte: 1, texte, titre, ...(ton ? { ton } : {}) }, detail: { fenetres, releve, ancien, consigne: null } };
}

export default {
  nom: 'usage',
  defauts: { fichier: '' }, // vide = fichierParDefaut() ; chemin absolu, `~` n'est pas développé
  sujets: { indicateur: { genre: 'etat' }, detail: { genre: 'etat' } },
  sources: [
    {
      nom: 'releve',
      libelle: "Usage de l'abonnement",
      cadence: 30,
      // Ne lève jamais : lireFichier et lireEtat rendent null sur toute erreur, « usage inconnu » n'est pas une panne de source.
      lire: async (ctx) => {
        const f = typeof ctx.config['fichier'] === 'string' && ctx.config['fichier'] ? ctx.config['fichier'] : fichierParDefaut();
        const v = vue(lireEtat(lireFichier(f)), Math.floor(Date.now() / 1000));
        ctx.publier('indicateur', v.indicateur);
        ctx.publier('detail', v.detail);
        return { releve: v.detail.releve !== null };
      },
    },
  ],
} satisfies ModuleServeur;
