document.documentElement.classList.add("js");

const REPO = "djantche/bunyomi";

const COVERS = [
  "dandadan-1", "a-town-where-you-live", "dandadan-2", "my-home-hero", "dandadan-3",
  "dragon-head", "dandadan-4", "dandadan-5", "dandadan-6", "dandadan-7",
  "dandadan-8", "dandadan-9", "dandadan-10", "dandadan-11", "dandadan-12",
];

const FR = {
  "skip": "Aller au contenu",
  "nav.features": "Fonctionnalités",
  "nav.tour": "Visite",
  "nav.translate": "Traduction",
  "nav.download": "Télécharger",
  "nav.novels": "Light novels",
  "nav.menu": "Menu",
  "support.short": "Soutenir",
  "support.cta": "M'offrir un café",
  "hero.new": "Nouveau",
  "hero.pill": "Les light novels, l'EPUB et le PDF sont là",
  "hero.title1": "Manga et light novels,",
  "hero.title2": "sur grand écran.",
  "hero.lead": "Bunyomi est un lecteur gratuit de manga et de light novels pour Windows, Linux et macOS. Lis depuis plus de 900 sources de manga, des centaines de sites de romans ou tes propres fichiers, hors ligne, traduit, à ton rythme.",
  "hero.download": "Télécharger gratuitement",
  "hero.oss": "Open source, GPL-3.0",
  "alt.library": "La bibliothèque de Bunyomi, avec les manga stockés sur l'ordinateur",
  "alt.manga": "La page d'un manga, avec ses chapitres",
  "alt.reader": "Le lecteur en double page",
  "alt.novelReader.light": "Le lecteur de romans, avec le thème clair",
  "alt.novelReader.sepia": "Le lecteur de romans, avec le thème sépia",
  "alt.novelReader.dark": "Le lecteur de romans, avec le thème sombre",
  "alt.novelReader.black": "Le lecteur de romans, avec le thème noir",
  "ln.theme.light": "Clair",
  "ln.theme.sepia": "Sépia",
  "ln.theme.dark": "Sombre",
  "ln.theme.black": "Noir",
  "alt.novels": "La bibliothèque des romans, là où la lecture reprend",
  "stats.sources": "sources de manga",
  "stats.novels": "sources de light novels",
  "stats.local": "et aussi CBZ, CBR et dossiers d'images",
  "stats.free": "ni pub, ni compte",
  "features.eyebrow": "Fonctionnalités",
  "features.title": "Tout pour lire, rien qui gêne.",
  "features.lead": "Pensé pour l'ordinateur : de grandes couvertures, des raccourcis clavier et un lecteur qui s'efface.",
  "f.sources.title": "900+ sources de manga",
  "f.sources.text": "Manga, manhwa et webtoons depuis des centaines de sites en plusieurs langues, grâce aux parsers de Kotatsu. Cherche, explore et reçois des suggestions.",
  "f.local.title": "Tes propres fichiers",
  "f.local.text": "CBZ, CBR, ZIP et dossiers d'images dans l'ordre de lecture, et tes livres EPUB et PDF, lus comme des romans.",
  "f.offline.title": "Lecture hors ligne",
  "f.offline.text": "Télécharge des chapitres de manga et de romans, suis leur vitesse et le temps restant, et lis partout sans connexion.",
  "f.translate.title": "Traduction des pages",
  "f.translate.text": "Pas de traduction dans ta langue ? Traduis les pages elles-mêmes, bulles repeintes et texte ajusté à l'intérieur, avec Gemini (offre gratuite), Claude, OpenAI ou un service compatible.",
  "keys.translate": "traduire",
  "keys.original": "original",
  "f.reader.title": "Un lecteur fait pour le clavier et la souris",
  "f.reader.text": "Modes page simple, double page, droite à gauche et webtoon, zoom, diaporama et fenêtre de lecture détachée.",
  "mode.single": "Simple",
  "mode.double": "Double",
  "mode.rtl": "Droite à gauche",
  "f.library.title": "Une vraie bibliothèque",
  "f.library.text": "Favoris, historique, marque-pages, statistiques et notifications à la sortie de nouveaux chapitres.",
  "f.tracking.title": "AniList, MyAnimeList et MangaBaka",
  "f.tracking.text": "Ta progression sur les manga et les romans synchronisée avec tes comptes de suivi, et leurs informations complétées depuis AniList.",
  "f.android.title": "Depuis Android",
  "f.android.text": "Importe ta sauvegarde Kotatsu et retrouve tes favoris et ton historique là où tu les as laissés.",
  "f.sequel.title": "Trouve la suite",
  "f.sequel.text": "Quelques volumes importés ? Trouve la suite sur une source et télécharge ce qui suit tes fichiers.",
  "ln.eyebrow": "Light novels",
  "ln.title": "Les romans ont leur propre espace.",
  "ln.lead": "Un interrupteur et l'app passe aux romans : leur bibliothèque, leurs sources et un lecteur fait pour les longs textes, réglé comme tu l'aimes.",
  "ln.themes": "Quatre thèmes de lecture",
  "ln.comfort": "Police, taille, interligne et largeur",
  "ln.sources.title": "Des centaines de sites de romans",
  "ln.sources.text": "Plus de 390 sources en 17 langues grâce aux plugins LNReader, installés et tenus à jour depuis l'app.",
  "ln.books.title": "Tes livres EPUB et PDF",
  "ln.books.text": "Les chapitres viennent de la table des matières ou des titres des pages, avec la couverture, les illustrations et les notes. Les livres verrouillés par DRM sont refusés avec un message clair.",
  "ln.offline.title": "Hors ligne, images comprises",
  "ln.offline.text": "Télécharge des chapitres avec leurs illustrations et lis-les partout, sans connexion.",
  "ln.notes.title": "Les notes sur place",
  "ln.notes.text": "Les notes du traducteur et de l'auteur s'ouvrent par-dessus le texte : plus besoin d'aller en fin de chapitre et de revenir.",
  "ln.dictionary.title": "Un dictionnaire sous le curseur",
  "ln.dictionary.text": "Sélectionne un mot pour lire ses définitions, et son sens dans la phrase avec un service de traduction.",
  "ln.translate.title": "Des chapitres dans ta langue",
  "ln.translate.text": "Traduis un chapitre entier, avec un glossaire qui garde les mêmes noms d'un chapitre à l'autre.",
  "tour.eyebrow": "Petite visite",
  "tour.title": "Pensé pour le temps passé à lire.",
  "tour.1.title": "Chaque série d'un coup d'œil",
  "tour.1.text": "Couverture, genres, résumé et tous les chapitres, en liste ou en grille de couvertures. Les volumes sont distingués des chapitres, même groupés, et les informations se modifient à la main.",
  "tour.1.a": "Thèmes clair et sombre",
  "tour.1.b": "Sélection multiple avec Ctrl ou Maj",
  "tour.1.c": "Reprise en un clic",
  "tour.2.title": "Un lecteur qui se fait oublier",
  "tour.2.text": "Double page pour les planches, webtoon pour les longues bandes, droite à gauche pour les manga. Tout est à une touche, et l'interface s'efface pendant la lecture.",
  "tour.2.a": "Des raccourcis clavier pour tout",
  "tour.2.b": "Zoom, ajustement et diaporama",
  "tour.2.c": "Fenêtre de lecture détachée",
  "tr.eyebrow": "Traduction des pages",
  "tr.title": "Lis les séries que personne n'a encore traduites.",
  "tr.lead": "Appuie sur Y dans le lecteur. La page revient dans ta langue, avec les bulles repeintes à leur forme exacte.",
  "tr.1.title": "Cohérente sur toute la série",
  "tr.1.text": "Un glossaire des noms et les pages précédentes gardent les personnages et les termes identiques d'un chapitre à l'autre.",
  "tr.2.title": "Le service de ton choix",
  "tr.2.text": "Gemini (offre gratuite), Claude, OpenAI ou tout service compatible OpenAI comme OpenRouter, Mistral ou Ollama.",
  "tr.3.title": "Gardée sur ton ordinateur",
  "tr.3.text": "Les pages traduites restent lisibles hors ligne, et les paramètres affichent la consommation du jour.",
  "dl.eyebrow": "Télécharger",
  "dl.title": "Gratuit. Pour Windows, Linux et macOS.",
  "dl.lead": "Dernière version",
  "dl.changelog": "Nouveautés",
  "dl.macarm": "Bêta · Mac avec puce M",
  "dl.macintel": "Bêta · Mac Intel",
  "dl.macnote": "Sur macOS, l'app n'est pas notarisée par Apple : au premier lancement, autorise-la dans Réglages Système → Confidentialité et sécurité → Ouvrir quand même.",
  "dl.win": "Installateur · Windows 10 et 11 (64 bits)",
  "dl.appimage": "Fonctionne sur la plupart des distributions, sans installation",
  "dl.tar": "Archive pour les empaqueteurs",
  "phone.title": "Tu viens de ton téléphone ?",
  "phone.1": "Crée une sauvegarde dans Kotatsu sur Android.",
  "phone.2": "Copie le fichier .bk.zip sur ton ordinateur.",
  "phone.3": "Importe-le depuis la section sauvegarde des paramètres.",
  "sup.title": "Bunyomi est gratuit, et fait sur mon temps libre.",
  "sup.text": "Ni pub, ni compte, ni pistage. Si c'est devenu ta façon préférée de lire, un café aide à faire venir les prochaines fonctionnalités.",
  "sup.star": "Une étoile sur GitHub",
  "foot.credit": "La version ordinateur de <a href=\"https://github.com/Kotatsu-Redo/Kotatsu-Redo\">Kotatsu-Redo</a>, avec tous mes remerciements à son équipe. Sources fournies par <a href=\"https://github.com/Kotatsu-Redo/kotatsu-parsers-redo\">kotatsu-parsers-redo</a>.",
  "foot.releases": "Versions",
  "foot.changelog": "Journal des modifications",
  "foot.issues": "Signaler un bug",
  "foot.legal": "Bunyomi n'héberge ni ne distribue aucun contenu : il affiche ce que publient des sites tiers. Soutiens les auteurs et les éditeurs en achetant leurs œuvres. Ce projet est indépendant et n'est affilié ni à l'équipe de Kotatsu-Redo ni aux sites accessibles depuis l'application. Les couvertures affichées appartiennent à leurs auteurs et éditeurs. Sous licence GNU GPL v3.",
  "dl.for.windows": "Télécharger pour Windows",
  "dl.for.linux": "Télécharger pour Linux",
  "dl.for.macos": "Télécharger pour macOS",
  "theme.light": "Passer au thème clair",
  "theme.dark": "Passer au thème sombre",
  "nav.changelog": "Nouveautés",
  "cl.eyebrow": "Journal des modifications",
  "cl.title1": "Les nouveautés de",
  "cl.lead": "Chaque version, ce qu'elle apporte et quand elle est sortie. Aussi publié sur GitHub.",
  "cl.download": "Télécharger la dernière version",
  "cl.github": "Versions sur GitHub",
  "cl.search": "Chercher une nouveauté",
  "cl.versions": "Versions",
  "cl.loading": "Chargement du journal…",
  "cl.latest": "Dernière",
  "cl.unreleased": "À venir",
  "cl.release": "Voir la version",
  "cl.compare": "Toutes les modifications",
  "cl.changes.one": "{n} nouveauté",
  "cl.changes.other": "{n} nouveautés",
  "cl.stats": "{versions} versions et {changes} nouveautés depuis le {date}",
  "cl.none": "Aucune nouveauté ne correspond à « {q} ».",
  "cl.error": "Impossible de charger le journal des modifications.",
  "cl.error.link": "Le lire sur GitHub",
  "cl.other": "Nouveautés",
};

