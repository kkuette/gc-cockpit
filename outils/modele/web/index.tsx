// Module __NOM__, côté interface : un composant par onglet déclaré dans module.json.
import { Carte, Chiffre, commande, Heure, useSujet, type OngletsModule } from '@gc-cockpit/coeur';

function Onglet() {
  const message = useSujet<{ texte: string }>('__NOM__.message');
  const horloge = useSujet<{ a: number }>('__NOM__.horloge');
  return (
    <div className="cartes">
      <Carte titre="Message">
        <Chiffre valeur={message?.texte} />
        <button type="button" onClick={() => void commande('__NOM__.dire', { texte: 'salut' })}>
          dire « salut »
        </button>
      </Carte>
      <Carte titre="Horloge">{horloge ? <Heure a={horloge.a} /> : null}</Carte>
    </div>
  );
}

export const onglets: OngletsModule = { '__ID__': Onglet };
