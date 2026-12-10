// The production API, or a locally running arunika-backend when the site
// itself is served from this machine (development, prerelease_check.sh).
const API_BASE_URL = ['localhost', '127.0.0.1'].includes(window.location.hostname)
  ? 'http://localhost:8080'
  : 'https://api.haloarunika.com';

// The app has no deep link, so "Beli" opens its Play Store listing. On
// Android that hands off to the Play Store app, which offers "Buka" when
// Arunika is already installed and "Instal" when it isn't.
const APP_URL = 'https://play.google.com/store/apps/details?id=com.arunika';

function formatPriceIdr(priceIdr) {
  return `Rp ${Number(priceIdr).toLocaleString('id-ID')}`;
}

function escapeHtml(value) {
  const div = document.createElement('div');
  div.textContent = value ?? '';
  return div.innerHTML;
}

function safeImageUrl(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : '';
}

// ---------- Catalog: every AR card and fairy tale ----------

function isFreeItem(item) {
  return item.is_free === true || item.price_idr == null;
}

function hasPromo(item) {
  return !isFreeItem(item) && item.strike_price_idr != null && item.strike_price_idr > item.price_idr;
}

function catalogPriceHtml(item) {
  if (isFreeItem(item)) {
    return '<p class="product-price is-free">Gratis</p>';
  }
  const strike = hasPromo(item)
    ? `<s class="product-strike">${formatPriceIdr(item.strike_price_idr)}</s>`
    : '';
  return `<p class="product-price">${strike}${formatPriceIdr(item.price_idr)}</p>`;
}

// Same card as the former "Paket" showcase: image, badge, title, price, plus
// a buy button that sends the visitor to the app.
function catalogCardHtml(item, kind) {
  const image = safeImageUrl(item.image_url);
  const title = item.title || 'Tanpa judul';
  const media = image
    ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(title)}" loading="lazy" />`
    : `<div class="placeholder-icon">${kind.icon}</div>`;
  const ribbon = hasPromo(item) && item.discount_percent
    ? `<span class="product-ribbon">Hemat ${Number(item.discount_percent)}%</span>`
    : '';
  const label = isFreeItem(item) ? 'Dapatkan' : 'Beli';

  return `
    <article class="product-card">
      <div class="product-media">
        ${media}
        ${ribbon}
      </div>
      <div class="product-body">
        <span class="product-badge ${kind.badgeClass}">${kind.badge}</span>
        <h3>${escapeHtml(title)}</h3>
        ${catalogPriceHtml(item)}
        <a class="btn btn-primary product-buy" href="${APP_URL}" target="_blank" rel="noopener"
           aria-label="${label} ${escapeHtml(title)} di aplikasi Arunika">${label}</a>
      </div>
    </article>
  `;
}

const KINDS = {
  ar: { icon: '✨', badge: 'Flashcard AR', badgeClass: '' },
  dongeng: { icon: '🌙', badge: 'Dongeng', badgeClass: 'dongeng' },
};

function renderCluster(id, items, kind) {
  const cluster = document.getElementById(id);
  if (items.length === 0) {
    cluster.hidden = true;
    return;
  }
  const track = cluster.querySelector('.product-carousel');
  const grid = cluster.querySelector('.product-grid');
  cluster.querySelector('.catalog-count').textContent = `${items.length} item`;
  grid.innerHTML = items.map((item) => catalogCardHtml(item, kind)).join('');
  // A dead image URL falls back to the icon instead of showing alt text.
  grid.querySelectorAll('.product-media img').forEach((img) => {
    img.addEventListener('error', () => {
      img.outerHTML = `<div class="placeholder-icon">${kind.icon}</div>`;
    }, { once: true });
  });
  cluster.hidden = false;
  initCarousel(track, cluster.querySelector('.product-dots'));
}

