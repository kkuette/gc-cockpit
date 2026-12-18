// L'adaptateur de la synthèse vocale du navigateur (gc-cockpit#121, étape 1) : la seule pièce de la page qui touche `speechSynthesis`.
// Il ne fait que les gestes de l'interface `Synthese` (voix.ts) : lister les voix, parler une phrase, couper, reprendre. Aucun réglage
// (débit, hauteur, volume) : le choix d'une voix passe par `choisirVoix` (voix locales par défaut, toute voix française quand la config du maire,
// donc de l'instance, le permet : #126).
import type { Ecouteurs, Synthese, VoixDispo } from './voix.ts';

// `null` quand le navigateur ne sait pas parler : le bouton le dit en mots (état `sans-synthese`).
export function syntheseNavigateur(): Synthese | null {
  const g = globalThis as { speechSynthesis?: SpeechSynthesis; SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance };
  const synth = g.speechSynthesis;
  const Enonce = g.SpeechSynthesisUtterance;
  if (!synth || !Enonce) return null;
  const table = new Map<string, SpeechSynthesisVoice>();
  return {
    voix(): readonly VoixDispo[] {
      table.clear();
      return synth.getVoices().map((v) => {
        table.set(v.voiceURI, v);
        return { id: v.voiceURI, nom: v.name, lang: v.lang, local: v.localService, defaut: v.default };
      });
    },
    surChangementVoix(f) {
      synth.addEventListener('voiceschanged', f);
      return () => synth.removeEventListener('voiceschanged', f);
    },
    parler(phrase: string, voix: VoixDispo, e: Ecouteurs) {
      const u = new Enonce(phrase);
      const v = table.get(voix.id);
      if (v) u.voice = v;
      u.lang = voix.lang;
      u.onstart = () => e.debut();
      u.onend = () => e.fin();
      u.onerror = () => e.erreur();
      synth.speak(u);
    },
    couper: () => synth.cancel(),
    reprendre: () => synth.resume(),
  };
}
