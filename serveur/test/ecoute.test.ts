// Écoute réseau : lecture et validation de `ecoute`, `relais`, `noms`, `utilisateurs`, formes canoniques, Host, Origin, identité
// derrière un relais, CSP des cadres et journal des refus. Calcul pur, sans réseau ; adresses de documentation seulement.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cspCadre } from '../src/cadre.ts';
import { admettre, admission, bouclage, canonique, cspPage, dansReseaux, ErreurEcoute, ENTETE_IDENTITE, identiteJournal, jetonValide, juger, lireJetonRelais, hoteUrl, hotesAdmis, JournalRefus, lireEcoute, MOTIFS, originesAdmises, reseau } from '../src/ecoute.ts';

const NOM = 'cockpit.example.internal';
const AUTRE = 'autre.example.internal';
// Derrière un relais, tout est obligatoire (#88) : jeton du relais et identités. Le chemin n'est lu qu'au démarrage du cœur.
const base = { ecoute: '192.0.2.30', relais: ['192.0.2.20'], relais_jeton_fichier: '/etc/gc-cockpit/relais.jeton', utilisateurs: ['alice'] };

const refuse = (config: Parameters<typeof lireEcoute>[0], motif: RegExp) =>
  assert.throws(() => lireEcoute(config), (e: unknown) => e instanceof ErreurEcoute && motif.test(e.message), JSON.stringify(config));

describe('canonique', () => {
  it('IPv4 : telle quelle ; mal formée : refusée', () => {
    assert.equal(canonique('192.0.2.10'), '192.0.2.10');
    assert.equal(canonique('192.0.2.256'), null);
    assert.equal(canonique('192.0.2'), null);
  });
  it('IPv6 : minuscules et abrégée, IPv4 mappée ramenée en IPv4', () => {
    assert.equal(canonique('2001:DB8:0:0::10'), '2001:db8::10');
    assert.equal(canonique('::ffff:192.0.2.20'), '192.0.2.20');
    assert.equal(canonique('::1'), '::1');
    assert.equal(canonique('0:0:0:0:0:0:0:0'), '::');
  });
  it('zone, crochets, port, CIDR, nom, vide : refusés', () => {
    for (const t of ['fe80::1%eth0', '[2001:db8::10]', '192.0.2.10:8790', '192.0.2.0/24', 'poste.local', '']) assert.equal(canonique(t), null, t);
  });
  it('bouclage et hoteUrl', () => {
    assert.ok(bouclage('127.0.0.2') && bouclage('::1'));
    assert.ok(!bouclage('192.0.2.10') && !bouclage('2001:db8::10'));
    assert.equal(hoteUrl('192.0.2.10'), '192.0.2.10');
    assert.equal(hoteUrl('2001:db8::10'), '[2001:db8::10]');
  });
});

