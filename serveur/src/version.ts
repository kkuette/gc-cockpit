// Lecture de `version.json`, écrit à la racine de la génération installée par outils/instance.ts.
// Fichier absent, illisible ou hors schéma : null (« version inconnue »), jamais une valeur fausse ni une exception.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ajv } from './modules.ts';
import type { VersionCockpit } from './protocole.ts';

export const FICHIER_VERSION = 'version.json';
const TAILLE_MAX = 4096;
// 2026-11-08T14:48:00+01:00, avec ou sans fraction, Z ou décalage (git rend %cI avec le décalage du committer)
const RE_DATE = '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,9})?(Z|[+-]\\d{2}:\\d{2})$';

export const validerVersion = ajv.compile<VersionCockpit>({
  type: 'object',
  required: ['commit', 'date', 'installe', 'modifie'],
  additionalProperties: false,
  properties: {
    commit: { type: 'string', pattern: '^[0-9a-f]{7,40}$' },
    date: { type: 'string', pattern: RE_DATE, maxLength: 32 },
    branche: { type: 'string', pattern: '^[\\w./+@#-]+$', maxLength: 100 },
    installe: { type: 'string', pattern: RE_DATE, maxLength: 32 },
    modifie: { type: 'boolean' },
  },
});

export function lireVersion(racine: string): VersionCockpit | null {
  try {
    const f = join(racine, FICHIER_VERSION);
    if (statSync(f).size > TAILLE_MAX) return null;
    const v: unknown = JSON.parse(readFileSync(f, 'utf8'));
    return validerVersion(v) ? v : null;
  } catch {
    return null;
  }
}
