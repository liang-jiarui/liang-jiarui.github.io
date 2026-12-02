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
  const mobile = document.querySelector("#replicate-mobile-filters");
  const mobileCount = document.querySelector("#replicate-mobile-count");
  const table = document.querySelector("#replicate-table");
  const rows = document.querySelector("#replicate-rows");
  const grid = document.querySelector("#replicate-grid");
  const tabs = Array.from(views.querySelectorAll("[data-gallery-view]"));
  const facets = Array.from(sidebar.querySelectorAll("[data-filter]"));
  const normalize = text => text.normalize("NFKC").toLocaleLowerCase().trim();
  const defaultView = matchMedia("(max-width: 42rem)").matches ? "cards" : "table";
  const projects = Array.from(grid.querySelectorAll(".replicate-card"), card => {
    const topics = JSON.parse(card.dataset.topics);
    return {
      id: card.id,
      card,
      row: projectRow(card, topics),
      filters: { status: [card.dataset.status], source: card.dataset.sources.split(" "), topic: topics },
      figure: card.dataset.figure === "true",
      text: normalize([card.dataset.search, card.textContent].join(" ")),
    };
  });
  const projectsById = new Map(projects.map(project => [project.id, project]));
  rows.append(...projects.map(project => project.row));
  let view = defaultView;
  const selections = () => Object.entries(controls).map(([field, control]) => [field, control.value]);

  function projectRow(card, topics) {
    const row = document.createElement("tr");
    const title = row.insertCell();
    title.append(card.querySelector(".rep-card-title").cloneNode(true));
    row.insertCell().append(card.querySelector(".rep-status").cloneNode(true));
    row.insertCell().textContent = topics.join(" · ");
    const related = row.insertCell();
    if (card.dataset.evidence) {
      const evidence = document.createElement("p");
      evidence.className = "rep-evidence";
      evidence.textContent = card.dataset.evidence;
      related.append(evidence);
    }
    const actions = card.querySelector(".rep-card-actions").cloneNode(true);
    actions.querySelector("[data-primary]").remove();
    related.append(actions);
    return row;
  }

  function anchorProject(hash) {
    try {
      return projectsById.get(decodeURIComponent(hash.slice(1)));
    } catch {
      return undefined;
    }
  }

  function route(nextView) {
    const url = new URL(window.location.href);
    const params = [["view", nextView], ["q", query.value.trim()], ...selections()];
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
    const inView = view === "figures" ? projects.filter(project => project.figure) : projects;
    const words = normalize(query.value).split(/\s+/).filter(Boolean);
    const scope = inView.filter(project => words.every(word => project.text.includes(word)));
    const selected = selections();
    const matches = (project, omit) => selected.every(([key, value]) => key === omit || !value || project.filters[key].includes(value));
    const matching = new Set(scope.filter(project => matches(project)));
    const visible = matching.size;
    for (const project of projects) {
      project.card.hidden = project.row.hidden = !matching.has(project);
      const [item, alternate] = view === "table" ? [project.row, project.card] : [project.card, project.row];
      alternate.removeAttribute("id");
      item.id = project.id;
    }
    table.hidden = view !== "table" || !visible;
    grid.hidden = view === "table" || !visible;
    const counts = Object.fromEntries(Object.keys(controls).map(field => [field, scope.filter(project => matches(project, field))]));
    for (const facet of facets) {
      const {filter, value} = facet.dataset;
      const available = counts[filter];
      const total = value ? available.filter(project => project.filters[filter].includes(value)).length : available.length;
      facet.setAttribute("aria-pressed", String(value === controls[filter].value));
      facet.querySelector(".rep-facet-count").textContent = total;
      facet.classList.toggle("rep-zero", total === 0);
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
    clear.disabled = !query.value.trim() && !active;
    mobileCount.textContent = active ? `· ${active} active` : "";

    if (historyMethod) {
      const url = route(view);
      if (url.href !== location.href) window.history[historyMethod](null, "", url);
    }
    if (followHash) {
      const anchor = anchorProject(window.location.hash);
      if (anchor && !anchor.card.hidden) {
        requestAnimationFrame(() => document.getElementById(anchor.id)?.scrollIntoView({ block: "nearest" }));
      }
    }
  }

  function restore() {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get("view");
    view = tabs.some(tab => tab.dataset.galleryView === requested) ? requested : defaultView;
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
      const control = controls[facet.dataset.filter];
      control.value = control.value === facet.dataset.value ? "" : facet.dataset.value;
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
  form.hidden = sidebar.hidden = views.hidden = mobile.hidden = projects.length === 0;
  restore();
})();
