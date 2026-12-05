(() => {
  "use strict";

  window.createObservationStationDots = ({map, fill, selected, reference, select}) => {
    const pane = map.createPane("all-stations");
    pane.style.zIndex = "610";
    pane.style.pointerEvents = "none";
    const canvas = document.createElement("canvas");
    canvas.className = "station-dots";
    canvas.setAttribute("aria-hidden", "true");
    canvas.hidden = true;
    pane.append(canvas);
    const context = canvas.getContext("2d");

    let enabled = false;
    let records = [];
    let hits = [];
    let pending;

    function draw() {
      pending = undefined;
      if (!enabled) return;
      const size = map.getSize();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.round(size.x * ratio);
      const height = Math.round(size.y * ratio);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        canvas.style.width = `${size.x}px`;
        canvas.style.height = `${size.y}px`;
      }
      L.DomUtil.setPosition(canvas, map.containerPointToLayerPoint([0, 0]));
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, size.x, size.y);

      const origin = map.getPixelBounds().min;
      const zoom = map.getZoom();
      const scale = map.getZoomScale(zoom, 0);
      const radius = zoom < 3 ? 2.25 : zoom < 6 ? 2.9 : 3.6;
      const colors = new Map();
      hits = [];
      for (const record of records) {
        const x = record.point.x * scale - origin.x;
        const y = record.point.y * scale - origin.y;
        if (x < -8 || y < -8 || x > size.x + 8 || y > size.y + 8) continue;
        const color = fill(record);
        if (!colors.has(color)) colors.set(color, []);
        const hit = {record, x, y, color};
        hits.push(hit);
        colors.get(color).push(hit);
      }
      for (const [color, points] of colors) {
        context.fillStyle = color;
        context.beginPath();
        for (const {x, y} of points) {
          context.moveTo(x + radius, y);
          context.arc(x, y, radius, 0, 2 * Math.PI);
        }
        context.fill();
      }
      for (const {record, x, y, color} of hits) {
        const active = selected(record);
        const comparison = reference(record);
        if (!active && !comparison) continue;
        context.beginPath();
        context.arc(x, y, Math.max(radius, 4.2), 0, 2 * Math.PI);
        context.fillStyle = color;
        context.fill();
        context.strokeStyle = active ? "#173633" : "#a75d28";
        context.lineWidth = 1.7;
        context.stroke();
      }
      canvas.dataset.visibleStations = hits.length;
    }

    function refresh() {
      if (enabled && pending === undefined) pending = requestAnimationFrame(draw);
    }

    function pick(event) {
      const {x, y} = event.containerPoint;
      const matches = [];
      for (const hit of hits) {
        const distance = (hit.x - x) ** 2 + (hit.y - y) ** 2;
        if (distance <= 64) matches.push({record: hit.record, distance});
      }
      if (matches.length) select(event.latlng, matches.sort((a, b) => a.distance - b.distance).map(hit => hit.record));
    }

    return {
      use(value) {
        if (enabled === value) return;
        enabled = value;
        canvas.hidden = !value;
        if (value) {
          map.on("move zoom resize", refresh);
          map.on("click", pick);
          refresh();
        } else {
          map.off("move zoom resize", refresh);
          map.off("click", pick);
          if (pending !== undefined) cancelAnimationFrame(pending);
          pending = undefined;
          hits = [];
        }
      },
      setStations(stations) {
        records = stations.map(record => ({...record, point: map.project(record.marker.getLatLng(), 0)}));
        refresh();
      },
      refresh,
    };
  };
})();
