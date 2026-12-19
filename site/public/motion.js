const all = (selector) => [...document.querySelectorAll(selector)];
const one = (selector) => document.querySelector(selector);
const menu = one(".nav-toggle");

function toggleMenu(open) {
  document.body.classList.toggle("open", open);
  menu.setAttribute("aria-expanded", String(open));
}
menu.addEventListener("click", (event) => {
  const open = !document.body.classList.contains("open");
  toggleMenu(open);
  if (open && event.detail === 0) one("#navigation a").focus();
});
one(".bar").addEventListener("focusout", (event) => {
  if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) toggleMenu(false);
});
document.addEventListener("click", (event) => {
  if (!menu.contains(event.target)) toggleMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && document.body.classList.contains("open")) {
    toggleMenu(false);
    menu.focus();
  }
});
function updateBar() {
  document.body.classList.toggle("scrolled", window.scrollY > 24);
}
window.addEventListener("scroll", updateBar, { passive: true });
updateBar();

const scenes = all(".scene");
all(".film").forEach((film, i, films) => {
  film.addEventListener("click", () => {
    films.forEach((button, index) => {
      button.setAttribute("aria-pressed", String(index === i));
      scenes[index].classList.toggle("visible", index === i);
    });
    one(".legend strong").textContent = film.dataset.title;
    one(".legend small").textContent = film.dataset.genre;
  });
});
const steps = all(".step button");
function selectStep(active) {
  steps.forEach((button, index) => {
    button.setAttribute("aria-expanded", String(index === active));
    button.nextElementSibling.hidden = index !== active;
    document.getElementById(button.getAttribute("aria-controls")).hidden = index !== active;
  });
}
steps.forEach((step, i) => step.addEventListener("click", () => selectStep(i)));
selectStep(0);

const platform = navigator.userAgentData?.platform || navigator.userAgent;
const current = /android/i.test(platform)
  ? "android"
  : /windows/i.test(platform)
    ? "windows"
    : /mac/i.test(platform) && !/iPhone|iPad/.test(navigator.userAgent) && navigator.maxTouchPoints < 2
      ? "mac"
      : null;
const card = document.getElementById("dl-" + current);
if (card && card.querySelector(".solid")) {
  const hint = document.createElement("span");
  hint.className = "os-label";
  hint.textContent = "Système détecté";
  card.prepend(hint);
  card.classList.add("recommended");
}
all(".copy").forEach((button) => {
  button.addEventListener("click", async () => {
    const code = button.previousElementSibling;
    try {
      await navigator.clipboard.writeText(code.textContent.trim());
      button.textContent = "Copié";
    } catch {
      const selection = window.getSelection();
      selection.selectAllChildren(code);
      button.textContent = "Sélectionné, copiez le texte";
    }
    setTimeout(() => {
      button.textContent = "Copier";
    }, 2500);
  });
});

const query = one("#query");
if (query) {
  const chapters = all(".chapters article");
  const toc = one("#sommaire details");
  const links = all(".toc-group a");
  const mobile = window.matchMedia("(max-width: 900px)");
  const syncToc = () => {
    toc.open = !mobile.matches;
  };
  mobile.addEventListener("change", syncToc);
  syncToc();

  const normalize = (value) =>
    value
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const texts = chapters.map((article) => normalize(article.textContent));
  function filterGuide() {
    const words = normalize(query.value).split(" ").filter(Boolean);
    let count = 0;
    chapters.forEach((article, i) => {
      const match = words.every((word) => texts[i].includes(word));
      article.hidden = links[i].hidden = !match;
      if (match) count++;
    });
    all(".toc-group").forEach((group) => {
      group.hidden = !group.querySelector("a:not([hidden])");
    });
    one("#summary").textContent = words.length
      ? count + (count > 1 ? " chapitres trouvés" : " chapitre trouvé")
      : "";
    one("#clear").hidden = !words.length;
    one("#empty").hidden = count > 0;
    one("#sommaire").hidden = count === 0;
    if (mobile.matches) toc.open = !!words.length;
  }
  query.addEventListener("input", filterGuide);
  function resetSearch() {
    query.value = "";
    filterGuide();
  }
  one("#clear").addEventListener("click", () => {
    resetSearch();
    query.focus();
  });
  query.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      one(".toc-group a:not([hidden])")?.click();
    }
  });
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href^='#']");
    if (!link) return;
    if (query.value) resetSearch();
    if (mobile.matches) toc.open = false;
  });
  function markChapter() {
    const current = location.hash || "#demarrage";
    links.forEach((link) => {
      if (link.hash === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
    const target = document.getElementById(current.slice(1));
    if (target?.hidden) {
      resetSearch();
      target.scrollIntoView();
    }
  }
  window.addEventListener("hashchange", markChapter);
  markChapter();
  if (query.value) filterGuide();
}
