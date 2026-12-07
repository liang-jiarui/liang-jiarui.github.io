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

  const popup = document.createElement("div");
  if (typeof popup.showPopover !== "function") return;
  popup.className = "hover-select-options";
  popup.setAttribute("popover", "manual");
  popup.setAttribute("aria-hidden", "true");
  let active;
  let closing;

  function closeOptions() {
    clearTimeout(closing);
    observer.disconnect();
    if (!active) return;
    active = undefined;
    popup.hidePopover();
    popup.remove();
  }

  function showOptions(select) {
    const anchor = select.getBoundingClientRect();
    if (select.matches(":disabled") || !anchor.width || !anchor.height) {
      closeOptions();
      return;
    }
    const list = document.createDocumentFragment();
    let group;
    for (const option of select.options) {
      const parent = option.parentElement;
      if (option.hidden || parent.hidden) continue;
      if (parent !== select && parent !== group) {
        group = parent;
        const heading = document.createElement("p");
        heading.textContent = group.label;
        list.append(heading);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.textContent = option.label;
      button.disabled = option.disabled || parent.disabled;
      button.setAttribute("aria-pressed", String(option.selected));
      button.addEventListener("click", () => {
        closeOptions();
        if (!select.contains(option) || option.selected || select.matches(":disabled")) return;
        select.selectedIndex = option.index;
        select.dispatchEvent(new Event("input", {bubbles: true}));
        select.dispatchEvent(new Event("change", {bubbles: true}));
      });
      list.append(button);
    }
    if (!list.querySelector("button:not(:disabled)")) {
      closeOptions();
      return;
    }
    popup.replaceChildren(list);
    popup.style.minWidth = `min(${anchor.width}px, 28rem, calc(100vw - 1rem))`;
    popup.style.maxHeight = "";
    if (!popup.matches(":popover-open")) popup.showPopover();
    const roomBelow = document.documentElement.clientHeight - anchor.bottom - 8;
    const roomAbove = anchor.top - 8;
    const below = roomBelow >= popup.offsetHeight || roomBelow >= roomAbove;
    popup.style.maxHeight = `${Math.max(0, Math.min(popup.offsetHeight, below ? roomBelow : roomAbove))}px`;
    const limit = document.documentElement.clientWidth - popup.offsetWidth - 8;
    popup.style.left = `${Math.max(8, Math.min(anchor.left, limit))}px`;
    popup.style.top = `${below ? anchor.bottom : anchor.top - popup.offsetHeight}px`;
    const checked = popup.querySelector('[aria-pressed="true"]');
    popup.scrollTop = checked ? Math.max(0, checked.offsetTop + checked.offsetHeight - popup.clientHeight) : 0;
  }

  const observer = new MutationObserver(() => { if (active) showOptions(active); });
  const leaveSelect = event => {
    if (!mouse(event)) return;
    clearTimeout(closing);
    closing = setTimeout(closeOptions, leaveDelay);
  };
  for (const select of document.querySelectorAll("#main select")) {
    if (select.multiple || select.size > 1) continue;
    // Requiring movement avoids reopening over a control uncovered by a closing popup.
    select.addEventListener("pointermove", event => {
      if (!mouse(event) || event.buttons) return;
      clearTimeout(closing);
      if (active === select) return;
      closeOptions();
      active = select;
      (select.closest("details") || document.body).append(popup);
      showOptions(select);
      if (active) observer.observe(select, {
        subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ["disabled", "hidden", "label", "selected"],
      });
    });
    select.addEventListener("pointerleave", leaveSelect);
    select.addEventListener("pointerdown", closeOptions);
    select.addEventListener("keydown", closeOptions);
  }
  popup.addEventListener("pointerenter", event => { if (mouse(event)) clearTimeout(closing); });
  popup.addEventListener("pointerleave", leaveSelect);
  popup.addEventListener("mousedown", event => event.preventDefault());
  document.addEventListener("pointerdown", event => { if (!popup.contains(event.target)) closeOptions(); });
  document.addEventListener("keydown", event => { if (event.key === "Escape") closeOptions(); });
  document.addEventListener("toggle", event => {
    if (active && event.target instanceof HTMLDetailsElement && !event.target.open && event.target.contains(active)) {
      closeOptions();
    }
  }, true);
  document.addEventListener("scroll", event => { if (event.target !== popup) closeOptions(); }, true);
  window.addEventListener("resize", closeOptions);
})();
