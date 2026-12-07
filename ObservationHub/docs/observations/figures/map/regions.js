(() => {
  "use strict";

  function inRing(ring, x, y) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[j];
      if ((ay > y) !== (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay)) {
        inside = !inside;
      }
    }
    return inside;
  }

  function indexRegions(type, {features}) {
    const regions = new Map();
    for (const feature of features) {
      const {code, name} = feature.properties;
      if (!code || !name) continue;
      const polygons = feature.geometry.type === "MultiPolygon" ? feature.geometry.coordinates : [feature.geometry.coordinates];
      if (!regions.has(code)) {
        regions.set(code, {type, key: type + ":" + code, name, features: [], parts: [], bounds: L.latLngBounds([])});
      }
      const region = regions.get(code);
      region.features.push(feature);
      for (const rings of polygons) {
        const bounds = L.latLngBounds([]);
        for (const [x, y] of rings[0]) bounds.extend([y, x]);
        region.parts.push({rings, bounds});
        region.bounds.extend(bounds);
      }
    }
    return [...regions.values()].map(region => ({
      ...region,
      contains(point) {
        if (!region.bounds.contains(point)) return false;
        return region.parts.some(({bounds, rings}) => bounds.contains(point)
          && inRing(rings[0], point.lng, point.lat)
          && !rings.slice(1).some(ring => inRing(ring, point.lng, point.lat)));
      },
    })).sort((a, b) => a.name.localeCompare(b.name, "en"));
  }

  window.createObservationRegionPicker = ({map, loadRegions, showLayer, onPick, onAssign, onCompare, onClear}) => {
    const byId = id => document.getElementById(id);
    const container = map.getContainer();
    const toggle = byId("pick-region");
    const pairToggle = byId("pick-region-pair");
    const comparisonToggle = byId("pick-comparison-region");
    const targets = byId("pick-area-targets");
    const panel = byId("region-picker");
    const type = byId("pick-region-type");
    const name = byId("pick-region-name");
    const status = byId("pick-region-status");
    const badge = byId("picked-region");
    const pane = map.createPane("picked-region-outline");
    pane.style.zIndex = "370";
    pane.style.pointerEvents = "none";
    const renderer = L.canvas({pane: "picked-region-outline", padding: 0.2});
    const style = {pane: "picked-region-outline", renderer, interactive: false, color: "#245e78", weight: 2.3, fillOpacity: 0.15};
    const index = new Map();
    let choices = [];
    let selected;
    let highlight;
    let preview;
    let hovered;
    let cursor;
    let frame;
    let revision = 0;
    let target;
    let mode;
    const assignments = new Set();

    function load(kind) {
      if (!index.has(kind)) {
        index.set(kind, loadRegions(kind).then(data => indexRegions(kind, data)).catch(error => {
          index.delete(kind);
          throw error;
        }));
      }
      return index.get(kind);
    }

    function prompt() {
      if (mode === "comparison") return "Click regions or choose names to add them. Select Done when finished.";
      return target ? `Click a region to set Area ${target}.` : "Click a region on the map.";
    }

    function setTarget(id) {
      target = id;
      targets.hidden = !target;
      for (const button of targets.children) button.setAttribute("aria-pressed", String(button.dataset.pickArea === target));
      if (choices.length) status.textContent = prompt();
      name.value = "";
    }

    function setHover(region) {
      if (hovered === region) return;
      preview?.remove();
      hovered = region;
      status.textContent = region ? (target ? `Area ${target} · ${region.name}` : region.name) : choices.length ? prompt() : "";
      if (region && (target || region !== selected)) {
        preview = L.geoJSON(region.features, {...style, weight: 1.6, fillOpacity: 0.1}).addTo(map);
      }
    }

    function stop() {
      revision += 1;
      panel.hidden = true;
      toggle.setAttribute("aria-pressed", "false");
      pairToggle.setAttribute("aria-pressed", "false");
      comparisonToggle.setAttribute("aria-pressed", "false");
      container.classList.remove("picking-region");
      choices = [];
      setHover(undefined);
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    }

    async function prepare() {
      const request = ++revision;
      choices = [];
      setHover(undefined);
      name.replaceChildren(new Option("Or choose a name", ""));
      name.disabled = true;
      status.textContent = "Loading boundaries…";
      try {
        const regions = await load(type.value);
        if (request !== revision) return;
        choices = regions;
        name.append(...choices.map(region => new Option(region.name, region.key)));
        name.disabled = false;
        showLayer(type.value);
        status.textContent = prompt();
      } catch (error) {
        if (request === revision) status.textContent = "Boundaries unavailable. Reopen the picker to retry.";
      }
    }

    function display(region) {
      selected = region;
      type.value = region.type;
      highlight?.remove();
      highlight = L.geoJSON(region.features, style).addTo(map);
      byId("picked-region-name").textContent = region.name;
      badge.hidden = false;
    }

    function pick(region) {
      if (mode === "comparison") {
        name.value = "";
        setHover(undefined);
        onCompare(region);
        status.textContent = prompt();
        return;
      }
      if (target) {
        const assigned = target;
        assignments.add(assigned);
        setHover(undefined);
        setTarget(assigned === "A" ? "B" : "A");
        onAssign(assigned, region, assigned === "B" || assignments.size === 2);
        return;
      }
      display(region);
      setHover(undefined);
      name.value = region.key;
      onPick(region);
    }

    function at(point) {
      const normalized = L.latLng(point.lat, L.Util.wrapNum(point.lng, [-180, 180], true));
      return choices.find(region => region.contains(normalized));
    }

    function start(nextMode) {
      if (!panel.hidden && mode === nextMode) {
        stop();
        return;
      }
      map.fire("regionpickstart");
      mode = nextMode;
      panel.hidden = false;
      toggle.setAttribute("aria-pressed", String(mode === "single"));
      pairToggle.setAttribute("aria-pressed", String(mode === "pair"));
      comparisonToggle.setAttribute("aria-pressed", String(mode === "comparison"));
      assignments.clear();
      setTarget(mode === "pair" ? "A" : undefined);
      container.classList.add("picking-region");
      container.scrollIntoView({block: "nearest"});
      container.focus({preventScroll: true});
      prepare();
    }
    toggle.addEventListener("click", () => start("single"));
    pairToggle.addEventListener("click", () => start("pair"));
    comparisonToggle.addEventListener("click", () => start("comparison"));
    targets.addEventListener("click", event => {
      const id = event.target.closest("button")?.dataset.pickArea;
      if (id) {
        setHover(undefined);
        setTarget(id);
      }
    });
    type.addEventListener("change", prepare);
    name.addEventListener("change", () => {
      const region = choices.find(item => item.key === name.value);
      if (region) pick(region);
    });
    byId("cancel-region-pick").addEventListener("click", stop);
    byId("clear-picked-region").addEventListener("click", () => {
      highlight?.remove();
      selected = undefined;
      badge.hidden = true;
      onClear();
    });
    map.on("click", event => {
      if (panel.hidden) return;
      const region = at(event.latlng);
      if (region) pick(region);
      else if (choices.length) status.textContent = "No boundary here. Click a region or choose its name.";
    });
    map.on("mousemove", event => {
      if (panel.hidden || !choices.length || event.originalEvent.buttons) return;
      cursor = event.latlng;
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        setHover(at(cursor));
      });
    });
    map.on("mouseout dragstart zoomstart", () => setHover(undefined));
    map.on("studyareastart measurestart", stop);
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.defaultPrevented || panel.hidden) return;
      event.preventDefault();
      stop();
      container.focus({preventScroll: true});
    });

    async function resolve(key) {
      const kind = key?.split(":")[0];
      if (![...type.options].some(option => option.value === kind)) return;
      try {
        return (await load(kind)).find(item => item.key === key);
      } catch (error) {
        // A shared link can still open its monthly frame without the boundary asset.
      }
    }

    return {
      active: () => !panel.hidden,
      selection: () => selected,
      resolve,
      async restore(key) {
        const region = await resolve(key);
        if (region && !selected) display(region);
      },
    };
  };
})();
