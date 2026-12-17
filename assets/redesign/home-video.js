// Muted looping video; restore playback on navigation and back/forward cache returns.
(() => {
  const video = document.getElementById('landscape-video');
  const button = document.getElementById('video-toggle');
  if (!video || !button) return;
  const home = video.closest('[data-page]');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let manuallyPaused = false;
  let pendingPlay = false;
  let leavingPage = false;

  function setButton(paused) {
    const label = paused ? 'Play illustration' : 'Pause illustration';
    button.setAttribute('aria-label', label);
    button.title = label;
    button.setAttribute('aria-pressed', String(paused));
    button.querySelector('path').setAttribute('d', paused ? 'M6 4 15 10 6 16Z' : 'M7 5v10m6-10v10');
  }
  function shouldPlay() {
    return !leavingPage && !home.hidden && !document.hidden && !reducedMotion.matches && !manuallyPaused;
  }
  function resume(reset = false) {
    if (reset) manuallyPaused = false;
    if (!shouldPlay()) {
      video.pause();
      setButton(true);
      return;
    }
    video.muted = true;
    video.defaultMuted = true;
    video.loop = true;
    video.playsInline = true;
    if (!video.paused || pendingPlay) return;
    pendingPlay = true;
    video.play().then(() => setButton(false)).catch(() => {
      // Browser policy may require a gesture; keep a usable play control.
      button.classList.add('needs-play');
      setButton(true);
    }).finally(() => {
      pendingPlay = false;
      if (!shouldPlay()) video.pause();
    });
  }
  button.addEventListener('click', () => {
    manuallyPaused = !video.paused;
    resume();
  });
  video.addEventListener('playing', () => {
    button.classList.remove('needs-play');
    setButton(false);
  });
  video.addEventListener('pause', () => {
    if (shouldPlay()) requestAnimationFrame(() => resume());
  });
  video.addEventListener('canplay', () => resume());
  video.addEventListener('ended', () => resume());
  window.addEventListener('pageshow', () => { leavingPage = false; resume(true); });
  window.addEventListener('pagehide', () => { leavingPage = true; video.pause(); });
  window.addEventListener('hashchange', () => resume(true));
  document.addEventListener('visibilitychange', () => resume(!document.hidden));
  reducedMotion.addEventListener('change', () => resume(true));
  // Retry blocked autoplay on the next normal interaction, without polling.
  for (const event of ['pointerdown', 'keydown']) {
    document.addEventListener(event, e => {
      if (!button.contains(e.target) && video.paused && !manuallyPaused) resume();
    }, {passive: true});
  }
  resume();
})();

// Keep the source video in the rendered viewport for WebKit autoplay,
// and only animate the alpha-keyed canvas while visible and actively playing.
(() => {
  const video = document.getElementById('stitch-video');
  const button = document.getElementById('stitch-video-toggle');
  const canvas = document.getElementById('stitch-canvas');
  if (!video || !button) return;

  const home = video.closest('[data-page]');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const ctx = canvas ? canvas.getContext('2d', {willReadFrequently: true}) : null;
  if (canvas) {
    canvas.width = 640;
    canvas.height = 360;
  }

  let manuallyPaused = false;
  let pending = false;
  let leavingPage = false;
  let inView = true;
  let rafId = null;

  function isSectionVisible() {
    return !leavingPage && (!home || !home.hidden) && !document.hidden;
  }
  function shouldPlay() {
    return isSectionVisible() && !reducedMotion.matches && !manuallyPaused;
  }
  function shouldAnimateCanvas() {
    return Boolean(ctx) && inView && shouldPlay() && !video.paused && !video.ended;
  }

  function drawFrame() {
    if (!ctx || video.readyState < 2) return;
    ctx.clearRect(0, 0, 640, 360);
    ctx.drawImage(video, 0, 0, 640, 360);
    const img = ctx.getImageData(0, 0, 640, 360);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(0, r - b);
      const strength = Math.max((170 - lum) / 45, (chroma - 14) / 25);
      d[i + 3] = Math.round(Math.max(0, Math.min(1, strength)) * 255);
    }
    ctx.putImageData(img, 0, 0);
  }

  function stopCanvas() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }
  function tick() {
    if (!shouldAnimateCanvas()) {
      rafId = null;
      return;
    }
    drawFrame();
    rafId = requestAnimationFrame(tick);
  }
  function startCanvas() {
    if (rafId === null && shouldAnimateCanvas()) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function update() {
    button.setAttribute('aria-pressed', String(video.paused));
    button.setAttribute('aria-label', video.paused ? 'Resume stitching animation' : 'Pause stitching animation');
    button.firstElementChild.textContent = video.paused ? '▶' : 'Ⅱ';
  }
  function resume(reset = false) {
    if (reset) manuallyPaused = false;
    if (!shouldPlay()) {
      if (!video.paused) video.pause();
      stopCanvas();
      update();
      return;
    }
    video.muted = true;
    video.defaultMuted = true;
    video.loop = true;
    video.playsInline = true;
    video.playbackRate = 0.8;
    if (!video.paused) {
      startCanvas();
      update();
      return;
    }
    if (pending) return;
    pending = true;
    video.play()
      .then(() => {
        button.classList.remove('needs-play');
        startCanvas();
      })
      .catch(() => {
        button.classList.add('needs-play');
        stopCanvas();
      })
      .finally(() => {
        pending = false;
        if (!shouldPlay()) {
          video.pause();
          stopCanvas();
        }
        update();
      });
  }

  button.addEventListener('click', () => {
    manuallyPaused = !video.paused;
    resume();
  });
  video.addEventListener('playing', () => {
    button.classList.remove('needs-play');
    update();
    startCanvas();
  });
  video.addEventListener('pause', () => {
    stopCanvas();
    update();
    if (shouldPlay()) requestAnimationFrame(() => resume());
  });
  video.addEventListener('loadeddata', () => {
    if (isSectionVisible()) drawFrame();
    resume();
  });
  for (const event of ['canplay', 'ended']) {
    video.addEventListener(event, () => resume());
  }
  window.addEventListener('pageshow', () => {
    leavingPage = false;
    resume(true);
  });
  window.addEventListener('pagehide', () => {
    leavingPage = true;
    stopCanvas();
    video.pause();
  });
  window.addEventListener('hashchange', () => resume(true));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopCanvas();
    resume();
  });
  reducedMotion.addEventListener('change', () => resume(true));
  for (const event of ['pointerdown', 'touchstart', 'keydown']) {
    document.addEventListener(event, e => {
      if (!button.contains(e.target) && video.paused && shouldPlay()) resume();
    }, {passive: true});
  }
  const stitchContainer = video.closest('.stitch-video');
  if (stitchContainer && 'IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      inView = entries.some(entry => entry.isIntersecting);
      if (inView) {
        if (!video.paused) startCanvas();
        resume();
      } else {
        stopCanvas();
      }
    }).observe(stitchContainer);
  }
  resume();
})();
