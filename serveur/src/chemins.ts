// Dossiers d'une instance. Page wiki : Conception, « Config et installation ».
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const RACINE = join(import.meta.dirname, '..', '..');
export const RE_INSTANCE = /^[a-z][a-z0-9-]{0,31}$/;

export interface Dossiers {
  instance: string;
  partage: string; // copie installée du cœur ; modules/ = modules installés
  modules: string;
  config: string; // config.json, tableaux/
  cache: string; // construction des modules, journal
  etat: string; // données durables (planches)
}

type Env = Record<string, string | undefined>;
const xdg = (env: Env, v: string, defaut: string) => env[v] || join(homedir(), defaut);

// env : l'environnement qui fait foi (par défaut celui du processus) ; analyser lui passe le sien.
export function dossiers(instance: string, env: Env = process.env): Dossiers {
  if (!RE_INSTANCE.test(instance)) throw new Error(`nom d'instance invalide : ${instance}`);
  const partage = join(xdg(env, 'XDG_DATA_HOME', '.local/share'), 'gc-cockpit', instance);
  return {
    instance,
    partage,
    modules: join(partage, 'modules'),
    config: join(xdg(env, 'XDG_CONFIG_HOME', '.config'), 'gc-cockpit', instance),
    cache: join(xdg(env, 'XDG_CACHE_HOME', '.cache'), 'gc-cockpit', instance),
    etat: join(xdg(env, 'XDG_STATE_HOME', '.local/state'), 'gc-cockpit', instance),
  };
}

// L'instance servie : --instance, sinon instance.json de la copie installée, sinon « dev ».
export function instanceCourante(choisie?: string): string {
  if (choisie) return choisie;
  const f = join(RACINE, 'instance.json');
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as { instance: string }).instance : 'dev';
}

export const tilde = (c: string) => c.replace(/^~(?=\/|$)/, homedir());