describe('lireEcoute', () => {
  it('sans clés : 127.0.0.1, rien de posé, en-tête d\'identité par défaut', () => {
    const e = lireEcoute({});
    assert.deepEqual(e, { adresse: '127.0.0.1', posee: false, identite: ENTETE_IDENTITE });
    assert.ok(!('utilisateurs' in e) && !('relais' in e));
  });
  it('#88 : `clients` n\'existe plus : refusée sous toutes ses formes, le message renvoie au relais et au bouclage', () => {
    for (const config of [{ clients: ['192.0.2.20'] }, { ecoute: '192.0.2.10', clients: ['192.0.2.20'] }, { ecoute: '127.0.0.2', clients: [] }, { ecoute: '127.0.0.2', clients: '192.0.2.20' }, { ...base, noms: [NOM], clients: ['192.0.2.21'] }]) {
      refuse(config, /`clients` n'existe plus.*bouclage.*relais inverse de confiance/s);
    }
  });
  it('#88 : hors bouclage sans relais : refusée, le message dit de passer par un relais qui authentifie', () => {
    refuse({ ecoute: '192.0.2.10' }, /n'est pas une adresse de bouclage.*relais inverse de confiance qui authentifie.*`utilisateurs`/);
    refuse({ ecoute: '2001:db8::10' }, /n'est pas une adresse de bouclage/);
  });
  it('EX-006 : 0.0.0.0, :: et 0:0:0:0:0:0:0:0 : « toutes les interfaces »', () => {
    for (const ecoute of ['0.0.0.0', '::', '0:0:0:0:0:0:0:0', '::ffff:0.0.0.0']) refuse({ ...base, noms: [NOM], ecoute }, /toutes les interfaces/);
  });
  it('ecoute non textuelle ou mal formée : refusée', () => {
    for (const ecoute of [42, null, '', 'fe80::1%eth0', '[2001:db8::10]', '192.0.2.10:8790', '192.0.2.256', '192.0.2']) refuse({ ...base, noms: [NOM], ecoute }, /adresse IP littérale/);
  });
  it('EX-009 : IPv6, le relais est reconnu sous sa forme canonique', () => {
    const e = lireEcoute({ ...base, ecoute: '2001:db8::10', relais: ['2001:DB8::20'], noms: [NOM] });
    assert.equal(e.adresse, '2001:db8::10');
    assert.deepEqual([...e.relais!], ['2001:db8::20']);
    assert.deepEqual([...hotesAdmis(e, 8790)], ['localhost:8790', '127.0.0.1:8790', '[2001:db8::10]:8790']);
  });
  it('EX-011 : bouclage sans relais accepté : adresse d\'écoute posée, aucun jeton, aucune identité', () => {
    const e = lireEcoute({ ecoute: '127.0.0.2' });
    assert.deepEqual(e, { adresse: '127.0.0.2', posee: true, identite: ENTETE_IDENTITE });
    assert.deepEqual([...hotesAdmis(e, 8790)], ['localhost:8790', '127.0.0.1:8790', '127.0.0.2:8790']);
    assert.deepEqual(lireEcoute({ ecoute: '::1' }), { adresse: '::1', posee: true, identite: ENTETE_IDENTITE });
  });
});

describe('Host et Origin admis', () => {
  it('sans ecoute : exactement les deux d\'avant', () => {
    const e = lireEcoute({});
    assert.deepEqual(hotesAdmis(e, 8790), new Set(['localhost:8790', '127.0.0.1:8790']));
    assert.deepEqual(originesAdmises(e, 8790), new Set(['http://localhost:8790', 'http://127.0.0.1:8790']));
  });
  it('ecoute = 127.0.0.1 : aucun doublon', () => {
    assert.equal(hotesAdmis(lireEcoute({ ecoute: '127.0.0.1' }), 8790).size, 2);
  });
  it('IPv4 et IPv6 : l\'adresse d\'écoute s\'ajoute, entre crochets en IPv6', () => {
    const v4 = lireEcoute({ ...base, ecoute: '192.0.2.10', noms: [NOM] });
    assert.ok(hotesAdmis(v4, 8790).has('192.0.2.10:8790'));
    assert.ok(originesAdmises(v4, 8790).has('http://192.0.2.10:8790'));
    assert.ok(!hotesAdmis(v4, 8790).has('192.0.2.20:8790'), 'un relais n\'est pas un hôte');
    const v6 = lireEcoute({ ...base, ecoute: '2001:DB8:0:0::10', relais: ['2001:db8::20'], noms: [NOM] });
    assert.ok(originesAdmises(v6, 8790).has('http://[2001:db8::10]:8790'));
  });
});

describe('cspCadre', () => {
  const p = 8790;
  const ancienne =
    "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; " +
    "img-src data:; font-src data:; form-action 'none'; base-uri 'none'; " +
    'frame-ancestors http://localhost:8790 http://127.0.0.1:8790';
  it('sans ecoute : identique octet pour octet à celle d\'avant', () => {
    assert.equal(cspCadre(p), ancienne);
  });
  it('ecoute de bouclage 127.0.0.1 : inchangée', () => {
    assert.equal(cspCadre(p, '127.0.0.1'), ancienne);
  });
  it('ecoute IPv4 et IPv6 : son origine s\'ajoute à la fin', () => {
    assert.equal(cspCadre(p, '192.0.2.10'), `${ancienne} http://192.0.2.10:8790`);
    assert.equal(cspCadre(p, '2001:db8::10'), `${ancienne} http://[2001:db8::10]:8790`);
  });
});

describe('JournalRefus', () => {
  it('#88 : avec un motif, une ligne par adresse et par motif et par minute, la première identité refusée y figure', () => {
    const j = new JournalRefus();
    assert.equal(j.refuser('10.42.0.30', 0, MOTIFS.identiteHorsListe, 'mallory'), 'requête refusée : 10.42.0.30 (identité hors liste : mallory)');
    assert.equal(j.refuser('10.42.0.30', 1, MOTIFS.identiteHorsListe, 'eve'), undefined);
    assert.equal(j.refuser('10.42.0.30', 2, MOTIFS.jeton), 'requête refusée : 10.42.0.30 (jeton du relais absent ou faux)');
    assert.deepEqual(j.purger(60_000), ['requêtes refusées : 10.42.0.30 (identité hors liste), 1 en 60 s']);
  });
  it('#88 : une identité qui n\'a pas la forme d\'une identité n\'entre pas dans le journal telle quelle', () => {
    assert.equal(identiteJournal('alice'), 'alice');
    for (const x of ['a b', 'a\nb', 'é', '', 'x'.repeat(129), '\u001b[31m']) assert.equal(identiteJournal(x), '(forme non admise)', JSON.stringify(x));
    const j = new JournalRefus();
    assert.equal(j.refuser('10.42.0.30', 0, MOTIFS.identiteHorsListe, 'a\nb'), 'requête refusée : 10.42.0.30 (identité hors liste : (forme non admise))');
  });
  it('1000 refus d\'une adresse en une minute : une ligne, puis « 999 en 60 s » à la purge', () => {
    const j = new JournalRefus();
    const lignes: string[] = [];
    for (let i = 0; i < 1000; i++) {
      const l = j.refuser('192.0.2.30', 1_000 + i);
      if (l) lignes.push(l);
    }
    assert.deepEqual(lignes, ['connexion refusée : 192.0.2.30']);
    assert.deepEqual(j.purger(1_000 + 59_999), [], 'fenêtre encore ouverte');
    assert.deepEqual(j.purger(1_000 + 60_000), ['connexions refusées : 192.0.2.30, 999 en 60 s']);
    assert.deepEqual(j.purger(1_000 + 120_000), [], 'rien à répéter');
  });
  it('un refus isolé : pas de ligne de compte ; la fenêtre rouverte donne une nouvelle ligne', () => {
    const j = new JournalRefus();
    assert.equal(j.refuser('192.0.2.30', 0), 'connexion refusée : 192.0.2.30');
    assert.deepEqual(j.purger(60_000), []);
    assert.equal(j.refuser('192.0.2.30', 61_000), 'connexion refusée : 192.0.2.30');
  });
  it('sans purge, une fenêtre échue rouvre une ligne', () => {
    const j = new JournalRefus();
    j.refuser('192.0.2.30', 0);
    j.refuser('192.0.2.30', 10);
    assert.equal(j.refuser('192.0.2.30', 60_000), 'connexion refusée : 192.0.2.30');
  });
  it('plafond : la 1 025e adresse n\'a pas de ligne propre, elle entre dans « autres »', () => {
    const j = new JournalRefus();
    const adresse = (i: number) => `10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`;
    for (let i = 0; i < 1024; i++) assert.ok(j.refuser(adresse(i), 0), adresse(i));
    assert.equal(j.refuser(adresse(1024), 1), undefined);
    assert.equal(j.refuser(adresse(1025), 2), undefined);
    assert.deepEqual(j.purger(60_001), ['connexions refusées : 2 autres adresses en 60 s']);
    assert.deepEqual(j.purger(120_000), []);
    assert.ok(j.refuser(adresse(1024), 120_001), 'la place est libre après la purge');
  });
  it('la sortie ne porte que des adresses et des nombres', () => {
    const j = new JournalRefus();
    const l = [j.refuser('2001:db8::30', 0), ...Array.from({ length: 3 }, () => j.refuser('2001:db8::30', 1)), ...j.purger(60_000)].filter((x) => x !== undefined);
    assert.deepEqual(l, ['connexion refusée : 2001:db8::30', 'connexions refusées : 2001:db8::30, 3 en 60 s']);
  });
});

// ---- Relais inverse de confiance (#45) : `noms`, `relais`, classe de la requête, CSP. Adresses de documentation.

describe('noms et relais (#45)', () => {
  it('EX-011 : joker, port, schéma, adresse IP, localhost, point final, non textuel, liste vide : refusés, le message nomme l\'entrée', () => {
    const c = (noms: unknown) => ({ ...base, noms });
    refuse(c(['*.example.internal']), /`noms\[0\]`.*"\*\.example\.internal"/);
    refuse(c([`${NOM}:8443`]), /`noms\[0\]`/);
    refuse(c([`https://${NOM}`]), /`noms\[0\]`/);
    refuse(c(['192.0.2.30']), /`noms\[0\]`/);
    refuse(c(['localhost']), /`noms\[0\]`/);
    refuse(c(['LocalHost']), /`noms\[0\]`/);
    refuse(c([`${NOM}.`, 42]), /`noms\[0\]`/);
    refuse(c([NOM, 42]), /`noms\[1\]`.*42/);
    refuse(c([]), /`noms` est vide/);
    refuse(c(NOM), /`noms` doit être une liste/);
  });
  it('EX-012 : majuscules ramenées, doublon fondu, ordre de première apparition gardé', () => {
    const e = lireEcoute({ ...base, noms: ['Cockpit.Example.Internal', NOM, AUTRE, NOM.toUpperCase()] });
    assert.deepEqual(e.noms, [NOM, AUTRE]);
    assert.deepEqual(lireEcoute({ ...base, noms: ['Cockpit.Example.Internal', NOM] }).noms, [NOM]);
  });
  it('EX-012b : un nom interne court, sans sous-domaine (un seul point, ou une seule étiquette), est admis et se compare exactement', () => {
    for (const court of ['cockpit.internal', 'cockpit']) {
      const e = lireEcoute({ ...base, noms: [court] });
      assert.deepEqual(e.noms, [court]);
    }
    // Host : la comparaison est exacte. Le relais est 192.0.2.20 (`base`) ; le jeton et l'identité sont ceux de la liste.
    const J = '0123456789abcdef0123456789abcdef';
    const a = admission(lireEcoute({ ...base, noms: ['cockpit.internal'] }), 8790, Buffer.from(J));
    // `Origin` reste celle du nom admis : seul `Host` varie, donc un refus ne vient que de la comparaison de `Host`.
    const adm = (h: string, origine = 'https://cockpit.internal') => admettre(a, '192.0.2.20', h, origine, true, J, 'alice');
    assert.equal(adm('cockpit.internal'), 'nom');
    assert.equal(adm('cockpit.internal.exemple'), null, 'le nom avec un suffixe');
    assert.equal(adm('cockpit'), null, 'la première étiquette seule');
    assert.equal(adm('autre.internal'), null, 'un autre nom court');
    // L'inverse : `Host` admis, seule `Origin` change.
    assert.equal(adm('cockpit.internal', 'https://autre.internal'), null, 'une Origin d’un autre nom');
    refuse({ ...base, noms: ['cockpit.internal:8443'] }, /`noms\[0\]`/);
    refuse({ ...base, noms: ['cockpit.internal.'] }, /`noms\[0\]`/);
  });
  it('EX-013 : plage, nom, joker, non textuel : refusés, le message nomme l\'entrée ; 0.0.0.0 et :: refusés', () => {
    const c = (relais: unknown) => ({ ...base, noms: [NOM], relais });
    refuse(c(['192.0.2.0/33']), /`relais\[0\]` n'est ni une adresse IP exacte, ni un réseau IPv4/);
    refuse(c(['relais.example']), /`relais\[0\]`/);
    refuse(c(['0.0.0.0']), /`relais\[0\]`.*toutes les adresses/);
    refuse(c(['::']), /`relais\[0\]`.*toutes les adresses/);
    refuse(c(['192.0.2.20', 42]), /`relais\[1\]`.*42/);
    refuse(c([]), /`relais` est vide/);
    refuse(c('192.0.2.20'), /`relais` doit être une liste/);
  });
  it('EX-014 : noms sans relais, relais sans noms, l\'une ou l\'autre sans ecoute : le message dit quelle clé ajouter ou retirer', () => {
    refuse({ ecoute: '192.0.2.30', noms: [NOM] }, /`noms` sans `relais` : ajouter `relais`.*retirer `noms`/);
    refuse({ ecoute: '192.0.2.30', relais: ['192.0.2.20'] }, /`relais` sans `noms` : ajouter `noms`.*retirer `relais`/);
    refuse({ ...base, ecoute: undefined, noms: [NOM] }, /`noms` et `relais` sans `ecoute` : poser `ecoute`/);
  });
  it('EX-016 : ecoute hors bouclage avec relais, noms, jeton du relais et utilisateurs : acceptée ; le relais est le filtre', () => {
    const e = lireEcoute({ ...base, noms: [NOM] });
    assert.deepEqual(e, {
      adresse: '192.0.2.30',
      posee: true,
      relais: new Set(['192.0.2.20']),
      noms: [NOM],
      jetonFichier: '/etc/gc-cockpit/relais.jeton',
      utilisateurs: new Set(['alice']),
      identite: 'remote-user',
    });
    assert.ok(!('clients' in e));
  });
  it('EX-019 : relais IPv6 ramené à la forme canonique ; IPv4 mappée ramenée', () => {
    const e = lireEcoute({ ...base, ecoute: '2001:db8::30', relais: ['2001:DB8::20', '::ffff:192.0.2.21'], noms: [NOM] });
    assert.deepEqual([...(e.relais ?? [])], ['2001:db8::20', '192.0.2.21']);
    assert.ok(hotesAdmis(e, 8790).has('[2001:db8::30]:8790'));
  });
  it('config de bouclage : sans clé `noms`, `relais` ni `utilisateurs`, même undefined', () => {
    for (const config of [{}, { ecoute: '127.0.0.2' }]) {
      const e = lireEcoute(config);
      assert.ok(!('noms' in e) && !('relais' in e) && !('utilisateurs' in e) && !('jetonFichier' in e), JSON.stringify(config));
    }
  });
  it('bord : bouclage avec relais accepté', () => {
    assert.deepEqual(lireEcoute({ ...base, ecoute: '127.0.0.2', relais: ['127.0.0.3'], noms: [NOM] }).relais, new Set(['127.0.0.3']));
  });
});

describe('AC-001 : bords de la grammaire d\'un nom', () => {
  const nom = (n: unknown) => lireEcoute({ ...base, noms: [n] }).noms?.[0];
  const rejete = (n: unknown) => assert.throws(() => lireEcoute({ ...base, noms: [n] }), ErreurEcoute, JSON.stringify(n));
  it('un seul niveau accepté (H-2) ; majuscules ramenées', () => {
    assert.equal(nom('cockpit'), 'cockpit');
    assert.equal(nom('COCKPIT.Example.INTERNAL'), NOM);
  });
  it('étiquette de 63 caractères acceptée, de 64 refusée', () => {
    assert.equal(nom(`${'a'.repeat(63)}.example`), `${'a'.repeat(63)}.example`);
    rejete(`${'a'.repeat(64)}.example`);
  });
  it('nom de 253 caractères accepté, de 254 refusé', () => {
    const long = (n: number) => [...Array(Math.ceil(n / 50))].map(() => 'a'.repeat(49)).join('.').slice(0, n).replace(/\.$/, 'b');
    assert.equal(long(253).length, 253);
    assert.equal(nom(long(253)), long(253));
    rejete(`${long(253)}c`);
  });
  it('tiret en tête ou en queue d\'étiquette, étiquette vide, vide, espace : refusés', () => {
    for (const n of ['-cockpit.example', 'cockpit-.example', 'a..b', '', ' cockpit.example', 'cockpit.example\n', 'co_ckpit.example', '.example']) rejete(n);
  });
  it('non ASCII refusé, y compris le signe kelvin (U+212A) qui deviendrait `k` en minuscules', () => {
    rejete('ké.example');
    rejete('\u212Aockpit.example.internal');
    assert.equal('\u212Aockpit'.toLowerCase(), 'kockpit'); // le piège existe : c'est pourquoi on teste avant toLowerCase
    rejete('cockpit.\u017Fxample'); // s long (U+017F) : se ramène à `s` en majuscules
  });
  it('nom qui ressemble à une IPv4 refusé, bien formé ou non', () => {
    for (const n of ['192.0.2.1', '192.0.2.256', 'cockpit.42', '42']) rejete(n);
  });
  it('N-1 : cockpit.0x7f est un nom ordinaire (dernière étiquette non entièrement numérique), accepté', () => {
    assert.equal(nom('cockpit.0x7f'), 'cockpit.0x7f');
  });
  it('IPv6 abrégée ou non, zone, mappée : relais ramené ou refusé', () => {
    const r = (relais: unknown) => lireEcoute({ ...base, ecoute: '2001:db8::30', noms: [NOM], relais: [relais] }).relais;
    assert.deepEqual(r('2001:db8:0:0:0:0:0:20'), new Set(['2001:db8::20']));
    assert.deepEqual(r('2001:db8::20'), new Set(['2001:db8::20']));
    assert.deepEqual(r('::ffff:192.0.2.20'), new Set(['192.0.2.20']));
    assert.throws(() => r('fe80::1%eth0'), ErreurEcoute);
    assert.throws(() => r(42), ErreurEcoute);
  });
  it('doublon de relais fondu', () => {
    assert.equal(lireEcoute({ ...base, relais: ['192.0.2.20', '::ffff:192.0.2.20'], noms: [NOM] }).relais?.size, 1);
  });
});

describe('admettre : la classe vient de l\'adresse de la socket (#45)', () => {
  const port = 8790;
  const JETON = '0123456789abcdef0123456789abcdef';
  const a = admission(lireEcoute({ ...base, noms: [NOM, AUTRE] }), port, Buffer.from(JETON));
  const RELAIS = '192.0.2.20';
  const ETRANGER = '192.0.2.99';
  const adresseHote = `192.0.2.30:${port}`;
  // Une requête qui vient du relais, authentifiée : jeton du relais et identité de la liste.
  const ok = (source: string, h: string | undefined, o: string | undefined, exigee: boolean) => admettre(a, source, h, o, exigee, JETON, 'alice');
  for (const exigee of [false, true]) {
    it(`relais, exigee=${exigee} : Host nommé + Origin https://<Host> (ou absente si non exigée) → nom ; le reste → null`, () => {
      assert.equal(ok(RELAIS, NOM, `https://${NOM}`, exigee), 'nom');
      assert.equal(ok(RELAIS, AUTRE, `https://${AUTRE}`, exigee), 'nom');
      assert.equal(ok(RELAIS, NOM, undefined, exigee), exigee ? null : 'nom');
      assert.equal(ok(RELAIS, NOM, `http://${NOM}`, exigee), null);
      assert.equal(ok(RELAIS, NOM, `https://${AUTRE}`, exigee), null);
      assert.equal(ok(RELAIS, NOM, `http://${adresseHote}`, exigee), null);
      assert.equal(ok(RELAIS, NOM, 'null', exigee), null);
      for (const h of [adresseHote, `localhost:${port}`, `127.0.0.1:${port}`, 'localhost', 'evil.example', `${NOM}:8443`, NOM.toUpperCase(), `${NOM}.`, '', undefined]) {
        assert.equal(ok(RELAIS, h, h && `https://${h}`, exigee), null, String(h));
        assert.equal(ok(RELAIS, h, h && `http://${h}`, exigee), null, String(h));
      }
    });
    it(`#88 hors relais, mode relais, exigee=${exigee} : refusé, même avec jeton, identité et un nom admis ; un nom n'est jamais admis`, () => {
      for (const source of ['192.0.2.10', ETRANGER, '127.0.0.1']) {
        for (const [h, o] of [[adresseHote, `http://${adresseHote}`], [`localhost:${port}`, `http://localhost:${port}`], [NOM, `https://${NOM}`], [NOM, undefined]] as const) {
          assert.equal(ok(source, h, o, exigee), null, `${source} ${h} ${o}`);
        }
        assert.equal(ok(source, undefined, undefined, exigee), null);
      }
    });
  }
  it('source absente ou illisible : pas un relais', () => {
    assert.equal(ok(undefined as unknown as string, NOM, `https://${NOM}`, true), null);
    assert.equal(ok('pas-une-ip', NOM, `https://${NOM}`, true), null);
    assert.equal(ok(undefined as unknown as string, adresseHote, `http://${adresseHote}`, true), null);
  });
  it('source IPv4 mappée d\'un relais : reconnue sous sa forme canonique', () => {
    assert.equal(ok(`::ffff:${RELAIS}`, NOM, `https://${NOM}`, true), 'nom');
  });
  it('bouclage direct : les règles d\'avant, sans jeton ni identité ; un nom n\'est jamais admis', () => {
    const e = lireEcoute({ ecoute: '127.0.0.2' });
    const av = admission(e, port);
    const hotes = hotesAdmis(e, port);
    const origines = originesAdmises(e, port);
    for (const h of [...hotes, NOM, 'evil.example', undefined]) {
      for (const o of [...origines, `https://${h}`, 'null', undefined]) {
        for (const exigee of [false, true]) {
          const avant = h !== undefined && hotes.has(h) && (o === undefined ? !exigee : origines.has(o));
          assert.equal(admettre(av, '127.0.0.1', h, o, exigee), avant ? 'adresse' : null, `${h} ${o} ${exigee}`);
        }
      }
    }
  });
});

describe('cspPage et cspCadre avec noms (#45)', () => {
  const scripts = "'self' 'sha256-abc'";
  const d = '192.0.2.30:8790';
  const avant =
    "default-src 'self'; script-src 'self' 'sha256-abc'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
    "font-src 'self' data:; connect-src 'self' ws://192.0.2.30:8790; frame-src 'self'; " +
    "frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
  it('EX-006 : cspPage non nommée = la chaîne d\'avant littérale', () => {
    assert.equal(cspPage(scripts, d, false), avant);
  });
  it('EX-006 : nommée, ne diffère que par wss://<nom>', () => {
    assert.equal(cspPage(scripts, NOM, true), avant.replace('ws://192.0.2.30:8790', `wss://${NOM}`));
  });
  it('EX-007 : cspCadre d\'avant inchangée, noms ajoutés dans l\'ordre à la fin de frame-ancestors', () => {
    const ancienne =
      "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; " +
      "img-src data:; font-src data:; form-action 'none'; base-uri 'none'; " +
      'frame-ancestors http://localhost:8790 http://127.0.0.1:8790';
    assert.equal(cspCadre(8790), ancienne);
    assert.equal(cspCadre(8790, '192.0.2.10'), `${ancienne} http://192.0.2.10:8790`);
    assert.equal(cspCadre(8790, '192.0.2.10', []), `${ancienne} http://192.0.2.10:8790`);
    assert.equal(cspCadre(8790, '192.0.2.10', [NOM, AUTRE]), `${ancienne} http://192.0.2.10:8790 https://${NOM} https://${AUTRE}`);
    assert.ok(cspCadre(8790, undefined, [NOM]).endsWith(`http://127.0.0.1:8790 https://${NOM}`));
  });
});

describe('relais en réseau IPv4 (#46)', () => {
  const c = (relais: unknown, plus: object = {}) => ({ ...base, noms: [NOM], relais, ...plus });
  it('RS-001 : a.b.c.d/n lu en réseau, à côté des adresses exactes', () => {
    const e = lireEcoute(c(['10.42.0.0/16', '192.0.2.20']));
    assert.deepEqual(e.reseaux, [{ base: 10 * 2 ** 24 + 42 * 2 ** 16, longueur: 16 }]);
    assert.deepEqual([...(e.relais ?? [])], ['192.0.2.20']);
    assert.equal(lireEcoute(c(['192.0.2.20'])).reseaux, undefined);
  });
  it('RS-002 : longueur hors de 8..32, bits d\'hôte, IPv6, texte : refusés, le message nomme l\'entrée', () => {
    for (const r of ['10.0.0.0/7', '0.0.0.0/0', '10.42.0.0/33', '10.42.0.1/16', '2001:db8::/32', '10.42.0.0/x', '10.42.0/16']) {
      refuse(c([r]), /`relais\[0\]` n'est ni une adresse IP exacte, ni un réseau IPv4/);
    }
  });
  it('RS-003 : dans le réseau = relais ; hors du réseau ou IPv6 = non', () => {
    const r = lireEcoute(c(['10.42.0.0/16'])).reseaux;
    assert.equal(dansReseaux(r, '10.42.0.7'), true);
    assert.equal(dansReseaux(r, '10.42.255.255'), true);
    assert.equal(dansReseaux(r, '10.43.0.1'), false);
    assert.equal(dansReseaux(r, '192.0.2.20'), false);
    assert.equal(dansReseaux(r, '2001:db8::1'), false);
    assert.equal(dansReseaux(undefined, '10.42.0.7'), false);
    assert.equal(reseau('10.42.0.0/16')?.longueur, 16);
  });
  it('RS-005 : admettre classe en « nom » une source du réseau authentifiée, et refuse un nom venu d\'ailleurs', () => {
    const J = '0123456789abcdef0123456789abcdef';
    const a = admission(lireEcoute(c(['10.42.0.0/16'])), 8791, Buffer.from(J));
    assert.equal(admettre(a, '10.42.0.9', NOM, `https://${NOM}`, true, J, 'alice'), 'nom');
    assert.equal(admettre(a, '::ffff:10.42.0.9', NOM, undefined, false, J, 'alice'), 'nom');
    assert.equal(admettre(a, '10.43.0.9', NOM, `https://${NOM}`, true, J, 'alice'), null);
  });
});

describe('jeton du relais (#47)', () => {
  const JETON = '0123456789abcdef0123456789abcdef';
  const dossier = mkdtempSync(join(tmpdir(), 'jeton-relais-'));
  const fichier = (contenu: string, mode = 0o600) => {
    const f = join(dossier, `j-${Math.random().toString(36).slice(2)}`);
    writeFileSync(f, contenu);
    chmodSync(f, mode);
    return f;
  };
  const c = (plus: object) => ({ ...base, noms: [NOM], relais: ['10.42.0.0/16'], ...plus });
  it('RJ-001 : la clé exige un chemin absolu et des relais ; #88 : elle est obligatoire avec `relais`', () => {
    refuse(c({ relais_jeton_fichier: 'relatif/jeton' }), /`relais_jeton_fichier` doit être le chemin absolu/);
    refuse(c({ relais_jeton_fichier: 42 }), /`relais_jeton_fichier` doit être le chemin absolu/);
    refuse({ ecoute: '127.0.0.2', relais_jeton_fichier: '/x' }, /`relais_jeton_fichier` sans `relais`/);
    refuse(c({ relais_jeton_fichier: undefined }), /`relais` sans `relais_jeton_fichier`.*forgerait l'identité/);
    assert.equal(lireEcoute(c({ relais_jeton_fichier: '/etc/jeton' })).jetonFichier, '/etc/jeton');
  });
  it('RJ-002 : fichier lisible par d\'autres, trop court ou absent : refusé, sans jamais citer le contenu', () => {
    assert.throws(() => lireJetonRelais(fichier(JETON, 0o640)), (e: Error) => /droits attendus : 600/.test(e.message) && !e.message.includes(JETON));
    assert.throws(() => lireJetonRelais(fichier('court')), /moins de 16 octets/);
    assert.throws(() => lireJetonRelais(join(dossier, 'absent')), /illisible/);
    assert.equal(lireJetonRelais(fichier(JETON + '\n')).toString(), JETON);
  });
  it('RJ-003 : jetonValide à temps constant : absent, répété, mauvais ou d\'une autre longueur = non ; le bon = oui', () => {
    const b = Buffer.from(JETON);
    assert.equal(jetonValide(b, undefined), false);
    assert.equal(jetonValide(b, [JETON, JETON]), false);
    assert.equal(jetonValide(b, JETON.slice(0, -1) + '0'), false);
    assert.equal(jetonValide(b, JETON + 'x'), false);
    assert.equal(jetonValide(b, JETON), true);
  });
  it('RJ-004 : une requête relayée sans le bon en-tête est refusée ; avec, elle passe ; sans jeton chargé, le mode relais refuse tout', () => {
    const a = admission(lireEcoute(c({})), 8791, Buffer.from(JETON));
    assert.equal(admettre(a, '10.42.0.30', NOM, `https://${NOM}`, true, undefined, 'alice'), null);
    assert.equal(admettre(a, '10.42.0.30', NOM, `https://${NOM}`, true, 'faux-jeton-de-trente-deux-octets', 'alice'), null);
    assert.equal(admettre(a, '10.42.0.30', NOM, `https://${NOM}`, true, JETON, 'alice'), 'nom');
    const sans = admission(lireEcoute(c({})), 8791);
    assert.equal(admettre(sans, '10.42.0.30', NOM, `https://${NOM}`, true, JETON, 'alice'), null);
  });
});

// ---- Identité derrière le relais (#88) : `utilisateurs`, `identite_entete`, jugement de la requête.
describe('identité derrière le relais (#88)', () => {
  const JETON = '0123456789abcdef0123456789abcdef';
  const c = (plus: object) => ({ ...base, noms: [NOM], ...plus });
  const port = 8790;
  const a = admission(lireEcoute(c({ utilisateurs: ['alice', 'Bob'] })), port, Buffer.from(JETON));
  const juge = (identite: string | string[] | undefined, source = '192.0.2.20', jeton: string | null = JETON) => juger(a, source, NOM, `https://${NOM}`, true, jeton ?? undefined, identite);

  it('ID-001 : `utilisateurs` obligatoire avec `relais`, liste non vide d\'identités exactes', () => {
    refuse({ ...base, noms: [NOM], utilisateurs: undefined }, /`relais` sans `utilisateurs` : poser `utilisateurs`.*une ou plusieurs personnes/);
    refuse(c({ utilisateurs: [] }), /`utilisateurs` est vide/);
    refuse(c({ utilisateurs: 'alice' }), /`utilisateurs` doit être une liste/);
    for (const mauvais of [42, '', 'a b', 'a\nb', 'é', 'x'.repeat(129), null]) refuse(c({ utilisateurs: ['alice', mauvais] }), /`utilisateurs\[1\]` doit être une identité exacte/);
  });
  it('ID-002 : `utilisateurs` ou `identite_entete` sans relais : refusés, le message dit de les retirer', () => {
    refuse({ ecoute: '127.0.0.2', utilisateurs: ['alice'] }, /`utilisateurs` sans `relais`.*retirer `utilisateurs`/);
    refuse({ utilisateurs: ['alice'] }, /`utilisateurs` sans `relais`/);
    refuse({ identite_entete: 'Remote-User' }, /`identite_entete` sans `relais`.*retirer `identite_entete`/);
  });
  it('ID-003 : doublons fondus, casse gardée ; en-tête réglable, ramené en minuscules, `remote-user` par défaut', () => {
    const e = lireEcoute(c({ utilisateurs: ['alice', 'Alice', 'alice'] }));
    assert.deepEqual([...e.utilisateurs!], ['alice', 'Alice']);
    assert.equal(e.identite, 'remote-user');
    assert.equal(lireEcoute(c({ identite_entete: 'X-Authelia-User' })).identite, 'x-authelia-user');
    assert.equal(admission(lireEcoute(c({ identite_entete: 'X-Authelia-User' })), port).identite, 'x-authelia-user');
  });
  it('ID-004 : un nom d\'en-tête que le cockpit lit pour autre chose, ou mal formé : refusé', () => {
    for (const mauvais of ['Host', 'origin', 'X-Relais-Jeton', 'Cookie', 'Authorization', 'Proxy-Authorization', 'From', 'Referer', 'Max-Forwards', 'Upgrade', '', 'a b', 'a:b', 'é', 42, null]) {
      refuse(c({ identite_entete: mauvais }), /`identite_entete` doit être un nom d'en-tête simple/);
    }
  });
  it('ID-005 : du relais, avec le jeton : identité de la liste → nom ; sinon refus, avec le motif', () => {
    assert.deepEqual(juge('alice'), { classe: 'nom', identite: 'alice' }); // l'identité admise est rendue avec le verdict
    assert.deepEqual(juge('Bob'), { classe: 'nom', identite: 'Bob' });
    assert.deepEqual(juge(undefined), { refus: MOTIFS.identiteAbsente });
    assert.deepEqual(juge(''), { refus: MOTIFS.identiteAbsente });
    assert.deepEqual(juge(['alice', 'alice']), { refus: MOTIFS.identiteAbsente }); // en-tête répété
    assert.deepEqual(juge('mallory'), { refus: MOTIFS.identiteHorsListe, identite: 'mallory' });
    for (const proche of ['Alice', 'ALICE', 'alice ', ' alice', 'alice, alice', 'alice\u0000', 'bob']) assert.equal('classe' in juge(proche), false, JSON.stringify(proche));
  });
  it('ID-006 : le jeton du relais vient avant l\'identité : sans lui, même une bonne identité est refusée', () => {
    assert.deepEqual(juge('alice', '192.0.2.20', null), { refus: MOTIFS.jeton });
    assert.deepEqual(juge('alice', '192.0.2.20', 'faux'), { refus: MOTIFS.jeton });
    assert.deepEqual(juge('mallory', '192.0.2.20', 'faux'), { refus: MOTIFS.jeton });
  });
  it('ID-007 : une identité présentée par une adresse qui n\'est pas un relais n\'a aucun effet : refus, motif « adresse »', () => {
    for (const source of ['192.0.2.99', '192.0.2.10', '127.0.0.1', '::1']) {
      assert.deepEqual(juger(a, source, `192.0.2.30:${port}`, `http://192.0.2.30:${port}`, true, JETON, 'alice'), { refus: MOTIFS.poste }, source);
      assert.deepEqual(juger(a, source, NOM, `https://${NOM}`, true, JETON, 'alice'), { refus: MOTIFS.poste }, source);
    }
  });
  it('ID-008 : en bouclage, l\'en-tête d\'identité n\'est pas lu : ni requis, ni cause de refus, ni cause d\'admission', () => {
    const b = admission(lireEcoute({ ecoute: '127.0.0.2' }), port);
    for (const identite of [undefined, 'alice', 'mallory', ['a', 'b'], '']) {
      assert.deepEqual(juger(b, '127.0.0.1', `127.0.0.2:${port}`, `http://127.0.0.2:${port}`, true, undefined, identite), { classe: 'adresse' }); // pas d'identité en bouclage
      assert.deepEqual(juger(b, '127.0.0.1', NOM, `https://${NOM}`, true, JETON, 'alice'), { refus: MOTIFS.hote });
    }
  });
  it('ID-009 : Host ou Origin faux d\'un relais authentifié : refus, motif « Host ou Origin »', () => {
    assert.deepEqual(juger(a, '192.0.2.20', 'evil.example', 'https://evil.example', true, JETON, 'alice'), { refus: MOTIFS.hote });
    assert.deepEqual(juger(a, '192.0.2.20', NOM, `http://${NOM}`, true, JETON, 'alice'), { refus: MOTIFS.hote });
    assert.deepEqual(juger(a, '192.0.2.20', NOM, undefined, true, JETON, 'alice'), { refus: MOTIFS.hote });
    assert.deepEqual(juger(a, '192.0.2.20', NOM, undefined, false, JETON, 'alice'), { classe: 'nom', identite: 'alice' });
  });
});