const EN_DYNAMIC = {
  "dl.for.windows": "Download for Windows",
  "dl.for.linux": "Download for Linux",
  "dl.for.macos": "Download for macOS",
  "theme.light": "Switch to the light theme",
  "theme.dark": "Switch to the dark theme",
  "cl.latest": "Latest",
  "cl.unreleased": "Coming next",
  "cl.release": "View release",
  "cl.compare": "Full changelog",
  "cl.changes.one": "{n} change",
  "cl.changes.other": "{n} changes",
  "cl.stats": "{versions} versions and {changes} changes since {date}",
  "cl.none": "No change matches “{q}”.",
  "cl.error": "The changelog could not be loaded.",
  "cl.error.link": "Read it on GitHub",
  "cl.other": "Changes",
};

/* Language */
const english = new Map();
document.querySelectorAll("[data-i18n]").forEach((el) => english.set(el, el.textContent));
document.querySelectorAll("[data-i18n-html]").forEach((el) => english.set(el, el.innerHTML));
document.querySelectorAll("[data-i18n-alt]").forEach((el) => english.set(el, el.alt));
document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => english.set(el, el.placeholder));
const englishLabels = new Map();
document.querySelectorAll("[data-i18n-label]").forEach((el) => englishLabels.set(el, el.getAttribute("aria-label")));

