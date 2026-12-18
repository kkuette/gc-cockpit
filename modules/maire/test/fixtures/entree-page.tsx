// Entrée des bundles de rendu (disposition, roster, reference-101, colonne) : la page de l'onglet Maire, la colonne des maires (#101),
// le magasin d'envois (#105) et le rendu statique de React.
import { renderToStaticMarkup } from 'react-dom/server';
export { createElement } from 'react';
export { renderToStaticMarkup };
export { ListeAgent, onglets, panneau, TourBulle } from '../../web/index.tsx';
export { ColonneMaires } from '../../web/colonne.tsx';
// L'instance du magasin d'envois (#105) que lisent `Chat` et la colonne DANS ce bundle : le bundle porte sa propre copie de `web/`, un
// essai qui la garnit doit donc passer par cet export. Le rendu au repos ne change pas (magasin vide).
export { envois } from '../../web/envois.ts';
// Le brouillon de pièces (#114, E-12) : l'instance de CE bundle, que lit `Chat` ; un essai qui y joint un fichier passe par cet export.
export { adresseDePiece, joindre, lirePuces, retirer } from '../../web/pieces.ts';
// Le mode appel (#121, E-27) : le bouton, la ligne de mesure, le corps d'un message du maire, l'instance de l'onglet que lit `Chat` DANS ce bundle,
// et le `Markdown` du cœur (factice ici) pour comparer. Le rendu au repos ne change pas : rien de ceci n'est monté par les autres essais.
export { BoutonAppel, LigneAppel, fournirAppel } from '../../web/appel.tsx';
export { CorpsMaire } from '../../web/affichage.tsx';
export { Markdown } from '@gc-cockpit/coeur';
// Le micro (#135, WI-3) : le bouton, la ligne « en cours » et l'instance de l'onglet que lit `Chat` DANS ce bundle.
export { BoutonMicro, LigneMicro, fournirMicro } from '../../web/micro.tsx';
