import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, statSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => readFileSync(resolve(root, rel), 'utf8');

function extractTag(html, id) {
  const match = html.match(new RegExp(`<video\\b[^>]*\\bid="${id}"[^>]*>`));
  assert.ok(match, `Expected <video id="${id}"> to exist`);
  return match[0];
}

function createHomeVideoHarness({homeHidden = false, docHidden = false, reducedMotion = false} = {}) {
  const docListeners = new Map();
  const winListeners = new Map();
  const rafQueue = new Map();
  let nextRafId = 1;
  let playCalls = 0;
  let pauseCalls = 0;

  const makeEmitter = store => ({
    addEventListener(type, fn) {
      if (!store.has(type)) store.set(type, []);
      store.get(type).push(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of store.get(type) || []) fn(event);
    },
  });

  const docEmitter = makeEmitter(docListeners);
  const winEmitter = makeEmitter(winListeners);

  const homeSection = {hidden: homeHidden};
  const stitchContainer = {};

  function makeButton(initialLabel) {
    const attrs = new Map([['aria-pressed', 'false'], ['aria-label', initialLabel]]);
    const pathEl = {setAttribute() {}};
    const spanEl = {textContent: 'Ⅱ'};
    const listeners = new Map();
    const emitter = makeEmitter(listeners);
    return {
      title: initialLabel,
      classList: {add() {}, remove() {}},
      firstElementChild: spanEl,
      querySelector: () => pathEl,
      contains: () => false,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: k => attrs.get(k),
      addEventListener: emitter.addEventListener,
      click: () => emitter.dispatch('click'),
    };
  }

  function makeVideo(section) {
    const listeners = new Map();
    const emitter = makeEmitter(listeners);
    const video = {
      paused: true,
      ended: false,
      muted: true,
      defaultMuted: true,
      loop: true,
      playsInline: true,
      playbackRate: 1,
      readyState: 4,
      closest: sel => (sel === '[data-page]' ? section : stitchContainer),
      addEventListener: emitter.addEventListener,
      play() {
        playCalls += 1;
        video.paused = false;
        emitter.dispatch('playing');
        return Promise.resolve();
      },
      pause() {
        pauseCalls += 1;
        if (!video.paused) {
          video.paused = true;
          emitter.dispatch('pause');
        }
      },
    };
    return video;
  }

  const stitchVideo = makeVideo(homeSection);
  const stitchButton = makeButton('Pause stitching animation');
  const stitchCanvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      clearRect() {},
      drawImage() {},
      getImageData: () => ({data: new Uint8ClampedArray(640 * 360 * 4)}),
      putImageData() {},
    }),
  };

  const elements = new Map([
    ['stitch-video', stitchVideo],
    ['stitch-video-toggle', stitchButton],
    ['stitch-canvas', stitchCanvas],
  ]);

  const reducedMotionEmitter = makeEmitter(new Map());
  const documentObj = {
    get hidden() {
      return docHidden;
    },
    getElementById: id => elements.get(id) || null,
    addEventListener: docEmitter.addEventListener,
  };

  let ioCallback = null;
  class MockIntersectionObserver {
    constructor(cb) {
      ioCallback = cb;
    }
    observe() {}
  }

  const context = {
    document: documentObj,
    window: {
      addEventListener: winEmitter.addEventListener,
      IntersectionObserver: MockIntersectionObserver,
    },
    matchMedia: () => ({
      matches: reducedMotion,
      addEventListener: reducedMotionEmitter.addEventListener,
    }),
    requestAnimationFrame(cb) {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      rafQueue.delete(id);
    },
    IntersectionObserver: MockIntersectionObserver,
  };
  context.globalThis = context;

  vm.runInNewContext(read('assets/redesign/home-video.js'), context);

  return {
    stitchVideo,
    stitchButton,
    homeSection,
    setDocHidden(value) {
      docHidden = value;
      docEmitter.dispatch('visibilitychange');
    },
    setInView(isIntersecting) {
      if (ioCallback) ioCallback([{isIntersecting}]);
    },
    getPlayCalls: () => playCalls,
    getPauseCalls: () => pauseCalls,
    getPendingRafCount: () => rafQueue.size,
    flushOneRaf() {
      const [first] = rafQueue.entries();
      if (!first) return false;
      const [id, cb] = first;
      rafQueue.delete(id);
      cb();
      return true;
    },
  };
}

