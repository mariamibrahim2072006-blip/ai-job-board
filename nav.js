// The header steps out of the way when the page is scrolled down and comes straight back on any
// scroll up. It stays put at the very top and while something inside it has focus, so a menu or a
// select never disappears under the reader's finger. Passive listener + rAF: it costs nothing on
// touch scrolling.
(function () {
  const bar = document.querySelector('.topbar');
  if (!bar) return;
  const THRESHOLD = 6; // px of movement before the header reacts, so tiny jitters do nothing
  const TOP_ZONE = 48; // always visible near the top of the page
  let lastY = Math.max(0, window.scrollY);
  let hidden = false;
  let queued = false;

  function setHidden(next) {
    if (next === hidden) return;
    hidden = next;
    bar.classList.toggle('nav-hidden', next);
    bar.setAttribute('aria-hidden', next ? 'true' : 'false');
  }

  function update() {
    queued = false;
    const y = Math.max(0, window.scrollY);
    const focusInside = bar.contains(document.activeElement) && document.activeElement !== document.body;
    if (y <= TOP_ZONE || focusInside) {
      setHidden(false);
    } else if (y > lastY + THRESHOLD) {
      setHidden(true);
    } else if (y < lastY - 1) {
      setHidden(false);
    }
    lastY = y;
  }

  function onScroll() {
    if (queued) return;
    queued = true;
    window.requestAnimationFrame(update);
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  // a keyboard focus landing in the header brings it back
  bar.addEventListener('focusin', () => setHidden(false));
  update();
})();
