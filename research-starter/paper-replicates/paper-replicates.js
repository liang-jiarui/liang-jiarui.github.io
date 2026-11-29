"use strict";

(() => {
  const form = document.querySelector("#replicate-controls");
  const query = document.querySelector("#replicate-query");
  const controls = Object.fromEntries(["status", "source", "topic"].map(field =>
    [field, document.querySelector(`#replicate-${field}`)]));
  const count = document.querySelector("#replicate-count");
  const empty = document.querySelector("#replicate-empty");
  const clear = document.querySelector("#replicate-clear");
  const views = document.querySelector("#replicate-views");
  const sidebar = document.querySelector("#replicate-facets");
  const tabs = Array.from(views.querySelectorAll("[data-gallery-view]"));
  const facets = Array.from(sidebar.querySelectorAll("[data-filter]"));
  const normalize = text => text.normalize("NFKC").toLocaleLowerCase().trim();
  const projects = Array.from(document.querySelectorAll("#replicate-grid .replicate-card"), card => ({
    card,
    filters: {
      status: [card.dataset.status],
      source: card.dataset.sources.split(" "),
      topic: JSON.parse(card.dataset.topics),
    },
    figure: card.dataset.figure === "true",
    text: normalize([card.id, card.textContent].join(" ")),
  }));
  let view = "projects";
  const selections = () => Object.entries(controls).map(([field, control]) => [field, control.value]);

  function anchorProject(hash) {
    try {
      const id = decodeURIComponent(hash.slice(1));
      return projects.find(project => project.card.id === id);
    } catch {
      return undefined;
    }
  }

  function route(nextView) {
    const url = new URL(window.location.href);
    const params = [["view", nextView === "figures" ? nextView : ""], ["q", query.value.trim()], ...selections()];
    for (const [key, value] of params) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    const target = anchorProject(url.hash);
    if (target?.card.hidden || (target && nextView === "figures" && !target.figure)) url.hash = "";
    return url;
  }

  function update({ historyMethod, followHash = false } = {}) {
    document.body.dataset.view = view;
    const inView = projects.filter(project => view === "projects" || project.figure);
    const words = normalize(query.value).split(/\s+/).filter(Boolean);
    const scope = inView.filter(project => words.every(word => project.text.includes(word)));
    const selected = selections();
    const matches = (project, omit) => selected.every(([key, value]) => key === omit || !value || project.filters[key].includes(value));
    const matching = new Set(scope.filter(project => matches(project)));
    const visible = matching.size;
    for (const project of projects) {
      project.card.hidden = !matching.has(project);
    }
    const counts = Object.fromEntries(Object.keys(controls).map(field => [field, scope.filter(project => matches(project, field))]));
    for (const facet of facets) {
      const {filter, value} = facet.dataset;
      const available = counts[filter];
      const total = value ? available.filter(project => project.filters[filter].includes(value)).length : available.length;
      facet.setAttribute("aria-pressed", String(value === controls[filter].value));
      facet.querySelector(".rep-facet-count").textContent = total;
      facet.querySelector(".rep-facet-bar")?.style.setProperty("--fill", `${available.length ? total * 100 / available.length : 0}%`);
    }
    for (const tab of tabs) {
      if (tab.dataset.galleryView === view) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
      tab.href = route(tab.dataset.galleryView).href;
    }
    const label = `project${inView.length === 1 ? "" : "s"}${view === "figures" ? " with figures" : ""}`;
    count.textContent = `Showing ${visible} of ${inView.length} ${label}`;
    empty.textContent = inView.length ? "No projects match these filters."
      : view === "figures" ? "No figures are available yet." : "No projects are available yet.";
    empty.hidden = visible !== 0;
    const active = selected.filter(([, value]) => value).length;
    clear.hidden = !query.value.trim() && !active;
    document.querySelector("#replicate-mobile-count").textContent = active ? `(${active})` : "";

    if (historyMethod) {
      const url = route(view);
      if (url.href !== location.href) window.history[historyMethod](null, "", url);
    }
    if (followHash) {
      const anchor = anchorProject(window.location.hash);
      if (anchor && !anchor.card.hidden) requestAnimationFrame(() => anchor.card.scrollIntoView());
    }
  }

  function restore() {
    const params = new URLSearchParams(window.location.search);
    view = params.get("view") === "figures" ? "figures" : "projects";
    query.value = params.get("q") || "";
    for (const [field, control] of Object.entries(controls)) {
      control.value = params.get(field) || "";
      if (control.selectedIndex < 0) control.value = "";
    }
    update({ followHash: true });
  }

  const replace = () => update({ historyMethod: "replaceState" });
  form.addEventListener("submit", event => event.preventDefault());
  query.addEventListener("input", replace);
  for (const control of Object.values(controls)) control.addEventListener("change", replace);
  for (const facet of facets) {
    facet.addEventListener("click", () => {
      controls[facet.dataset.filter].value = facet.dataset.value;
      replace();
    });
  }
  for (const tab of tabs) {
    tab.addEventListener("click", event => {
      if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      view = tab.dataset.galleryView;
      update({ historyMethod: "pushState", followHash: true });
    });
  }
  clear.addEventListener("click", () => {
    form.reset();
    replace();
    query.focus();
  });
  window.addEventListener("popstate", restore);
  window.addEventListener("hashchange", restore);
  document.addEventListener("keydown", event => {
    if (event.key !== "/" || event.altKey || event.ctrlKey || event.metaKey || !projects.length) return;
    if (event.target instanceof HTMLElement && (event.target.matches("input, textarea, select") || event.target.isContentEditable)) return;
    event.preventDefault();
    query.focus();
  });
  form.hidden = sidebar.hidden = views.hidden = projects.length === 0;
  restore();
})();