async function fetchArCards() {
  const response = await fetch(`${API_BASE_URL}/ar/cards`);
  if (!response.ok) throw new Error(`ar cards: ${response.status}`);
  const body = await response.json();
  const now = Date.now();
  return (Array.isArray(body?.data) ? body.data : [])
    .filter((card) => !card.expires_at || new Date(card.expires_at).getTime() > now);
}

// /fairy-tales is paginated (100 per page at most), so walk every page.
async function fetchFairyTales() {
  const PER_PAGE = 100;
  const MAX_PAGES = 20;
  const items = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const response = await fetch(`${API_BASE_URL}/fairy-tales?page=${page}&per_page=${PER_PAGE}`);
    if (!response.ok) throw new Error(`fairy tales: ${response.status}`);
    const body = await response.json();
    const pageItems = Array.isArray(body?.data) ? body.data : [];
    items.push(...pageItems);
    if (pageItems.length < PER_PAGE || items.length >= (body?.total ?? 0)) break;
  }
  return items;
}

async function loadCatalog() {
  const [cards, tales] = await Promise.allSettled([fetchArCards(), fetchFairyTales()]);
  const arItems = cards.status === 'fulfilled' ? cards.value : [];
  const taleItems = tales.status === 'fulfilled' ? tales.value : [];

  renderCluster('catalog-ar', arItems, KINDS.ar);
  renderCluster('catalog-dongeng', taleItems, KINDS.dongeng);
  document.getElementById('catalog-loading').hidden = true;
  document.getElementById('catalog-fallback').hidden = arItems.length + taleItems.length > 0;
}

// Slow, continuous auto-scroll that reverses direction at each end (a
// "ping-pong" sweep) so the track never has to jump. Pauses on any user
// interaction — pointer, wheel, or touch — and resumes shortly after, so
// manual dragging/scrolling always takes priority. Progress is mirrored by
// a row of dots (one per card) below the carousel, instead of a scrollbar.
function initCarousel(track, dotsContainer) {
  const SPEED_PX_PER_FRAME = 0.4; // slow motion
  const RESUME_DELAY_MS = 2500;

  const cards = Array.from(track.querySelectorAll('.product-card'));

  let direction = 1;
  let paused = false;
  let resumeTimer = null;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartScroll = 0;

  const isDraggable = () => track.scrollWidth > track.clientWidth + 1;

  function pause() {
    paused = true;
    if (resumeTimer) clearTimeout(resumeTimer);
  }

  function scheduleResume() {
    if (resumeTimer) clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => { paused = false; }, RESUME_DELAY_MS);
  }

  // ---- Dots ----
  dotsContainer.innerHTML = '';
  dotsContainer.hidden = cards.length < 2;

  const dots = cards.map((card, index) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'product-dot';
    dot.setAttribute('aria-label', `Ke item ${index + 1}`);
    dot.addEventListener('click', () => {
      pause();
      const target = card.offsetLeft - track.offsetLeft;
      track.scrollTo({ left: target, behavior: 'smooth' });
      scheduleResume();
    });
    dotsContainer.appendChild(dot);
    return dot;
  });

  let activeDotIndex = -1;
  function syncActiveDot() {
    let closest = 0;
    let closestDistance = Infinity;
    cards.forEach((card, index) => {
      const distance = Math.abs((card.offsetLeft - track.offsetLeft) - track.scrollLeft);
      if (distance < closestDistance) {
        closestDistance = distance;
        closest = index;
      }
    });
    if (closest === activeDotIndex) return;
    if (dots[activeDotIndex]) dots[activeDotIndex].classList.remove('is-active');
    dots[closest].classList.add('is-active');
    activeDotIndex = closest;
  }

  syncActiveDot();
  track.addEventListener('scroll', syncActiveDot, { passive: true });

  function tick() {
    if (!paused && isDraggable()) {
      const max = track.scrollWidth - track.clientWidth;
      let next = track.scrollLeft + SPEED_PX_PER_FRAME * direction;
      if (next >= max) {
        next = max;
        direction = -1;
      } else if (next <= 0) {
        next = 0;
        direction = 1;
      }
      track.scrollLeft = next;
    }
    requestAnimationFrame(tick);
  }

  track.addEventListener('mouseenter', pause);
  track.addEventListener('mouseleave', scheduleResume);
  track.addEventListener('touchstart', pause, { passive: true });
  track.addEventListener('touchend', scheduleResume);
  track.addEventListener('wheel', () => { pause(); scheduleResume(); }, { passive: true });

  // Click-and-drag support for mouse/trackpad users (touch already scrolls
  // natively via overflow-x). A drag must not also count as a click on the
  // buy button it started over.
  let dragMoved = false;

  track.addEventListener('mousedown', (e) => {
    isDragging = true;
    dragMoved = false;
    pause();
    dragStartX = e.pageX;
    dragStartScroll = track.scrollLeft;
    track.classList.add('is-dragging');
    e.preventDefault();
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    e.preventDefault();
    if (Math.abs(e.pageX - dragStartX) > 5) dragMoved = true;
    track.scrollLeft = dragStartScroll - (e.pageX - dragStartX);
  });

  window.addEventListener('mouseup', () => {
    if (!isDragging) return;
    isDragging = false;
    track.classList.remove('is-dragging');
    scheduleResume();
  });

  track.addEventListener('click', (e) => {
    if (dragMoved) {
      e.preventDefault();
      dragMoved = false;
    }
  }, true);

  requestAnimationFrame(tick);
}

