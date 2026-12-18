// Entrée du bundle de orders-web.test.ts : les composants à rendre et le rendu statique de React.
import { renderToStaticMarkup } from 'react-dom/server';
export { createElement } from 'react';
export { renderToStaticMarkup };
export { SectionChaines } from '../../web/chaines.tsx';
export { SectionLots } from '../../web/lots.tsx';
export { BlocOrders, BlocOrdersVue } from '../../web/orders.tsx';
export { SessionsActives } from '../../web/index.tsx';
export { GrapheVue } from '../../web/graphe-vue.tsx';
export { construire } from '../../web/graphe.ts';
export { Carte } from '../../web/carte.tsx';
