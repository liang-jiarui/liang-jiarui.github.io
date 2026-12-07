(() => {
  "use strict";

  const leaveDelay = 160;
  const mouse = event => event.pointerType === "mouse";
  const disclosures = [...document.querySelectorAll(".map-toolbar details, #more-map-tools, #record-details")];

  for (const menu of disclosures) {
    let closing;
    menu.addEventListener("pointerenter", event => {
      if (!mouse(event)) return;
      clearTimeout(closing);
      if (menu.open || event.buttons) return;
      menu.setAttribute("data-hover-open", "");
      menu.open = true;
    });
    menu.addEventListener("pointerleave", event => {
      if (mouse(event) && menu.hasAttribute("data-hover-open")) {
        closing = setTimeout(() => { menu.open = false; }, leaveDelay);
      }
    });
    menu.addEventListener("toggle", () => {
      if (!menu.open) {
        clearTimeout(closing);
        menu.removeAttribute("data-hover-open");
      }
    });
  }

  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    for (const menu of disclosures) {
      if (!menu.hasAttribute("data-hover-open")) continue;
      if (menu.contains(document.activeElement)) menu.querySelector("summary").focus({preventScroll: true});
      menu.open = false;
    }
  });
})();
