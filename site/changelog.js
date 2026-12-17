/* Changelog page: renders CHANGELOG.md (copied next to the site when it is published) */
const RAW = `https://raw.githubusercontent.com/${REPO}/main/CHANGELOG.md`;
const list = document.getElementById("cl-list");
const toc = document.getElementById("cl-toc");
const stats = document.getElementById("cl-stats");
const search = document.getElementById("cl-search");
let releases = [];
// The app's colours: vermilion, amber and their neighbours, one per group of a release
const GROUP_HUES = [12, 40, 352, 26, 50];

const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, k) => values[k] ?? "");
const plural = (n) => fill(t(n === 1 ? "cl.changes.one" : "cl.changes.other"), { n });
const escape = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function inline(md) {
  return escape(md)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
}

function parse(md) {
  const out = [];
  let release = null;
  let group = null;
  for (const line of md.split("\n")) {
    let m;
    if ((m = line.match(/^##\s+(.+?)(?:\s+[—–-]\s+(\d{4}-\d{2}-\d{2}))?\s*$/))) {
      release = { version: m[1].trim(), date: m[2] ?? null, groups: [] };
      out.push(release);
      group = null;
    } else if (!release) {
      continue;
    } else if ((m = line.match(/^###\s+(.+)$/))) {
      group = { title: m[1].trim(), items: [] };
      release.groups.push(group);
    } else if ((m = line.match(/^\s*[-*]\s+(.+)$/))) {
      if (!group) release.groups.push((group = { title: null, items: [] }));
      group.items.push(m[1].trim());
    }
  }
  return out;
}

function formatDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric" }).format(new Date(y, m - 1, d));
}

const tag = (v) => `https://github.com/${REPO}/releases/tag/v${v}`;
const count = (r) => r.groups.reduce((n, g) => n + g.items.length, 0);

function render() {
  if (!releases.length) return;
  const total = releases.reduce((n, r) => n + count(r), 0);
  const first = releases.at(-1);
  // A section without a date is not published yet: no release to link to
  const latest = releases.findIndex((r) => r.date);
  const published = releases.filter((r) => r.date).length;
  const name = (r) => (r.date ? r.version : t("cl.unreleased"));
  stats.textContent = first.date
    ? fill(t("cl.stats"), { versions: published, changes: total, date: formatDate(first.date) })
    : "";

  list.innerHTML = releases.map((r, i) => {
    const prev = releases[i + 1];
    const groups = r.groups.map((g, gi) => `
      <section class="cl-group" style="--hue:${GROUP_HUES[gi % GROUP_HUES.length]}">
        <h3><span class="cl-group__dot"></span>${inline(g.title ?? t("cl.other"))}<span class="cl-group__count">${g.items.length}</span></h3>
        <ul>${g.items.map((item) => `<li data-text="${escape(fold(item))}">${inline(item)}</li>`).join("")}</ul>
      </section>`).join("");
    return `
      <article class="release${i === latest ? " release--latest" : ""}" id="v${escape(r.version)}">
        <span class="release__dot" aria-hidden="true"></span>
        <div class="release__card">
          <header class="release__head">
            <div>
              <h2><a class="release__anchor" href="#v${escape(r.version)}" aria-hidden="true">#</a>${r.date ? `<a href="${tag(r.version)}">${escape(r.version)}</a>` : name(r)}${i === latest ? `<span class="release__badge">${t("cl.latest")}</span>` : ""}</h2>
              <p class="release__meta">${r.date ? `<time datetime="${r.date}">${formatDate(r.date)}</time> · ` : ""}${plural(count(r))}</p>
            </div>
            ${r.date ? `<a class="release__link" href="${tag(r.version)}">${t("cl.release")} <span aria-hidden="true">→</span></a>` : ""}
          </header>
          ${groups}
          ${prev && r.date ? `<footer class="release__foot"><a href="https://github.com/${REPO}/compare/v${prev.version}...v${r.version}">${t("cl.compare")} · v${escape(prev.version)}…v${escape(r.version)} <span aria-hidden="true">→</span></a></footer>` : ""}
        </div>
      </article>`;
  }).join("") + `<p class="cl-status" id="cl-none" hidden></p>`;

  toc.innerHTML = releases.map((r, i) => `
    <a href="#v${escape(r.version)}" data-release="${escape(r.version)}">
      <strong>${escape(name(r))}</strong>${i === latest ? `<span class="release__badge">${t("cl.latest")}</span>` : ""}
      <small>${r.date ? formatDate(r.date) : ""}</small>
    </a>`).join("");

  toc.querySelector("a")?.classList.add("is-active");
  list.querySelectorAll(".release").forEach((el) => spy.observe(el));
  filter();
}

/* Highlights the version being read in the side list */
const spy = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    toc.querySelectorAll("a").forEach((a) => a.classList.toggle("is-active", `v${a.dataset.release}` === entry.target.id));
  });
}, { rootMargin: "-20% 0px -70% 0px" });

function filter() {
  const q = fold(search.value.trim());
  let any = false;
  list.querySelectorAll(".release").forEach((release) => {
    let shown = 0;
    release.querySelectorAll(".cl-group").forEach((group) => {
      let inGroup = 0;
      group.querySelectorAll("li").forEach((li) => {
        const match = !q || li.dataset.text.includes(q);
        li.hidden = !match;
        if (match) inGroup++;
      });
      group.hidden = !inGroup;
      shown += inGroup;
    });
    release.hidden = !shown;
    toc.querySelector(`[data-release="${CSS.escape(release.id.slice(1))}"]`)?.toggleAttribute("hidden", !shown);
    if (shown) any = true;
  });
  const none = document.getElementById("cl-none");
  if (none) {
    none.hidden = any;
    none.textContent = fill(t("cl.none"), { q: search.value.trim() });
  }
}

search.addEventListener("input", filter);
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && document.activeElement !== search) {
    e.preventDefault();
    search.focus();
  }
});
document.addEventListener("languagechange", render);

fetch("CHANGELOG.md")
  .then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
  .catch(() => fetch(RAW).then((r) => (r.ok ? r.text() : Promise.reject(r.status))))
  .then((md) => {
    releases = parse(md);
    render();
  })
  .catch(() => {
    list.innerHTML = `<p class="cl-status">${t("cl.error") ?? "The changelog could not be loaded."} <a href="https://github.com/${REPO}/blob/main/CHANGELOG.md">${t("cl.error.link")}</a></p>`;
  });