describe('build output & assets', () => {
  it('keeps generated site.css and home-video.js in sync with _site-source', () => {
    const expectedCss = read('_site-source/style.css').replaceAll("url('assets/", "url('");
    assert.equal(read('assets/redesign/site.css'), expectedCss);
    assert.equal(read('assets/redesign/home-video.js'), read('_site-source/home-video.js'));

    const assetVersion = createHash('sha256')
      .update(readFileSync(resolve(root, '_site-source/style.css')))
      .update(readFileSync(resolve(root, '_site-source/script.js')))
      .digest('hex')
      .slice(0, 10);
    const indexHtml = read('index.html');
    assert.match(indexHtml, new RegExp(`assets/redesign/site\\.css\\?v=${assetVersion}`));
    assert.match(indexHtml, new RegExp(`assets/redesign/site\\.js\\?v=${assetVersion}`));
  });

  it('strips autoplay and sets preload="none" on hidden videos across pages', () => {
    const allPages = ['index.html', 'about.html', 'migunani.html', 'research.html', 'projects.html', 'cv.html', 'services.html', 'news.html'];
    for (const page of allPages) {
      const html = read(page);
      const stitchTag = extractTag(html, 'stitch-video');
      const landscapeTag = extractTag(html, 'landscape-video');
      if (page === 'index.html') {
        assert.match(stitchTag, /\bautoplay\b/);
        assert.match(stitchTag, /\bpreload="auto"/);
      } else {
        assert.doesNotMatch(stitchTag, /\bautoplay\b/);
        assert.match(stitchTag, /\bpreload="none"/);
      }
      if (page === 'migunani.html') {
        assert.match(landscapeTag, /\bautoplay\b/);
        assert.match(landscapeTag, /\bpreload="auto"/);
      } else {
        assert.doesNotMatch(landscapeTag, /\bautoplay\b/);
        assert.match(landscapeTag, /\bpreload="none"/);
      }
    }
  });

  it('uses optimized WebP thumbnails on About coverage cards and preserves news items', () => {
    const aboutHtml = read('about.html');
    const expectedCoverage = [
      'coverage-nus-president.webp',
      'coverage-giving-new.webp',
      'coverage-lkyspp.webp',
      'coverage-st-gallen.webp',
      'coverage-awards-new.webp',
      'coverage-muhammadiyah.webp',
      'coverage-kompas.webp',
    ];
    assert.doesNotMatch(aboutHtml, /coverage-[^"']+\.png/);
    for (const file of expectedCoverage) {
      assert.ok(aboutHtml.includes(`assets/redesign/${file}`), `Missing reference to ${file}`);
      const fullPath = resolve(root, 'assets/redesign', file);
      assert.ok(existsSync(fullPath), `Missing file ${fullPath}`);
      assert.ok(statSync(fullPath).size < 250 * 1024, `Expected ${file} to be < 250 KB`);
    }
    assert.ok(aboutHtml.includes('LPDP (declined)'));
    assert.ok(read('news.html').includes('LPDP (declined)'));
  });

  it('preserves the published CSIS paper title across source, generated pages, archive, and preview', () => {
    const publishedTitle = 'Reindustrializing Indonesia: Lessons from China, Capital Intensity Paradox, and Labor-Market Realities';
    const files = [
      '_site-source/index.html',
      'index.html',
      'about.html',
      'migunani.html',
      'research.html',
      'projects.html',
      'cv.html',
      'services.html',
      'news.html',
      'archive/research.html',
      'liquid-glass-preview/research.html',
    ];
    for (const file of files) {
      const html = read(file);
      assert.ok(html.includes(publishedTitle), `Missing published CSIS paper title in ${file}`);
      assert.doesNotMatch(html, /Re-industrialising Indonesia|Labour-Market Realities/, `Stale CSIS title in ${file}`);
    }
  });
});

describe('home-video.js #stitch-video and #stitch-canvas gating', () => {
  it('does not play or schedule requestAnimationFrame when home section is hidden', () => {
    const h = createHomeVideoHarness({homeHidden: true});
    assert.equal(h.getPlayCalls(), 0);
    assert.equal(h.getPendingRafCount(), 0);
    assert.equal(h.stitchVideo.paused, true);
  });

  it('does not play or schedule requestAnimationFrame under prefers-reduced-motion', () => {
    const h = createHomeVideoHarness({reducedMotion: true});
    assert.equal(h.getPlayCalls(), 0);
    assert.equal(h.getPendingRafCount(), 0);
    assert.equal(h.stitchVideo.paused, true);
  });

  const flushPromises = () => new Promise(resolve => setTimeout(resolve, 0));

  it('runs canvas RAF loop while playing and stops it when paused or tab hidden', async () => {
    const h = createHomeVideoHarness();
    await flushPromises();
    assert.equal(h.getPlayCalls(), 1);
    assert.equal(h.getPendingRafCount(), 1);
    assert.equal(h.flushOneRaf(), true);
    assert.equal(h.getPendingRafCount(), 1);

    h.stitchButton.click();
    assert.equal(h.stitchVideo.paused, true);
    assert.equal(h.getPendingRafCount(), 0);

    h.stitchButton.click();
    await flushPromises();
    assert.equal(h.stitchVideo.paused, false);
    assert.equal(h.getPendingRafCount(), 1);

    h.setDocHidden(true);
    assert.equal(h.stitchVideo.paused, true);
    assert.equal(h.getPendingRafCount(), 0);
  });

  it('stops canvas RAF loop when scrolled out of view and resumes when back in view', async () => {
    const h = createHomeVideoHarness();
    await flushPromises();
    assert.equal(h.getPendingRafCount(), 1);

    h.setInView(false);
    assert.equal(h.getPendingRafCount(), 0);

    h.setInView(true);
    assert.equal(h.getPendingRafCount(), 1);
  });
});

describe('legacy archive and preview search hardening', () => {
  const searchFiles = [
    'archive/cv.html',
    'archive/research.html',
    'archive/resources.html',
    'liquid-glass-preview/index.html',
    'liquid-glass-preview/cv.html',
    'liquid-glass-preview/research.html',
    'liquid-glass-preview/resources.html',
  ];

  it('removes innerHTML usage and checks response.ok in fetchPage', () => {
    for (const file of searchFiles) {
      const content = read(file);
      assert.doesNotMatch(content, /\.innerHTML\b/, `${file} must not use innerHTML`);
      assert.match(content, /if\s*\(\s*!r\.ok\s*\)\s*throw\b/, `${file} fetchPage must check r.ok`);
      if (file.startsWith('archive/')) {
        const listMatch = content.match(/const PAGE_LIST = \[[\s\S]*?\];/);
        assert.ok(listMatch, `${file} missing PAGE_LIST`);
        assert.doesNotMatch(listMatch[0], /index\.html/, `${file} PAGE_LIST must not reference missing index.html`);
      }
    }
  });
});
