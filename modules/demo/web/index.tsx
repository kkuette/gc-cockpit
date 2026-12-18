// Module de démonstration, côté interface : un onglet qui lit deux sujets et envoie deux commandes.
import { useState } from 'react';
import { Carte, Chiffre, commande, Frise, useSujet, type OngletsModule } from '@gc-cockpit/coeur';

function Demo() {
  const compteur = useSujet<{ n: number }>('demo.compteur');
  const notes = useSujet<{ a: number; titre: string }[]>('demo.journal');
  const [texte, setTexte] = useState('');
  const [erreur, setErreur] = useState('');
  const envoyer = (nom: string, args: unknown) =>
    commande(nom, args).then(
      () => setErreur(''),
      (e: Error) => setErreur(e.message),
    );
  return (
    <div className="cartes">
      <Carte titre="Compteur">
        <Chiffre valeur={compteur?.n} />
        <p>
          <button type="button" className="principal" onClick={() => void envoyer('demo.incrementer', { pas: 1 })}>
            + 1
          </button>{' '}
          <button type="button" onClick={() => void envoyer('demo.incrementer', { pas: 10 })}>
            + 10
          </button>
        </p>
      </Carte>
      <Carte titre="Notes">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (texte.trim()) void envoyer('demo.noter', { texte: texte.trim() }).then(() => setTexte(''));
          }}
        >
          <input value={texte} onChange={(e) => setTexte(e.target.value)} maxLength={500} aria-label="note" />{' '}
          <button type="submit">noter</button>
        </form>
        {erreur ? <p className="erreur">{erreur}</p> : null}
        <Frise items={notes} />
      </Carte>
    </div>
  );
}

export const onglets: OngletsModule = { demo: Demo };
