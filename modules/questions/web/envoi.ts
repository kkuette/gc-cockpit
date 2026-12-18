// Envoi d'une réponse : appelle `questions.valider` et rend le message à montrer, sans jamais rejeter (un rejet du cœur — délai de 30 s, module en panne, schéma —
// devient un « Échec de l'envoi » et la carte reste).
export interface Resultat {
  statut: 'envoyee' | 'gardee' | 'plus_en_attente' | 'rien' | 'refusee' | 'echec';
  message: string;
  n: number;
  efface: boolean;
}
export interface Message {
  n: number;
  texte: string;
  bon: boolean;
}
export type Valider = (args: { n: number; lettre?: string; commentaire?: string }) => Promise<Resultat>;

export async function envoyer(valider: Valider, n: number, lettre: string, commentaire: string): Promise<{ message: Message; efface: boolean }> {
  try {
    const r = await valider({ n, ...(lettre ? { lettre } : {}), ...(commentaire ? { commentaire } : {}) });
    return { message: { n, texte: r.message, bon: r.statut === 'envoyee' || r.statut === 'gardee' }, efface: r.efface };
  } catch (e) {
    return { message: { n, texte: `Échec de l'envoi : ${e instanceof Error ? e.message : String(e)}`, bon: false }, efface: false };
  }
}