let lang = localStorage.getItem("lang") || (navigator.language || "en").slice(0, 2);
if (lang !== "fr") lang = "en";

function t(key) {
  return lang === "fr" ? FR[key] : EN_DYNAMIC[key];
}

function applyLanguage() {
  const fr = lang === "fr";
  document.documentElement.lang = lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const v = fr && FR[el.dataset.i18n];
    el.textContent = v || english.get(el);
  });
  document.querySelectorAll("[data-i18n-html]").forEach((el) => {
    const v = fr && FR[el.dataset.i18nHtml];
    el.innerHTML = v || english.get(el);
  });
  document.querySelectorAll("[data-i18n-alt]").forEach((el) => {
    const v = fr && FR[el.dataset.i18nAlt];
    el.alt = v || english.get(el);
  });
  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const v = fr && FR[el.dataset.i18nPlaceholder];
    el.placeholder = v || english.get(el);
  });
  document.querySelectorAll("[data-i18n-label]").forEach((el) => {
    const v = fr && FR[el.dataset.i18nLabel];
    el.setAttribute("aria-label", v || englishLabels.get(el));
    if (el.title) el.title = el.getAttribute("aria-label");
  });
  document.getElementById("lang").textContent = fr ? "EN" : "FR";
  updateHeroDownload();
  updateThemeButton();
  document.dispatchEvent(new Event("languagechange"));
}

