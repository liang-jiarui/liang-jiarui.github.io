(() => {
  const links = Array.from(document.querySelectorAll('.film a'));
  if (!links.length) return;

  const stage = document.querySelector('.stage');
  const caption = document.querySelector('figcaption');
  const current = document.querySelector('#current');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let selected = 0;
  let request = 0;

  function fit(image) {
    image.classList.toggle('portrait', image.naturalHeight > image.naturalWidth);
    image.classList.toggle('landscape', image.naturalWidth > image.naturalHeight);
  }
  const first = stage.querySelector('img');
  if (first.complete) fit(first);
  else first.addEventListener('load', () => fit(first), { once: true });

  async function select(index) {
    selected = (index + links.length) % links.length;
    const link = links[selected];
    const token = ++request;
    const image = new Image();
    image.alt = link.dataset.title;
    image.src = link.dataset.src;
    try {
      await image.decode();
    } catch {
      if (token === request) location.assign(link.href);
      return;
    }
    if (token !== request) return;
    fit(image);
    stage.replaceChildren(image);
    stage.href = link.href;
    caption.textContent = image.alt;
    current.textContent = String(selected + 1).padStart(2, '0');
    links.forEach(item => item.removeAttribute('aria-current'));
    link.setAttribute('aria-current', 'true');
    if (!reducedMotion.matches) {
      image.animate([{ opacity: .4, transform: 'scale(1.018)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' });
    }
  }

  links.forEach((link, index) => link.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    select(index);
  }));
  document.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    select(selected + (event.key === 'ArrowLeft' ? -1 : 1));
    if (links.includes(document.activeElement)) links[selected].focus();
  });
  let start;
  stage.addEventListener('touchstart', event => {
    start = event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });
  stage.addEventListener('touchend', event => {
    if (!start || event.touches.length) return;
    const dx = event.changedTouches[0].clientX - start.clientX;
    const dy = event.changedTouches[0].clientY - start.clientY;
    start = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      event.preventDefault();
      select(selected + (dx < 0 ? 1 : -1));
    }
  }, { passive: false });
})();