// Touch devices have no real hover, so tapping the hero flashcards toggles
// them open/closed; tapping anywhere else closes them.
function initFlashcardStack() {
  const stack = document.querySelector('.flashcard-stack');
  if (!stack || window.matchMedia('(hover: hover)').matches) return;

  stack.addEventListener('click', (e) => {
    e.stopPropagation();
    stack.classList.toggle('is-open');
  });
  document.addEventListener('click', () => stack.classList.remove('is-open'));
}

// ---------- Belajar Huruf: tracing pad ----------
// A small copy of the app's Tebalkan exercise: each letter is a list of
// straight strokes in writing order. The child starts at the numbered dot,
// follows the arrow, and gets the same three kinds of feedback as the app:
// off the path, not reaching the end, or drawn the wrong way round.

const SVG_NS = 'http://www.w3.org/2000/svg';

const TRACE_LETTERS = [
  { letter: 'A', strokes: [[150, 42, 72, 262], [150, 42, 228, 262], [101, 180, 199, 180]] },
  { letter: 'H', strokes: [[92, 42, 92, 262], [208, 42, 208, 262], [92, 152, 208, 152]] },
  { letter: 'T', strokes: [[72, 46, 228, 46], [150, 46, 150, 262]] },
  { letter: 'N', strokes: [[90, 262, 90, 42], [90, 42, 210, 262], [210, 262, 210, 42]] },
  { letter: 'M', strokes: [[66, 262, 66, 42], [66, 42, 150, 178], [150, 178, 234, 42], [234, 42, 234, 262]] },
];

const TRACE = {
  START_RADIUS: 30,   // how close to the start dot a stroke must begin
  ON_PATH: 26,        // a sample point counts as covered within this distance
  OFF_PATH: 44,       // further than this from the stroke = off the path
  DONE_RATIO: 0.9,    // share of sample points that must be covered
  SAMPLE_STEP: 8,
};

function svgEl(name, attrs) {
  const el = document.createElementNS(SVG_NS, name);
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
  return el;
}

