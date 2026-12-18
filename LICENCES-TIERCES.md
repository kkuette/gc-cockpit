# Licences tierces

Document produit par `node outils/licences-tierces.ts ecrire` ; ne pas modifier à la main.

Ce document couvre ce que la page construite (`npm run build`) et l'image embarquent de code tiers : fermeture d'exécution des `dependencies` racine, paquets de la page, dépendances du module `documents` ; les outils de construction seuls (Vite, TypeScript, ESLint, types, …) sont exclus. Les textes reprennent le fichier de licence de chaque paquet installé, une fois par texte identique à la mise en forme près ; chaque ligne cite ses mentions.

## Composants système de l'image

L'image (`deploiement/Dockerfile`) récupère à sa construction, sans les redistribuer : Node.js (MIT), kubectl (Apache-2.0), tini (MIT), git (GPL-2.0-only), procps (GPL/LGPL), base Debian (licences de ses paquets). Textes non recopiés.

## Paquets

- @fastify/accept-negotiator 2.1.1 — MIT — M1 — T1
- @fastify/ajv-compiler 4.0.7 — MIT — M1 — T1
- @fastify/deepmerge 3.2.2 — MIT — M1 — T1
- @fastify/error 4.2.1 — MIT — M2 — T1
- @fastify/fast-json-stringify-compiler 5.1.1 — MIT — M1 — T1
- @fastify/forwarded 3.1.1 — MIT — M3 M4 — T1
- @fastify/merge-json-schemas 0.2.2 — MIT — M5 — T1
- @fastify/proxy-addr 5.1.2 — MIT — M6 M4 — T1
- @fastify/send 4.2.0 — MIT — M7 M8 M9 — T1
- @fastify/static 10.1.6 — MIT — M10 — T1
- @lukeed/ms 2.0.2 — MIT — M11 — T1
- @napi-rs/canvas 1.1.0 (famille : 11 binaires de plateforme optionnels, jamais chargés) — MIT — M12 M13 — T1 T2
- @pinojs/redact 0.4.0 — MIT — M14 — T1
- @xmldom/xmldom 0.8.15 — MIT — M15 M16 — T1
- abstract-logging 2.0.1 — MIT — M17 — T1
- ajv 8.20.0 — MIT — M18 — T1
- ajv-formats 3.0.1 — MIT — M19 — T1
- argparse 1.0.10 — MIT — M20 — T1
- atomic-sleep 1.0.0 — MIT — M21 — T1
- avvio 9.3.1 — MIT — M22 M2 — T1
- balanced-match 4.0.4 — MIT — M23 M24 — T1
- base64-js 1.5.1 — MIT — M25 — T1
- brace-expansion 5.0.12 — MIT — M26 M27 — T1
- content-disposition 3.0.0 — MIT — M3 — T1
- cookie 2.0.1 — MIT — M28 M29 — T1
- core-util-is 1.0.3 — MIT — M30 — T1
- depd 2.0.0 — MIT — M31 — T1
- dequal 2.0.3 — MIT — M11 — T1
- dingbat-to-unicode 1.0.2 — BSD-2-Clause — M32 — T3
- duck 0.1.12 — BSD (variante BSD-2-Clause lue dans son fichier de licence) — M33 — T3
- escape-html 1.0.3 — MIT — M34 M35 M36 — T1
- fast-decode-uri-component 1.0.1 — MIT — M37 M38 M39 — T1
- fast-deep-equal 3.1.3 — MIT — M40 — T1
- fast-json-stringify 7.1.2 — MIT — M41 M42 — T1
- fast-querystring 1.1.2 — MIT — M43 — T1
- fast-uri 3.1.9 — BSD-3-Clause — M44 M4 — T4
- fast-uri 4.2.3 — BSD-3-Clause — M44 M4 — T4
- fastify 5.12.7 — MIT — M42 — T1
- fastify-plugin 6.0.1 — MIT — M10 — T1
- fastq 1.20.3 — ISC — M45 — T5
- find-my-way 9.10.0 — MIT — M46 — T1
- glob 13.0.6 — BlueOak-1.0.0 — M47 — T6
- http-errors 2.0.1 — MIT — M48 M49 — T1
- immediate 3.0.6 — MIT — M50 — T1
- inherits 2.0.4 — ISC — M51 — T5
- ipaddr.js 2.5.0 — MIT — M52 — T1
- isarray 1.0.0 — MIT — M53 — T1
- json-schema-ref-resolver 3.0.1 — MIT — M9 — T1
- json-schema-traverse 1.0.0 — MIT — M40 — T1
- jszip 3.10.2 — (MIT OR GPL-3.0-or-later) — utilisé sous MIT — M54 — T1
- lie 3.3.0 — MIT — M55 — T1
- light-my-request 6.8.0 — BSD-3-Clause — M56 M57 M10 — T7
- lop 0.4.2 — BSD-2-Clause — M33 — T3
- lru-cache 11.5.3 — BlueOak-1.0.0 — M58 — T8
- mammoth 1.13.0 — BSD-2-Clause — M33 — T3
- marked 18.1.1 — MIT — M59 M60 M61 — T1 T9
- mime 3.0.0 — MIT — M62 — T1
- minimatch 10.2.6 — BlueOak-1.0.0 — M63 — T8
- minipass 7.1.3 — BlueOak-1.0.0 — M64 — T8
- on-exit-leak-free 2.1.2 — MIT — M65 — T1
- option 0.2.4 — BSD-2-Clause — M33 — T3
- pako 1.0.11 — (MIT AND Zlib) — M66 M67 M68 — T1 T10
- path-scurry 2.0.2 — BlueOak-1.0.0 — M69 — T8
- pdfjs-dist 6.4.299 — Apache-2.0 — M70 — T11
- pino 10.4.0 — MIT — M71 — T1
- pino-abstract-transport 3.0.0 — MIT — M72 — T1
- pino-std-serializers 7.1.0 — MIT — M73 — T1
- prismjs 1.30.0 — MIT — M74 — T1
- process-nextick-args 2.0.1 — MIT — M75 — T1
- process-warning 5.1.1 — MIT — M2 — T1
- quick-format-unescaped 4.0.4 — MIT — M76 — T1
- react 19.3.1 — MIT — M77 — T1
- react-dom 19.3.1 — MIT — M77 — T1
- readable-stream 2.3.8 — MIT — M30 — T12
- real-require 1.0.0 — MIT — M78 — T1
- require-from-string 2.0.2 — MIT — M79 — T1
- ret 0.5.1 — MIT — M80 — T1
- reusify 1.1.0 — MIT — M81 — T1
- rfdc 1.4.1 — MIT — M82 — T1
- safe-buffer 5.1.2 — MIT — M83 — T1
- safe-regex2 5.1.2 — MIT — M84 — T1
- safe-stable-stringify 2.5.0 — MIT — M85 — T1
- scheduler 0.28.0 — MIT — M77 — T1
- secure-json-parse 4.1.1 — BSD-3-Clause — M86 M84 — T13
- semver 7.8.5 — ISC — M87 — T5
- set-cookie-parser 3.1.4 — MIT — M88 — T1
- setimmediate 1.0.5 — MIT — M89 — T1
- setprototypeof 1.2.0 — ISC — M90 — T5
- sonic-boom 4.2.1 — MIT — M91 — T1
- split2 4.2.0 — ISC — M92 — T5
- sprintf-js 1.0.3 — BSD-3-Clause — M93 — T14
- statuses 2.0.2 — MIT — M94 M95 — T1
- string_decoder 1.1.1 — MIT — M30 — T12
- thread-stream 4.2.0 — MIT — M65 — T1
- toad-cache 3.7.4 — MIT — M96 — T1
- toidentifier 1.0.1 — MIT — M95 — T1
- underscore 1.13.8 — MIT — M97 — T1
- util-deprecate 1.0.2 — MIT — M98 — T1
- ws 8.22.0 — MIT — M99 M100 M101 — T1
- xmlbuilder 10.1.1 — MIT — M102 — T1
- yaml 2.9.1 — ISC — M103 — T5

