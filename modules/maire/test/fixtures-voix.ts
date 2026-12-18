// Fausse synthèse et fausse horloge du mode appel (gc-cockpit#121 étape 1), communes à `voix-lecteur.test.ts` et `appel-etat.test.ts`.
// Aucune attente réelle : l'horloge n'avance que par `avancer(ms)`, la synthèse ne dit rien tant que l'essai ne déclenche pas ses événements.
import type { Ecouteurs, Horloge, Synthese, TourVoix, VoixDispo } from '../web/voix.ts';

export const voixFr = (o: Partial<VoixDispo> = {}): VoixDispo => ({ id: 'v-fr', nom: 'Voix un', lang: 'fr-FR', local: true, defaut: false, ...o });

export interface FausseHorloge extends Horloge {
  avancer(ms: number): void;
  attendus(): number; // minuteries en attente
}
export const fausseHorloge = (): FausseHorloge => {
  let t = 0;
  let id = 0;
  const minuteries = new Map<number, { quand: number; f: () => void }>();
  return {
    maintenant: () => t,
    plusTard(f, ms) {
      const mien = ++id;
      minuteries.set(mien, { quand: t + ms, f });
      return () => void minuteries.delete(mien);
    },
    avancer(ms) {
      const but = t + ms;
      for (;;) {
        const prochaine = [...minuteries.entries()].filter(([, m]) => m.quand <= but).sort((a, b) => a[1].quand - b[1].quand)[0];
        if (!prochaine) break;
        t = Math.max(t, prochaine[1].quand);
        minuteries.delete(prochaine[0]);
        prochaine[1].f();
      }
      t = but;
    },
    attendus: () => minuteries.size,
  };
};

export interface Enonce {
  phrase: string;
  voix: VoixDispo;
  e: Ecouteurs;
}
export interface FausseSynthese extends Synthese {
  journal: string[]; // « parler », « couper », « reprendre », dans l'ordre
  enonces: Enonce[];
  liste: VoixDispo[];
  changerVoix(liste: VoixDispo[]): void;
  dernier(): Enonce;
  abonnes(): number;
}
export const fausseSynthese = (liste: VoixDispo[] = [voixFr()]): FausseSynthese => {
  const abonnes = new Set<() => void>();
  const s: FausseSynthese = {
    journal: [],
    enonces: [],
    liste,
    voix: () => s.liste,
    surChangementVoix(f) {
      abonnes.add(f);
      return () => void abonnes.delete(f);
    },
    parler(phrase, voix, e) {
      s.journal.push('parler');
      s.enonces.push({ phrase, voix, e });
    },
    couper() {
      s.journal.push('couper');
    },
    reprendre() {
      s.journal.push('reprendre');
    },
    changerVoix(nouvelle) {
      s.liste = nouvelle;
      for (const f of [...abonnes]) f();
    },
    dernier() {
      const e = s.enonces[s.enonces.length - 1];
      if (!e) throw new Error('aucun énoncé');
      return e;
    },
    abonnes: () => abonnes.size,
  };
  return s;
};

export const tour = (n: number, text: string, o: Partial<TourVoix> = {}): TourVoix => ({ n, role: 'assistant', text, tool: false, e: 'e1', ...o });