function distToSegment(px, py, [x1, y1, x2, y2]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function samplePoints([x1, y1, x2, y2]) {
  const n = Math.max(2, Math.round(Math.hypot(x2 - x1, y2 - y1) / TRACE.SAMPLE_STEP));
  return Array.from({ length: n + 1 }, (_, i) => [x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n]);
}

function initTracePad() {
  const svg = document.getElementById('trace-svg');
  if (!svg) return;
  const guide = document.getElementById('trace-guide');
  const done = document.getElementById('trace-done');
  const marks = document.getElementById('trace-marks');
  const ink = document.getElementById('trace-ink');
  const title = document.getElementById('trace-title');
  const feedback = document.getElementById('trace-feedback');
  const nextBtn = document.getElementById('trace-next');
  const listenBtn = document.getElementById('trace-listen');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let letterIndex = 0;
  let strokeIndex = 0;
  let drawing = false;
  let points = [];
  let covered = [];
  let samples = [];
  let demoTimer = null;

  const current = () => TRACE_LETTERS[letterIndex];

  function say(text, tone) {
    feedback.textContent = text;
    feedback.className = `trace-feedback${tone ? ` is-${tone}` : ''}`;
  }

  function render() {
    const { letter, strokes } = current();
    title.textContent = `Tebalkan huruf ${letter}`;
    const nextLetter = TRACE_LETTERS[(letterIndex + 1) % TRACE_LETTERS.length].letter;
    nextBtn.textContent = `Lanjut ke huruf ${nextLetter}`;
    guide.innerHTML = '';
    done.innerHTML = '';
    marks.innerHTML = '';
    ink.setAttribute('d', '');

    strokes.forEach((s, i) => {
      const d = `M${s[0]} ${s[1]} L${s[2]} ${s[3]}`;
      guide.appendChild(svgEl('path', { d, class: `trace-guide-stroke${i === strokeIndex ? ' is-current' : ''}` }));
      guide.appendChild(svgEl('path', { d, class: 'trace-guide-dots' }));
      if (i < strokeIndex) done.appendChild(svgEl('path', { d, class: 'trace-done-stroke' }));
    });

    strokes.forEach((s, i) => {
      // Arrow at the middle of the stroke, pointing the way to draw.
      const angle = (Math.atan2(s[3] - s[1], s[2] - s[0]) * 180) / Math.PI;
      const mx = (s[0] + s[2]) / 2;
      const my = (s[1] + s[3]) / 2;
      if (i >= strokeIndex) {
        marks.appendChild(svgEl('path', {
          d: 'M-7 -7 L7 0 L-7 7 Z',
          class: 'trace-arrow',
          transform: `translate(${mx} ${my}) rotate(${angle}) translate(0 -24)`,
        }));
      }
      // Numbered start dot, nudged off the stroke so numbers never overlap
      // where strokes share a start point.
      const ox = i === 0 ? -16 : 16;
      const g = svgEl('g', { class: `trace-num${i < strokeIndex ? ' is-done' : ''}`, transform: `translate(${s[0] + ox} ${s[1] - 14})` });
      g.appendChild(svgEl('circle', { r: 11 }));
      const t = svgEl('text', {});
      t.textContent = String(i + 1);
      g.appendChild(t);
      marks.appendChild(g);
    });
  }

  function startLetter(index) {
    stopDemo();
    letterIndex = index;
    strokeIndex = 0;
    render();
    say('Mulai dari titik nomor 1.');
  }

  function toSvgPoint(e) {
    const rect = svg.getBoundingClientRect();
    return [((e.clientX - rect.left) / rect.width) * 300, ((e.clientY - rect.top) / rect.height) * 300];
  }

  function cancelStroke(message) {
    drawing = false;
    ink.setAttribute('d', '');
    say(message, 'warn');
  }

  function finishStroke() {
    strokeIndex += 1;
    render();
    if (strokeIndex >= current().strokes.length) {
      say(`Rapi sekali! Huruf ${current().letter} sudah jadi.`, 'good');
    } else {
      say(strokeIndex === 1 ? 'Bagus, terus ikuti titik-titiknya.' : `Bagus! Sekarang garis nomor ${strokeIndex + 1}.`);
    }
  }

  svg.addEventListener('pointerdown', (e) => {
    if (strokeIndex >= current().strokes.length) return;
    stopDemo();
    const stroke = current().strokes[strokeIndex];
    const [x, y] = toSvgPoint(e);
    if (Math.hypot(x - stroke[0], y - stroke[1]) > TRACE.START_RADIUS) {
      if (Math.hypot(x - stroke[2], y - stroke[3]) <= TRACE.START_RADIUS) {
        say('Arah garisnya terbalik. Mulai dari titik bernomor, ikuti panahnya.', 'warn');
      } else {
        say(`Mulai dari titik nomor ${strokeIndex + 1}.`, 'warn');
      }
      return;
    }
    drawing = true;
    svg.setPointerCapture(e.pointerId);
    points = [[x, y]];
    samples = samplePoints(stroke);
    covered = samples.map(() => false);
    ink.setAttribute('d', `M${x} ${y}`);
  });

  svg.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const stroke = current().strokes[strokeIndex];
    const [x, y] = toSvgPoint(e);
    if (distToSegment(x, y, stroke) > TRACE.OFF_PATH) {
      cancelStroke(`Garisnya keluar dari jalur huruf ${current().letter}. Coba lagi dari titik nomor ${strokeIndex + 1}.`);
      return;
    }
    points.push([x, y]);
    samples.forEach(([sx, sy], i) => {
      if (!covered[i] && Math.hypot(x - sx, y - sy) <= TRACE.ON_PATH) covered[i] = true;
    });
    ink.setAttribute('d', points.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)} ${py.toFixed(1)}`).join(' '));
  });

  function endStroke() {
    if (!drawing) return;
    drawing = false;
    const ratio = covered.filter(Boolean).length / covered.length;
    ink.setAttribute('d', '');
    if (ratio >= TRACE.DONE_RATIO) {
      finishStroke();
    } else {
      say('Garisnya belum sampai ujung. Coba lagi, ikuti sampai titik terakhir.', 'warn');
    }
  }

  svg.addEventListener('pointerup', endStroke);
  svg.addEventListener('pointercancel', endStroke);

  // "Lihat contoh": draws every stroke in order, so visitors without a
  // pointer (or who just want to watch) see how the letter is written.
  function stopDemo() {
    if (demoTimer) cancelAnimationFrame(demoTimer);
    demoTimer = null;
  }

  function playDemo() {
    stopDemo();
    strokeIndex = 0;
    render();
    say(`Begini cara menulis huruf ${current().letter}.`);
    if (reduceMotion) {
      strokeIndex = current().strokes.length;
      render();
      say(`Huruf ${current().letter} ditulis dengan ${current().strokes.length} garis, ikuti nomornya.`);
      return;
    }
    const DURATION = 700;
    let start = null;
    const step = (now) => {
      if (start === null) start = now;
      const stroke = current().strokes[strokeIndex];
      const t = Math.min(1, (now - start) / DURATION);
      const x = stroke[0] + (stroke[2] - stroke[0]) * t;
      const y = stroke[1] + (stroke[3] - stroke[1]) * t;
      ink.setAttribute('d', `M${stroke[0]} ${stroke[1]} L${x} ${y}`);
      if (t < 1) {
        demoTimer = requestAnimationFrame(step);
        return;
      }
      strokeIndex += 1;
      render();
      if (strokeIndex < current().strokes.length) {
        start = null;
        demoTimer = requestAnimationFrame(step);
      } else {
        demoTimer = null;
        strokeIndex = 0;
        setTimeout(() => {
          if (demoTimer) return;
          render();
          say('Sekarang giliranmu. Mulai dari titik nomor 1.');
        }, 900);
      }
    };
    demoTimer = requestAnimationFrame(step);
  }

  document.getElementById('trace-example').addEventListener('click', playDemo);
  document.getElementById('trace-reset').addEventListener('click', () => startLetter(letterIndex));
  nextBtn.addEventListener('click', () => startLetter((letterIndex + 1) % TRACE_LETTERS.length));

  // "Dengar bunyi" uses the browser's Indonesian voice when there is one.
  try {
    if ('speechSynthesis' in window) {
      const hasIndonesian = () => speechSynthesis.getVoices().some((v) => v.lang && v.lang.toLowerCase().startsWith('id'));
      const reveal = () => { listenBtn.hidden = !hasIndonesian(); };
      reveal();
      speechSynthesis.addEventListener?.('voiceschanged', reveal);
      listenBtn.addEventListener('click', () => {
        const u = new SpeechSynthesisUtterance(current().letter);
        u.lang = 'id-ID';
        u.rate = 0.8;
        speechSynthesis.cancel();
        speechSynthesis.speak(u);
      });
    }
  } catch (_) {
    listenBtn.hidden = true;
  }

  startLetter(0);
}

// ---------- Belajar Angka: Hitung Benda ----------
// Count the pictures, pick one of three answers. Copy follows the app.

const COUNT_OBJECTS = [
  { icon: '🐟', name: 'ikan' },
  { icon: '🐥', name: 'anak ayam' },
  { icon: '🍎', name: 'apel' },
  { icon: '⭐', name: 'bintang' },
  { icon: '🦋', name: 'kupu-kupu' },
  { icon: '🚗', name: 'mobil' },
];

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function initCountGame() {
  const tray = document.getElementById('count-tray');
  if (!tray) return;
  const question = document.getElementById('count-question');
  const options = document.getElementById('count-options');
  const feedback = document.getElementById('count-feedback');
  const nextBtn = document.getElementById('count-next');
  let lastObject = null;

  function newQuestion() {
    const object = shuffle(COUNT_OBJECTS.filter((o) => o !== lastObject))[0];
    lastObject = object;
    const answer = 2 + Math.floor(Math.random() * 8); // 2–9

    question.textContent = `Ada berapa ${object.name}?`;
    feedback.textContent = '';
    feedback.className = 'count-feedback';
    nextBtn.hidden = true;

    // Scatter on a 4×3 grid of cells with a little jitter, so pictures never overlap.
    const cells = shuffle(Array.from({ length: 12 }, (_, i) => i)).slice(0, answer);
    tray.innerHTML = cells.map((c) => {
      const left = ((c % 4) + 0.5 + (Math.random() - 0.5) * 0.4) * 25;
      const top = (Math.floor(c / 4) + 0.5 + (Math.random() - 0.5) * 0.35) * (100 / 3);
      return `<span class="count-item" style="left:${left}%;top:${top}%">${object.icon}</span>`;
    }).join('');

    const wrong = shuffle([answer - 2, answer - 1, answer + 1, answer + 2].filter((n) => n >= 1 && n <= 10)).slice(0, 2);
    options.innerHTML = '';
    shuffle([answer, ...wrong]).forEach((n) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'count-option';
      btn.textContent = String(n);
      btn.addEventListener('click', () => {
        if (n === answer) {
          btn.classList.add('is-right');
          options.querySelectorAll('button').forEach((b) => { b.disabled = true; });
          feedback.textContent = `Ada ${answer} ${object.name}. Kamu pintar berhitung!`;
          feedback.className = 'count-feedback is-good';
          nextBtn.hidden = false;
        } else {
          btn.classList.add('is-wrong');
          btn.disabled = true;
          feedback.textContent = `Jawabanmu ${n}. Yuk, hitung ${object.name}nya sekali lagi.`;
          feedback.className = 'count-feedback is-warn';
        }
      });
      options.appendChild(btn);
    });
  }

  nextBtn.addEventListener('click', newQuestion);
  newQuestion();
}

document.addEventListener('DOMContentLoaded', () => {
  initFlashcardStack();
  initTracePad();
  initCountGame();
  loadCatalog();
});
