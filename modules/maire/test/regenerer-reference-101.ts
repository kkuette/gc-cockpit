// Régénère fixtures/reference-101.json (voir reference-101.ts : à lancer sur 1fce26c, jamais pour faire passer un test).
import { writeFileSync } from 'node:fs';
import { capturerReference101, chargerRendu } from './reference-101.ts';

const charge = await chargerRendu();
if (!charge) throw new Error('vite est introuvable : la référence ne se régénère pas dans une copie installée du module');
try {
  const r = capturerReference101(charge.rendu);
  const sortie = new URL('./fixtures/reference-101.json', import.meta.url);
  writeFileSync(sortie, JSON.stringify(r, null, 2) + '\n');
  process.stdout.write(`écrit ${sortie.pathname}\n`);
} finally {
  charge.fermer();
}
process.exit(0);