## Mentions de droit d'auteur

- M1 Copyright (c) 2022-present The Fastify team <https://github.com/fastify/fastify#team>
- M2 Copyright (c) 2020-present The Fastify team <https://github.com/fastify/fastify#team>
- M3 Copyright (c) 2014-2017 Douglas Christopher Wilson
- M4 Copyright (c) 2021-present The Fastify team <https://github.com/fastify/fastify#team>
- M5 Copyright (c) 2024-present The Fastify team <https://github.com/fastify/fastify#team>
- M6 Copyright (c) 2014-2016 Douglas Christopher Wilson
- M7 Copyright (c) 2012 TJ Holowaychuk
- M8 Copyright (c) 2014-2022 Douglas Christopher Wilson
- M9 Copyright (c) 2023-present The Fastify team <https://github.com/fastify/fastify#team>
- M10 Copyright (c) 2017-present The Fastify team <https://github.com/fastify/fastify#team>
- M11 Copyright (c) Luke Edwards <luke.edwards05@gmail.com> (lukeed.com)
- M12 Copyright (c) 2020 lynweklm@gmail.com
- M13 Copyright 2015 The Chromium Authors
- M14 Copyright (c) 2025 pinojs contributors
- M15 Copyright 2019 - present Christopher J. Brody and other contributors, as listed in: https://github.com/xmldom/xmldom/graphs/contributors
- M16 Copyright 2012 - 2017 @jindw <jindw@xidea.org> and other contributors, as listed in: https://github.com/jindw/xmldom/graphs/contributors
- M17 auteur déclaré : James Sumners <james.sumners@gmail.com>
- M18 Copyright (c) 2015-2021 Evgeny Poberezkin
- M19 Copyright (c) 2020 Evgeny Poberezkin
- M20 Copyright (C) 2012 by Vitaly Puzrin
- M21 Copyright (c) 2020 David Mark Clements
- M22 Copyright (c) 2016-2020 Matteo Collina
- M23 Original code Copyright Julian Gruber <julian@juliangruber.com>
- M24 Port to TypeScript Copyright Isaac Z. Schlueter <i@izs.me>
- M25 Copyright (c) 2014 Jameson Little
- M26 Copyright Julian Gruber <julian@juliangruber.com>
- M27 TypeScript port Copyright Isaac Z. Schlueter <i@izs.me>
- M28 Copyright (c) 2012-2014 Roman Shtylman <shtylman@gmail.com>
- M29 Copyright (c) 2015 Douglas Christopher Wilson <doug@somethingdoug.com>
- M30 Copyright Node.js contributors. All rights reserved.
- M31 Copyright (c) 2014-2018 Douglas Christopher Wilson
- M32 Copyright (c) 2021, Michael Williamson
- M33 Copyright (c) 2013, Michael Williamson
- M34 Copyright (c) 2012-2013 TJ Holowaychuk
- M35 Copyright (c) 2015 Andreas Lubbe
- M36 Copyright (c) 2015 Tiancheng "Timothy" Gu
- M37 Copyright (c) 2018 Tomas Della Vedova
- M38 Copyright (c) 2017 Justin Ridgewell
- M39 Copyright (c) 2008-2009 Bjoern Hoehrmann <bjoern@hoehrmann.de>
- M40 Copyright (c) 2017 Evgeny Poberezkin
- M41 Copyright (c) 2016-present Matteo Collina
- M42 Copyright (c) 2016-present The Fastify team <https://github.com/fastify/fastify#team>
- M43 Copyright (c) 2022 Yagiz Nizipli
- M44 Copyright (c) 2011-2021, Gary Court until https://github.com/garycourt/uri-js/commit/a1acf730b4bba3f1097c9f52e7d9d3aba8cdcaae
- M45 Copyright (c) 2015-2020, Matteo Collina <matteo.collina@gmail.com>
- M46 Copyright (c) 2017-2019 Tomas Della Vedova
- M47 auteur déclaré : Isaac Z. Schlueter <i@izs.me> (https://blog.izs.me/)
- M48 Copyright (c) 2014 Jonathan Ong me@jongleberry.com
- M49 Copyright (c) 2016 Douglas Christopher Wilson doug@somethingdoug.com
- M50 Copyright (c) 2012 Barnesandnoble.com, llc, Donavon West, Domenic Denicola, Brian Cavalier
- M51 Copyright (c) Isaac Z. Schlueter
- M52 Copyright (C) 2011-2017 whitequark <whitequark@whitequark.org>
- M53 Copyright (c) 2013 Julian Gruber &lt;julian@juliangruber.com&gt;
- M54 Copyright (c) 2009-2016 Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso
- M55 Copyright (c) 2014-2018 Calvin Metcalf, Jordan Harband
- M56 Copyright (c) 2012-2014, Walmart
- M57 Copyright (c) 2012-2017, Project contributors
- M58 auteur déclaré : Isaac Z. Schlueter <i@izs.me>
- M59 Copyright (c) 2018+, MarkedJS (https://github.com/markedjs/)
- M60 Copyright (c) 2011-2018, Christopher Jeffrey (https://github.com/chjj/)
- M61 Copyright © 2004, John Gruber
- M62 Copyright (c) 2010 Benjamin Thomas, Robert Kieffer
- M63 auteur déclaré : Isaac Z. Schlueter <i@izs.me> (http://blog.izs.me)
- M64 auteur déclaré : Isaac Z. Schlueter <i@izs.me> (http://blog.izs.me/)
- M65 Copyright (c) 2021 Matteo Collina
- M66 Copyright (C) 2014-2017 by Vitaly Puzrin and Andrei Tuputcyn
- M67 (C) 1995-2013 Jean-loup Gailly and Mark Adler
- M68 (C) 2014-2017 Vitaly Puzrin and Andrey Tupitsin
- M69 auteur déclaré : Isaac Z. Schlueter <i@izs.me> (https://blog.izs.me)
- M70 aucune mention de droit d'auteur dans le fichier de licence
- M71 Copyright (c) 2016-present Matteo Collina, David Mark Clements and the Pino contributors listed at <https://github.com/pinojs/pino#the-team> and in the README file.
- M72 Copyright (c) 2021 pino
- M73 Copyright Mateo Collina, David Mark Clements, James Sumners
- M74 Copyright (c) 2012 Lea Verou
- M75 Copyright (c) 2015 Calvin Metcalf
- M76 Copyright (c) 2016-2019 David Mark Clements
- M77 Copyright (c) Meta Platforms, Inc. and affiliates.
- M78 Copyright (c) 2021 Paolo Insogna and the real-require contributors
- M79 Copyright (c) Vsevolod Strukchinsky <floatdrop@gmail.com> (github.com/floatdrop)
- M80 Copyright (C) 2011 by fent
- M81 Copyright (c) 2015-2024 Matteo Collina
- M82 Copyright 2019 "David Mark Clements <david.mark.clements@gmail.com>"
- M83 Copyright (c) Feross Aboukhadijeh
- M84 Copyright (c) 2019-present The Fastify team <https://github.com/fastify/fastify#team>
- M85 Copyright (c) Ruben Bridgewater
- M86 Copyright (c) 2019, Sideway Inc, and project contributors
- M87 Copyright (c) Isaac Z. Schlueter and Contributors
- M88 Copyright (c) 2015 Nathan Friedly <nathan@nfriedly.com> (http://nfriedly.com/)
- M89 Copyright (c) 2012 Barnesandnoble.com, llc, Donavon West, and Domenic Denicola
- M90 Copyright (c) 2015, Wes Todd
- M91 Copyright (c) 2017 Matteo Collina
- M92 Copyright (c) 2014-2018, Matteo Collina <hello@matteocollina.com>
- M93 Copyright (c) 2007-2014, Alexandru Marasteanu <hello [at) alexei (dot] ro>
- M94 Copyright (c) 2014 Jonathan Ong <me@jongleberry.com>
- M95 Copyright (c) 2016 Douglas Christopher Wilson <doug@somethingdoug.com>
- M96 Copyright (c) 2023 Igor Savin
- M97 Copyright (c) 2009-2022 Jeremy Ashkenas, Julian Gonggrijp, and DocumentCloud and Investigative Reporters & Editors
- M98 Copyright (c) 2014 Nathan Rajlich <nathan@tootallnate.net>
- M99 Copyright (c) 2011 Einar Otto Stangvik <einaros@gmail.com>
- M100 Copyright (c) 2013 Arnout Kazemier and contributors
- M101 Copyright (c) 2016 Luigi Pinca and contributors
- M102 Copyright (c) 2013 Ozgur Ozcitak
- M103 Copyright Eemeli Aro <eemeli@gmail.com>

## Textes de licence

### T1 — MIT

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

### T2 — BSD-3-Clause (licence Chromium)

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. * Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. * Neither the name of Google LLC nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

### T3 — BSD-2-Clause

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. 2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

### T4 — BSD-3-Clause

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: * Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. * Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. * The names of any contributors may not be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDERS AND CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

*   *   *

The complete list of contributors can be found at: - https://github.com/garycourt/uri-js/graphs/contributors

### T5 — ISC

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

### T6 — BlueOak-1.0.0

All packages under `src/` are licensed according to the terms in their respective `LICENSE` or `LICENSE.md` files.

The remainder of this project is licensed under the Blue Oak Model License, as follows:

-----

# Blue Oak Model License

Version 1.0.0

## Purpose

This license gives everyone as much permission to work with this software as possible, while protecting contributors from liability.

## Acceptance

In order to receive this license, you must agree to its rules.  The rules of this license are both obligations under that agreement and conditions to your license. You must not do anything with this software that triggers a rule that you cannot or will not follow.

## Copyright

Each contributor licenses you to do everything with this software that would otherwise infringe that contributor's copyright in it.

## Notices

You must ensure that everyone who gets a copy of any part of this software from you, with or without changes, also gets the text of this license or a link to <https://blueoakcouncil.org/license/1.0.0>.

## Excuse

If anyone notifies you in writing that you have not complied with [Notices](#notices), you can keep your license by taking all practical steps to comply within 30 days after the notice.  If you do not do so, your license ends immediately.

## Patent

Each contributor licenses you to do everything with this software that would otherwise infringe any patent claims they can license or become able to license.

## Reliability

No contributor can revoke this license.

## No Liability

***As far as the law allows, this software comes as is, without any warranty or condition, and no contributor will be liable to anyone for any damages related to this software or this license, under any kind of legal claim.***

### T7 — BSD-3-Clause

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: * Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. * Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. * The names of any contributors may not be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDERS AND CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

*   *   *

The complete list of contributors can be found at: - https://github.com/hapijs/shot/graphs/contributors - https://github.com/fastify/light-my-request/graphs/contributors

### T8 — BlueOak-1.0.0

# Blue Oak Model License

Version 1.0.0

## Purpose

This license gives everyone as much permission to work with this software as possible, while protecting contributors from liability.

## Acceptance

In order to receive this license, you must agree to its rules.  The rules of this license are both obligations under that agreement and conditions to your license. You must not do anything with this software that triggers a rule that you cannot or will not follow.

## Copyright

Each contributor licenses you to do everything with this software that would otherwise infringe that contributor's copyright in it.

## Notices

You must ensure that everyone who gets a copy of any part of this software from you, with or without changes, also gets the text of this license or a link to <https://blueoakcouncil.org/license/1.0.0>.

## Excuse

If anyone notifies you in writing that you have not complied with [Notices](#notices), you can keep your license by taking all practical steps to comply within 30 days after the notice.  If you do not do so, your license ends immediately.

## Patent

Each contributor licenses you to do everything with this software that would otherwise infringe any patent claims they can license or become able to license.

## Reliability

No contributor can revoke this license.

## No Liability

***As far as the law allows, this software comes as is, without any warranty or condition, and no contributor will be liable to anyone for any damages related to this software or this license, under any kind of legal claim.***

### T9 — BSD-3-Clause (licence Markdown)

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

* Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. * Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. * Neither the name “Markdown” nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

This software is provided by the copyright holders and contributors “as is” and any express or implied warranties, including, but not limited to, the implied warranties of merchantability and fitness for a particular purpose are disclaimed. In no event shall the copyright owner or contributors be liable for any direct, indirect, incidental, special, exemplary, or consequential damages (including, but not limited to, procurement of substitute goods or services; loss of use, data, or profits; or business interruption) however caused and on any theory of liability, whether in contract, strict liability, or tort (including negligence or otherwise) arising in any way out of the use of this software, even if advised of the possibility of such damage.

### T10 — Zlib

This software is provided 'as-is', without any express or implied warranty. In no event will the authors be held liable for any damages arising from the use of this software.

Permission is granted to anyone to use this software for any purpose, including commercial applications, and to alter it and redistribute it freely, subject to the following restrictions:

1. The origin of this software must not be misrepresented; you must not claim that you wrote the original software. If you use this software in a product, an acknowledgment in the product documentation would be appreciated but is not required. 2. Altered source versions must be plainly marked as such, and must not be misrepresented as being the original software. 3. This notice may not be removed or altered from any source distribution.

### T11 — Apache-2.0

Apache License Version 2.0, January 2004 http://www.apache.org/licenses/

TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

1. Definitions.

"License" shall mean the terms and conditions for use, reproduction, and distribution as defined by Sections 1 through 9 of this document.

"Licensor" shall mean the copyright owner or entity authorized by the copyright owner that is granting the License.

"Legal Entity" shall mean the union of the acting entity and all other entities that control, are controlled by, or are under common control with that entity. For the purposes of this definition, "control" means (i) the power, direct or indirect, to cause the direction or management of such entity, whether by contract or otherwise, or (ii) ownership of fifty percent (50%) or more of the outstanding shares, or (iii) beneficial ownership of such entity.

"You" (or "Your") shall mean an individual or Legal Entity exercising permissions granted by this License.

"Source" form shall mean the preferred form for making modifications, including but not limited to software source code, documentation source, and configuration files.

"Object" form shall mean any form resulting from mechanical transformation or translation of a Source form, including but not limited to compiled object code, generated documentation, and conversions to other media types.

"Work" shall mean the work of authorship, whether in Source or Object form, made available under the License, as indicated by a copyright notice that is included in or attached to the work (an example is provided in the Appendix below).

"Derivative Works" shall mean any work, whether in Source or Object form, that is based on (or derived from) the Work and for which the editorial revisions, annotations, elaborations, or other modifications represent, as a whole, an original work of authorship. For the purposes of this License, Derivative Works shall not include works that remain separable from, or merely link (or bind by name) to the interfaces of, the Work and Derivative Works thereof.

"Contribution" shall mean any work of authorship, including the original version of the Work and any modifications or additions to that Work or Derivative Works thereof, that is intentionally submitted to Licensor for inclusion in the Work by the copyright owner or by an individual or Legal Entity authorized to submit on behalf of the copyright owner. For the purposes of this definition, "submitted" means any form of electronic, verbal, or written communication sent to the Licensor or its representatives, including but not limited to communication on electronic mailing lists, source code control systems, and issue tracking systems that are managed by, or on behalf of, the Licensor for the purpose of discussing and improving the Work, but excluding communication that is conspicuously marked or otherwise designated in writing by the copyright owner as "Not a Contribution."

"Contributor" shall mean Licensor and any individual or Legal Entity on behalf of whom a Contribution has been received by Licensor and subsequently incorporated within the Work.

2. Grant of Copyright License. Subject to the terms and conditions of this License, each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license to reproduce, prepare Derivative Works of, publicly display, publicly perform, sublicense, and distribute the Work and such Derivative Works in Source or Object form.

3. Grant of Patent License. Subject to the terms and conditions of this License, each Contributor hereby grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable (except as stated in this section) patent license to make, have made, use, offer to sell, sell, import, and otherwise transfer the Work, where such license applies only to those patent claims licensable by such Contributor that are necessarily infringed by their Contribution(s) alone or by combination of their Contribution(s) with the Work to which such Contribution(s) was submitted. If You institute patent litigation against any entity (including a cross-claim or counterclaim in a lawsuit) alleging that the Work or a Contribution incorporated within the Work constitutes direct or contributory patent infringement, then any patent licenses granted to You under this License for that Work shall terminate as of the date such litigation is filed.

4. Redistribution. You may reproduce and distribute copies of the Work or Derivative Works thereof in any medium, with or without modifications, and in Source or Object form, provided that You meet the following conditions:

(a) You must give any other recipients of the Work or Derivative Works a copy of this License; and

(b) You must cause any modified files to carry prominent notices stating that You changed the files; and

(c) You must retain, in the Source form of any Derivative Works that You distribute, all copyright, patent, trademark, and attribution notices from the Source form of the Work, excluding those notices that do not pertain to any part of the Derivative Works; and

(d) If the Work includes a "NOTICE" text file as part of its distribution, then any Derivative Works that You distribute must include a readable copy of the attribution notices contained within such NOTICE file, excluding those notices that do not pertain to any part of the Derivative Works, in at least one of the following places: within a NOTICE text file distributed as part of the Derivative Works; within the Source form or documentation, if provided along with the Derivative Works; or, within a display generated by the Derivative Works, if and wherever such third-party notices normally appear. The contents of the NOTICE file are for informational purposes only and do not modify the License. You may add Your own attribution notices within Derivative Works that You distribute, alongside or as an addendum to the NOTICE text from the Work, provided that such additional attribution notices cannot be construed as modifying the License.

You may add Your own copyright statement to Your modifications and may provide additional or different license terms and conditions for use, reproduction, or distribution of Your modifications, or for any such Derivative Works as a whole, provided Your use, reproduction, and distribution of the Work otherwise complies with the conditions stated in this License.

5. Submission of Contributions. Unless You explicitly state otherwise, any Contribution intentionally submitted for inclusion in the Work by You to the Licensor shall be under the terms and conditions of this License, without any additional terms or conditions. Notwithstanding the above, nothing herein shall supersede or modify the terms of any separate license agreement you may have executed with Licensor regarding such Contributions.

6. Trademarks. This License does not grant permission to use the trade names, trademarks, service marks, or product names of the Licensor, except as required for reasonable and customary use in describing the origin of the Work and reproducing the content of the NOTICE file.

7. Disclaimer of Warranty. Unless required by applicable law or agreed to in writing, Licensor provides the Work (and each Contributor provides its Contributions) on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied, including, without limitation, any warranties or conditions of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A PARTICULAR PURPOSE. You are solely responsible for determining the appropriateness of using or redistributing the Work and assume any risks associated with Your exercise of permissions under this License.

8. Limitation of Liability. In no event and under no legal theory, whether in tort (including negligence), contract, or otherwise, unless required by applicable law (such as deliberate and grossly negligent acts) or agreed to in writing, shall any Contributor be liable to You for damages, including any direct, indirect, special, incidental, or consequential damages of any character arising as a result of this License or out of the use or inability to use the Work (including but not limited to damages for loss of goodwill, work stoppage, computer failure or malfunction, or any and all other commercial damages or losses), even if such Contributor has been advised of the possibility of such damages.

9. Accepting Warranty or Additional Liability. While redistributing the Work or Derivative Works thereof, You may choose to offer, and charge a fee for, acceptance of support, warranty, indemnity, or other liability obligations and/or rights consistent with this License. However, in accepting such obligations, You may act only on Your own behalf and on Your sole responsibility, not on behalf of any other Contributor, and only if You agree to indemnify, defend, and hold each Contributor harmless for any liability incurred by, or claims asserted against, such Contributor by reason of your accepting any such warranty or additional liability.

END OF TERMS AND CONDITIONS

### T12 — MIT

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE. """

This license applies to parts of Node.js originating from the https://github.com/joyent/node repository:

""" Copyright Joyent, Inc. and other Node contributors. All rights reserved. Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE. """

### T13 — BSD-3-Clause

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

### T14 — BSD-3-Clause

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: * Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer. * Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution. * Neither the name of this software nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
