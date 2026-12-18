# Image du cockpit pour un déploiement à part (docs/deploiement-k8s.md). Contexte de construction : la racine du dépôt.
#
# Ce que l'image porte : Node (celui de .nvmrc), kubectl épinglé (le porteur de `maire.acces`), tini (init : Node en pid 1 ne
# récolte pas les orphelins), pgrep (garde de `mettre-a-jour`), git (la version installée et les tests de `creer` lisent de vrais
# dépôts), et les sources du dépôt avec toutes leurs dépendances sous /opt/gc-cockpit (l'installeur y fait `npm ci`, les gates et
# la construction : il travaille sur une COPIE écrivable, voir le Job). Ce que le cockpit EXÉCUTE n'est pas là : c'est la copie
# installée par `creer` sur le volume de l'instance (XDG_DATA_HOME), le même geste que hors conteneur.
#
# Arguments obligatoires (sans valeur par défaut : une image dont on ne connaît pas le kubectl ne se construit pas) :
#   KUBECTL_VERSION  celle du cluster, à un cran près (à relever sur le cluster : `kubectl version`)
#   KUBECTL_SHA256   empreinte du binaire linux/<arch>, relevée à la main sur https://dl.k8s.io/release/<version>/bin/linux/<arch>/kubectl.sha256
#                    et comparée à une seconde source ; elle n'est jamais lue au moment de la construction (la même origine qui sert le
#                    binaire ne se garantit pas elle-même)
#   Leurs valeurs : deploiement/arguments-image.env, seule source, lue par la CI et par la recette à la main ; on les change là, dans un commit.
# Arguments facultatifs : NODE_VERSION (22.23.2, celui de .nvmrc : le build échoue si les deux diffèrent).
#
# Construction : le job `image-publiee` de .gitlab-ci.yml à chaque fusion sur main ; à la main en repli, docs/deploiement-k8s.md §2 (geste 1).
ARG NODE_VERSION=22.23.2

FROM node:${NODE_VERSION}-bookworm-slim AS kubectl
ARG KUBECTL_VERSION
ARG KUBECTL_SHA256
ARG TARGETARCH=amd64
RUN set -eu; \
    test -n "${KUBECTL_VERSION}" || { echo "KUBECTL_VERSION manque" >&2; exit 1; }; \
    test -n "${KUBECTL_SHA256}" || { echo "KUBECTL_SHA256 manque" >&2; exit 1; }; \
    apt-get update -qq; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends ca-certificates curl; \
    curl -fsSL -o /kubectl "https://dl.k8s.io/release/${KUBECTL_VERSION}/bin/linux/${TARGETARCH}/kubectl"; \
    echo "${KUBECTL_SHA256}  /kubectl" | sha256sum --check --strict; \
    chmod 0755 /kubectl

FROM node:${NODE_VERSION}-bookworm-slim
ARG NODE_VERSION
RUN set -eu; \
    apt-get update -qq; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends tini procps git ca-certificates; \
    rm -rf /var/lib/apt/lists/*
# L'utilisateur 10001 a une entrée dans /etc/passwd : sans elle, `os.userInfo()` de Node échoue (« uv_os_get_passwd returned
# ENOENT »), et avec lui trois tests de l'installeur, qui refuse alors de poser le cockpit (vu au premier Job sur un cluster).
RUN groupadd --gid 10001 cockpit \
 && useradd --uid 10001 --gid 10001 --home-dir /state/home --no-create-home --shell /usr/sbin/nologin cockpit
COPY --from=kubectl /kubectl /usr/local/bin/kubectl

# Les sources, appartenant à root : le cockpit (10001) ne les écrit pas. `npm ci` complet (les gates de l'installeur ont besoin
# des dépendances de développement) ; la copie installée en retire les dépendances de développement (npm prune, dans l'installeur).
WORKDIR /opt/gc-cockpit
COPY package.json package-lock.json .nvmrc ./
RUN test "v$(cat .nvmrc)" = "v${NODE_VERSION}" && npm ci --no-audit --no-fund
COPY . .
# Les contrôles se passent ICI, une fois, à la construction : `npm run lint` et `npm test` sur les sources de l'image, puis la marque de
# ces sources (outils/marque.ts, .verifie.json). Dans le pod d'installation, l'installeur (--service conteneur) ne rejoue pas `npm test`
# tant que la marque couvre les sources qu'il installe, ni les tests de chaque module qu'il installe (leur test de contrat et la construction web
# restent faits), et le dit dans son journal (`--rejouer-les-tests` les rejoue). Un test qui échoue
# ici fait échouer la construction : pas d'image sans ses contrôles. `npm run build` reste fait par l'installeur (la coque est de l'instance).
# Sans .git dans le contexte, les tests qui lisent un dépôt se sautent ; l'image porte git, et le contexte kaniko d'un dépôt le contient.
RUN npm run lint && npm test && node outils/marque.ts ecrire /opt/gc-cockpit
RUN chmod -R go-w /opt/gc-cockpit && chmod +x outils/installer.sh

# Dossiers de l'instance : tous sous /state, le volume de l'instance (le système de fichiers racine reste en lecture seule).
# Le manifeste les pose aussi ; ils sont ici pour qu'un `docker run` d'essai ne tombe pas sur un HOME inexistant.
ENV HOME=/state/home \
    XDG_CONFIG_HOME=/state/config \
    XDG_DATA_HOME=/state/data \
    XDG_STATE_HOME=/state/etat \
    XDG_CACHE_HOME=/state/cache
# (pas de NODE_ENV=production : `npm ci` de l'installeur omettrait alors les dépendances de développement dont ses gates ont besoin)
# Un UID numérique : `runAsNonRoot` ne sait vérifier qu'un nombre. Le groupe est celui du `fsGroup` du manifeste.
USER 10001:10001
# tini relaie SIGTERM (le cockpit arrête ses modules, 2 s au plus par module) et récolte les orphelins. Pas de shell devant, pas de flock.
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--version"]