document.getElementById("lang").addEventListener("click", () => {
  lang = lang === "fr" ? "en" : "fr";
  localStorage.setItem("lang", lang);
  applyLanguage();
});

/* Theme: the system one by default, the visitor's choice when it differs from it */
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
const themeButton = document.getElementById("theme");

function currentTheme() {
  return document.documentElement.dataset.theme || (systemDark.matches ? "dark" : "light");
}

function updateThemeButton() {
  const dark = currentTheme() === "dark";
  themeButton.classList.toggle("is-dark", dark);
  themeButton.setAttribute("aria-label", t(dark ? "theme.light" : "theme.dark"));
  themeButton.title = themeButton.getAttribute("aria-label");
  document.dispatchEvent(new Event("themechange"));
}

themeButton.addEventListener("click", () => {
  const next = currentTheme() === "dark" ? "light" : "dark";
  if (next === (systemDark.matches ? "dark" : "light")) {
    // Back to the system theme: follow it again from now on
    delete document.documentElement.dataset.theme;
    localStorage.removeItem("theme");
  } else {
    document.documentElement.dataset.theme = next;
    localStorage.setItem("theme", next);
  }
  updateThemeButton();
});

systemDark.addEventListener("change", updateThemeButton);

/* Novel reader themes: the screenshot follows the swatch picked, or the page theme until one is */
const stage = document.querySelector(".novels__stage");
if (stage) {
  const picks = stage.querySelectorAll("[data-reading-pick]");
  let picked = null;
  const show = (name) => {
    stage.dataset.reading = name;
    picks.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.readingPick === name)));
  };
  const follow = () => { if (!picked) show(currentTheme() === "dark" ? "dark" : "sepia"); };
  picks.forEach((b) => b.addEventListener("click", () => show((picked = b.dataset.readingPick))));
  // The other captures load as soon as the visitor reaches for a swatch
  stage.querySelector(".themes").addEventListener("pointerenter", () => {
    stage.querySelectorAll(".novels__reader img").forEach((img) => (img.loading = "eager"));
  }, { once: true });
  document.addEventListener("themechange", follow);
  follow();
}

