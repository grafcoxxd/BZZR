'use strict';

// Browsertests mit einem lokal installierten Chromium-Browser (Edge oder Chrome) über playwright-core.
// Start: npm run test:browser  (optional BROWSER_CHANNEL=chrome, SCREENSHOT_DIR=…)

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { chromium } = require('playwright-core');
const { startServer, ack, waitFor, PASSWORD } = require('../test/helpers');

const CHANNEL = process.env.BROWSER_CHANNEL || 'msedge';
const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR || null;
const MOBILE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

async function shot(page, name) {
  if (SCREENSHOT_DIR) await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`), fullPage: true });
}

/** Sammelt Konsolenfehler und CSP-Verstöße einer Seite. */
function watchErrors(page) {
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

async function noHorizontalScroll(page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
}

test('Browsertests', { timeout: 180000 }, async (t) => {
  let browser;
  try {
    browser = await chromium.launch({ channel: CHANNEL, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  } catch (error) {
    t.skip(`Kein Browser (${CHANNEL}) verfügbar: ${error.message.split('\n')[0]}`);
    return;
  }
  const env = await startServer();
  t.after(async () => {
    await browser.close();
    await env.stop();
  });

  // Jeder Test beginnt mit freien Spielerplätzen.
  t.beforeEach(() => {
    for (const player of [...env.bzzr.game.players.values()]) env.bzzr.game.removePlayer(player.id);
  });

  async function modContext(options = {}) {
    const context = await browser.newContext(options);
    const { cookie } = await env.login();
    const [name, value] = cookie.split('=');
    await context.addCookies([{ name, value, url: env.url }]);
    return context;
  }

  async function joinAsPlayer(context, name, url = '/') {
    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(env.url + url);
    await page.fill('#playerNameInput', name);
    await page.click('#joinBtn');
    await page.waitForSelector('#gameView:not([hidden]):not([inert])'); // inert = Übergang läuft noch
    return { page, errors };
  }

  await t.test('Spielerseite auf dem Smartphone: kein horizontales Scrollen, Buzzer sichtbar und bedienbar', async () => {
    const context = await browser.newContext(MOBILE);
    const { page, errors } = await joinAsPlayer(context, 'Handy');
    assert.equal(await noHorizontalScroll(page), true, 'Seite scrollt horizontal');
    const box = await page.locator('#buzzerBtn').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, `Buzzer ragt aus dem Bild: ${JSON.stringify(box)}`);
    assert.ok(box.y + box.height <= 844, 'Buzzer liegt unterhalb des sichtbaren Bereichs');
    assert.ok(box.width >= 200, 'Buzzer ist zu klein');
    assert.equal(await page.textContent('#buzzerStatus'), 'Buzzer ist frei!');
    await shot(page, 'mobile-buzzer-frei');

    await page.tap('#buzzerBtn');
    await page.waitForFunction(() => document.querySelector('#buzzerStatus').textContent.includes('Du warst am schnellsten'));
    assert.equal(await page.getAttribute('#buzzerBtn', 'data-state'), 'winner');
    assert.equal(await page.isDisabled('#buzzerBtn'), true);
    await shot(page, 'mobile-buzzer-gewonnen');
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test('Nach Verbindungsabbruch ist der Buzzer wieder freigegeben', async () => {
    const mod = await env.moderator();
    await ack(mod, 'buzzer:release');
    const context = await browser.newContext();
    const { page } = await joinAsPlayer(context, 'Wlan');
    // Netzwerkabbruch simulieren: Transport serverseitig schließen und Wiederverbindung kurz blockieren.
    await context.setOffline(true);
    for (const socket of env.bzzr.io.of('/').sockets.values()) {
      if (env.bzzr.game.playerForSocket(socket.id)?.name === 'Wlan') socket.conn.close();
    }
    await page.waitForFunction(() => document.querySelector('#buzzerBtn').dataset.state === 'offline');
    assert.match(await page.textContent('#buzzerStatus'), /Verbindung getrennt/);
    assert.equal(await page.isDisabled('#buzzerBtn'), true);
    // Während der Trennung buzzert ein anderer Spieler und der Moderator gibt wieder frei.
    const other = await env.player('Anderer');
    await ack(other, 'buzzer:press');
    await ack(mod, 'buzzer:release');
    await context.setOffline(false);
    // Automatische Wiederverbindung ohne Neuladen der Seite
    await page.waitForFunction(() => document.querySelector('#buzzerBtn').dataset.state === 'free', null, { timeout: 15000 });
    assert.equal(await page.isDisabled('#buzzerBtn'), false);
    assert.equal(await page.textContent('#buzzerStatus'), 'Buzzer ist frei!');
    other.disconnect();
    await page.keyboard.press('Space');
    await page.waitForFunction(() => document.querySelector('#buzzerStatus').textContent.includes('Du warst'));
    await ack(mod, 'buzzer:release');
    mod.disconnect();
    await context.close();
  });

  await t.test('XSS-Payload im Namen wird nur als Text angezeigt', async () => {
    const context = await browser.newContext();
    const { page, errors } = await joinAsPlayer(context, '<svg onload=xss()>');
    const tipit = await context.newPage();
    await tipit.addInitScript(() => { window.xss = () => { window.__xss = true; }; });
    await page.addInitScript(() => { window.xss = () => { window.__xss = true; }; });
    await page.reload();
    await tipit.goto(`${env.url}/tipit.html`);
    await tipit.waitForSelector('#gameView:not([hidden])');
    const modCtx = await modContext();
    const modPage = await modCtx.newPage();
    await modPage.addInitScript(() => { window.xss = () => { window.__xss = true; }; });
    await modPage.goto(`${env.url}/moderator.html`);
    await modPage.waitForSelector('#playersContainer article');
    for (const target of [page, tipit, modPage]) {
      assert.equal(await target.evaluate(() => window.__xss === true), false, 'Payload wurde ausgeführt');
      assert.equal(await target.locator('svg[onload]').count(), 0);
      assert.ok((await target.content()).includes('&lt;svg onload=xss()&gt;'), 'Name sollte als Text sichtbar sein');
    }
    assert.deepEqual(errors, []);
    await context.close();
    await modCtx.close();
  });

  await t.test('Moderator-Login: Weiterleitung, Fehlermeldung, Anmeldung', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = watchErrors(page);
    await page.goto(`${env.url}/moderator.html`);
    assert.match(page.url(), /\/login\.html\?next=/);
    await page.fill('#passwordInput', 'falsch');
    await page.click('#loginBtn');
    await page.waitForFunction(() => document.querySelector('#loginError').textContent.includes('Falsches Passwort'));
    await page.fill('#passwordInput', PASSWORD);
    await page.click('#loginBtn');
    await page.waitForURL(/moderator\.html$/);
    await page.waitForSelector('#connStatus[data-state="online"]');
    assert.equal(await page.isVisible('#noPlayers'), true);
    await shot(page, 'desktop-mod-office');
    assert.deepEqual(errors.filter((e) => !e.includes('401')), []);
    await context.close();
  });

  await t.test('Mod Office: Antworten leeren mit Bestätigung, Spieler sieht leeres Feld', async () => {
    const playerCtx = await browser.newContext();
    const { page: player } = await joinAsPlayer(playerCtx, 'Tipper');
    await player.fill('#answerInput', 'Paris');
    const modCtx = await modContext({ viewport: { width: 1280, height: 900 } });
    const mod = await modCtx.newPage();
    await mod.goto(`${env.url}/moderator.html`);
    await mod.waitForFunction(() => [...document.querySelectorAll('#playersContainer article')].some((card) => card.textContent.includes('Paris')));
    await mod.click('#clearAnswersBtn');
    await mod.waitForSelector('[role="alertdialog"]');
    await mod.keyboard.press('Escape'); // Abbrechen: nichts passiert
    assert.equal(await player.inputValue('#answerInput'), 'Paris');
    await mod.click('#clearAnswersBtn');
    await mod.click('[role="alertdialog"] .btn-primary');
    await player.waitForFunction(() => document.querySelector('#answerInput').value === '');

    // Fragebild über die Oberfläche hochladen – Spieler sieht es im Fragefenster
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
    await mod.setInputFiles('#imageUpload', { name: 'frage.png', mimeType: 'image/png', buffer: png });
    await mod.waitForSelector('#previewContainer:not([hidden])');
    await player.waitForFunction(() => document.body.classList.contains('has-image') && document.querySelector('#questionImage').getAttribute('src').includes('/question-image/'));
    const late = await (await browser.newContext()).newPage();
    await late.goto(env.url);
    await late.fill('#playerNameInput', 'Spät');
    await late.click('#joinBtn');
    await late.waitForFunction(() => document.body.classList.contains('has-image') && document.querySelector('#questionImage').getAttribute('src').includes('/question-image/'));
    await mod.setInputFiles('#imageUpload', { name: 'boese.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
    await mod.waitForSelector('.toast[data-type="error"]');
    await mod.click('#deleteImageBtn');
    await player.waitForFunction(() => !document.body.classList.contains('has-image') && !document.querySelector('#questionImage').hasAttribute('src'));

    // Drag & Drop: Markierung flackert nicht, und daneben losgelassene Dateien landen trotzdem in BZZR
    const drop = await mod.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], 'frage.png', { type: 'image/png' }));
      const fire = (target, type) => {
        const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer });
        target.dispatchEvent(event);
        return event.defaultPrevented;
      };
      const zone = document.querySelector('#dropZone');
      let changes = 0;
      const observer = new MutationObserver((list) => { changes += list.length; });
      observer.observe(zone, { attributes: true, attributeFilter: ['class'] });
      const stops = [zone, zone.children[0], zone.children[1], zone];
      for (let i = 0; i < 12; i += 1) {
        fire(stops[i % 4], 'dragenter');
        fire(stops[(i + 3) % 4], 'dragleave');
        await new Promise((resolve) => setTimeout(resolve, 30));
        fire(stops[i % 4], 'dragover');
      }
      const marked = zone.classList.contains('is-over');
      const prevented = fire(document.querySelector('#questionInput'), 'drop');
      return { changes, marked, prevented, after: zone.classList.contains('is-over') };
    }, png.toString('base64'));
    assert.deepEqual(drop, { changes: 1, marked: true, prevented: true, after: false });
    await player.waitForFunction(() => document.body.classList.contains('has-image'));
    await mod.click('#deleteImageBtn');
    await player.waitForFunction(() => !document.body.classList.contains('has-image'));
    await late.context().close();
    await playerCtx.close();
    await modCtx.close();
  });

  await t.test('TipIt: Antwortfeld behält Fokus und Eingabe trotz paralleler Updates', async () => {
    const mod = await env.moderator();
    const context = await browser.newContext();
    const { page, errors } = await joinAsPlayer(context, 'Fokus', '/tipit.html');
    const input = page.locator('#gameView input[aria-label="Deine Antwort"]');
    await input.click();
    await page.keyboard.type('Hal');
    const fokus = [...env.bzzr.game.players.values()].find((player) => player.name === 'Fokus');
    await ack(mod, 'player:adjust', { playerId: fokus.id, field: 'coins', delta: 1 });
    const other = await env.player('Parallel');
    await ack(mod, 'tipit:answers', true);
    await ack(other, 'answer:set', 'Andere Antwort');
    await page.waitForFunction(() => document.body.textContent.includes('Andere Antwort'));
    await page.keyboard.type('lo');
    assert.equal(await input.inputValue(), 'Hallo');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Deine Antwort');
    await ack(mod, 'tipit:answers', false);
    assert.deepEqual(errors, []);
    other.disconnect();
    mod.disconnect();
    await context.close();
  });

  await t.test('TipIt-Moderator: Zuweisung per Klick, Rückmeldungen und Set-Editor', async () => {
    const playerCtx = await browser.newContext(MOBILE);
    const { page: player } = await joinAsPlayer(playerCtx, 'Käufer', '/tipit.html');
    const modCtx = await modContext({ viewport: { width: 1440, height: 1000 } });
    const mod = await modCtx.newPage();
    const errors = watchErrors(mod);
    await mod.goto(`${env.url}/tipit.html?mod=true`);
    await mod.waitForSelector('#modToolbar:not([hidden])');

    // Zuweisung ohne Drag & Drop
    await mod.click('#hintsList .card:nth-child(1) .card-select');
    const assignBtn = mod.locator('#playersList article button', { hasText: 'Hinweis geben' });
    await assignBtn.click();
    await mod.waitForSelector('.toast[data-type="success"]');
    await player.waitForSelector('#hintsList .card.mine');
    assert.match(await player.textContent('#hintsList .card.mine'), /Tipp 1/);
    assert.match(await player.textContent('#playersList'), /1\s*Hinweis 1/);
    await shot(player, 'mobile-tipit-spieler');
    assert.equal(await noHorizontalScroll(player), true, 'TipIt scrollt auf dem Handy horizontal');

    // Ablehnung mit Begründung direkt am Button
    const tenth = '#hintsList .card:nth-child(10) .card-select';
    await mod.click(tenth);
    await mod.click(tenth); // abwählen
    const kaeufer = [...env.bzzr.game.players.values()].find((p) => p.name === 'Käufer');
    kaeufer.coins = 2;
    env.bzzr.game.changed();
    await mod.click(tenth);
    await mod.waitForSelector('#playersList article .pl-reason:has-text("zu wenig Münzen")');
    assert.equal(await mod.locator('#playersList article button', { hasText: 'Hinweis geben' }).count(), 0);

    // Richtig: übrige Münzen werden zu Punkten
    await mod.keyboard.press('Escape');
    await mod.click('#playersList article button:has-text("Richtig")');
    await player.waitForFunction(() => document.querySelector('#answerNote').textContent.includes('gelöst'));
    assert.equal(await player.textContent('#myPoints'), '2');
    await mod.keyboard.press('Escape');
    await shot(mod, 'desktop-tipit-moderator');

    // Set-Editor: Abbrechen verwirft wirklich
    await mod.click('#openConfigBtn');
    await mod.waitForSelector('#configModal:not([hidden])');
    await mod.fill('#cfgName', 'Ungespeichert');
    await mod.keyboard.press('Escape');
    await mod.waitForSelector('[role="alertdialog"]');
    await mod.click('[role="alertdialog"] .btn-danger'); // Verwerfen
    await mod.waitForSelector('#configModal', { state: 'hidden' });
    await mod.click('#openConfigBtn');
    assert.equal(await mod.inputValue('#cfgName'), '');
    assert.equal(env.bzzr.game.activeRound().name, '');

    // Speichern des aktiven Sets: Kauf bleibt erhalten
    await mod.fill('#cfgName', 'Tiere');
    await mod.click('#saveConfigBtn');
    await mod.waitForFunction(() => document.querySelector('#setSelect').textContent.includes('Tiere'));
    assert.equal(env.bzzr.game.activeRound().name, 'Tiere');
    assert.equal(env.bzzr.game.tipit.purchases.length, 1);

    // Neues Set anlegen und wieder löschen
    await mod.click('#newSetBtn');
    await mod.waitForFunction(() => document.querySelectorAll('#setSelect option').length === 2);
    await mod.waitForFunction(() => !document.querySelector('#deleteSetBtn').disabled);
    await shot(mod, 'desktop-tipit-set-editor');
    await mod.click('#deleteSetBtn');
    await mod.click('[role="alertdialog"] .btn-danger');
    await mod.waitForFunction(() => document.querySelectorAll('#setSelect option').length === 1);
    await mod.click('#closeConfigBtn');
    await mod.waitForSelector('#configModal', { state: 'hidden' });
    assert.deepEqual(errors, []);
    await playerCtx.close();
    await modCtx.close();
  });

  await t.test('Live-Audio: Späteinsteiger hören mit, Neustart des Streams funktioniert', async () => {
    const modCtx = await modContext();
    const mod = await modCtx.newPage();
    await mod.goto(`${env.url}/moderator.html`); // nicht login.html: die leitet mit gültigem Cookie sofort weiter
    await mod.addScriptTag({ url: '/socket.io/socket.io.min.js' });

    // Synthetischer Moderator-Stream: Sinuston → MediaRecorder (WebM/Opus) → Socket.io
    await mod.evaluate(() => {
      window.startTone = () => new Promise((resolve) => {
        const socket = window.__sock || (window.__sock = window.io());
        const ctx = new AudioContext();
        const osc = ctx.createOscillator();
        const dest = ctx.createMediaStreamDestination();
        osc.connect(dest);
        osc.start();
        socket.emit('audio:start', (result) => {
          const recorder = new MediaRecorder(dest.stream, { mimeType: 'audio/webm;codecs=opus' });
          let chain = Promise.resolve();
          recorder.ondataavailable = (event) => {
            chain = chain.then(() => event.data.arrayBuffer()).then((data) => socket.emit('audio:chunk', { streamId: result.streamId, data }));
          };
          recorder.start(200);
          window.stopTone = () => { recorder.stop(); osc.stop(); setTimeout(() => socket.emit('audio:stop'), 300); };
          resolve(result.streamId);
        });
      });
    });
    const firstStream = await mod.evaluate(() => window.startTone());
    assert.ok(firstStream);
    await new Promise((resolve) => setTimeout(resolve, 2500));

    // Späteinsteiger
    const playerCtx = await browser.newContext();
    const { page: player } = await joinAsPlayer(playerCtx, 'Hörer');
    await player.click('#buzzerBtn').catch(() => {});
    const playing = () => player.waitForFunction(() => {
      const audio = document.querySelector('#liveAudio');
      return audio.buffered.length > 0 && audio.currentTime > 0.3 && !audio.paused;
    }, null, { timeout: 15000 });
    await playing();
    const latency = await player.evaluate(() => {
      const audio = document.querySelector('#liveAudio');
      return audio.buffered.end(audio.buffered.length - 1) - audio.currentTime;
    });
    assert.ok(latency < 2, `Verzögerung zu groß: ${latency.toFixed(2)} s`);
    assert.match(await player.textContent('#audioNotice'), /Live-Audio läuft/);

    // Neustart: alter Stream stoppt, neuer startet mit frischem Zeitstempel
    await mod.evaluate(() => window.stopTone());
    await player.waitForFunction(() => !document.querySelector('#liveAudio').getAttribute('src'));
    const secondStream = await mod.evaluate(() => window.startTone());
    assert.notEqual(secondStream, firstStream);
    await playing();
    await mod.evaluate(() => window.stopTone());
    await playerCtx.close();
    await modCtx.close();
  });

  await t.test('Desktop-Ansicht der Spielerseite bleibt vollständig', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    for (const name of ['Anna', 'Ben', 'Carla']) await env.player(name).catch(() => {});
    const { page, errors } = await joinAsPlayer(context, 'Desktop');
    assert.equal(await noHorizontalScroll(page), true);
    const width = await page.evaluate(() => getComputedStyle(document.querySelector('#buzzerBtn')).width);
    assert.equal(width, '400px', 'Buzzer auf dem Desktop sollte wie bisher 400 px groß sein');
    await shot(page, 'desktop-buzzer');
    const tipit = await context.newPage();
    await tipit.goto(`${env.url}/tipit.html`);
    await tipit.waitForSelector('#gameView:not([hidden])');
    await shot(tipit, 'desktop-tipit-spieler');
    assert.deepEqual(errors, []);
    await context.close();
  });
});
