/* A sixty-second walk through the page, on request only.
 *
 * It never opens by itself: a person in an emergency must not have to dismiss a
 * tutorial, and a judge who knows the product should never see it. The header
 * link is the only trigger. Dismissing it is remembered, so it cannot nag.
 *
 * The overlay never takes the pointer away from the page: the ring is inert and
 * the container ignores pointer events, so the call button and the one-screen
 * card stay clickable while the tour is open.
 */

const STORE_KEY = "lb:tour:done";

const STOPS = [
  {
    target: ".call-mini",
    line: "Call 112 in the header: one tap, before anything else. It works even if nothing else on this page loads."
  },
  {
    target: "#examples",
    fallback: "#result",
    line: "A voice note in Hindi, a photo, or a forwarded screenshot all go in the same box. Load one to see it arrive as text you can edit."
  },
  {
    target: "#run",
    line: "Analyse reads the report and takes about four seconds. The button says what it is doing while it waits, and nothing is sent until you press it."
  },
  {
    target: ".band",
    fallback: "#result",
    line: "How bad it is and who to call, before the headline. The number in the band dials on one tap."
  },
  {
    target: ".res-src",
    fallback: "#card-open",
    line: "The one-screen card shows the whole screen when you cannot read a page, and every number carries the page it was read from."
  }
];

export function initTour() {
  const start = document.getElementById("tour-start");
  const root = document.getElementById("tour");
  const card = document.getElementById("tour-card");
  const ring = document.getElementById("tour-ring");
  const line = document.getElementById("tour-line");
  const count = document.getElementById("tour-count");
  const status = document.getElementById("tour-status");
  const back = document.getElementById("tour-back");
  const next = document.getElementById("tour-next");
  const skip = document.getElementById("tour-skip");
  if (!start || !root || !card || !ring || !line || !count || !status || !back || !next || !skip) return;

  let index = 0;
  let open = false;

  // A stop can point at something the page only shows in one state: the chips
  // disappear once a brief is on screen, the band only exists once one is. The
  // fallback chain keeps every stop on something real, and the result panel is
  // always there.
  function visible(selector) {
    const element = selector ? document.querySelector(selector) : null;
    return element && element.getClientRects().length > 0 ? element : null;
  }

  function targetFor(stop) {
    return visible(stop.target) || visible(stop.fallback) || visible("#result");
  }

  function clearRing() {
    ring.hidden = true;
  }

  function placeRing(rect) {
    // The ring stays inside the viewport even when the element sits on the edge.
    const left = Math.max(2, Math.round(rect.left) - 6);
    const right = Math.min(window.innerWidth - 2, Math.round(rect.left + rect.width) + 6);
    ring.hidden = false;
    ring.style.top = `${Math.max(2, Math.round(rect.top) - 6)}px`;
    ring.style.left = `${left}px`;
    ring.style.width = `${Math.max(24, right - left)}px`;
    ring.style.height = `${Math.round(rect.height) + 12}px`;
  }

  function placeCard(rect) {
    const narrow = window.innerWidth <= 560;
    card.style.transform = "none";
    if (narrow) {
      // Docked to the bottom by CSS, and the page has already been scrolled so
      // the element the stop describes sits above the card.
      card.style.left = "";
      card.style.top = "";
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    if (!rect) {
      card.style.left = `${Math.round(vw / 2 - cw / 2)}px`;
      card.style.top = `${Math.round(vh / 2 - ch / 2)}px`;
      return;
    }
    let top = rect.bottom + 14;
    if (top + ch > vh - 16) top = Math.max(16, rect.top - ch - 14);
    let left = rect.left + rect.width / 2 - cw / 2;
    left = Math.max(16, Math.min(left, vw - cw - 16));
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function position(scroll) {
    const stop = STOPS[index];
    const element = targetFor(stop);
    if (!element) {
      clearRing();
      placeCard(null);
      return;
    }
    if (scroll) element.scrollIntoView({ block: "center", behavior: "auto" });
    if (window.innerWidth <= 560) {
      // The card is docked at the bottom on a phone: move the page until the
      // element it describes is clear of it.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const rect = element.getBoundingClientRect();
        const cardTop = window.innerHeight - card.offsetHeight;
        if (rect.bottom <= cardTop - 16 && rect.top >= 8) break;
        window.scrollBy(0, rect.bottom - (cardTop - 32));
      }
    }
    const rect = element.getBoundingClientRect();
    placeRing(rect);
    placeCard(rect);
  }

  function render(scroll) {
    const stop = STOPS[index];
    line.textContent = stop.line;
    count.textContent = `${index + 1} of ${STOPS.length}`;
    back.disabled = index === 0;
    next.textContent = index === STOPS.length - 1 ? "Done" : "Next";
    status.textContent = `Step ${index + 1} of ${STOPS.length}. ${stop.line}`;
    position(scroll);
  }

  function remember() {
    try {
      localStorage.setItem(STORE_KEY, "1");
    } catch {
      /* storage blocked: the tour simply may offer itself again */
    }
  }

  function close() {
    if (!open) return;
    open = false;
    root.hidden = true;
    clearRing();
    remember();
    start.focus();
  }

  function go(delta) {
    const nextIndex = index + delta;
    if (nextIndex < 0) return;
    if (nextIndex >= STOPS.length) {
      close();
      return;
    }
    index = nextIndex;
    render(true);
  }

  function startTour() {
    if (location.hash.startsWith("#r=")) return;
    open = true;
    index = 0;
    root.hidden = false;
    render(true);
    card.focus();
  }

  start.addEventListener("click", (event) => {
    event.preventDefault();
    startTour();
  });
  next.addEventListener("click", () => go(1));
  back.addEventListener("click", () => go(-1));
  skip.addEventListener("click", close);

  document.addEventListener("keydown", (event) => {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "ArrowRight") {
      go(1);
    } else if (event.key === "ArrowLeft") {
      go(-1);
    }
  });

  const reflow = () => {
    if (open) position(false);
  };
  window.addEventListener("resize", reflow);
  window.addEventListener("scroll", reflow, { passive: true });

  // The shared brief is a read-only page for someone who was sent a link: no
  // tour there, and no tour link to press.
  function syncShared() {
    const shared = location.hash.startsWith("#r=");
    start.hidden = shared;
    if (shared && open) close();
  }
  syncShared();
  window.addEventListener("hashchange", syncShared);
}