/* Covers */
function coverImg(name) {
  const img = new Image();
  img.src = `assets/covers/${name}.webp`;
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  return img;
}

document.querySelectorAll(".cover-wall__row").forEach((row, i) => {
  const shift = i * 5;
  const order = COVERS.map((_, j) => COVERS[(j + shift) % COVERS.length]);
  // Twice, so the marquee loops without a seam
  [...order, ...order].forEach((name) => row.appendChild(coverImg(name)));
});

const mini = document.querySelector('[data-covers="mini"]');
if (mini) {
  ["dandadan-3", "a-town-where-you-live", "dandadan-7", "my-home-hero", "dragon-head", "dandadan-11"]
    .forEach((name) => mini.appendChild(coverImg(name)));
}

/* Operating system and latest release */
const platform = (navigator.userAgentData?.platform || navigator.platform || navigator.userAgent).toLowerCase();
const os = platform.includes("mac") ? "macos" : platform.includes("win") ? "windows" : platform.includes("linux") || platform.includes("x11") ? "linux" : null;

function updateHeroDownload() {
  const label = document.getElementById("hero-download-label");
  if (os && label) label.textContent = t(`dl.for.${os}`);
}

if (os && os !== "macos") {
  const recommended = document.querySelector(`.dl[data-asset="${os === "windows" ? "exe" : "AppImage"}"]`);
  recommended?.classList.add("is-recommended");
}

fetch(`https://api.github.com/repos/${REPO}/releases/latest`)
  .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
  .then((release) => {
    document.querySelectorAll("[data-version]").forEach((el) => (el.textContent = release.tag_name));
    document.querySelectorAll(".dl[data-asset]").forEach((link) => {
      const asset = release.assets.find((a) => a.name.endsWith(link.dataset.asset));
      if (asset) link.href = asset.browser_download_url;
    });
    const hero = document.getElementById("hero-download");
    const mine = document.querySelector(".dl.is-recommended");
    if (hero && mine && mine.href.includes("/download/")) hero.href = mine.href;
  })
  .catch(() => { /* The links keep pointing to the releases page */ });

/* Navigation background */
const nav = document.getElementById("nav");
const onScroll = () => nav.classList.toggle("is-scrolled", window.scrollY > 20);
onScroll();
window.addEventListener("scroll", onScroll, { passive: true });

/* Menu on small screens: the section links drop down under the bar */
const menu = document.getElementById("menu");
function setMenu(open) {
  nav.classList.toggle("is-open", open);
  menu?.setAttribute("aria-expanded", String(open));
}
menu?.addEventListener("click", () => setMenu(!nav.classList.contains("is-open")));
document.querySelectorAll(".nav__links a").forEach((link) => link.addEventListener("click", () => setMenu(false)));
document.addEventListener("click", (event) => { if (!nav.contains(event.target)) setMenu(false); });
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !nav.classList.contains("is-open")) return;
  setMenu(false);
  menu.focus();
});
window.matchMedia("(min-width: 1101px)").addEventListener("change", (event) => { if (event.matches) setMenu(false); });

/* Reveal on scroll */
const revealer = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    entry.target.classList.add("is-visible");
    revealer.unobserve(entry.target);
  });
}, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });

function observeReveal(el, i) {
  el.style.transitionDelay = `${(i % 4) * 70}ms`;
  revealer.observe(el);
}

document.querySelectorAll(".reveal").forEach(observeReveal);

/* The floating support button steps aside when the support section is on screen */
const fab = document.getElementById("fab");
const support = document.getElementById("support");
if (support) {
  new IntersectionObserver(([entry]) => fab.classList.toggle("is-hidden", entry.isIntersecting), { threshold: 0.3 })
    .observe(support);
}

applyLanguage();
