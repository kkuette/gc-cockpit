// Onglet déclaratif : chaque carte du JSON relie un widget du cœur à un sujet.
import type { Carte as CarteDecl, Tableau as TableauDecl } from '../../../serveur/src/protocole.ts';
import { useSujet } from './bus.ts';
import { Courbe } from './courbe.tsx';
import { extraire } from './etat-bus.ts';
import { Markdown } from './markdown.tsx';
import { Carte, Chiffre, Frise, Tableau, Vide } from './widgets.tsx';

function CarteDeclaree({ c }: { c: CarteDecl }) {
  const v = extraire(useSujet(c.sujet), c.champ);
  let corps;
  switch (c.widget) {
    case 'chiffre':
      corps = <Chiffre valeur={v} unite={c.unite} />;
      break;
    case 'tableau':
      corps = <Tableau lignes={Array.isArray(v) ? [...v].reverse() : v} colonnes={c.colonnes} />;
      break;
    case 'courbe':
      corps = <Courbe series={v} noms={c.series} />;
      break;
    case 'frise':
      corps = <Frise items={v} />;
      break;
    case 'markdown': {
      const texte = c.texte ?? v;
      corps = typeof texte === 'string' ? <Markdown texte={texte} /> : <Vide />;
      break;
    }
  }
  return (
    <Carte titre={c.titre} large={c.large}>
      {corps}
    </Carte>
  );
}

export function TableauDeBord({ tableau }: { tableau: TableauDecl }) {
  return (
    <div className="cartes">
      {tableau.cartes.map((c, i) => (
        <CarteDeclaree key={`${tableau.id}-${i}`} c={c} />
      ))}
    </div>
  );
}
