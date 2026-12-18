// Le choix « colonne repliée », gardé par navigateur dans localStorage. Chaque accès (y compris celui de `localStorage`
// lui-même, qui lève avec des données de site bloquées) est sous `try/catch` : sans stockage, la page marche, le choix
// ne dure que le temps de la page. Sans DOM : passé sous node par les tests.
const CLE = 'documents.colonne';
type Stockage = Pick<Storage, 'getItem' | 'setItem'>;

export function lireRepli(stockage: () => Stockage = () => localStorage): boolean {
  try {
    return stockage().getItem(CLE) === 'replie';
  } catch {
    return false;
  }
}

// `true` si le choix a été gardé.
export function ecrireRepli(replie: boolean, stockage: () => Stockage = () => localStorage): boolean {
  try {
    stockage().setItem(CLE, replie ? 'replie' : 'ouvert');
    return true;
  } catch {
    return false;
  }
}
