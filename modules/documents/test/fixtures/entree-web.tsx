// Entrée du bundle de web.test.ts : les rendus du lecteur, le rendu statique de React et sa racine cliente (montage sur
// un DOM factice, pour les effets).
import { renderToStaticMarkup } from 'react-dom/server';
export { createElement } from 'react';
export { renderToStaticMarkup };
export { createRoot } from 'react-dom/client';
export { flushSync } from 'react-dom';
export { ouvreEnSource, Rendre, Texte } from '../../web/rendus.tsx';
export { Colonne, Ligne } from '../../web/colonne.tsx';
export { Ariane, VueDossier } from '../../web/dossier.tsx';
export { Entete } from '../../web/entete.tsx';
export { Sommaire } from '../../web/sommaire.tsx';
export { comptesDeclares, fixerRacines, reglerFiltre } from './coeur-factice.tsx';
