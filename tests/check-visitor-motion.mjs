import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {visitorFixture,hymnalFixture} from './visitor-fixture.mjs';

const origin = 'http://127.0.0.1:8080';
const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
const errors = [];
async function visit(mode) {
  const touch = mode === 'touch';
  const clock = touch ? Date.parse('2027-01-31T15:55:00Z') : Date.now();
  const page = await browser.newPage({
    hasTouch:touch,isMobile:touch,viewport:{width:touch ? 390 : 1440,height:900},
    reducedMotion:mode === 'reduce' ? 'reduce' : 'no-preference',serviceWorkers:'block'
  });
  page.setDefaultTimeout(10000);
  page.on('pageerror',error => errors.push(error.message));
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    window.cardMotion = [];
    window.headingMotion = [];
    document.addEventListener('animationstart',event => {
      if (event.target.matches('#app h1')) window.headingMotion.push(event.animationName);
    });
    Element.prototype.animate = function(frames,options) {
      if (options?.id?.startsWith('dens-')) window.cardMotion.push([this.className,options.id]);
      return animate.call(this,frames,options);
    };
  });
  if (mode === 'saveData') await page.addInitScript(() => {
    Object.defineProperty(navigator,'connection',{value:{saveData:true}});
  });
  let downloads = 0;
  await page.route('**/*',route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'raw.githubusercontent.com') return route.fulfill({json:hymnalFixture});
    if (url.origin !== origin) return route.fulfill({body:''});
    if (url.pathname.startsWith('/vendor/lenis-')) {
      downloads++;
      if (mode === 'offline') return route.abort();
    }
    if (url.pathname === '/api/gas') {
      const {method,args} = route.request().postDataJSON();
      const fixture = visitorFixture(2,clock);
      const data = args?.[0]?.revisionOnly ? {cacheRevision:fixture.cacheRevision,dayKey:fixture.dayKey} : fixture;
      return route.fulfill({json:{ok:true,data:method === 'getWebsiteData' ? data : {}}});
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({json:{ok:false}});
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    return route.fulfill({path:fileURLToPath(new URL('../'+file,import.meta.url))});
  });
  if (touch) await page.clock.setFixedTime(new Date(clock));
  await page.goto(origin+'/#home');
  await page.locator('button.hero-next').waitFor();
  await page.locator('#loader').waitFor({state:'hidden'});
  await page.evaluate(() => new Promise(resolve => requestIdleCallback(() => resolve(),{timeout:1800})));
  return {page,downloads:() => downloads};
}
try {
  const {page,downloads} = await visit('desktop');
  const lenis = enabled => page.waitForFunction(value => document.documentElement.classList.contains('lenis') === value,enabled);
  await lenis(true);
  const toggle = page.locator('#mobile-toggle');
  const panel = page.locator('#mobile-panel');
  const compact = await toggle.boundingBox();
  assert.equal(compact.y,0);
  await toggle.hover();
  await page.waitForFunction(width => document.querySelector('.notch').offsetWidth > width,compact.width);
  const settleNotch = () => page.locator('.notch').evaluate(node =>
    Promise.allSettled(node.getAnimations({subtree:true}).filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished)).then(()=>{}));
  await settleNotch();
  await toggle.click();
  await settleNotch();
  assert.ok((await toggle.boundingBox()).width > compact.width * 2);
  assert.equal(await page.locator('#mobile-nav [aria-current="page"]').getAttribute('data-route'),'home');
  assert.equal(await page.locator('#main').evaluate(node => node.inert),true);
  await page.mouse.click(12,400);
  await settleNotch();
  assert.deepEqual(await toggle.boundingBox(),compact);
  assert.equal(await panel.isVisible(),false);
  assert.equal(await page.locator('#main').evaluate(node => node.inert),false);
  await toggle.focus();
  await page.keyboard.press('Enter');
  await settleNotch();
  await page.keyboard.press('Tab');
  assert.ok(await panel.evaluate(node => node.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  await settleNotch();
  assert.ok(await toggle.evaluate(node => node === document.activeElement));
  await lenis(true);
  console.log('PASS: notch hover, expansion, outside click, collapse and keyboard focus.');
  const next = page.locator('button.hero-next');
  await page.evaluate(() => document.fonts.ready);
  assert.match(await next.evaluate(node => getComputedStyle(node).fontFamily),/Figtree/);
  assert.ok(await page.evaluate(() => ['Figtree','JetBrains Mono'].every(name =>
    [...document.fonts].some(font => font.family.includes(name) && font.status === 'loaded'))));
  assert.ok(await page.evaluate(() => window.cardMotion.some(([cls,id]) => cls === 'hero-next' && id === 'dens-enter')));
  assert.deepEqual(await page.evaluate(() => window.headingMotion),['dens-focus']);
  assert.equal(await page.locator('#app h1').innerText(),'Selamat datang di Galilea.');
  const initial = await next.boundingBox();
  await next.hover();
  await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.querySelector('button.hero-next')).transform).m42 === -2);
  assert.equal((await next.boundingBox()).height,initial.height);
  await page.mouse.move(30,500);
  const times = [];
  for (const target of [140,280,420]) {
    await page.evaluate(() => {
      window.addEventListener('wheel',() => {
        const start = performance.now();
        window.wheelDone = new Promise(resolve => {
          const frame = () => {
            if (document.documentElement.classList.contains('lenis-smooth')) requestAnimationFrame(frame);
            else resolve(performance.now() - start);
          };
          requestAnimationFrame(frame);
        });
      },{once:true,passive:true});
    });
    await page.mouse.wheel(0,140);
    await page.waitForFunction(y => document.documentElement.classList.contains('lenis-smooth') && scrollY < y,target);
    await page.waitForFunction(y => !document.documentElement.classList.contains('lenis-scrolling') && Math.abs(scrollY-y) < 2,target);
    times.push(await page.evaluate(() => window.wheelDone));
  }
  assert.ok(times.sort((a,b) => a-b)[1] < 320,'Wheel motion takes too long: '+times);
  if (await page.evaluate(()=>CSS.supports('animation-timeline: view()'))) {
    const movement=await page.locator('.film-scene').evaluate(scene=>({
      drift: scene.querySelector('.film-hero-media').getBoundingClientRect().top-scene.getBoundingClientRect().top,
      opacity: Number(getComputedStyle(scene.querySelector('.visitor-welcome')).opacity)
    }));
    assert.ok(movement.drift>0 && movement.opacity<1,'The panorama follows page scrolling');
  }
  await page.evaluate(() => window.addEventListener('wheel',event => {
    window.fineScrollNative = !event.defaultPrevented;
  },{once:true,passive:true}));
  await page.mouse.wheel(0,8);
  await page.waitForFunction(() => scrollY === 428);
  assert.equal(await page.evaluate(() => window.fineScrollNative),true);
  for (const close of ['button','keyboard']) {
    await page.locator('#mobile-toggle').click();
    await lenis(false);
    await settleNotch();
    await page.locator('#mobile-nav [data-present-welcome]').click();
    await page.locator('#presentation-dialog[open]').waitFor();
    assert.doesNotMatch(await page.locator('#presentation-shell').evaluate(node => getComputedStyle(node).fontFamily),/Figtree|JetBrains/);
    await page.waitForFunction(() => document.fullscreenElement || !document.fullscreenEnabled);
    await lenis(false);
    if (close === 'button') await page.locator('[data-presentation-close]').click();
    else await page.keyboard.press('Escape');
    await page.waitForSelector('#presentation-dialog',{state:'hidden'});
    await lenis(true);
  }
  for (const choice of ['reduced','full']) {
    await page.locator('#mobile-toggle').click();
    await settleNotch();
    await page.locator('.a11y-trigger').click();
    await page.locator('#settings-dialog[open]').waitFor();
    await lenis(false);
    await page.locator('[data-motion-value="'+choice+'"]').click();
    await page.keyboard.press('Escape');
    await page.locator('#settings-dialog').waitFor({state:'hidden'});
    await lenis(choice === 'full');
    if (choice === 'reduced') {
      await next.hover();
      assert.equal(await next.evaluate(node => getComputedStyle(node).transform),'none');
      assert.equal(await page.locator('.film-hero-media img').evaluate(node=>getComputedStyle(node).animationName),'none');
    }
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  await lenis(false);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await lenis(true);
  const footerLink = page.locator('#footer [data-route="gallery"]');
  await footerLink.hover();
  await page.waitForFunction(() => window.cardMotion.some(([cls,id]) => cls.includes('footer-') && id === 'dens-enter'));
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#footer [data-route="gallery"]')).translate === '3px');
  await footerLink.click();
  await page.waitForFunction(() => location.hash === '#gallery' && scrollY === 0);
  await lenis(true);
  for (const action of ['mine','summary']) {
    await toggle.click();
    await settleNotch();
    await panel.locator('[data-action="'+action+'"]').click();
    await page.waitForSelector('[data-schedule-tab="'+action+'"].active');
    assert.equal(await panel.locator('[data-active="true"]').getAttribute('data-action'),action);
  }
  await page.locator('[data-schedule-tab="mine"]').click();
  await page.locator('#member-form').waitFor();
  assert.equal(await page.locator('#app').evaluate(node=>node.classList.contains('arriving')),false);
  await toggle.click();
  await settleNotch();
  await panel.locator('[data-route="services"]').click();
  await page.locator('#service-form').waitFor();
  const serviceCard = page.locator('.service-form-card');
  await serviceCard.locator('h2').click();
  assert.ok(await page.evaluate(() => window.cardMotion.some(([cls,id]) => cls.includes('service-form-card') && id === 'dens-press')));
  await page.locator('#service-name').fill('Tes');
  await page.locator('#service-form [name="consent"]').check();
  assert.equal(await page.locator('#service-name').inputValue(),'Tes');
  assert.equal(await page.evaluate(() => window.cardMotion.filter(([cls,id]) => cls.includes('service-form-card') && id === 'dens-press').length),1);
  assert.equal(downloads(),1);
  await page.close();
  console.log('PASS: hover, smooth wheel to idle, menu, presentation, motion settings and single download.');
  for (const mode of ['touch','reduce','saveData','offline']) {
    const {page,downloads} = await visit(mode);
    await page.mouse.move(30,500);
    await page.mouse.wheel(0,240);
    await page.waitForFunction(() => scrollY > 0);
    assert.equal(downloads(),mode === 'offline' ? 1 : 0,mode);
    assert.equal(await page.locator('html.lenis').count(),0,mode);
    if (mode === 'touch') {
      await page.evaluate(() => document.fonts.ready);
      const frames = await page.locator('.notch-stamp').evaluate(stamp => {
        const animations = stamp.parentElement.getAnimations({subtree:true});
        const rect = node => node.getBoundingClientRect().toJSON();
        return [0,5100].map(time => {
          for (const a of animations) { a.pause(); a.currentTime = time; }
          return {
            galilea:rect(stamp.nextElementSibling), menu:rect(document.querySelector('.notch-action')),
            brand:rect(stamp.firstElementChild).y, wish:rect(stamp.lastElementChild).y,
            top:rect(stamp).y, height:rect(stamp).height,
            fits:stamp.lastElementChild.scrollWidth <= stamp.clientWidth + 1 &&
              rect(stamp.lastElementChild.querySelector('span')).height < 22,
            centered:Math.abs((rect(time ? stamp.lastElementChild : stamp.firstElementChild).left + rect(stamp.nextElementSibling).right -
              rect(document.querySelector('#mobile-toggle')).left - rect(document.querySelector('.notch-action')).left) / 2) < 1
          };
        });
      });
      assert.equal(frames[0].brand,frames[0].top);
      assert.equal(frames[1].wish,frames[1].top);
      assert.ok(frames[1].fits && frames.every(frame => frame.centered));
      assert.ok(Math.abs(frames[0].wish - frames[0].top) >= frames[0].height);
      assert.ok(Math.abs(frames[1].brand - frames[1].top) >= frames[1].height);
      assert.equal(frames[0].galilea.y,frames[1].galilea.y);
      assert.ok(frames[0].galilea.x < frames[1].galilea.x);
      assert.equal(await page.locator('.notch-wish svg').count(),0);
      assert.deepEqual(frames[0].menu,frames[1].menu);
      await page.clock.setFixedTime(new Date('2027-01-31T16:00:00Z'));
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      assert.equal(await page.locator('.notch-wish').isVisible(),false);
      assert.equal(await page.locator('.notch-stamp').evaluate(el=>el.getAnimations({subtree:true}).length),0);
      await page.locator('#mobile-toggle').tap();
      await page.locator('.notch').evaluate(node =>
        Promise.allSettled(node.getAnimations({subtree:true}).filter(a => a.effect.getTiming().iterations !== Infinity).map(animation => animation.finished)).then(()=>{}));
      const items = page.locator('#mobile-nav [data-slot="sidebar-item"]');
      assert.equal(await items.count(),21);
      await page.locator('#theme-button').tap();
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
      await items.last().tap();
      await page.waitForFunction(() => location.hash === '#faq' && !document.getElementById('main').inert);
    }
    if (mode === 'reduce') {
      await page.locator('#mobile-toggle').click();
      assert.equal(await page.locator('.notch').evaluate(node =>
        node.getAnimations({subtree:true}).some(a => a.effect.getTiming().duration > 1)),false);
      assert.deepEqual(await page.evaluate(() => window.cardMotion),[]);
      assert.deepEqual(await page.evaluate(() => window.headingMotion),[]);
    }
    await page.close();
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: native scrolling on touch, reduced motion, Save-Data and failed module request.');
} finally {
  await browser.close();
}
