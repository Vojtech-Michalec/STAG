// =====================================================================
//  STAG Zápis na termín – content script
//  Panel vpravo nahoře: výběr předmětu a termínu, nastavení, odpočet, log.
//  Logika zápisu je převzatá z kod.js.
// =====================================================================

(() => {
  if (window.__stagZapis) return;
  window.__stagZapis = true;

  // Běží na jakémkoli STAG portálu (ZČU, VFU, UHK, ...): poznáme ho podle tabulky termínů.
  // Tabulka se může načíst až později, proto se na ni chvíli čeká.
  const maTabulku = () => document.querySelector('.terminy-table, .terminy-termin-row');
  if (maTabulku()) return init();
  const obs = new MutationObserver(() => {
    if (maTabulku()) { obs.disconnect(); init(); }
  });
  obs.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => obs.disconnect(), 60_000);

  function init() {

  // Stránka Zápis na termíny i s parametry (?...). Pozor: po kliknutí na Zapsat/Odepsat zůstane
  // v adrese akce (pc_phase=action) a její opakované stahování by akci provedlo znovu -> pak jen cesta.
  const URL_STRANKY = (() => {
    const u = new URL(location.href);
    u.hash = '';
    return u.searchParams.get('pc_phase') === 'action' ? u.pathname : u.href;
  })();
  const KEY_JOB = 'stagJob';
  const KEY_LOG = 'stagLog';
  const KEY_OPEN = 'stagPanelOpen';
  const DEFAULTS = { earlySec: 3, intervalMs: 400, giveUpSec: 180 };

  let offset = 0;
  let runToken = 0;
  let logLines = [];
  let tickTimer = null;

  const now = () => Date.now() + offset;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const store = {
    get: k => chrome.storage.local.get(k).then(o => o[k]),
    set: (k, v) => chrome.storage.local.set({ [k]: v }),
  };
  const clean = s => (s || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  const pad = n => String(n).padStart(2, '0');
  const fmt = ms => {
    const d = new Date(ms);
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };
  const toLocalInput = ms => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  };

  // ------------------------------------------------------------------
  //  Čtení stránky
  // ------------------------------------------------------------------
  const radek = (doc, id) => {
    const el = doc.querySelector(`[href^="#termin_detail_"][href$="_${id}"]`);
    return el && el.closest('tr');
  };
  // Texty tlačítek ve všech jazycích portálu (cs / en)
  const TXT_ZAPSAT = ['zapsat', 'register'];
  const TXT_ODEPSAT = ['odepsat', 'withdraw'];
  const RE_JINY = /Zapsán\(a\) na\s*jiném|Registered for\s*other/i;
  const tlacitko = (tr, texty) =>
    tr && [...tr.querySelectorAll('a')].find(a => texty.includes(a.textContent.trim().toLowerCase()));
  // Odepsat poznáme i podle potvrzovacího dialogu, nezávisle na jazyce
  const maOdepsat = tr =>
    tr && (!!tlacitko(tr, TXT_ODEPSAT) || !!tr.querySelector('a[onclick*="potvrzeniOdzapisu"]'));

  // "01.12.26 00:00" -> timestamp (místní čas)
  // "01.12.26 00:00", "1. 12. 2026 v 0:00" ... -> timestamp (místní čas)
  const RE_DATUM = /(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{2,4})\D{0,12}?(\d{1,2}):(\d{2})/;
  function parseStag(s) {
    const m = RE_DATUM.exec(s);
    if (!m) return null;
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return new Date(y, m[2] - 1, +m[1], +m[4], +m[5]).getTime();
  }
  const textBr = el => {
    const c = el.cloneNode(true);
    c.querySelectorAll('br').forEach(b => b.replaceWith(' '));
    return clean(c.textContent);
  };
  // Začátek zápisu kdekoli v termínu (oba řádky, desktop i mobilní varianta)
  function najdiStart(tr) {
    let text = textBr(tr);
    const dalsi = tr.nextElementSibling;
    if (dalsi && !dalsi.querySelector('[href^="#termin_detail_"]') && !dalsi.classList.contains('terminy-termin-row-predmet'))
      text += ' ' + textBr(dalsi);
    const i = text.search(/(start|začátek|zahájení)\s+(of\s+)?(zápisu|přihlašování|registrace|registration)/i);
    if (i < 0) return null;
    const usek = text.slice(i, i + 80);
    const ts = parseStag(usek);
    return ts ? { ts, text: clean(usek.match(/^.*?\d{1,2}:\d{2}/)?.[0] || usek) } : null;
  }

  // Obsazenost má tři čísla (obsazeno/kapacita, "-" = bez limitu):
  //   terminu = jen studenti tohoto předmětu, grupy = celá skupina předmětů, celkove = celý termín.
  // Limit může být na kterékoli úrovni (např. "1/2" u předmětu), termín je plný, když je plná kterákoli.
  function obsazenost(tr) {
    const cislo = druh => clean(tr.querySelector(`[class*="terminy-volnych-${druh}-"]`)?.textContent);
    const casti = [['předmět', cislo('terminu')], ['skupina', cislo('grupy')], ['termín', cislo('celkove')]]
      .filter(([, v]) => v);
    return casti.map(([k, v]) => `${k} ${v}`).join(', ');
  }

  // Seznam předmětů a jejich termínů z aktuální stránky
  function nactiPredmety(doc) {
    const predmety = [];
    let akt = null;
    for (const tr of doc.querySelectorAll('tr')) {
      if (tr.classList.contains('terminy-termin-row-predmet')) {
        const kod = clean(tr.querySelector('a.xg_stag_a_det')?.textContent);
        const nazev = clean(tr.querySelector('td.text-semibold .text-larger')?.textContent);
        akt = { kod, nazev, terminy: [] };
        predmety.push(akt);
        continue;
      }
      if (!akt || !tr.classList.contains('terminy-termin-row')) continue;
      const odkaz = tr.querySelector('[href^="#termin_detail_"]');
      if (!odkaz) continue;
      const id = odkaz.getAttribute('href').split('_').pop();
      const tds = [...tr.children];
      const iDatum = tds.findIndex(td => td.classList.contains('nowrap'));
      const stavTd = tr.querySelector('td[rowspan="2"]');
      const stav = stavTd ? textBr(stavTd) : '';
      const startM = najdiStart(tr);
      akt.terminy.push({
        id,
        datum: iDatum >= 0 ? clean(tds[iDatum].textContent) : '',
        typ: iDatum >= 0 ? clean(tds[iDatum + 1]?.textContent) : '',
        mistnost: clean(tr.querySelector('td a[href*="mistnost"]')?.textContent),
        obsazeni: obsazenost(tr),
        stav: startM ? startM.text : stav,
        start: startM ? startM.ts : null,
      });
    }
    const vysledek = predmety.filter(p => p.terminy.length);
    console.log('[STAG] načtené předměty:', vysledek);
    return vysledek;
  }

  // Při náporu STAG odpovídá i 10+ s, proto má každý požadavek časový limit.
  async function nacti(timeoutMs = 20_000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(URL_STRANKY, { cache: 'no-store', credentials: 'include', signal: ctrl.signal });
      if (!r.ok) throw new Error(`server vrátil chybu ${r.status}`);
      return new DOMParser().parseFromString(await r.text(), 'text/html');
    } catch (e) {
      if (e.name === 'AbortError') throw new Error(`nepřišla odpověď do ${timeoutMs / 1000} s`);
      throw e;
    } finally {
      clearTimeout(t);
    }
  }

  function stavZapsani(doc, terminy) {
    for (const id of terminy) {
      const tr = radek(doc, id);
      if (!tr) continue;
      if (tr.classList.contains('terminy-zapsan_true') || maOdepsat(tr))
        return `jsi zapsaný na termín ${id}`;
      if (RE_JINY.test(clean(tr.textContent)))
        return `jsi zapsaný na jiném termínu stejného typu (vidím u ${id})`;
    }
    return null;
  }

  async function syncCasu(job) {
    try {
      const t0 = Date.now();
      const r = await fetch(URL_STRANKY, { method: 'HEAD', cache: 'no-store', credentials: 'include' });
      const t1 = Date.now();
      const d = r.headers.get('Date');
      if (!d) throw new Error('bez hlavičky Date');
      // Při pomalé odpovědi je výpočet nepřesný (viděno: 16 s odezva -> "rozdíl" 4,5 s)
      if (t1 - t0 > 1500) {
        log(`Server odpovídá pomalu (${t1 - t0} ms), rozdíl hodin neměním (${Math.round(offset)} ms).`, 'warn');
        return;
      }
      offset = new Date(d).getTime() + 500 - (t0 + t1) / 2;
      job.offset = offset; // po obnovení stránky se použije uložený
      await store.set(KEY_JOB, job);
      log(`Rozdíl hodin vůči serveru: ${Math.round(offset)} ms`);
    } catch {
      log('Synchronizace času se nepovedla, jedu podle svých hodin.');
    }
  }

  // ------------------------------------------------------------------
  //  Log
  // ------------------------------------------------------------------
  function log(msg, kind = '') {
    const line = { t: now(), msg, kind };
    logLines.push(line);
    if (logLines.length > 80) logLines = logLines.slice(-80);
    store.set(KEY_LOG, logLines);
    console.log('%c[STAG]', 'color:#06c;font-weight:bold', new Date(line.t).toLocaleTimeString(), msg);
    renderLog();
  }

  // ------------------------------------------------------------------
  //  Hlavní běh
  // ------------------------------------------------------------------
  async function konec(job, vysledek, kind) {
    job.active = false;
    job.result = { text: vysledek, kind };
    await store.set(KEY_JOB, job);
    log(vysledek, kind);
    render();
  }

  // Kolik požadavků smí zároveň čekat na odpověď. Víc ne: prohlížeč má na server ~6 spojení
  // a zbytek musí zůstat volný pro kliknutí na Zapsat (i ruční).
  const MAX_SOUBEZNE = 4;

  async function spust(job) {
    const token = ++runToken;
    const alive = () => token === runToken;
    const START = job.start;
    const KONEC = START + job.giveUpSec * 1000;
    if (job.offset != null) offset = job.offset;

    const doc0 = document; // aktuální stránka
    const nalezene = job.terminy.filter(id => radek(doc0, id));
    if (!nalezene.length) return konec(job, 'Na stránce nevidím žádný z vybraných termínů. Zkontroluj přihlášení.', 'err');
    const s0 = stavZapsani(doc0, job.terminy);
    if (s0) return konec(job, `Hotovo, ${s0}.`, 'ok');

    // Hodiny jen při čekání; během pokusů (např. po obnovení stránky) by to jen zdržovalo.
    if (now() < START - job.earlySec * 1000 - 5000) {
      await syncCasu(job);
      if (!alive()) return;
    }

    if (now() > KONEC)
      return konec(job, 'Čas zápisu už minul (po limitu). Úloha ukončena.', 'err');

    log(`Čekám na ${fmt(START)}`);
    let ping = Date.now();
    while (alive() && now() < START - job.earlySec * 1000) {
      if (Date.now() - ping > 4 * 60_000) {
        await nacti().catch(() => {});
        ping = Date.now();
        log('Udržuji přihlášení.');
      }
      await sleep(Math.max(0, Math.min(START - job.earlySec * 1000 - now(), 1000)));
    }
    if (!alive()) return;

    // Pokusy: každý interval nový požadavek, i když předchozí ještě visí (max MAX_SOUBEZNE naráz).
    // Vyhrává první odpověď, která ukáže Zapsat nebo zápis. Zaseknutý požadavek tak nic neblokuje.
    let pokusy = 0, bezi = 0, bezTabulky = 0, hotovo = false;
    const zpracuj = async (doc, pokus) => {
      if (hotovo || !alive()) return;
      if (!doc.querySelector('.terminy-termin-row')) {
        if (++bezTabulky >= 5) {
          hotovo = true;
          return konec(job, 'Stránka opakovaně bez tabulky termínů, asi vypršelo přihlášení. Přihlas se a spusť znovu.', 'err');
        }
        return log(`Pokus ${pokus}: stránka bez tabulky termínů, zkouším dál.`, 'warn');
      }
      bezTabulky = 0;
      const s = stavZapsani(doc, job.terminy);
      if (s) { hotovo = true; return konec(job, `Hotovo, ${s}.`, 'ok'); }
      for (const id of job.terminy) {
        const a = tlacitko(radek(doc, id), TXT_ZAPSAT);
        if (!a) continue;
        hotovo = true;
        log(`Termín ${id} má tlačítko Zapsat, klikám (pokus ${pokus}).`, 'ok');
        await store.set(KEY_JOB, job); // po načtení stránky se ověří výsledek
        location.href = new URL(a.getAttribute('href'), URL_STRANKY).href;
        return;
      }
      if (pokus && pokus % 10 === 0) log(`Pokus ${pokus}, tlačítko Zapsat zatím není.`);
    };

    log('Startuji pokusy.');
    await zpracuj(document, 0); // právě obnovená stránka už může mít Zapsat
    while (!hotovo && alive() && now() < KONEC) {
      if (bezi < MAX_SOUBEZNE) {
        const pokus = ++pokusy;
        bezi++;
        nacti()
          .then(doc => zpracuj(doc, pokus))
          .catch(e => { if (!hotovo && alive()) log(`Pokus ${pokus}: STAG neodpověděl (${e.message}), zkouším dál.`, 'warn'); })
          .finally(() => { bezi--; });
      }
      await sleep(job.intervalMs);
    }
    if (!hotovo && alive()) {
      hotovo = true;
      konec(job, 'Časový limit vypršel, tlačítko Zapsat se neobjevilo.', 'err');
    }
  }

  // ------------------------------------------------------------------
  //  UI
  // ------------------------------------------------------------------
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;display:none;';
  const root = host.attachShadow({ mode: 'open' });
  document.documentElement.appendChild(host);

  root.innerHTML = `
  <style>
    :host { all: initial; }
    * { box-sizing: border-box; }
    .panel {
      width: 360px; max-height: calc(100vh - 24px); overflow: auto;
      background: #fff; color: #1f2328; border: 1px solid #d0d7de; border-radius: 8px;
      box-shadow: 0 8px 24px rgba(0,0,0,.12);
      font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    }
    header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 14px; border-bottom: 1px solid #eaeef2;
    }
    header b { font-size: 14px; font-weight: 600; }
    .x { border: 0; background: none; font-size: 18px; line-height: 1; color: #656d76; cursor: pointer; padding: 0 2px; }
    .x:hover { color: #1f2328; }
    section { padding: 12px 14px; }
    section + section { border-top: 1px solid #eaeef2; }
    label { display: block; font-size: 12px; color: #656d76; margin-bottom: 4px; }
    select, input[type=number], input[type=datetime-local] {
      width: 100%; padding: 6px 8px; font: inherit; color: inherit;
      border: 1px solid #d0d7de; border-radius: 6px; background: #fff;
    }
    select:focus, input:focus { outline: 2px solid #0969da33; border-color: #0969da; }
    .grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; margin-top: 10px; }
    .field { margin-top: 10px; }
    .terms { margin-top: 10px; display: flex; flex-direction: column; gap: 4px; }
    .term {
      display: flex; gap: 8px; align-items: flex-start; padding: 6px 8px;
      border: 1px solid #eaeef2; border-radius: 6px; cursor: pointer;
    }
    .term:hover { background: #f6f8fa; }
    .term input { margin-top: 3px; }
    .term .poradi {
      flex: none; min-width: 18px; height: 18px; margin-top: 1px; border-radius: 9px;
      background: #0969da; color: #fff; font-size: 11px; font-weight: 600; text-align: center; line-height: 18px;
    }
    .term .poradi:empty { visibility: hidden; }
    .term .main { font-weight: 500; }
    .term .sub { font-size: 12px; color: #656d76; }
    .term .start { color: #0969da; }
    .check { display: flex; align-items: center; gap: 6px; margin-top: 10px; font-size: 12px; color: #1f2328; }
    .hint { font-size: 12px; color: #656d76; margin-top: 6px; }
    button.primary, button.secondary {
      width: 100%; margin-top: 12px; padding: 8px; font: inherit; font-weight: 600;
      border-radius: 6px; cursor: pointer;
    }
    button.primary { background: #1f883d; color: #fff; border: 1px solid #1a7f37; }
    button.primary:hover { background: #1a7f37; }
    button.primary:disabled { background: #94d3a2; border-color: #94d3a2; cursor: default; }
    button.secondary { background: #f6f8fa; color: #cf222e; border: 1px solid #d0d7de; }
    button.secondary:hover { background: #ffebe9; }
    .summary div { margin-bottom: 4px; }
    .summary span { color: #656d76; display: inline-block; width: 78px; }
    .countdown { font-size: 26px; font-weight: 600; font-variant-numeric: tabular-nums; margin: 6px 0 2px; }
    .result { padding: 8px 10px; border-radius: 6px; margin-bottom: 8px; }
    .result.ok { background: #dafbe1; color: #116329; }
    .result.err { background: #ffebe9; color: #a40e26; }
    .log {
      font: 11.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
      max-height: 160px; overflow: auto; background: #f6f8fa; border-radius: 6px; padding: 6px 8px;
    }
    .log .ok { color: #116329; } .log .err { color: #a40e26; } .log .warn { color: #9a6700; }
    .log .t { color: #8c959f; }
    .empty { color: #656d76; }
  </style>
  <div class="panel">
    <header><b>STAG zápis na termín</b><button class="x" title="Zavřít">&times;</button></header>
    <div id="body"></div>
    <section id="logSec"><label>Log</label><div class="log" id="log"></div></section>
  </div>`;

  const $ = s => root.querySelector(s);
  $('.x').onclick = () => setOpen(false);

  const predmety = nactiPredmety(document);
  let job = null;
  let form = { predmet: 0, terminy: [], start: null, ...DEFAULTS };

  function setOpen(open) {
    host.style.display = open ? 'block' : 'none';
    store.set(KEY_OPEN, open);
  }

  function esc(s) {
    return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function renderLog() {
    const el = $('#log');
    if (!el) return;
    el.innerHTML = logLines.length
      ? logLines.map(l => `<div class="${l.kind}"><span class="t">${new Date(l.t).toLocaleTimeString()}</span> ${esc(l.msg)}</div>`).join('')
      : '<div class="empty">Zatím nic.</div>';
    el.scrollTop = el.scrollHeight;
  }

  function render() {
    clearInterval(tickTimer);
    if (job && job.active) renderRunning();
    else renderForm();
    renderLog();
  }

  function renderRunning() {
    $('#body').innerHTML = `
      <section class="summary">
        <div><span>Předmět</span>${esc(job.predmetLabel)}</div>
        <div><span>Termíny</span>${esc(job.terminyLabel.join(', '))}</div>
        <div><span>Start</span>${fmt(job.start)}</div>
        <div><span>Nastavení</span>${job.earlySec} s předem, ${job.intervalMs} ms, limit ${job.giveUpSec} s</div>
        <div class="countdown" id="cd"></div>
        <div class="hint">Nech tuto záložku otevřenou a v popředí, počítač nesmí usnout.</div>
        <button class="secondary" id="stop">Zastavit</button>
      </section>`;
    $('#stop').onclick = async () => {
      runToken++;
      job.active = false;
      job.result = { text: 'Zastaveno uživatelem.', kind: 'err' };
      await store.set(KEY_JOB, job);
      log('Zastaveno uživatelem.', 'err');
      render();
    };
    const tick = () => {
      const el = $('#cd');
      if (!el) return;
      const ms = job.start - job.earlySec * 1000 - now();
      if (ms <= 0) { el.textContent = 'Probíhají pokusy'; return; }
      const s = Math.floor(ms / 1000);
      const d = Math.floor(s / 86400);
      el.textContent = (d ? d + ' d ' : '') + `${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
    };
    tick();
    tickTimer = setInterval(tick, 250);
  }

  function renderForm() {
    if (!predmety.length) {
      $('#body').innerHTML = `<section class="empty">Na stránce nevidím žádné termíny. Jsi přihlášený na stránce Zápis na termíny?</section>`;
      return;
    }
    const p = predmety[form.predmet] || predmety[0];
    // Začátek zápisu doplnit automaticky z "Start zápisu" (nejbližší budoucí, jinak první)
    if (!form.start) {
      const starty = p.terminy.map(t => t.start).filter(Boolean).sort((a, b) => a - b);
      form.start = starty.find(s => s > Date.now()) || starty[0] || null;
    }
    const result = job && job.result
      ? `<div class="result ${job.result.kind}">${esc(job.result.text)}</div>` : '';
    $('#body').innerHTML = `
      <section>
        ${result}
        <label>Předmět</label>
        <select id="predmet">
          ${predmety.map((x, i) => `<option value="${i}" ${i === form.predmet ? 'selected' : ''}>${esc(x.kod)} – ${esc(x.nazev)}</option>`).join('')}
        </select>
        <div class="terms">
          ${p.terminy.map(t => `
            <label class="term">
              <input type="checkbox" value="${t.id}" ${form.terminy.includes(t.id) ? 'checked' : ''}>
              <span class="poradi"></span>
              <div style="flex:1">
                <div class="main">${esc(t.datum)} · ${esc(t.typ)}${t.mistnost ? ' · ' + esc(t.mistnost) : ''}</div>
                <div class="sub ${t.start ? 'start' : ''}">${esc(t.stav || '–')}${t.obsazeni ? ' · obsazeno ' + esc(t.obsazeni) : ''}</div>
              </div>
            </label>`).join('')}
        </div>
        <div class="hint">Lze vybrat více termínů. Zkouší se v pořadí, v jakém je zaškrtneš (číslo vlevo). Pro změnu pořadí termín odškrtni a zaškrtni znovu.</div>
      </section>
      <section>
        <div class="field" style="margin-top:0">
          <label>Začátek zápisu</label>
          <input type="datetime-local" step="1" id="start" value="${form.start ? toLocalInput(form.start) : ''}">
        </div>
        <div class="grid">
          <div><label>Začít dřív (s)</label><input type="number" id="early" min="0" step="0.5" value="${form.earlySec}"></div>
          <div><label>Interval (ms)</label><input type="number" id="interval" min="100" step="50" value="${form.intervalMs}"></div>
          <div><label>Limit (s)</label><input type="number" id="giveup" min="10" step="10" value="${form.giveUpSec}"></div>
        </div>
        <div class="hint" id="rate"></div>
        <button class="primary" id="go">Spustit</button>
      </section>`;

    const updRate = () => {
      const rps = 1000 / Math.max(form.intervalMs, 1);
      $('#rate').textContent = `Přibližně ${rps.toFixed(1)} požadavků za sekundu, celkem max. ${Math.ceil((form.giveUpSec + form.earlySec) * rps)}.`;
      $('#go').disabled = !(form.terminy.length && form.start);
    };

    $('#predmet').onchange = e => {
      form.predmet = +e.target.value;
      form.terminy = [];
      form.start = null;
      renderForm();
    };
    const updPoradi = () => root.querySelectorAll('.term').forEach(el => {
      const i = form.terminy.indexOf(el.querySelector('input').value);
      el.querySelector('.poradi').textContent = i >= 0 ? i + 1 : '';
    });
    root.querySelectorAll('.term input').forEach(cb => {
      cb.onchange = () => {
        // pořadí = pořadí zaškrtnutí
        form.terminy = cb.checked
          ? [...form.terminy.filter(id => id !== cb.value), cb.value]
          : form.terminy.filter(id => id !== cb.value);
        updPoradi();
        const starty = p.terminy.filter(t => form.terminy.includes(t.id) && t.start).map(t => t.start);
        if (starty.length) {
          form.start = Math.min(...starty);
          $('#start').value = toLocalInput(form.start);
        }
        updRate();
      };
    });
    $('#start').onchange = e => { form.start = e.target.value ? new Date(e.target.value).getTime() : null; updRate(); };
    $('#early').oninput = e => { form.earlySec = Math.max(0, +e.target.value || 0); updRate(); };
    $('#interval').oninput = e => { form.intervalMs = Math.max(100, +e.target.value || 400); updRate(); };
    $('#giveup').oninput = e => { form.giveUpSec = Math.max(10, +e.target.value || 180); updRate(); };
    $('#go').onclick = async () => {
      const zvolene = form.terminy.map(id => p.terminy.find(t => t.id === id)).filter(Boolean);
      job = {
        active: true,
        origin: location.origin,
        predmetLabel: `${p.kod} – ${p.nazev}`,
        predmetKod: p.kod,
        terminy: zvolene.map(t => t.id),
        terminyLabel: zvolene.map(t => `${t.datum} (${t.id})`),
        start: form.start,
        earlySec: form.earlySec,
        intervalMs: form.intervalMs,
        giveUpSec: form.giveUpSec,
      };
      logLines = [];
      await store.set(KEY_JOB, job);
      log(`Úloha uložena: ${job.predmetLabel}.`);
      render();
      spust(job);
    };
    updPoradi();
    updRate();
  }

  // ------------------------------------------------------------------
  //  Start
  // ------------------------------------------------------------------
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === 'toggle') {
      setOpen(host.style.display === 'none');
      reply({ ok: true });
    }
  });

  (async () => {
    job = (await store.get(KEY_JOB)) || null;
    if (job && job.origin !== location.origin) job = null; // úloha patří jinému portálu
    logLines = (await store.get(KEY_LOG)) || [];
    const open = await store.get(KEY_OPEN);

    // předvyplnit formulář posledním nastavením
    if (job) {
      const i = predmety.findIndex(p => p.kod === job.predmetKod);
      form = {
        predmet: i >= 0 ? i : 0,
        terminy: i >= 0 ? job.terminy : [],
        start: i >= 0 ? job.start : null,
        earlySec: job.earlySec ?? DEFAULTS.earlySec,
        intervalMs: job.intervalMs ?? DEFAULTS.intervalMs,
        giveUpSec: job.giveUpSec ?? DEFAULTS.giveUpSec,
      };
    }

    render();
    if (job && job.active) {
      setOpen(true);
      log('Stránka načtena, pokračuji v úloze.');
      spust(job);
    } else if (open) {
      setOpen(true);
    }
  })();
  }
})();
