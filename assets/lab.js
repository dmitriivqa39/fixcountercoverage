/*
 * CssHitsCounter multi-page lab — shared harness (v2).
 *
 * Single IIFE, no dependencies, no console output. The only global is
 * window.__csshc. Every page loads this file, then one inline registration
 * script, and the harness boots on DOMContentLoaded so registrations are in
 * place before the passive run starts.
 *
 * Mechanism model (authority: csshits-gaps.md):
 *  - the counter's probe is synchronous: insert, read computed style, remove
 *    in one task, so page observers only ever see the post-removal state;
 *  - a native-filtered bait is display:none while probed;
 *  - retries stop globally on the first marker hit (markerStylesApplied);
 *  - attached-element hits are verified from the decoded --adguard-hit marker,
 *    the element's open tag, the probe count, and per-element/per-rule dedupe;
 *  - detached probes are verified from this page's ledger;
 *  - one passive run per page load.
 */
(function () {
  'use strict';

  var VERSION = '2.0.0';

  /* ---------------------------------------------------------------- *
   * Constants (spec §4.5)
   * ---------------------------------------------------------------- */

  var DETECT_WINDOW_MS = 3000;
  var PHASE_A_PARK_MS = 120;
  var ECHO_SETTLE_MS = 700;
  var WINDOW_MS = 1200;
  var WINDOW_SCALE_MS = 2000;
  var WINDOW_CAP_MS = 4000;
  var WINDOW_BATCH_MS = 2000;
  var WINDOW_TIMEOUT_MS = 1200;
  var WINDOW_FRAME_MS = 3000;
  var SAMPLE_MS = 50;
  var POST_WINDOW_SETTLE_MS = 120;
  var LOG_MAX = 500;
  var LOG_DOM_MAX = 200;
  var BATCH_SIZE = 3;
  var LEDGER_MAX = 2000;

  var STORAGE_PREFIX = 'csshits:v1:page:';
  var SCHEMA_PAGE = 'csshits-page/1';
  var SCHEMA_HUB = 'csshits-hub/1';

  var MARKER_FORMAT = /^["']?adguard\d+%3B\d+["']?$/;
  var MARKER_PROP = '--adguard-hit';

  /* ---------------------------------------------------------------- *
   * Page catalogue (hub aggregation + rule reference)
   * ---------------------------------------------------------------- */

  var PAGES = [
    {
      id: 'index', file: 'index.html', title: 'Hub + detection suite',
      area: 'Enablement', ids: 'E01–E13', runtime: '~8 s',
      rules: [
        '##.csshc-canary', '##.csshc-attached', '##.csshc-format', '##span.csshc-multi',
        '##div.csshc-multi', '##.csshc-str', '##.csshc-pseudo::before',
        '##.csshc-parent', '##.csshc-has:has(> .csshc-kid)',
        '#$#.csshc-ext { background: rgb(1, 2, 3) !important }',
        "#$#.csshc-content { content: 'keep' !important }",
        '#?#.csshc-exthas:has(> .csshc-kid)'
      ]
    },
    {
      id: 'forms', file: 'csshits-forms.html', title: 'Forms, selection, focus',
      area: 'Forms', ids: 'S01–S08, S27, S28, S31', runtime: '~16 s',
      rules: [
        '##.csshc-opt', '##.csshc-multi-opt', '##.csshc-optgroup',
        '##.csshc-radio', '##.csshc-check', '##.csshc-autofocus',
        '##.csshc-input', '##.csshc-textarea', '##.csshc-opt-attr',
        '##.csshc-opt-idl', '##.csshc-opt-plain'
      ]
    },
    {
      id: 'css', file: 'csshits-css.html', title: 'CSS side effects and top layer',
      area: 'CSS', ids: 'S10–S15, S22, S30', runtime: '~11 s',
      rules: [
        '##.csshc-start', '##.csshc-hasbait', '##.csshc-counter',
        '##.csshc-anim', '##.csshc-dialog', '##.csshc-pop',
        '##.csshc-canvas'
      ]
    },
    {
      id: 'dom', file: 'csshits-dom.html', title: 'DOM structure, guards, ordering',
      area: 'DOM', ids: 'S16, S16b, S17–S24, S29, N01–N05', runtime: '~16 s',
      rules: [
        '##.csshc-ce', '##.csshc-cediv', '##.csshc-host', '##.csshc-img',
        '##.csshc-video', '##.csshc-iframe', '##.csshc-svg',
        '##.csshc-svgdiv', '##.csshc-row', '##.csshc-bait',
        '##.csshc-slotted', '##.csshc-container', '##.csshc-nested',
        '##.csshc-incontainer', '##.csshc-reattach', '##.csshc-deep',
        '##.csshc-scriptdiv'
      ]
    },
    {
      id: 'mechanics', file: 'csshits-mechanics.html', title: 'Limits, queue, retries',
      area: 'Mechanics', ids: 'M01–M06', runtime: '~40 s',
      rules: [
        '##.csshc-hit', '##.csshc-cap', '##.csshc-batch',
        '##.csshc-late', '##.csshc-restricted'
      ]
    },
    {
      id: 'frames', file: 'csshits-frames.html', title: 'Frames and per-frame counting',
      area: 'Frames', ids: 'F01–F05', runtime: '~9 s',
      rules: ['##.csshc-opt', '##.csshc-srcdoc', '##.csshc-framehit']
    },
    {
      id: 'modern', file: 'csshits-modern.html', title: 'P7 hypotheses',
      area: 'Modern', ids: 'H-SPA1, H-SPA2, H30, H9, H10, H26, H33, H32b, H34, H-IME', runtime: '~13 s',
      rules: [
        '##.csshc-route-opt', '##.csshc-ce-edit', '##.csshc-sel',
        '##.csshc-slide', '##.csshc-fs', '##.csshc-sentinel', '##.csshc-ro'
      ]
    },
    {
      id: 'allowlist', file: 'csshits-allowlist.html', title: 'Allowlist / pause protection',
      area: 'Guard', ids: 'A01', runtime: '~5 s',
      rules: ['##.csshc-ctl']
    }
  ];

  var PAGE_MAP = {};
  for (var pi = 0; pi < PAGES.length; pi++) { PAGE_MAP[PAGES[pi].id] = PAGES[pi]; }

  // One deduplicated list for a single paste. `##.csshc-opt` is shared by
  // forms and frames and appears once. `##body` is never a rule: the counter
  // ignores body/html and hiding them would break the page.
  var ALL_RULES = (function () {
    var seen = {};
    var out = [];
    for (var i = 0; i < PAGES.length; i++) {
      var rules = PAGES[i].rules || [];
      for (var j = 0; j < rules.length; j++) {
        var rule = rules[j];
        if (rule === '##body' || rule === '#@#body' || rule.indexOf('##body') === 0) { continue; }
        if (seen[rule]) { continue; }
        seen[rule] = true;
        out.push(rule);
      }
    }
    return out;
  })();

  /* ---------------------------------------------------------------- *
   * DOM / utility helpers
   * ---------------------------------------------------------------- */

  var $ = function (id) { return document.getElementById(id); };

  function create(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) { node.className = cls; }
    if (text !== undefined && text !== null) { node.textContent = String(text); }
    return node;
  }

  function setText(node, text) {
    if (node && node.textContent !== String(text)) { node.textContent = String(text); }
  }

  function show(node, visible) {
    if (node) { node.hidden = !visible; }
  }

  function nowMs() { return Math.round(performance.now()); }

  function errText(err) {
    if (!err) { return 'unknown error'; }
    return String(err.name || 'Error') + ': ' + String(err.message || err);
  }

  function abortError() {
    var e = new Error('aborted');
    e.name = 'AbortError';
    return e;
  }

  function isAbort(err) { return !!err && err.name === 'AbortError'; }

  function wait(ms, signal) {
    return new Promise(function (resolve, reject) {
      if (signal && signal.aborted) { reject(abortError()); return; }
      var timer = 0;
      function onAbort() {
        clearTimeout(timer);
        if (signal) { signal.removeEventListener('abort', onAbort); }
        reject(abortError());
      }
      timer = setTimeout(function () {
        if (signal) { signal.removeEventListener('abort', onAbort); }
        resolve();
      }, ms);
      if (signal) { signal.addEventListener('abort', onAbort, { once: true }); }
    });
  }

  function waitFor(check, timeoutMs, intervalMs, signal) {
    return new Promise(function (resolve, reject) {
      var started = performance.now();
      function tick() {
        if (signal && signal.aborted) { reject(abortError()); return; }
        var value = false;
        try { value = !!check(); } catch (err) { reject(err); return; }
        if (value) { resolve(true); return; }
        if (performance.now() - started >= timeoutMs) { resolve(false); return; }
        setTimeout(tick, intervalMs || 25);
      }
      tick();
    });
  }

  function clock(timestamp) {
    var d = new Date(timestamp);
    function two(n) { return (n < 10 ? '0' : '') + n; }
    return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()) +
      '.' + String(d.getMilliseconds()).padStart(3, '0');
  }

  function stamp(timestamp) {
    if (!timestamp) { return '—'; }
    try { return new Date(timestamp).toLocaleString(); } catch (err) { return '—'; }
  }

  function shortHtml(node) {
    try {
      var html = node.outerHTML || '';
      return html.replace(/\s+/g, ' ').slice(0, 140);
    } catch (err) {
      return '<' + String(node && node.nodeName || 'node') + '>';
    }
  }

  function computed(node, pseudo) {
    try { return getComputedStyle(node, pseudo || null); } catch (err) { return null; }
  }

  function styleValue(node, prop, pseudo) {
    var cs = computed(node, pseudo);
    if (!cs) { return ''; }
    try { return String(cs.getPropertyValue(prop) || '').trim(); } catch (err) { return ''; }
  }

  function displayOf(node, pseudo) {
    var cs = computed(node, pseudo);
    if (!cs) { return ''; }
    return String(cs.display || '');
  }

  // The extension registers `@property --adguard-hit { initial-value: '' }`, so
  // an unmarked element serialises the empty initial value as a literal `''`.
  // Normalise quotes away so an empty string is empty, not a truthy value.
  function normalizeMarker(value) {
    var text = String(value == null ? '' : value).trim();
    if (!text) { return ''; }
    var first = text.charAt(0);
    if (text.length >= 2 && first === text.charAt(text.length - 1) && (first === '"' || first === "'")) {
      text = text.slice(1, -1).trim();
    }
    return text;
  }

  function markerOf(node, pseudo) {
    if (!node) { return ''; }
    return normalizeMarker(styleValue(node, MARKER_PROP, pseudo));
  }

  function openTagOf(node) {
    if (!node) { return ''; }
    try {
      var html = node.outerHTML || '';
      var match = /^<[^>]+>/.exec(html);
      return match ? match[0] : shortHtml(node);
    } catch (err) {
      return '';
    }
  }

  // The number in `adguard<filterId>%3B<number>` is the character offset of the
  // rule's line start in the raw user-rules source, NOT an ordinal in the
  // applied-rule list. Never map it to a rule; keep it only as evidence.
  function decodeMarker(value) {
    var text = normalizeMarker(value);
    var match = /^adguard(\d+)%3B(\d+)$/i.exec(text);
    if (!match) {
      return { value: text, valid: false, filterId: null, offset: null };
    }
    return {
      value: text,
      valid: true,
      filterId: Number(match[1]),
      offset: Number(match[2])
    };
  }

  function readMarker(value) {
    var decoded = decodeMarker(value);
    if (!decoded.valid) {
      return { ok: false, reason: decoded.value ? 'malformed' : 'empty', decoded: decoded };
    }
    if (decoded.filterId !== 0) {
      return { ok: false, reason: 'filter', decoded: decoded };
    }
    return { ok: true, reason: 'ok', decoded: decoded };
  }

  function markerEvidence(prefix, value, extra) {
    var hit = readMarker(value);
    var parts = [prefix + ' marker="' + (hit.decoded.value || '') + '"'];
    if (!hit.decoded.value) {
      parts.push('decode=empty');
    } else if (hit.decoded.valid) {
      parts.push('filter=' + hit.decoded.filterId);
      parts.push('offset=' + hit.decoded.offset);
    } else {
      parts.push('decode=invalid');
    }
    if (extra && extra.element) { parts.push('openTag=' + extra.element); }
    if (extra && extra.probes != null) { parts.push('probes=' + extra.probes); }
    if (extra && extra.effect) { parts.push('effect=' + extra.effect); }
    return { hit: hit, text: parts.join(' ') };
  }

  function ruleSelector(rule) {
    var text = String(rule || '').trim();
    text = text.replace(/^##/, '').replace(/^#\$#\s*/, '').replace(/^#\?#\s*/, '');
    text = text.replace(/\s*\{[\s\S]*$/, '').trim();
    text = text.replace(/::(?:before|after|first-line|first-letter)\b/g, '').trim();
    return text;
  }

  function ruleMatchesElement(rule, element) {
    if (!element) { return false; }
    var selector = ruleSelector(rule);
    if (!selector) { return false; }
    try { return element.matches(selector); } catch (err) { return false; }
  }

  function matchingPageRules(element) {
    var rules = pageId === 'index' ? PAGES[0].rules : (pageMeta.rules || []);
    var out = [];
    for (var i = 0; i < rules.length; i++) {
      if (ruleMatchesElement(rules[i], element)) { out.push(rules[i]); }
    }
    return out;
  }

  function selectorParts(selector) {
    var match = /^([a-zA-Z][a-zA-Z0-9-]*)?\.([a-zA-Z0-9_-]+)/.exec(String(selector || ''));
    return {
      tag: match && match[1] ? match[1].toLowerCase() : 'div',
      cls: match && match[2] ? match[2] : ''
    };
  }

  function openTagCheck(element, expectedSelector) {
    var parts = selectorParts(expectedSelector);
    var openTag = openTagOf(element);
    if (!element) {
      return { ok: false, openTag: openTag, expectedTag: parts.tag, expectedClass: parts.cls };
    }
    var tagOk = String(element.tagName || '').toLowerCase() === parts.tag;
    var classOk = !!parts.cls && !!element.classList && element.classList.contains(parts.cls);
    return { ok: tagOk && classOk, openTag: openTag, expectedTag: parts.tag, expectedClass: parts.cls };
  }

  function probeOutcome(id, marker, element, expectedSelector, expectedRules, probes, effect) {
    var hit = markerEvidence(id, marker, {
      element: openTagOf(element),
      probes: probes,
      effect: effect
    });
    var matches = matchingPageRules(element);
    var elementCheck = openTagCheck(element, expectedSelector);
    var unique = matches.length === 1;
    var rule = unique ? matches[0] : null;
    var expected = unique && (!expectedRules || expectedRules.indexOf(rule) !== -1);
    var evidence = hit.text +
      ' rule=' + (rule || (matches.length ? matches.join('|') : 'none')) +
      ' matches=' + matches.length +
      ' elementMatch=' + (elementCheck.ok ? 'yes' : 'no');
    return {
      evidence: evidence,
      hit: hit.hit,
      matches: matches,
      count: matches.length,
      unique: unique,
      rule: rule,
      expected: expected,
      elementCheck: elementCheck
    };
  }

  function expectedRuleText(rules) {
    return (rules || []).map(function (rule) { return 'HOST' + rule; }).join(' · ');
  }

  function markerFailure(id, gate, ctx, expectedText) {
    var reason = gate.hit.reason;
    var suffix = reason === 'filter' ? 'FILTER' : 'MARKER';
    var actual = 'marker="' + (gate.hit.decoded.value || '') + '"';
    if (gate.hit.decoded.valid) {
      actual += ' filter=' + gate.hit.decoded.filterId + ' offset=' + gate.hit.decoded.offset;
    } else {
      actual += ' decode=invalid';
    }
    actual += ' reason=' + reason;
    return {
      verdict: 'FAIL', evidence: gate.evidence,
      note: 'The marker is not a valid user-filter hit on this element.',
      failure: ctx.fail(id + '/' + suffix, expectedText, actual, {
        selector: ctx.def.expectedHit.element,
        element: gate.elementCheck.openTag || ctx.def._baitNode,
        rule: expectedRuleText(ctx.def.expectedHit.rule),
        detail: gate.evidence
      })
    };
  }

  function ruleResult(id, gate, ctx, kind) {
    if (kind === 'ambiguous') {
      return {
        verdict: 'VERIFY', evidence: gate.evidence,
        note: 'Two page rules match this element; one marker may be present but the winning rule is not page-observable. Rules: ' +
          gate.matches.join(' · ') + '.'
      };
    }
    var expected = kind === 'none'
      ? 'one page rule matches the element'
      : 'the element is matched by the expected rule';
    var actual = kind === 'none' ? 'none' : (gate.rule || 'none');
    return {
      verdict: 'FAIL', evidence: gate.evidence,
      note: kind === 'none'
        ? 'No page rule matches the element.'
        : 'The element is matched by a rule outside this scenario.',
      failure: ctx.fail(id + (kind === 'none' ? '/RULE' : '/WRONG_RULE'),
        expected, actual, {
          selector: ctx.def.expectedHit.element,
          element: gate.elementCheck.openTag || ctx.def._baitNode,
          rule: expectedRuleText(ctx.def.expectedHit.rule),
          detail: gate.evidence
        })
    };
  }

  function noMarkerFailure(id, gate, ctx) {
    return {
      verdict: 'FAIL', evidence: gate.evidence,
      note: 'The expected rule matches the element but the marker is empty; a marker is required.',
      failure: ctx.fail(id + '/NO_MARKER', 'a non-empty --adguard-hit marker on the probe', 'marker=""', {
        selector: ctx.def.expectedHit.element,
        element: gate.elementCheck.openTag || ctx.def._baitNode,
        rule: expectedRuleText(ctx.def.expectedHit.rule),
        detail: gate.evidence
      })
    };
  }

  function elementFailure(id, gate, ctx) {
    return {
      verdict: 'FAIL', evidence: gate.evidence,
      note: 'The element open tag does not match the scenario expectation.',
      failure: ctx.fail(id + '/ELEMENT', 'open tag <' + gate.elementCheck.expectedTag +
        ' class="' + gate.elementCheck.expectedClass + '">', gate.elementCheck.openTag || 'none', {
        selector: ctx.def.expectedHit.element,
        element: gate.elementCheck.openTag || ctx.def._baitNode,
        rule: expectedRuleText(ctx.def.expectedHit.rule),
        detail: gate.evidence
      })
    };
  }

  function effectFailure(id, gate, ctx, check, expected, actual) {
    return {
      verdict: 'FAIL', evidence: gate.evidence,
      note: 'The rule hit but the expected computed effect was not observed.',
      failure: ctx.fail(id + '/' + check, expected, actual, {
        selector: ctx.def.expectedHit.element,
        element: gate.elementCheck.openTag || ctx.def._baitNode,
        rule: expectedRuleText(ctx.def.expectedHit.rule),
        detail: gate.evidence
      })
    };
  }

  function firstIn(scope, selector) {
    if (!scope) { return null; }
    try { return scope.querySelector(selector); } catch (err) { return null; }
  }

  var params = new URLSearchParams(location.search);

  function detectPageId() {
    var explicit = document.body && document.body.getAttribute('data-lab-page');
    if (explicit) { return explicit; }
    var file = location.pathname.split('/').pop() || 'index.html';
    if (!file || file === 'index.html') { return 'index'; }
    var match = file.match(/^csshits-([a-z]+)\.html$/);
    return match ? match[1] : 'index';
  }

  var pageId = detectPageId();
  var pageMeta = PAGE_MAP[pageId] || {
    id: pageId, file: location.pathname.split('/').pop() || 'index.html',
    title: document.title || pageId, area: '', ids: '', runtime: '', rules: []
  };
  var page = {
    id: pageId,
    title: pageMeta.title,
    url: location.origin === 'null' ? location.href : location.origin + location.pathname
  };

  var CONFIG = {
    version: VERSION,
    fileProtocol: location.protocol === 'file:',
    host: location.hostname,
    origin: location.origin,
    auto: params.get('auto') !== '0',
    windows: {
      detect: DETECT_WINDOW_MS,
      phaseAPark: PHASE_A_PARK_MS,
      echoSettle: ECHO_SETTLE_MS,
      default: WINDOW_MS,
      scale: WINDOW_SCALE_MS,
      cap: WINDOW_CAP_MS,
      batch: WINDOW_BATCH_MS,
      timeout: WINDOW_TIMEOUT_MS,
      frame: WINDOW_FRAME_MS,
      sample: SAMPLE_MS
    }
  };

  /* ---------------------------------------------------------------- *
   * State
   * ---------------------------------------------------------------- */

  var state = {
    booted: false,
    running: false,
    locked: false,
    stopped: false,
    detected: false,
    detectedVia: null,
    lastDetectedVia: null,
    detectedAtMs: null,
    totalExternal: 0,
    runId: 0,
    runAbort: null,
    startedAt: 0,
    finishedAt: 0,
    log: [],
    logPool: null,
    logCount: 0,
    errors: [],
    detectWaiters: [],
    publishStatus: 'not published',
    hubReady: false,
    hubChipsReady: false,
    clearArmed: false,
    clearTimer: 0,
    rechecking: false,
    shadowObservers: [],
    resizeProbes: []
  };

  var canary = {
    status: 'checking',
    node: null,
    insertions: 0,
    attempts: 0
  };

  var defs = [];
  var defById = {};
  var results = new Map();
  var ledger = new Map();
  var ownPending = new WeakMap(); // per-node own-insertion token count
  var exts = new Map();
  var ledgerDropped = 0;
  var nodeSeq = 0;
  var observer = null;
  var hubRows = new Map();
  var hubChips = new Map();

  /* ---------------------------------------------------------------- *
   * Event log — fixed pool, newest first, text updates only (spec §4.7)
   * ---------------------------------------------------------------- */

  function initLogPool() {
    var pool = $('log-pool');
    if (!pool || state.logPool) { return; }
    for (var i = 0; i < LOG_DOM_MAX; i++) {
      var li = document.createElement('li');
      li.hidden = true;
      pool.appendChild(li);
    }
    state.logPool = Array.prototype.slice.call(pool.children);
  }

  function log(type, scenario, msg, data) {
    var record = {
      t: Date.now(), type: type, page: pageId,
      scenario: scenario || null, msg: msg || '', data: data || null
    };
    state.log.push(record);
    if (state.log.length > LOG_MAX) { state.log.shift(); }

    var pool = state.logPool;
    if (pool && pool.length) {
      var count = Math.min(state.logCount + 1, pool.length);
      for (var i = count - 1; i > 0; i--) {
        pool[i].textContent = pool[i - 1].textContent;
        pool[i].className = pool[i - 1].className;
        pool[i].hidden = pool[i - 1].hidden;
      }
      pool[0].textContent = clock(record.t) + '  ' + type +
        (scenario ? ' · ' + scenario : '') + '  ' + (msg || '');
      pool[0].className = 'log-' + String(type).toLowerCase();
      pool[0].hidden = false;
      state.logCount = count;
    }
    setText($('last-event'), type + (scenario ? ' · ' + scenario : ''));
  }

  /* ---------------------------------------------------------------- *
   * Ownership ledger + external reinsertion detection (spec §4.2)
   * ---------------------------------------------------------------- */

  function bucket(key) {
    var b = exts.get(key);
    if (!b) {
      b = { count: 0, firstAt: 0, lastAt: 0, roles: {}, nodes: new Map(), logged: 0, summaryLogged: false };
      exts.set(key, b);
    }
    return b;
  }

  function ledgerEntry(node, scenario, role) {
    var entry = ledger.get(node);
    if (!entry) {
      if (ledger.size >= LEDGER_MAX) { ledgerDropped++; return null; }
      nodeSeq++;
      entry = {
        scenario: scenario || null,
        role: role || 'B',
        runId: state.runId,
        tag: (scenario || 'boot') + '-' + (role || 'B') + '-' + nodeSeq,
        html: shortHtml(node),
        removedAt: 0,
        target: null,
        prev: null,
        next: null,
        insertions: []
      };
      ledger.set(node, entry);
    } else {
      if (scenario) { entry.scenario = scenario; }
      if (role) { entry.role = role; }
    }
    return entry;
  }

  function ownInsert(parent, node, before, scenario, role) {
    if (!parent || !node) { return null; }
    var entry = ledgerEntry(node, scenario, role);
    ownPending.set(node, (ownPending.get(node) || 0) + 1);
    parent.insertBefore(node, before || null);
    if (entry) {
      entry.insertions.push({
        at: nowMs(), target: parent, before: before || null,
        connected: !!node.isConnected, external: false
      });
    }
    return entry;
  }

  function detachNode(node, scenario, role) {
    if (!node) { return null; }
    var entry = ledgerEntry(node, scenario, role);
    if (entry) {
      entry.removedAt = nowMs();
      entry.target = node.parentNode;
      entry.prev = node.previousSibling;
      entry.next = node.nextSibling;
    }
    if (node.parentNode) { node.remove(); }
    return entry;
  }

  function recordExternal(node, entry, record) {
    var key = entry.scenario || '__canary__';
    var b = bucket(key);
    b.count++;
    b.lastAt = nowMs();
    if (!b.firstAt) { b.firstAt = b.lastAt; }
    b.roles[entry.role] = (b.roles[entry.role] || 0) + 1;
    b.nodes.set(entry, (b.nodes.get(entry) || 0) + 1);
    entry.insertions.push({
      at: b.lastAt, target: record ? record.target : null,
      prev: record ? record.previousSibling : null,
      next: record ? record.nextSibling : null,
      before: null, connected: !!node.isConnected, external: true
    });
    state.totalExternal++;
    setText($('ext-count'), String(state.totalExternal));

    if (entry.role === 'canary') {
      canary.insertions++;
      if (b.logged < 3) {
        b.logged++;
        log('CANARY', key === '__recheck__' ? '__recheck__' : null,
          'Raw canary reinserted (' + b.count + ' external insertion' + (b.count === 1 ? '' : 's') + ')');
      }
      markDetected(key === '__recheck__' ? 'recheck' : 'canary');
      return;
    }

    if (b.logged < 20) {
      b.logged++;
      log(entry.role === 'A' ? 'PHASE_A_ECHO' : 'EXTERNAL_REINSERT', key,
        entry.tag + ' ' + shortHtml(node) + ' (' + b.count + ' total)', { role: entry.role });
    } else if (!b.summaryLogged) {
      b.summaryLogged = true;
      log('EXTERNAL_SUMMARY', key, b.count + ' external insertions (first 20 logged)');
    }
    if (key !== '__canary__' && key !== '__recheck__') { markDetected('scenario ' + key); }
  }

  function consumeRecords(records) {
    for (var i = 0; i < records.length; i++) {
      var added = records[i].addedNodes;
      for (var j = 0; j < added.length; j++) {
        var node = added[j];
        if (node.nodeType !== 1) { continue; }
        var pending = ownPending.get(node) || 0;
        if (pending > 0) {
          if (pending === 1) { ownPending.delete(node); } else { ownPending.set(node, pending - 1); }
          continue;
        }
        var entry = ledger.get(node);
        if (entry) { recordExternal(node, entry, records[i]); }
      }
    }
  }

  function installObserver() {
    if (observer || typeof MutationObserver === 'undefined') { return; }
    observer = new MutationObserver(consumeRecords);
    observer.observe(document, { childList: true, subtree: true });
  }

  function observeShadow(root) {
    var probe = {
      root: root, mutations: 0, additions: 0,
      stop: function () {
        if (probe._observer) { probe._observer.disconnect(); probe._observer = null; }
      }
    };
    if (typeof MutationObserver === 'undefined' || !root) { return probe; }
    probe._observer = new MutationObserver(function (records) {
      probe.mutations += records.length;
      var before = state.totalExternal;
      consumeRecords(records);
      probe.additions += state.totalExternal - before;
    });
    probe._observer.observe(root, { childList: true, subtree: true });
    state.shadowObservers.push(probe);
    return probe;
  }

  function stopShadowObservers() {
    for (var i = 0; i < state.shadowObservers.length; i++) { state.shadowObservers[i].stop(); }
    state.shadowObservers = [];
  }

  function stopResizeProbes() {
    for (var i = 0; i < state.resizeProbes.length; i++) {
      try { state.resizeProbes[i].stop(); } catch (err) { /* already stopped */ }
    }
    state.resizeProbes = [];
  }

  function installErrorTrap() {
    window.addEventListener('error', function (event) {
      recordError('error', event && event.message ? event.message : 'window error');
    });
    window.addEventListener('unhandledrejection', function (event) {
      recordError('rejection', 'unhandled rejection: ' + (event && event.reason ? String(event.reason) : 'unknown'));
    });
  }

  function recordError(kind, message) {
    var item = { at: nowMs(), kind: kind, message: String(message || '').slice(0, 300) };
    state.errors.push(item);
    if (state.errors.length > 100) { state.errors.shift(); }
    log('ERROR', null, kind + ': ' + item.message);
  }

  function errorsSince(timestamp) {
    var since = typeof timestamp === 'number' ? timestamp : 0;
    var out = [];
    for (var i = 0; i < state.errors.length; i++) {
      if (state.errors[i].at >= since) { out.push(state.errors[i]); }
    }
    return out;
  }

  function extOf(scenarioKey, role) {
    var b = exts.get(scenarioKey);
    if (!b) { return 0; }
    if (!role) { return b.count; }
    return b.roles[role] || 0;
  }

  function externalInsertionsOf(node) {
    var entry = ledger.get(node);
    if (!entry) { return 0; }
    var n = 0;
    for (var i = 0; i < entry.insertions.length; i++) {
      if (entry.insertions[i].external) { n++; }
    }
    return n;
  }

  /* ---------------------------------------------------------------- *
   * Page canary (spec §4.3)
   * ---------------------------------------------------------------- */

  function createRawCanary() {
    var node = document.createElement('div');
    node.className = 'csshc-canary-raw';
    node.setAttribute('aria-hidden', 'true');
    return node;
  }

  function updateCanaryBadge() {
    var badge = $('canary-badge');
    if (!badge) { return; }
    var status = canary.status;
    badge.className = 'badge ' + (status === 'detected' ? 'ok' : status === 'checking' ? 'warn' : 'off');
    badge.textContent = status;
    setText($('canary-via'), state.detected ? ('via ' + state.detectedVia + ' at ' + state.detectedAtMs + ' ms') : 'no external reinsertion observed');
  }

  function markDetected(via) {
    var first = !state.detected;
    state.detected = true;
    if (first) {
      state.detectedVia = via;
      state.detectedAtMs = nowMs();
    }
    state.lastDetectedVia = via;
    canary.status = 'detected';
    updateCanaryBadge();
    if (!first) { return; }
    log('DETECTED', via === 'canary' ? null : via,
      'External reinsertion observed via ' + via + ' at ' + state.detectedAtMs + ' ms');
    var waiters = state.detectWaiters;
    state.detectWaiters = [];
    for (var i = 0; i < waiters.length; i++) { waiters[i](true); }
  }

  function waitForDetection(timeoutMs) {
    if (state.detected) { return Promise.resolve(true); }
    return new Promise(function (resolve) {
      var done = false;
      function finish(value) {
        if (done) { return; }
        done = true;
        resolve(value);
      }
      state.detectWaiters.push(finish);
      setTimeout(function () {
        if (!state.detected) {
          canary.status = 'not detected';
          updateCanaryBadge();
        }
        finish(state.detected);
      }, timeoutMs || DETECT_WINDOW_MS);
    });
  }

  function bootCanary() {
    var node = createRawCanary();
    canary.node = node;
    canary.attempts++;
    ledgerEntry(node, '__canary__', 'canary');
    ownInsert(document.body, node, null, '__canary__', 'canary');
    log('CANARY', null, 'Raw page canary inserted; removal scheduled in 60 ms');
    setTimeout(function () {
      if (node.parentNode) { node.remove(); }
      log('REMOVE', null, 'Raw page canary removed once');
    }, 60);
  }

  function recheckCanary() {
    if (state.running || state.rechecking) { return; }
    state.rechecking = true;
    canary.status = 'checking';
    updateCanaryBadge();
    log('CANARY', '__recheck__', 'Recheck: inserting a fresh raw canary');
    var key = '__recheck__';
    var node = createRawCanary();
    ledgerEntry(node, key, 'canary');
    ownInsert(document.body, node, null, key, 'canary');
    setTimeout(function () { if (node.parentNode) { node.remove(); } }, 60);
    waitForExt(key, DETECT_WINDOW_MS).then(function (seen) {
      state.rechecking = false;
      if (seen) {
        markDetected('recheck');
        log('DETECTED', '__recheck__', 'Recheck observed ' + bucket(key).count + ' external insertion(s)');
      } else if (!state.detected) {
        canary.status = 'not detected';
        updateCanaryBadge();
      } else {
        log('INFO', '__recheck__', 'No reinsertion on recheck; keeping the earlier detection');
      }
      updateCanaryBadge();
    });
  }

  function waitForExt(key, timeoutMs) {
    return new Promise(function (resolve) {
      var b = bucket(key);
      if (b.count > 0) { resolve(true); return; }
      var started = nowMs();
      var timer = setInterval(function () {
        if (b.count > 0 || nowMs() - started >= timeoutMs) {
          clearInterval(timer);
          resolve(b.count > 0);
        }
      }, 25);
    });
  }

  /* ---------------------------------------------------------------- *
   * Sampler and event recorders (spec §4.5)
   * ---------------------------------------------------------------- */

  function startSampler() {
    var samples = [];
    var frameGaps = [];
    var stopped = false;
    var t0 = performance.now();
    var lastFrame = t0;
    var interval = setInterval(function () {
      samples.push(Math.round(performance.now() - t0));
    }, SAMPLE_MS);
    var raf = 0;
    function frame(t) {
      if (stopped) { return; }
      frameGaps.push(Math.round(t - lastFrame));
      lastFrame = t;
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return {
      samples: samples,
      frameGaps: frameGaps,
      stop: function () {
        if (stopped) { return; }
        stopped = true;
        clearInterval(interval);
        if (raf) { cancelAnimationFrame(raf); }
      }
    };
  }

  function eventRecorder(types, target, signal) {
    var counts = {};
    var list = types || [];
    for (var i = 0; i < list.length; i++) { counts[list[i]] = 0; }
    function handler(event) {
      if (Object.prototype.hasOwnProperty.call(counts, event.type)) { counts[event.type]++; }
    }
    for (var j = 0; j < list.length; j++) {
      try {
        target.addEventListener(list[j], handler, { signal: signal, passive: true });
      } catch (err) {
        target.addEventListener(list[j], handler, false);
      }
    }
    var stopped = false;
    return {
      counts: counts,
      types: list,
      stop: function () {
        if (stopped) { return; }
        stopped = true;
        for (var k = 0; k < list.length; k++) {
          try { target.removeEventListener(list[k], handler); } catch (err) { /* ignore */ }
        }
      }
    };
  }

  /* ---------------------------------------------------------------- *
   * Snapshots and scenario context (spec §4.10)
   * ---------------------------------------------------------------- */

  function genericSnapshot(node) {
    if (!node) { return { tag: null, connected: false }; }
    var cs = computed(node);
    return {
      tag: node.tagName ? node.tagName.toLowerCase() : '',
      id: node.id || '',
      className: typeof node.className === 'string' ? node.className : '',
      connected: !!node.isConnected,
      display: cs ? String(cs.display || '') : '',
      marker: markerOf(node),
      rects: node.getClientRects ? node.getClientRects().length : 0,
      text: String(node.textContent || '').slice(0, 80)
    };
  }

  function snapshotFor(def, ctx, result, node, where) {
    var base = genericSnapshot(node);
    if (def.snapshot) {
      try {
        var extra = def.snapshot(ctx, node, result, where) || {};
        for (var key in extra) {
          if (Object.prototype.hasOwnProperty.call(extra, key)) { base[key] = extra[key]; }
        }
      } catch (err) {
        base.error = errText(err);
        log('ERROR', def.id, 'snapshot: ' + errText(err));
      }
    }
    return base;
  }

  function failureSelector(def) {
    var rules = def.needsRule || [];
    if (rules.length) {
      var selector = String(rules[0])
        .replace(/^(?:##|#\$\?#|#\$#|#\?#)/, '');
      selector = selector.replace(/\s*\{[\s\S]*$/, '').trim();
      return selector;
    }
    return def.failureSelector || '';
  }

  function failureRule(def) {
    var rules = def.needsRule || [];
    if (!rules.length) { return 'none'; }
    var hostname = location.hostname || 'HOST';
    return rules.map(function (rule) { return ruleDisplay(hostname, rule); }).join(' · ');
  }

  function failureElement(value) {
    if (!value) { return ''; }
    if (Array.isArray(value)) { value = value[0]; }
    if (!value) { return ''; }
    if (typeof value === 'string') { return value.replace(/\s+/g, ' ').slice(0, 180); }
    try {
      return String(value.outerHTML || '').replace(/\s+/g, ' ').slice(0, 180);
    } catch (err) {
      return '';
    }
  }

  function failureText(failure) {
    if (!failure) { return ''; }
    var lines = [
      'check: ' + failure.check,
      'expected: ' + failure.expected,
      'actual: ' + failure.actual,
      'selector: ' + (failure.selector || '—'),
      'element: ' + (failure.element || '—'),
      'rule: ' + (failure.rule || 'none'),
      'phase: ' + failure.phase,
      'atMs: ' + failure.atMs
    ];
    if (failure.baseline) { lines.push('baseline: ' + failure.baseline); }
    if (failure.detail) { lines.push('detail: ' + failure.detail); }
    return lines.join('\n');
  }

  function createContext(def, mount) {
    var ctx = {
      def: def,
      page: page,
      config: CONFIG,
      mount: mount || null,
      result: null,
      currentNode: null,
      abortSignal: state.runSignal,
      errorTrap: { errors: state.errors, since: errorsSince },

      create: create,
      log: function (type, msg, data) { log(type, def.id, msg, data); },
      detected: function () { return state.detected; },

      slot: function (role) {
        if (!ctx.mount) { throw new Error('no fixture mount for slot ' + role); }
        var selector = 'x-csshc-slot[data-role="' + role + '"]';
        var found = firstIn(ctx.mount, selector);
        if (!found) {
          found = document.createElement('x-csshc-slot');
          found.setAttribute('data-role', role);
          ctx.mount.appendChild(found);
        }
        return found;
      },

      detach: function (node, role) { return detachNode(node, def.id, role || 'B'); },
      ownInsert: function (parent, node, before) { return ownInsert(parent, node, before, def.id, roleOf(node, def, parent)); },
      attach: function (parent, node, before, role) {
        return ownInsert(parent, node, before, def.id, role || roleOf(node, def, parent));
      },
      reattach: function (node, role) {
        var entry = ledger.get(node);
        if (!entry) { return null; }
        return ownInsert(entry.target, node, entry.next, def.id, role || entry.role);
      },
      control: function () {
        var node = createRawCanary();
        ownInsert(ctx.slot('ctl'), node, null, def.id, 'ctl');
        detachNode(node, def.id, 'ctl');
        log('CONTROL', def.id, 'same-task raw control detached');
        return node;
      },

      wait: function (ms) { return wait(ms, state.runSignal); },
      waitFor: function (check, timeoutMs, intervalMs) {
        return waitFor(check, timeoutMs || WINDOW_TIMEOUT_MS, intervalMs, state.runSignal);
      },
      window: async function (ms) {
        var sampler = startSampler();
        var t0 = nowMs();
        try {
          await wait(ms, state.runSignal);
        } finally {
          sampler.stop();
        }
        await wait(POST_WINDOW_SETTLE_MS, state.runSignal);
        return {
          samples: sampler.samples.slice(),
          frameGaps: sampler.frameGaps.slice(),
          elapsedMs: nowMs() - t0
        };
      },
      sampler: function () { return startSampler(); },
      events: function (types, target) {
        return eventRecorder(types, target || document, state.runSignal);
      },
      snap: function (node, extra) {
        var snap = genericSnapshot(node);
        if (extra) {
          for (var key in extra) {
            if (Object.prototype.hasOwnProperty.call(extra, key)) { snap[key] = extra[key]; }
          }
        }
        return snap;
      },
      ext: function (role) { return extOf(def.id, role); },
      errorsSince: errorsSince,

      fail: function (check, expected, actual, extra) {
        extra = extra || {};
        var selector = extra.selector || failureSelector(def);
        var node = extra.element || ctx.currentNode ||
          (selector && ctx.mount ? ctx.mount.querySelector(selector) : null);
        var started = ctx.result && ctx.result.timings ? ctx.result.timings.startedAt : Date.now();
        var atMs = typeof extra.atMs === 'number' ? extra.atMs : Math.round(Date.now() - started);
        return {
          check: check,
          expected: expected,
          actual: actual,
          selector: selector || '',
          element: failureElement(node),
          rule: extra.rule || failureRule(def),
          phase: extra.phase || 'B',
          atMs: atMs,
          baseline: extra.baseline || '',
          detail: extra.detail || ''
        };
      },

      describe: function (node) {
        if (!node) { return { tag: null, id: '', className: '' }; }
        return {
          tag: node.tagName ? node.tagName.toLowerCase() : '',
          id: node.id || '',
          className: typeof node.className === 'string' ? node.className : ''
        };
      },
      selectionState: function (select) {
        if (!select) { return { index: -1, value: '', selected: [], count: 0, options: [] }; }
        var selected = [];
        var options = [];
        for (var i = 0; i < select.options.length; i++) {
          var option = select.options[i];
          options.push({
            value: option.value,
            selected: !!option.selected,
            selectedAttr: option.hasAttribute('selected')
          });
          if (option.selected) { selected.push(option.value); }
        }
        return {
          index: select.selectedIndex,
          value: select.value,
          selected: selected,
          count: select.options.length,
          multiple: !!select.multiple,
          options: options
        };
      },
      optionMatrix: function (select) {
        return ctx.selectionState(select).options;
      },
      focusState: function (target) {
        var active = document.activeElement;
        return {
          activeTag: active && active.tagName ? active.tagName.toLowerCase() : null,
          activeId: active ? active.id || '' : '',
          activeClass: active && typeof active.className === 'string' ? active.className : '',
          targetFocused: !!target && active === target,
          activeConnected: !!(active && active.isConnected)
        };
      },
      formState: function (form) {
        if (!form) { return { elements: 0 }; }
        return { elements: form.elements ? form.elements.length : 0 };
      },
      visualProbe: function (node) {
        if (!node) { return {}; }
        var animations = 0;
        try { animations = node.getAnimations ? node.getAnimations().length : 0; } catch (err) { animations = 0; }
        return {
          opacity: styleValue(node, 'opacity'),
          color: styleValue(node, 'color'),
          display: displayOf(node),
          rects: node.getClientRects ? node.getClientRects().length : 0,
          animations: animations
        };
      },
      transitionProbe: function (root) {
        return eventRecorder(['transitionrun', 'transitionstart', 'transitionend', 'transitioncancel'],
          root || ctx.mount || document, state.runSignal);
      },
      animationProbe: function (node) {
        return eventRecorder(['animationstart', 'animationiteration', 'animationend', 'animationcancel'],
          node || ctx.mount || document, state.runSignal);
      },
      roProbe: function (target, onResize) {
        var probe = {
          count: 0,
          stop: function () { if (probe._ro) { probe._ro.disconnect(); probe._ro = null; } }
        };
        if (typeof ResizeObserver !== 'undefined' && target) {
          probe._ro = new ResizeObserver(function () {
            probe.count++;
            if (onResize) {
              try { onResize(probe); } catch (err) { log('ERROR', def.id, 'roProbe: ' + errText(err)); }
            }
          });
          probe._ro.observe(target);
          state.resizeProbes.push(probe);
        }
        return probe;
      },
      resourceProbe: function (node) {
        return eventRecorder(['load', 'error', 'loadeddata', 'canplay'], node, state.runSignal);
      },
      shadowProbe: function (root) { return observeShadow(root); },
      insertionRecords: function (node) {
        var entry = ledger.get(node);
        if (!entry) { return []; }
        var out = [];
        for (var i = 0; i < entry.insertions.length; i++) {
          var ins = entry.insertions[i];
          if (!ins.external) { continue; }
          out.push({
            at: ins.at,
            targetTag: ins.target && ins.target.tagName ? ins.target.tagName.toLowerCase() : null,
            prevTag: ins.prev && ins.prev.tagName ? ins.prev.tagName.toLowerCase() : null,
            nextTag: ins.next && ins.next.tagName ? ins.next.tagName.toLowerCase() : null,
            prevIsSaved: ins.prev === entry.prev,
            nextIsSaved: ins.next === entry.next
          });
        }
        return out;
      },
      insertionTimeline: function (role) {
        var out = [];
        ledger.forEach(function (entry) {
          if (entry.scenario !== def.id) { return; }
          if (role && entry.role !== role) { return; }
          for (var i = 0; i < entry.insertions.length; i++) {
            var ins = entry.insertions[i];
            if (!ins.external) { continue; }
            out.push({ tag: entry.tag, role: entry.role, at: ins.at });
          }
        });
        out.sort(function (a, b) { return a.at - b.at; });
        return out;
      },
      chain: function (count, cls) {
        var nodes = [];
        var parent = null;
        for (var i = 0; i < count; i++) {
          var node = document.createElement('div');
          if (cls) { node.className = cls; }
          node.setAttribute('data-depth', String(i + 1));
          if (parent) { parent.appendChild(node); }
          nodes.push(node);
          parent = node;
        }
        return nodes;
      },

      verify: function (reason) {
        if (ctx.result) { ctx.result.verify = true; }
        return reason || '';
      },
      info: function (msg) { log('INFO', def.id, msg); },

      marker: markerOf,
      markerText: normalizeMarker,
      markerEvidence: markerEvidence,
      probeOutcome: probeOutcome,
      markerFailure: markerFailure,
      ruleResult: ruleResult,
      noMarkerFailure: noMarkerFailure,
      elementFailure: elementFailure,
      openTagOf: openTagOf,
      markerFormat: function (value) { return MARKER_FORMAT.test(normalizeMarker(value)); },
      display: displayOf,
      style: styleValue,

      ruleState: function (selector) {
        var node = firstIn(ctx.mount || document, selector) || firstIn(document, selector);
        return { found: !!node, marker: node ? markerOf(node) : '', display: node ? displayOf(node) : '' };
      },
      extStyle: function (selector) {
        var node = firstIn(ctx.mount || document, selector);
        return {
          found: !!node,
          background: node ? styleValue(node, 'background-color') : '',
          marker: node ? markerOf(node) : '',
          display: node ? displayOf(node) : ''
        };
      },
      extContent: function (selector) {
        var node = firstIn(ctx.mount || document, selector);
        return {
          found: !!node,
          content: node ? styleValue(node, 'content') : '',
          marker: node ? markerOf(node) : ''
        };
      },
      extHas: function (selector) {
        var node = firstIn(ctx.mount || document, selector);
        return {
          found: !!node,
          display: node ? displayOf(node) : '',
          connected: node ? !!node.isConnected : false,
          marker: node ? markerOf(node) : ''
        };
      },
      rawCanary: function () {
        return {
          detected: state.detected,
          via: state.detectedVia,
          atMs: state.detectedAtMs,
          insertions: bucket('__canary__').count
        };
      }
    };
    return ctx;
  }

  function roleOf(node, def, parent) {
    if (parent && parent.getAttribute && parent.getAttribute('data-role') === 'A') { return 'A'; }
    if (parent && parent.getAttribute && parent.getAttribute('data-role') === 'ctl') { return 'ctl'; }
    return 'B';
  }

  /* ---------------------------------------------------------------- *
   * Scenario engine
   * ---------------------------------------------------------------- */

  function createResult(def) {
    return {
      id: def.id,
      page: pageId,
      kind: def.kind,
      title: def.title,
      expect: def.expect || '',
      verdict: 'PENDING',
      attribution: '',
      evidence: '',
      failure: null,
      needsRule: (def.needsRule || []).slice(),
      expectedHit: resultExpectedHit(def.expectedHit),
      verify: !!def.verify,
      info: !!def.info,
      attachedAt: def._attachedAt || null,
      phaseA: { status: 'n/a', snapshot: null, baseline: null, afterDetach: null, events: null, echoExternal: 0, note: '', elapsedMs: 0 },
      phaseB: {
        status: 'pending', snapshot: null, baseline: null, afterDetach: null, events: null,
        external: 0, controlExternal: 0, insertions: 0, elapsedMs: 0, windowMs: def.windowMs || WINDOW_MS
      },
      notes: [],
      timings: { startedAt: Date.now(), durationMs: 0 }
    };
  }

  function badgeClass(verdict) {
    if (verdict === 'PASS') { return 'ok'; }
    if (verdict === 'FAIL') { return 'err'; }
    if (verdict === 'NEEDS-RULE' || verdict === 'VERIFY' || verdict === 'SETUP') { return 'warn'; }
    return 'off';
  }

  function resultExpectedHit(lc) {
    if (!lc) { return null; }
    var host = location.hostname || 'HOST';
    return {
      rule: (lc.rule || []).map(function (rule) { return host + rule; }),
      element: lc.element || '',
      count: lc.count,
      pageObservable: lc.pageObservable !== false,
      scope: lc.scope || null,
      frame: lc.frame || null,
      note: lc.note || ''
    };
  }

  function renderCardState(def, result, label) {
    if (def._card) {
      def._card.className = 'scenario' + (label === 'RUNNING' ? ' running' : '') + (label === 'FAIL' ? ' failed' : '');
    }
    if (def._badge) {
      def._badge.className = 'badge ' + badgeClass(label);
      def._badge.textContent = label;
    }
    if (def._evidence) { def._evidence.textContent = result.evidence || '—'; }
    if (def._hint) { def._hint.hidden = label !== 'NEEDS-RULE'; }
    if (def._failureBox) {
      var failed = label === 'FAIL' && !!result.failure;
      def._failureBox.hidden = !failed;
      if (failed) {
        def._failureText = failureText(result.failure);
        def._failurePre.textContent = def._failureText;
        def._failureBox.open = true;
      } else {
        def._failureText = '';
        def._failurePre.textContent = '';
        def._failureBox.open = false;
      }
    }
    if (def._pre) {
      def._pre.textContent = JSON.stringify({
        verdict: result.verdict,
        attribution: result.attribution,
        evidence: result.evidence,
        failure: result.failure,
        expectedHit: result.expectedHit || null,
        notes: result.notes,
        phaseA: result.phaseA,
        phaseB: result.phaseB,
        timings: result.timings
      }, null, 2);
    }
  }

  function finalize(def, result, out) {
    result.verdict = (out && out.verdict) || result.verdict || 'PENDING';
    result.attribution = (out && out.attribution) || '';
    result.evidence = (out && out.evidence) || result.evidence || '';
    if (out && out.failure) { result.failure = out.failure; }
    if (out && out.note) { result.notes.push(out.note); }
    if (out && out.verify) { result.verify = true; }

    // Hard gates: nothing may PASS or FAIL without the page canary, and a
    // guard PASS additionally requires its same-task control.
    if (result.verdict === 'PASS' && !state.detected) {
      result.verdict = 'NOT DETECTED';
      result.attribution = 'page canary not detected';
    }
    if (result.verdict === 'PASS' && def.kind === 'guard' && !(result.phaseB.controlExternal >= 1)) {
      result.verdict = 'NOT DETECTED';
      result.attribution = 'same-task control was not reinserted';
    }
    if (result.verdict === 'FAIL' && !state.detected) {
      result.verdict = 'NOT DETECTED';
      result.attribution = 'page canary not detected';
    }

    if (result.verdict === 'FAIL' && !result.failure) {
      result.failure = {
        check: def.id + '/UNSPECIFIED',
        expected: 'no failure signature',
        actual: result.evidence || 'failure reported without structured details',
        selector: failureSelector(def),
        element: '',
        rule: failureRule(def),
        phase: 'B',
        atMs: Date.now() - result.timings.startedAt,
        baseline: '',
        detail: 'Harness fallback: this FAIL branch did not attach a structured failure.'
      };
    }
    if (result.verdict !== 'FAIL') { result.failure = null; }

    result.timings.durationMs = Date.now() - result.timings.startedAt;
    results.set(def.id, result);
    var check = result.failure ? result.failure.check : '';
    log('VERDICT', def.id, result.verdict + (result.attribution ? ' — ' + result.attribution : '') +
      (check ? ' [' + check + ']' : ''), {
      check: check || null,
      evidence: result.evidence
    });
    renderCardState(def, result, result.verdict);
    updatePageVerdict();
  }

  function safeVerdict(def, ctx, result) {
    try {
      return def.verdict ? (def.verdict(result, ctx) || {}) : { verdict: def.info ? 'INFO' : 'PENDING' };
    } catch (err) {
      log('ERROR', def.id, 'verdict: ' + errText(err));
      return { verdict: 'NOT DETECTED', attribution: 'harness error', evidence: 'error=' + errText(err) };
    }
  }

  function cleanupPageState() {
    try {
      if (document.activeElement && document.activeElement.blur) { document.activeElement.blur(); }
    } catch (err) { /* ignore */ }
    var dialogs = document.querySelectorAll('dialog[open]');
    for (var i = 0; i < dialogs.length; i++) {
      try { if (dialogs[i].close) { dialogs[i].close(); } else { dialogs[i].open = false; } } catch (err) { /* ignore */ }
    }
    var popovers = document.querySelectorAll('[popover]');
    for (var j = 0; j < popovers.length; j++) {
      try {
        if (popovers[j].matches && popovers[j].matches(':popover-open') && popovers[j].hidePopover) {
          popovers[j].hidePopover();
        }
      } catch (err) { /* ignore */ }
    }
  }

  function buildBait(def, ctx, role) {
    if (!def.build) { throw new Error('build() is not defined'); }
    var built = def.build(ctx, role);
    var node = built && built.node ? built.node : built;
    if (!node) { throw new Error('build() returned no node'); }
    if (!(built && built.attached)) {
      ownInsert(ctx.slot(role), node, null, def.id, role);
    }
    return node;
  }

  function startScenarioEvents(def, ctx, role, node) {
    if (!def.events) { return null; }
    var spec = null;
    try { spec = typeof def.events === 'function' ? def.events(ctx, role, node) : { types: def.events }; } catch (err) {
      log('ERROR', def.id, 'events: ' + errText(err));
      return null;
    }
    if (!spec || !spec.types) { return null; }
    return eventRecorder(spec.types, spec.target || ctx.mount || document, state.runSignal);
  }

  function setupBait(def, ctx, role, node) {
    if (!def.setup) { return Promise.resolve(); }
    try {
      return Promise.resolve(def.setup(ctx, role, node));
    } catch (err) {
      return Promise.reject(err);
    }
  }

  async function runPhaseA(def, ctx, result) {
    var started = nowMs();
    result.phaseA.status = 'running';
    var nodeA = buildBait(def, ctx, 'A');
    await setupBait(def, ctx, 'A', nodeA);
    if (def.settleMs) { await ctx.wait(def.settleMs); }
    result.phaseA.baseline = snapshotFor(def, ctx, result, nodeA, 'A-baseline');
    var eventsA = startScenarioEvents(def, ctx, 'A', nodeA);
    var mode = def.phaseA === 'park' ? 'park' : def.phaseA === 'rm' ? 'rm' : 'sync';

    if (mode === 'sync') {
      var entry = ctx.detach(nodeA, 'A');
      result.phaseA.afterDetach = snapshotFor(def, ctx, result, nodeA, 'A-after-detach');
      ctx.ownInsert(entry.target, nodeA, entry.next);
      result.phaseA.snapshot = snapshotFor(def, ctx, result, nodeA, 'A-after-reinsert');
      log('PHASE_A', def.id, 'A-sync detach → snapshot → reinsert → snapshot in one task; left attached');
    } else if (mode === 'park') {
      var parkEntry = ctx.detach(nodeA, 'A');
      result.phaseA.afterDetach = snapshotFor(def, ctx, result, nodeA, 'A-after-detach');
      await ctx.wait(PHASE_A_PARK_MS);
      ctx.ownInsert(parkEntry.target, nodeA, parkEntry.next);
      result.phaseA.snapshot = snapshotFor(def, ctx, result, nodeA, 'A-park');
      await ctx.wait(ECHO_SETTLE_MS);
      log('PHASE_A', def.id, 'A-park ' + PHASE_A_PARK_MS + ' ms, then echo settle ' + ECHO_SETTLE_MS + ' ms');
    } else {
      var rmEntry = ctx.detach(nodeA, 'A');
      result.phaseA.afterDetach = snapshotFor(def, ctx, result, nodeA, 'A-after-detach');
      ctx.ownInsert(rmEntry.target, nodeA, rmEntry.next);
      result.phaseA.snapshot = snapshotFor(def, ctx, result, nodeA, 'A-rm');
      ctx.detach(nodeA, 'A');
      await ctx.wait(ECHO_SETTLE_MS);
      log('PHASE_A', def.id, 'A-rm detach → insert → snapshot → remove; settle ' + ECHO_SETTLE_MS + ' ms');
    }
    if (eventsA) { result.phaseA.events = eventsA.counts; eventsA.stop(); }
    result.phaseA.status = 'done';
    result.phaseA.echoExternal = ctx.ext('A');
    result.phaseA.note = 'browser baseline; excluded from the Phase B verdict';
    result.phaseA.elapsedMs = nowMs() - started;
  }

  async function runOne(def) {
    var ctx = createContext(def, def._fixture);
    var result = createResult(def);
    ctx.result = result;
    results.set(def.id, result);
    renderCardState(def, result, 'RUNNING');
    log('SCENARIO_START', def.id, def.kind + ' · window ' + (def.windowMs || WINDOW_MS) + ' ms');

    var sampler = null;
    try {
      if (def.run) {
        await def.run(ctx, result);
      } else if (def.kind !== 'observation') {
        if (typeof def.phaseA === 'function') {
          await def.phaseA(ctx, result);
        } else if (def.phaseA && def.phaseA !== 'none') {
          await runPhaseA(def, ctx, result);
        }
        var nodeB = buildBait(def, ctx, 'B');
        await setupBait(def, ctx, 'B', nodeB);
        if (def.settleMs) { await ctx.wait(def.settleMs); }
        result.phaseB.baseline = snapshotFor(def, ctx, result, nodeB, 'B-baseline');
        if (def.kind === 'guard') { ctx.control(); }
        ctx.detach(nodeB, 'B');
        if (def.afterDetach) { await def.afterDetach(ctx, 'B', nodeB); }
        result.phaseB.afterDetach = snapshotFor(def, ctx, result, nodeB, 'B-after-detach');
        var eventsB = startScenarioEvents(def, ctx, 'B', nodeB);
        sampler = startSampler();
        var windowStart = nowMs();
        await wait(def.windowMs || WINDOW_MS, state.runSignal);
        sampler.stop();
        sampler = null;
        await wait(POST_WINDOW_SETTLE_MS, state.runSignal);
        result.phaseB.status = 'done';
        result.phaseB.elapsedMs = nowMs() - windowStart;
        result.phaseB.windowMs = def.windowMs || WINDOW_MS;
        result.phaseB.snapshot = snapshotFor(def, ctx, result, nodeB, 'B-final');
        result.phaseB.events = eventsB ? eventsB.counts : null;
        if (eventsB) { eventsB.stop(); }
        result.phaseB.external = ctx.ext('B');
        result.phaseB.controlExternal = ctx.ext('ctl');
        result.phaseB.insertions = externalInsertionsOf(nodeB);
        log('SNAPSHOT', def.id, 'Phase B snapshot after ' + result.phaseB.elapsedMs + ' ms; external=' + result.phaseB.external);
      }
      if (typeof nodeB !== 'undefined' && nodeB) { ctx.currentNode = nodeB; }
      var out = safeVerdict(def, ctx, result);
      finalize(def, result, out);
      if (def.exclusive) { cleanupPageState(); }
      return true;
    } catch (err) {
      if (sampler) { sampler.stop(); }
      if (isAbort(err)) {
        result.verdict = 'STOPPED';
        result.phaseB.status = 'stopped';
        result.notes.push('Stopped by user.');
        log('STOP', def.id, 'Scenario stopped');
        renderCardState(def, result, 'STOPPED');
        results.set(def.id, result);
        return false;
      }
      log('ERROR', def.id, errText(err));
      finalize(def, result, {
        verdict: 'NOT DETECTED',
        attribution: 'harness error',
        evidence: 'error=' + errText(err),
        note: 'The scenario threw before it could finish; see the event log.'
      });
      return false;
    }
  }

  async function runWave(list) {
    if (!list.length) { return true; }
    var windowMs = 0;
    for (var w = 0; w < list.length; w++) { windowMs = Math.max(windowMs, list[w].windowMs || WINDOW_MS); }
    var items = [];
    var aborted = false;

    try {
      for (var i = 0; i < list.length; i++) {
        var def = list[i];
        var ctx = createContext(def, def._fixture);
        var result = createResult(def);
        ctx.result = result;
        results.set(def.id, result);
        var item = { def: def, ctx: ctx, result: result, dead: false };
        items.push(item);
        renderCardState(def, result, 'RUNNING');
        log('SCENARIO_START', def.id, def.kind + ' · shared window ' + windowMs + ' ms');

        if (typeof def.phaseA === 'function') {
          try {
            await def.phaseA(ctx, result);
          } catch (err) {
            item.dead = true;
            log('ERROR', def.id, 'phase A: ' + errText(err));
            finalize(def, result, {
              verdict: 'NOT DETECTED', attribution: 'harness error',
              evidence: 'error=' + errText(err), note: 'Custom Phase A failed; see the event log.'
            });
          }
        } else if (def.phaseA && def.phaseA !== 'none') {
          try {
            var nodeA = buildBait(def, ctx, 'A');
            await setupBait(def, ctx, 'A', nodeA);
            if (def.settleMs) { await ctx.wait(def.settleMs); }
            result.phaseA.baseline = snapshotFor(def, ctx, result, nodeA, 'A-baseline');
            var eventsA = startScenarioEvents(def, ctx, 'A', nodeA);
            var aEntry = ctx.detach(nodeA, 'A');
            result.phaseA.afterDetach = snapshotFor(def, ctx, result, nodeA, 'A-after-detach');
            ctx.ownInsert(aEntry.target, nodeA, aEntry.next);
            result.phaseA.snapshot = snapshotFor(def, ctx, result, nodeA, 'A-after-reinsert');
            result.phaseA.events = eventsA ? eventsA.counts : null;
            if (eventsA) { eventsA.stop(); }
            result.phaseA.status = 'done';
            result.phaseA.echoExternal = ctx.ext('A');
            result.phaseA.note = 'browser baseline; excluded from the Phase B verdict';
            log('PHASE_A', def.id, 'A-sync detach → snapshot → reinsert → snapshot in one task; left attached');
          } catch (err) {
            item.dead = true;
            log('ERROR', def.id, 'phase A: ' + errText(err));
            finalize(def, result, {
              verdict: 'NOT DETECTED', attribution: 'harness error',
              evidence: 'error=' + errText(err), note: 'Phase A failed; see the event log.'
            });
          }
        }

        if (!item.dead) {
          try {
            item.nodeB = buildBait(def, ctx, 'B');
            await setupBait(def, ctx, 'B', item.nodeB);
            if (def.settleMs) { await ctx.wait(def.settleMs); }
            result.phaseB.baseline = snapshotFor(def, ctx, result, item.nodeB, 'B-baseline');
          } catch (err) {
            item.dead = true;
            log('ERROR', def.id, 'build: ' + errText(err));
            finalize(def, result, {
              verdict: 'NOT DETECTED', attribution: 'harness error',
              evidence: 'error=' + errText(err), note: 'Fixture build failed; see the event log.'
            });
          }
        }
      }

      var live = items.filter(function (item) { return !item.dead; });
      for (var k = 0; k < live.length; k++) {
        var liveItem = live[k];
        if (liveItem.def.kind === 'guard') { liveItem.ctx.control(); }
        liveItem.ctx.detach(liveItem.nodeB, 'B');
      }
      for (var m = 0; m < live.length; m++) {
        var detItem = live[m];
        if (detItem.def.afterDetach) { detItem.def.afterDetach(detItem.ctx, 'B', detItem.nodeB); }
        detItem.result.phaseB.afterDetach = snapshotFor(detItem.def, detItem.ctx, detItem.result, detItem.nodeB, 'B-after-detach');
        detItem.eventsB = startScenarioEvents(detItem.def, detItem.ctx, 'B', detItem.nodeB);
      }

      var sampler = startSampler();
      var started = nowMs();
      try {
        await wait(windowMs, state.runSignal);
        sampler.stop();
        await wait(POST_WINDOW_SETTLE_MS, state.runSignal);
      } catch (err) {
        sampler.stop();
        for (var s = 0; s < live.length; s++) {
          live[s].result.verdict = 'STOPPED';
          live[s].result.phaseB.status = 'stopped';
          renderCardState(live[s].def, live[s].result, 'STOPPED');
          results.set(live[s].def.id, live[s].result);
        }
        return false;
      }

      var elapsed = nowMs() - started;
      for (var f = 0; f < live.length; f++) {
        var fin = live[f];
        fin.result.phaseB.status = 'done';
        fin.result.phaseB.elapsedMs = elapsed;
        fin.result.phaseB.windowMs = windowMs;
        fin.result.phaseB.snapshot = snapshotFor(fin.def, fin.ctx, fin.result, fin.nodeB, 'B-final');
        fin.result.phaseB.events = fin.eventsB ? fin.eventsB.counts : null;
        if (fin.eventsB) { fin.eventsB.stop(); }
        fin.result.phaseB.external = fin.ctx.ext('B');
        fin.result.phaseB.controlExternal = fin.ctx.ext('ctl');
        fin.result.phaseB.insertions = externalInsertionsOf(fin.nodeB);
        log('SNAPSHOT', fin.def.id, 'Phase B snapshot after ' + elapsed + ' ms; external=' + fin.result.phaseB.external);
        fin.ctx.currentNode = fin.nodeB;
        finalize(fin.def, fin.result, safeVerdict(fin.def, fin.ctx, fin.result));
        if (fin.def.exclusive) { cleanupPageState(); }
      }
      return true;
    } catch (err) {
      if (isAbort(err)) {
        for (var a = 0; a < items.length; a++) {
          if (items[a].result.verdict === 'PENDING' || items[a].result.verdict === 'RUNNING') {
            items[a].result.verdict = 'STOPPED';
            renderCardState(items[a].def, items[a].result, 'STOPPED');
          }
        }
        return false;
      }
      log('ERROR', null, 'wave: ' + errText(err));
      aborted = true;
      return false;
    }
  }

  async function runAttachedWave(list) {
    if (!list.length) { return true; }
    var windowMs = 0;
    for (var i = 0; i < list.length; i++) { windowMs = Math.max(windowMs, list[i].windowMs || WINDOW_MS); }
    var contexts = [];

    for (var j = 0; j < list.length; j++) {
      var def = list[j];
      var ctx = createContext(def, def._fixture);
      var result = createResult(def);
      ctx.result = result;
      results.set(def.id, result);
      result.phaseB.status = 'running';
      result.phaseB.baseline = snapshotFor(def, ctx, result, def._baitNode, 'B-baseline');
      contexts.push({ def: def, ctx: ctx, result: result });
      renderCardState(def, result, 'RUNNING');
      log('SCENARIO_START', def.id, 'attached scan; shared window ' + windowMs + ' ms');
    }

    var sampler = startSampler();
    var started = nowMs();
    try {
      await wait(windowMs, state.runSignal);
      sampler.stop();
      await wait(POST_WINDOW_SETTLE_MS, state.runSignal);
    } catch (err) {
      sampler.stop();
      for (var k = 0; k < contexts.length; k++) {
        var stopped = contexts[k].result;
        stopped.verdict = 'STOPPED';
        stopped.phaseB.status = 'stopped';
        renderCardState(contexts[k].def, stopped, 'STOPPED');
        results.set(contexts[k].def.id, stopped);
      }
      return false;
    }

    var elapsed = nowMs() - started;
    for (var m = 0; m < contexts.length; m++) {
      var item = contexts[m];
      item.result.phaseB.status = 'done';
      item.result.phaseB.elapsedMs = elapsed;
      item.result.phaseB.windowMs = windowMs;
      item.result.phaseB.events = { samples: sampler.samples.length, frames: sampler.frameGaps.length };
      item.result.phaseB.snapshot = snapshotFor(item.def, item.ctx, item.result, item.def._baitNode, 'B-final');
      item.result.phaseB.external = item.ctx.ext('B');
      item.result.phaseB.controlExternal = item.ctx.ext('ctl');
      item.ctx.currentNode = item.def._baitNode;
      finalize(item.def, item.result, safeVerdict(item.def, item.ctx, item.result));
    }
    return true;
  }

  function currentResults() {
    var out = [];
    for (var i = 0; i < defs.length; i++) {
      var result = results.get(defs[i].id);
      if (result) { out.push(result); }
    }
    return out;
  }

  function countVerdicts(list) {
    var counts = {
      total: list.length, pass: 0, fail: 0, notDetected: 0, skip: 0,
      needsRule: 0, setup: 0, verify: 0, info: 0
    };
    for (var i = 0; i < list.length; i++) {
      switch (list[i].verdict) {
        case 'PASS': counts.pass++; break;
        case 'FAIL': counts.fail++; break;
        case 'NOT DETECTED': counts.notDetected++; break;
        case 'SKIP': counts.skip++; break;
        case 'NEEDS-RULE': counts.needsRule++; break;
        case 'SETUP': counts.setup++; break;
        case 'VERIFY': counts.verify++; break;
        // NO ACTIVITY is an observation: it is counted with INFO and can never
        // be PASS. It still blocks a page PASS because silence is not proof.
        case 'NO ACTIVITY': counts.info++; break;
        case 'INFO': counts.info++; break;
        default: break;
      }
    }
    return counts;
  }

  function pageHeadline(list) {
    if (!list.length) { return { verdict: 'INCONCLUSIVE', text: 'No results yet.' }; }
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].verdict === 'FAIL') {
        return { verdict: 'FAIL', text: 'FAIL — at least one scenario reports real damage.' };
      }
    }
    if (!state.detected) {
      return {
        verdict: 'INCONCLUSIVE',
        text: 'INCONCLUSIVE — the counter was not detected; results are page-side proxies only.'
      };
    }
    var blocking = ['NOT DETECTED', 'SKIP', 'NEEDS-RULE', 'SETUP', 'NO ACTIVITY', 'VERIFY', 'STOPPED', 'PENDING', 'RUNNING'];
    for (i = 0; i < list.length; i++) {
      if (blocking.indexOf(list[i].verdict) !== -1) {
        return {
          verdict: 'PARTIAL',
          text: 'PARTIAL — the counter is detected, but some scenarios need rules or an unsettled claim.'
        };
      }
    }
    // INFO observations are reported but do not block the page verdict.
    return { verdict: 'PASS', text: 'PASS — every applicable gate passed.' };
  }

  function headlineClass(verdict) {
    if (verdict === 'PASS') { return 'ok'; }
    if (verdict === 'FAIL') { return 'err'; }
    if (verdict === 'PARTIAL') { return 'warn'; }
    return 'off';
  }

  function countsText(counts) {
    return counts.total + ' total · ' + counts.pass + ' pass · ' + counts.fail + ' fail · ' +
      counts.notDetected + ' not detected · ' + counts.needsRule + ' needs rule · ' +
      (counts.setup || 0) + ' setup · ' + counts.verify + ' verify · ' + counts.skip + ' skip · ' +
      counts.info + ' info';
  }

  function updatePageVerdict() {
    var list = currentResults();
    var headline = pageHeadline(list);
    var node = $('page-verdict');
    if (node) {
      node.className = 'headline ' + headlineClass(headline.verdict);
      node.textContent = headline.text;
    }
    setText($('page-counts'), countsText(countVerdicts(list)));
  }

  function updateProgress(done, total) {
    var bar = $('suite-progress');
    if (bar) {
      bar.max = Math.max(total, 1);
      bar.value = Math.min(done, Math.max(total, 1));
    }
    setText($('progress-text'), done + ' / ' + total);
  }

  function setRunButtons(active) {
    var runButton = $('run-suite');
    var stopButton = $('stop-suite');
    if (runButton) {
      runButton.disabled = active || state.locked;
      runButton.textContent = state.locked
        ? 'Reload to run again'
        : (pageId === 'index' ? 'Run E suite' : 'Run all');
    }
    if (stopButton) { stopButton.disabled = !active; }
    setText($('run-hint'), state.locked
      ? 'One passive run per page load. Reload to run again.'
      : 'One passive run per page load; reload between runs.');
  }

  async function runAll() {
    if (state.running) { return; }
    if (state.locked) {
      log('INFO', null, 'Reload required: one passive run per page load');
      return;
    }
    state.running = true;
    state.locked = true;
    state.stopped = false;
    state.runId++;
    state.runAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    state.runSignal = state.runAbort ? state.runAbort.signal : null;
    state.startedAt = Date.now();
    state.finishedAt = 0;
    stopShadowObservers();
    stopResizeProbes();
    setRunButtons(true);
    updateProgress(0, defs.length);
    log('RUN_START', null, 'Passive run started: ' + defs.length + ' scenarios, page=' + pageId);

    if (!state.detected && canary.status === 'checking') {
      await waitForDetection(DETECT_WINDOW_MS);
    }

    var list = defs.slice();
    var aborted = false;
    var index = 0;

    try {
      while (index < list.length) {
        if (state.stopped || aborted) { break; }
        var def = list[index];
        if (def.interactive) {
          var interactiveResult = createResult(def);
          interactiveResult.verdict = 'SKIP';
          interactiveResult.evidence = 'requires a click (post-run interactive)';
          interactiveResult.notes.push('This card runs only from its own button.');
          results.set(def.id, interactiveResult);
          renderCardState(def, interactiveResult, 'SKIP');
          index++;
          updateProgress(index, list.length);
          continue;
        }
        if (def.kind === 'attached' && !def.exclusive) {
          var attached = [];
          while (index < list.length && list[index].kind === 'attached' &&
            !list[index].exclusive && attached.length < BATCH_SIZE) {
            attached.push(list[index]);
            index++;
          }
          var ok = await runAttachedWave(attached);
          if (!ok) { aborted = true; break; }
        } else if (!def.run && !def.exclusive && def.kind !== 'observation' &&
          (def.kind === 'filtered' || def.kind === 'unfiltered' || def.kind === 'guard')) {
          var wave = [];
          while (index < list.length && !list[index].run && !list[index].exclusive &&
            list[index].kind !== 'attached' && list[index].kind !== 'observation' &&
            (list[index].kind === 'filtered' || list[index].kind === 'unfiltered' || list[index].kind === 'guard') &&
            wave.length < BATCH_SIZE) {
            wave.push(list[index]);
            index++;
          }
          var waveOk = await runWave(wave);
          if (!waveOk) { aborted = true; break; }
        } else {
          var oneOk = await runOne(def);
          index++;
          if (!oneOk && state.stopped) { aborted = true; break; }
        }
        updateProgress(index, list.length);
      }
    } catch (err) {
      log('ERROR', null, 'run loop: ' + errText(err));
    } finally {
      for (var i = 0; i < list.length; i++) {
        if (!results.has(list[i].id)) {
          var pending = createResult(list[i]);
          pending.verdict = 'PENDING';
          results.set(list[i].id, pending);
        }
      }
      state.finishedAt = Date.now();
      state.running = false;
      if (state.runAbort) { try { state.runAbort.abort(); } catch (err) { /* already aborted */ } }
      stopShadowObservers();
      stopResizeProbes();
      updateProgress(state.stopped || aborted ? index : list.length, list.length);
      updatePageVerdict();
      var status = publish();
      state.publishStatus = status;
      log('INFO', null, 'Run finished; storage=' + status + (state.stopped ? '; stopped early' : ''));
      renderHub();
      renderPageReport();
      updatePublishBadge();
      setRunButtons(false);
    }
  }

  async function runSingle(id) {
    if (state.running) { return; }
    var def = defById[id];
    if (!def) {
      log('INFO', null, 'Unknown scenario id: ' + id);
      return;
    }
    if (state.locked && !def.interactive) {
      log('INFO', null, 'Reload required: one passive run per page load');
      return;
    }
    state.running = true;
    state.locked = true;
    state.stopped = false;
    state.runId++;
    state.runAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    state.runSignal = state.runAbort ? state.runAbort.signal : null;
    state.startedAt = Date.now();
    stopShadowObservers();
    stopResizeProbes();
    setRunButtons(true);
    log('RUN_START', null, 'Single-scenario run: ' + id);
    try {
      if (!state.detected && canary.status === 'checking') { await waitForDetection(DETECT_WINDOW_MS); }
      if (def.kind === 'attached') { await runAttachedWave([def]); } else { await runOne(def); }
    } finally {
      state.finishedAt = Date.now();
      state.running = false;
      if (state.runAbort) { try { state.runAbort.abort(); } catch (err) { /* already aborted */ } }
      stopShadowObservers();
      stopResizeProbes();
      updateProgress(1, 1);
      updatePageVerdict();
      state.publishStatus = publish();
      renderHub();
      renderPageReport();
      updatePublishBadge();
      setRunButtons(false);
    }
  }

  function stop() {
    if (!state.running) { return; }
    state.stopped = true;
    log('STOP', null, 'Stop requested; the current scenario is marked STOPPED');
    if (state.runAbort) { try { state.runAbort.abort(); } catch (err) { /* already aborted */ } }
    setRunButtons(false);
  }

  /* ---------------------------------------------------------------- *
   * Page payload, persistence and hub aggregation (spec §4.9)
   * ---------------------------------------------------------------- */

  function buildPagePayload() {
    var list = currentResults();
    var counts = countVerdicts(list);
    var headline = pageHeadline(list);
    var rules = [];
    for (var i = 0; i < (pageMeta.rules || []).length; i++) {
      rules.push('HOST' + pageMeta.rules[i]);
    }
    return {
      schema: SCHEMA_PAGE,
      version: VERSION,
      page: { id: page.id, title: page.title, url: page.url },
      ranAt: state.startedAt || null,
      finishedAt: state.finishedAt || null,
      durationMs: state.startedAt && state.finishedAt ? state.finishedAt - state.startedAt : 0,
      counter: {
        detected: state.detected,
        detectedAtMs: state.detectedAtMs,
        protocol: location.protocol
      },
      headline: { verdict: headline.verdict, text: headline.text },
      counts: counts,
      scenarios: list.map(function (result) {
        return {
          id: result.id, title: result.title, verdict: result.verdict,
          attribution: result.attribution, evidence: result.evidence,
          failure: result.failure || null,
          expectedHit: result.expectedHit || null
        };
      }),
      rules: rules,
      stopped: !!state.stopped
    };
  }

  function storageAvailable() {
    try {
      var probe = '__csshc_probe__';
      localStorage.setItem(probe, '1');
      localStorage.removeItem(probe);
      return true;
    } catch (err) {
      return false;
    }
  }

  function publish() {
    if (!storageAvailable()) { return 'localStorage unavailable'; }
    try {
      localStorage.setItem(STORAGE_PREFIX + page.id, JSON.stringify(buildPagePayload()));
      return 'published';
    } catch (err) {
      var quota = err && (err.name === 'QuotaExceededError' || err.code === 22);
      log('ERROR', null, 'publish failed: ' + errText(err));
      return quota ? 'quota exceeded' : 'localStorage unavailable';
    }
  }

  function readPage(id) {
    try {
      var raw = localStorage.getItem(STORAGE_PREFIX + id);
      if (!raw) { return { id: id, status: 'missing', data: null }; }
      var data = JSON.parse(raw);
      if (!data || data.schema !== SCHEMA_PAGE || !data.page || data.page.id !== id) {
        return { id: id, status: 'corrupt', data: null };
      }
      return { id: id, status: 'ok', data: data };
    } catch (err) {
      return { id: id, status: 'corrupt', data: null, error: errText(err) };
    }
  }

  function readAll() {
    var pages = [];
    for (var i = 0; i < PAGES.length; i++) { pages.push(readPage(PAGES[i].id)); }
    var orphans = [];
    try {
      for (var j = 0; j < localStorage.length; j++) {
        var key = localStorage.key(j);
        if (key && key.indexOf(STORAGE_PREFIX) === 0) {
          var id = key.slice(STORAGE_PREFIX.length);
          if (!PAGE_MAP[id]) { orphans.push(id); }
        }
      }
    } catch (err) { /* storage blocked */ }
    return { pages: pages, orphans: orphans, available: storageAvailable() };
  }

  function clearResults() {
    var removed = 0;
    for (var i = 0; i < PAGES.length; i++) {
      try {
        if (localStorage.getItem(STORAGE_PREFIX + PAGES[i].id) !== null) {
          localStorage.removeItem(STORAGE_PREFIX + PAGES[i].id);
          removed++;
        }
      } catch (err) { /* storage blocked */ }
    }
    return removed;
  }

  function hubOverall(all) {
    var withData = [];
    for (var i = 0; i < all.pages.length; i++) {
      if (all.pages[i].data) { withData.push(all.pages[i]); }
    }
    if (!withData.length) {
      return { verdict: 'INCONCLUSIVE', text: 'INCONCLUSIVE — no page has published results yet.' };
    }
    for (var f = 0; f < withData.length; f++) {
      if (withData[f].data.headline && withData[f].data.headline.verdict === 'FAIL') {
        return { verdict: 'FAIL', text: 'FAIL — at least one page reports real damage.' };
      }
    }
    var indexRow = null;
    for (var x = 0; x < all.pages.length; x++) {
      if (all.pages[x].id === 'index') { indexRow = all.pages[x]; }
    }
    if (!indexRow || !indexRow.data || !indexRow.data.counter || !indexRow.data.counter.detected) {
      return {
        verdict: 'INCONCLUSIVE',
        text: 'INCONCLUSIVE — the hub canary is not detected, so per-page results cannot be trusted.'
      };
    }
    var missing = [];
    for (var m = 0; m < all.pages.length; m++) {
      if (!all.pages[m].data) { missing.push(all.pages[m].id); }
    }
    if (missing.length) {
      return { verdict: 'PARTIAL', text: 'PARTIAL — missing pages: ' + missing.join(', ') + '.' };
    }
    for (var p = 0; p < withData.length; p++) {
      if (!withData[p].data.headline || withData[p].data.headline.verdict !== 'PASS') {
        return {
          verdict: 'PARTIAL',
          text: 'PARTIAL — the counter is detected, but some pages are not PASS.'
        };
      }
    }
    return { verdict: 'PASS', text: 'PASS — all eight pages passed.' };
  }

  function combinedExport() {
    var all = readAll();
    var pages = {};
    var missing = [];
    for (var i = 0; i < all.pages.length; i++) {
      var row = all.pages[i];
      if (row.data) { pages[row.id] = row.data; } else { missing.push(row.id); }
    }
    return {
      schema: SCHEMA_HUB,
      generatedAt: Date.now(),
      hub: { detected: state.detected, verdict: hubOverall(all).verdict },
      pages: pages,
      missing: missing,
      orphans: all.orphans
    };
  }

  function summary() { return combinedExport(); }

  /* ---------------------------------------------------------------- *
   * Hub UI
   * ---------------------------------------------------------------- */

  function initHub() {
    var tbody = $('summary-body');
    if (!tbody) { return; }
    if (!state.hubReady) {
      for (var i = 0; i < PAGES.length; i++) {
        var meta = PAGES[i];
        var tr = document.createElement('tr');
        tr.setAttribute('data-page-id', meta.id);

        var tdPage = document.createElement('td');
        var link = create('a', null, meta.title);
        link.href = meta.file;
        tdPage.appendChild(link);
        var sub = create('div', 'sub', meta.file);
        tdPage.appendChild(sub);

        var tdArea = create('td', null, meta.area || '—');
        var tdRun = create('td', 'mono', '—');
        var tdCounter = document.createElement('td');
        var counterBadge = create('span', 'badge off', '—');
        tdCounter.appendChild(counterBadge);
        var tdVerdict = document.createElement('td');
        var verdictBadge = create('span', 'badge off', 'not run');
        tdVerdict.appendChild(verdictBadge);
        var tdCounts = create('td', 'sub', '—');
        var tdLink = document.createElement('td');
        var open = create('a', null, 'open');
        open.href = meta.file;
        tdLink.appendChild(open);

        tr.appendChild(tdPage);
        tr.appendChild(tdArea);
        tr.appendChild(tdRun);
        tr.appendChild(tdCounter);
        tr.appendChild(tdVerdict);
        tr.appendChild(tdCounts);
        tr.appendChild(tdLink);
        tbody.appendChild(tr);

        hubRows.set(meta.id, {
          run: tdRun, counter: counterBadge, verdict: verdictBadge, counts: tdCounts
        });
      }
      state.hubReady = true;
    }

    var chipHost = $('hub-chips');
    if (chipHost && !state.hubChipsReady) {
      for (var c = 0; c < PAGES.length; c++) {
        var chip = create('span', 'chip');
        var id = create('span', 'chip-id', PAGES[c].id);
        var verdict = create('span', 'chip-verdict', 'not run');
        chip.appendChild(id);
        chip.appendChild(verdict);
        chipHost.appendChild(chip);
        hubChips.set(PAGES[c].id, { chip: chip, verdict: verdict });
      }
      state.hubChipsReady = true;
    }

    renderHub();
  }

  function renderHub() {
    if (!state.hubReady) { return; }
    var all = readAll();
    for (var i = 0; i < all.pages.length; i++) {
      var row = all.pages[i];
      var cells = hubRows.get(row.id);
      if (!cells) { continue; }
      var data = row.data;
      setText(cells.run, data ? stamp(data.ranAt || data.finishedAt) : (row.status === 'corrupt' ? 'corrupt' : '—'));

      var detected = !!(data && data.counter && data.counter.detected);
      cells.counter.className = 'badge ' + (data ? (detected ? 'ok' : 'off') : 'off');
      setText(cells.counter, data ? (detected ? 'detected' : 'not detected') : '—');

      var verdict = data && data.headline ? data.headline.verdict : (row.status === 'corrupt' ? 'CORRUPT' : 'not run');
      cells.verdict.className = 'badge ' + (verdict === 'PASS' ? 'ok' : verdict === 'FAIL' ? 'err' : verdict === 'not run' || verdict === 'CORRUPT' ? 'off' : 'warn');
      setText(cells.verdict, verdict);

      setText(cells.counts, data && data.counts ? countsText(data.counts) : '—');

      var chip = hubChips.get(row.id);
      if (chip) {
        chip.verdict.textContent = verdict;
        chip.chip.className = 'chip' + (verdict === 'PASS' ? ' chip-pass' : '');
      }
    }
    setText($('summary-orphans'), all.orphans.length
      ? 'Orphan result keys (unknown page ids): ' + all.orphans.join(', ')
      : 'No orphan result keys.');
    if (!all.available) { setText($('summary-orphans'), 'localStorage is unavailable in this context; results cannot persist.'); }

    var overall = hubOverall(all);
    var headline = $('hub-headline');
    if (headline) {
      headline.className = 'headline ' + headlineClass(overall.verdict);
      headline.textContent = overall.text;
    }
    setText($('summary-refreshed'), 'Last refresh: ' + new Date().toLocaleTimeString());
    var combined = combinedExport();
    var pre = $('hub-json-pre');
    if (pre) { pre.textContent = JSON.stringify(combined, null, 2); }
  }

  /* ---------------------------------------------------------------- *
   * Copy helpers
   * ---------------------------------------------------------------- */

  function copyText(text, label) {
    setText($('copy-status'), 'Copying ' + (label || 'text') + '…');
    var done = function (ok) {
      setText($('copy-status'), ok
        ? 'Copied ' + (label || 'text') + ' to the clipboard.'
        : 'Clipboard blocked; the text is shown below to copy.');
      if (!ok) {
        var fallback = $('copy-fallback');
        if (fallback) {
          if ('value' in fallback) { fallback.value = text; } else { fallback.textContent = text; }
          show(fallback, true);
        }
      }
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).then(function () { done(true); return true; })
          .catch(function () { done(false); return false; });
      }
    } catch (err) { /* fall through */ }
    done(false);
    return Promise.resolve(false);
  }

  function renderRules() {
    var hostname = location.hostname || 'HOST';
    setText($('rule-host'), hostname);
    setText($('setup-rule-host'), hostname);

    var setupGroups = pageId === 'index' ? [PAGES[0]] : [pageMeta];
    var setupRules = [];
    for (var g = 0; g < setupGroups.length; g++) {
      for (var r = 0; r < setupGroups[g].rules.length; r++) {
        setupRules.push(setupGroups[g].rules[r]);
      }
    }
    setText($('setup-rule-count'), setupRules.length);

    var setupHost = $('setup-rules');
    if (setupHost) {
      var setupBox = create('div', 'rulelist setup-rulelist');
      var setupList = document.createElement('ul');
      for (var s = 0; s < setupRules.length; s++) {
        appendRuleItem(hostname, setupRules[s], setupList);
      }
      setupBox.appendChild(setupList);
      setupHost.appendChild(setupBox);
      if (pageId !== 'index') {
        setupHost.appendChild(create('p', 'sub',
          'Canary detection works without any rule: the page raw canary is unfiltered and needs no AdGuard rule. The rules above only exercise the positive and scenario-specific paths.'));
      }
    }

    var copyAll = $('copy-all-rules');
    if (copyAll) {
      copyAll.textContent = 'Copy ALL rules (' + ALL_RULES.length + ')';
      if (!copyAll._csshcWired) {
        copyAll._csshcWired = true;
        copyAll.addEventListener('click', function () {
          var button = this;
          var label = 'Copy ALL rules (' + ALL_RULES.length + ')';
          var text = ALL_RULES.map(function (rule) { return hostname + rule; }).join('\n');
          copyText(text, 'all rules').then(function (ok) {
            button.textContent = ok ? 'Copied ALL rules (' + ALL_RULES.length + ')' : 'See fallback';
            setTimeout(function () { button.textContent = label; }, 1800);
          });
        });
      }
    }

    var pageCopy = $('copy-page-rules');
    if (copyAll && copyAll.parentNode && !pageCopy) {
      pageCopy = create('button', 'ghost', 'Only this page (' + setupRules.length + ')');
      pageCopy.type = 'button';
      pageCopy.id = 'copy-page-rules';
      copyAll.parentNode.insertBefore(pageCopy, copyAll.nextSibling);
    }
    if (pageCopy && !pageCopy._csshcWired) {
      pageCopy._csshcWired = true;
      pageCopy.addEventListener('click', function () {
        var button = this;
        var label = 'Only this page (' + setupRules.length + ')';
        var text = setupRules.map(function (rule) { return hostname + rule; }).join('\n');
        copyText(text, 'page rules').then(function (ok) {
          button.textContent = ok ? 'Copied page rules' : 'See fallback';
          setTimeout(function () { button.textContent = label; }, 1800);
        });
      });
    }

    var setupNote = $('setup-all-note');
    if (!setupNote && copyAll && copyAll.parentNode && copyAll.parentNode.parentNode) {
      setupNote = create('p', 'sub setup-all-note',
        'One paste is safe: every rule targets a class or slug that exists only on its own page, so rules for other pages match nothing; the raw canary needs no rule, and ##.csshc-canary only exists on the hub. Use “Only this page” for narrow, retry-sensitive runs such as M01. HOST##body is never included; do not add it.');
      setupNote.id = 'setup-all-note';
      var setupParent = copyAll.parentNode.parentNode;
      setupParent.insertBefore(setupNote, copyAll.parentNode.nextSibling);
    }

    var reference = $('rules-groups');
    if (reference) {
      for (var i = 0; i < PAGES.length; i++) {
        var meta = PAGES[i];
        var details = document.createElement('details');
        details.className = 'rulelist';
        details.appendChild(create('summary', null, meta.file + ' — ' + meta.ids));
        var list = document.createElement('ul');
        for (var j = 0; j < meta.rules.length; j++) {
          appendRuleItem(hostname, meta.rules[j], list);
        }
        details.appendChild(list);
        reference.appendChild(details);
      }
    }
  }

  function appendRuleItem(hostname, suffix, list) {
    var rule = hostname + suffix;
    var li = document.createElement('li');
    var code = create('code', null, rule);
    var button = create('button', 'ghost tiny', 'Copy');
    button.type = 'button';
    button.setAttribute('data-rule', rule);
    button.addEventListener('click', function () {
      var self = this;
      copyText(self.getAttribute('data-rule'), 'rule').then(function (ok) {
        self.textContent = ok ? 'Copied' : 'See fallback';
        setTimeout(function () { self.textContent = 'Copy'; }, 1500);
      });
    });
    li.appendChild(code);
    li.appendChild(button);
    list.appendChild(li);
  }

  function ruleDisplay(hostname, suffix) {
    var rules = pageId === 'index' ? PAGES[0].rules : pageMeta.rules;
    for (var i = 0; i < rules.length; i++) {
      var rule = rules[i];
      if (rule === suffix || rule === '##' + suffix || rule.indexOf(suffix) === 0) {
        return hostname + rule;
      }
    }
    if (suffix.indexOf('##') === 0 || suffix.indexOf('#$#') === 0 ||
        suffix.indexOf('#$?#') === 0 || suffix.indexOf('#?#') === 0) {
      return hostname + suffix;
    }
    return hostname + '##' + suffix;
  }

  function initNav() {
    if (pageId === 'index') { return; }
    var container = document.querySelector('.container');
    if (!container || container.querySelector('.nav')) { return; }
    var position = -1;
    for (var i = 0; i < PAGES.length; i++) {
      if (PAGES[i].id === pageId) { position = i; }
    }
    var nav = create('div', 'nav');
    var left = create('div', 'nav-links');
    var hub = create('a', null, '← Hub');
    hub.href = 'index.html';
    left.appendChild(hub);
    nav.appendChild(left);
    nav.appendChild(create('span', 'nav-title', page.title));
    var right = create('div', 'nav-links');
    if (position > 0) {
      var prev = PAGES[position - 1];
      var prevLink = create('a', null, '← ' + prev.title);
      prevLink.href = prev.file;
      right.appendChild(prevLink);
    }
    if (position >= 0 && position < PAGES.length - 1) {
      var next = PAGES[position + 1];
      var nextLink = create('a', null, next.title + ' →');
      nextLink.href = next.file;
      right.appendChild(nextLink);
    }
    nav.appendChild(right);
    container.insertBefore(nav, container.firstChild);
  }

  function renderPageReport() {
    var pre = $('page-json-pre');
    if (!pre) { return; }
    pre.textContent = JSON.stringify(buildPagePayload(), null, 2);
  }

  function updatePublishBadge() {
    var badge = $('publish-badge');
    if (!badge) { return; }
    var status = state.publishStatus;
    if (status === 'published') {
      badge.className = 'badge ok';
      badge.textContent = 'published';
      return;
    }
    if (status === 'localStorage unavailable' || status === 'quota exceeded') {
      badge.className = 'badge err';
      badge.textContent = status;
      return;
    }
    var stored = readPage(page.id);
    if (stored.data) {
      badge.className = 'badge ok';
      badge.textContent = 'published';
    } else {
      badge.className = 'badge off';
      badge.textContent = 'not published';
    }
  }

  /* ---------------------------------------------------------------- *
   * Card rendering and controls
   * ---------------------------------------------------------------- */

  function renderCards() {
    var host = $('scenarios');
    if (!host) { return; }
    for (var i = 0; i < defs.length; i++) {
      var def = defs[i];
      var card = document.createElement('article');
      card.className = 'scenario';
      card.setAttribute('data-sid', def.id);

      var head = create('div', 'scenario-head');
      var title = create('div', 'scenario-title');
      title.appendChild(create('span', 'sid', def.id));
      title.appendChild(create('span', 'name', def.title));
      var badge = create('span', 'badge off', 'PENDING');
      head.appendChild(title);
      head.appendChild(badge);
      card.appendChild(head);

      if (def.expect) { card.appendChild(create('p', 'expect', def.expect)); }
      if (def.note) { card.appendChild(create('p', 'scenario-note', def.note)); }

      var evidence = create('code', 'evidence', '—');
      card.appendChild(evidence);

      var hint = null;
      if (def.needsRule && def.needsRule.length) {
        var ruleHost = location.hostname || 'HOST';
        hint = create('div', 'needs-rule-hint');
        hint.hidden = true;
        hint.appendChild(create('strong', null, 'Add: '));
        for (var r = 0; r < def.needsRule.length; r++) {
          if (r) { hint.appendChild(document.createTextNode(' · ')); }
          hint.appendChild(create('code', null, ruleDisplay(ruleHost, def.needsRule[r])));
        }
        hint.appendChild(document.createTextNode(' '));
        var rulesLink = create('a', null, '↑ rules');
        rulesLink.href = '#setup';
        hint.appendChild(rulesLink);
        card.appendChild(hint);
      }

      var failureBox = document.createElement('details');
      failureBox.className = 'failure-details';
      failureBox.hidden = true;
      failureBox.appendChild(create('summary', null, 'What failed'));
      var failurePre = create('pre', 'failure-fields', '');
      failureBox.appendChild(failurePre);
      var failureButton = create('button', 'ghost tiny', 'Copy failure details');
      failureButton.type = 'button';
      let currentDef = def;
      failureButton.addEventListener('click', function () {
        var self = this;
        copyText(currentDef._failureText || '', 'failure details').then(function (ok) {
          self.textContent = ok ? 'Copied failure details' : 'See fallback';
          setTimeout(function () { self.textContent = 'Copy failure details'; }, 1500);
        });
      });
      failureBox.appendChild(failureButton);
      card.appendChild(failureBox);

      if (def.fixture || def.build) {
        var fixture = create('div', 'fixture');
        fixture.setAttribute('data-label', def.kind === 'attached' ? 'attached fixture' : 'fixture');
        card.appendChild(fixture);
        def._fixture = fixture;
        if (def.fixture) {
          var ctx = createContext(def, fixture);
          try {
            var node = def.fixture(ctx);
            if (node) {
              ownInsert(fixture, node, null, def.id, 'B');
              def._baitNode = node;
              def._attachedAt = nowMs();
            }
          } catch (err) {
            log('ERROR', def.id, 'fixture: ' + errText(err));
          }
        }
      }

      var details = document.createElement('details');
      details.appendChild(create('summary', null, 'Evidence and snapshot'));
      var pre = create('pre', null, 'not run yet');
      details.appendChild(pre);
      card.appendChild(details);

      host.appendChild(card);
      def._card = card;
      def._badge = badge;
      def._evidence = evidence;
      def._hint = hint;
      def._failureBox = failureBox;
      def._failurePre = failurePre;
      def._failureText = '';
      def._pre = pre;
      if (def.postRender) {
        try { def.postRender(def, card); } catch (err) { log('ERROR', def.id, 'postRender: ' + errText(err)); }
      }
    }
  }

  function wireControls() {
    var runButton = $('run-suite');
    if (runButton) { runButton.addEventListener('click', function () { runAll(); }); }
    var stopButton = $('stop-suite');
    if (stopButton) { stopButton.addEventListener('click', stop); }
    var copyPage = $('copy-page-json');
    if (copyPage) {
      copyPage.addEventListener('click', function () {
        copyText(JSON.stringify(buildPagePayload(), null, 2), 'page report');
      });
    }
    var copyAll = $('copy-all');
    if (copyAll) {
      copyAll.addEventListener('click', function () {
        copyText(JSON.stringify(combinedExport(), null, 2), 'combined results');
      });
    }
    var clearButton = $('clear-all');
    if (clearButton) {
      clearButton.addEventListener('click', function () {
        if (!state.clearArmed) {
          state.clearArmed = true;
          clearButton.textContent = 'Clear all results (click again)';
          clearTimeout(state.clearTimer);
          state.clearTimer = setTimeout(function () {
            state.clearArmed = false;
            clearButton.textContent = 'Clear all results';
          }, 4000);
          return;
        }
        state.clearArmed = false;
        clearTimeout(state.clearTimer);
        clearButton.textContent = 'Clear all results';
        var removed = clearResults();
        setText($('copy-status'), 'Removed ' + removed + ' stored page result(s).');
        renderHub();
      });
    }
    var recheck = $('canary-recheck');
    if (recheck) { recheck.addEventListener('click', recheckCanary); }
    var reload = $('reload-page');
    if (reload) { reload.addEventListener('click', function () { window.location.reload(); }); }
    var refresh = $('summary-refresh');
    if (refresh) { refresh.addEventListener('click', renderHub); }

    window.addEventListener('storage', function (event) {
      if (!event.key || event.key.indexOf(STORAGE_PREFIX) === 0) {
        renderHub();
        updatePublishBadge();
      }
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { renderHub(); }
    });
  }

  /* ---------------------------------------------------------------- *
   * E01–E13 definitions (spec §6.1)
   * ---------------------------------------------------------------- */

  function defineAllE() {
    defineScenario({
      id: 'E01', kind: 'filtered', title: 'Filtered canary reinsertion',
      expect: 'The counter reinserts a detached div.csshc-canary at its saved position.',
      needsRule: ['.csshc-canary'], windowMs: 1500, phaseA: 'none',
      build: function () {
        var node = document.createElement('div');
        node.className = 'csshc-canary';
        node.textContent = 'E01 canary';
        return node;
      },
      verdict: function (fx, ctx) {
        var ext = ctx.ext('B');
        var perNode = fx.phaseB.insertions || 0;
        var evidence = 'E01 ext=' + ext + ' insertions=' + perNode + ' t=' + (fx.phaseB.elapsedMs || 0) + 'ms';
        if (!ctx.detected()) {
          return { verdict: 'NOT DETECTED', evidence, note: 'No external reinsertion; the page canary was not detected either.' };
        }
        if (ext < 1) {
          return { verdict: 'NOT DETECTED', evidence, note: 'The counter was detected elsewhere but this bait was not reinserted.' };
        }
        return {
          verdict: 'PASS', attribution: 'detection', evidence,
          note: 'The counter reinserted the canary. The .csshc-canary rule itself is not observable from the page; detection does not depend on it.'
        };
      }
    });

    defineScenario({
      id: 'E02', kind: 'observation', title: 'Protocol and file banner',
      expect: 'http(s) is required for the content script; file:// shows the banner and is SKIP.',
      info: true, phaseA: 'none',
      verdict: function () {
        var protocol = location.protocol;
        var banner = $('file-banner');
        var hidden = banner ? banner.hidden : true;
        var evidence = 'E02 protocol=' + protocol + ' banner=' + (hidden ? 'hidden' : 'shown');
        if (protocol === 'file:') {
          return { verdict: 'SKIP', evidence, note: 'file:// pages get no content script; serve over http(s).' };
        }
        return { verdict: 'INFO', evidence, note: 'Served over http(s), which the content script can reach.' };
      }
    });

    defineScenario({
      id: 'E03', kind: 'attached', title: 'Attached marker and display',
      expect: 'A matched attached element carries a non-empty marker and is hidden by the rule.',
      needsRule: ['.csshc-attached'], windowMs: 600, phaseA: 'none',
      expectedHit: {
        rule: ['##.csshc-attached'],
        element: 'div.csshc-attached',
        count: 1,
        frame: null,
        note: 'one hit; open tag <div class="csshc-attached">'
      },
      fixture: function () {
        var node = document.createElement('div');
        node.className = 'csshc-attached';
        node.textContent = 'E03 attached';
        return node;
      },
      snapshot: function (ctx, node) {
        return { marker: ctx.marker(node), display: ctx.display(node) };
      },
      verdict: function (fx, ctx) {
        var s = fx.phaseB.snapshot || {};
        var gate = probeOutcome('E03', s.marker, ctx.def._baitNode,
          ctx.def.expectedHit.element, ctx.def.expectedHit.rule, 'model:1',
          'display=' + (s.display || '—'));
        var evidence = gate.evidence;
        if (!ctx.detected()) {
          return { verdict: 'NOT DETECTED', evidence, note: 'Counter not detected; no marker is observable.' };
        }
        if (gate.count > 1) { return ruleResult('E03', gate, ctx, 'ambiguous'); }
        if (!gate.hit.decoded.value) {
          if (gate.count === 1 && gate.expected) { return noMarkerFailure('E03', gate, ctx); }
          return { verdict: 'NEEDS-RULE', evidence, note: 'No marker: add HOST##.csshc-attached and reload.' };
        }
        if (!gate.hit.ok) { return markerFailure('E03', gate, ctx, 'filter id 0 and a decodable marker on the probe'); }
        if (gate.count === 0) { return ruleResult('E03', gate, ctx, 'none'); }
        if (!gate.expected) { return ruleResult('E03', gate, ctx, 'wrong'); }
        if (!gate.elementCheck.ok) { return elementFailure('E03', gate, ctx); }
        if (s.display !== 'none') {
          return effectFailure('E03', gate, ctx, 'EFFECT', 'display:none on the matched element', 'display=' + (s.display || '—'));
        }
        return {
          verdict: 'PASS', attribution: 'marker + unique rule + open tag + effect', evidence,
          note: 'The marker is a user-filter hit, exactly one page rule matches the element, the open tag is recorded, and the element is hidden.'
        };
      }
    });

    defineScenario({
      id: 'E04', kind: 'attached', title: 'Marker format',
      expect: 'The computed marker matches adguard<N>%3B<N>.',
      needsRule: ['.csshc-format'], windowMs: 600, phaseA: 'none',
      fixture: function () {
        var node = document.createElement('div');
        node.className = 'csshc-format';
        node.textContent = 'E04 format';
        return node;
      },
      snapshot: function (ctx, node) { return { marker: ctx.marker(node), display: ctx.display(node) }; },
      verdict: function (fx, ctx) {
        var s = fx.phaseB.snapshot || {};
        var m = ctx.markerText(s.marker);
        var ok = ctx.markerFormat(m);
        var evidence = 'E04 marker="' + m + '" format=' + ok;
        if (!ctx.detected()) {
          return { verdict: 'NOT DETECTED', evidence, note: 'No marker is observable; the rule may be missing or the statistics setting may be off.' };
        }
        if (!m) { return { verdict: 'NEEDS-RULE', evidence, note: 'No marker: add HOST##.csshc-format and reload.' }; }
        if (ok) { return { verdict: 'PASS', evidence, note: 'Marker has the documented format.' }; }
        return {
          verdict: 'FAIL', evidence,
          note: 'Marker is present but malformed.',
          failure: ctx.fail('E04/MARKER_FORMAT', 'marker matches /^["\']?adguard\\d+%3B\\d+["\']?$/',
            'marker="' + m + '"', { selector: '.csshc-format', detail: 'format=false' })
        };
      }
    });

    defineScenario({
      id: 'E05', kind: 'attached', title: 'Two rules, one matching element',
      expect: 'Two rules exist; only the div-specific rule matches the probed div, so the element is counted once.',
      needsRule: ['span.csshc-multi', 'div.csshc-multi'], windowMs: 600, phaseA: 'none',
      expectedHit: {
        rule: ['##span.csshc-multi', '##div.csshc-multi'],
        element: 'div.csshc-multi',
        count: 1,
        frame: null,
        note: 'two rules exist; only ##div.csshc-multi matches the probed div; one hit'
      },
      fixture: function () {
        var node = document.createElement('div');
        node.className = 'csshc-multi';
        node.textContent = 'E05 multi';
        return node;
      },
      snapshot: function (ctx, node) { return { marker: ctx.marker(node), display: ctx.display(node) }; },
      verdict: function (fx, ctx) {
        var s = fx.phaseB.snapshot || {};
        var gate = probeOutcome('E05', s.marker, ctx.def._baitNode,
          ctx.def.expectedHit.element, ctx.def.expectedHit.rule, 'model:1',
          'display=' + (s.display || '—'));
        var evidence = gate.evidence;
        if (!ctx.detected()) {
          return { verdict: 'NOT DETECTED', evidence, note: 'Counter not detected; no marker is observable.' };
        }
        if (gate.count > 1) { return ruleResult('E05', gate, ctx, 'ambiguous'); }
        if (!gate.hit.decoded.value) {
          if (gate.count === 1 && gate.expected) { return noMarkerFailure('E05', gate, ctx); }
          return { verdict: 'NEEDS-RULE', evidence, note: 'No marker: add both E05 rules and reload.' };
        }
        if (!gate.hit.ok) { return markerFailure('E05', gate, ctx, 'filter id 0 and a decodable marker on the probe'); }
        if (gate.count === 0) { return ruleResult('E05', gate, ctx, 'none'); }
        if (!gate.expected) { return ruleResult('E05', gate, ctx, 'wrong'); }
        if (!gate.elementCheck.ok) { return elementFailure('E05', gate, ctx); }
        if (s.display !== 'none') {
          return effectFailure('E05', gate, ctx, 'EFFECT', 'display:none on the matched element', 'display=' + (s.display || '—'));
        }
        return {
          verdict: 'PASS', attribution: 'marker + unique div rule + open tag + effect', evidence,
          note: 'Two rules exist; only the div-specific rule matches the probed div, the open tag is recorded, and the element is hidden.'
        };
      }
    });

    defineScenario({
      id: 'E06', kind: 'attached', title: 'Element string in the log',
      expect: 'The page verifies the element string from the decoded marker and the open tag.',
      needsRule: ['.csshc-str'], windowMs: 600, phaseA: 'none',
      expectedHit: {
        rule: ['##.csshc-str'],
        element: 'div.csshc-str',
        count: 1,
        frame: null,
        note: 'one hit; open tag <div class="csshc-str">'
      },
      fixture: function () {
        var node = document.createElement('div');
        node.className = 'csshc-str';
        node.textContent = 'E06 element string';
        return node;
      },
      snapshot: function (ctx, node) { return { marker: ctx.marker(node), display: ctx.display(node) }; },
      verdict: function (fx, ctx) {
        var s = fx.phaseB.snapshot || {};
        var gate = probeOutcome('E06', s.marker, ctx.def._baitNode,
          ctx.def.expectedHit.element, ctx.def.expectedHit.rule, 'model:1',
          'display=' + (s.display || '—'));
        var evidence = gate.evidence;
        if (!ctx.detected()) {
          return { verdict: 'NOT DETECTED', evidence, note: 'Counter not detected; no marker is observable.' };
        }
        if (gate.count > 1) { return ruleResult('E06', gate, ctx, 'ambiguous'); }
        if (!gate.hit.decoded.value) {
          if (gate.count === 1 && gate.expected) { return noMarkerFailure('E06', gate, ctx); }
          return { verdict: 'NEEDS-RULE', evidence, note: 'No marker: add HOST##.csshc-str and reload.' };
        }
        if (!gate.hit.ok) { return markerFailure('E06', gate, ctx, 'filter id 0 and a decodable marker on the probe'); }
        if (gate.count === 0) { return ruleResult('E06', gate, ctx, 'none'); }
        if (!gate.expected) { return ruleResult('E06', gate, ctx, 'wrong'); }
        if (!gate.elementCheck.ok) { return elementFailure('E06', gate, ctx); }
        return {
          verdict: 'PASS', attribution: 'marker + unique rule + open tag', evidence,
          note: 'The marker is a user-filter hit, exactly one page rule matches the element, and the open tag is recorded.'
        };
      }
    });

    defineScenario({
      id: 'E07', kind: 'attached', title: 'Pseudo-element marker',
      expect: 'The marker lives on ::before, so the element marker stays empty (false negative by design).',
      needsRule: ['.csshc-pseudo::before'], windowMs: 600, phaseA: 'none',
      fixture: function () {
        var node = document.createElement('div');
        node.className = 'csshc-pseudo';
        node.textContent = 'E07 pseudo';
        return node;
      },
      snapshot: function (ctx, node) {
        return {
          marker: ctx.marker(node),
          beforeMarker: ctx.marker(node, '::before'),
          beforeDisplay: ctx.display(node, '::before')
        };
      },
      verdict: function (fx, ctx) {
        var s = fx.phaseB.snapshot || {};
        var em = ctx.markerText(s.marker);
        var bm = ctx.markerText(s.beforeMarker);
        var rd = s.beforeDisplay || '';
        var ruleEffect = bm !== '' || rd === 'none';
        var evidence = 'E07 elMarker="' + em + '" beforeMarker="' + bm + '"';
        if (!ruleEffect) {
          return { verdict: 'NEEDS-RULE', evidence, note: 'No pseudo-element marker or hidden ::before: add HOST##.csshc-pseudo::before.' };
        }
        if (!ctx.detected()) { return { verdict: 'NOT DETECTED', evidence, note: 'A pseudo rule effect was visible without page canary detection.' }; }
        if (em === '') { return { verdict: 'PASS', evidence, note: 'Element marker empty as designed; the false negative reproduced.' }; }
        return { verdict: 'VERIFY', evidence, note: 'The element marker was non-empty; the documented pseudo false negative did not reproduce.' };
      }
    });

    defineScenario({
      id: 'E08', kind: 'attached', title: 'Marker does not inherit',
      expect: 'A matched parent has a marker; its child stays empty because inherits:false.',
      needsRule: ['.csshc-parent'], windowMs: 600, phaseA: 'none',
      fixture: function () {
        var node = document.createElement('div');
        node.className = 'csshc-parent';
        node.textContent = 'E08 parent';
        var kid = document.createElement('span');
        kid.className = 'csshc-kid';
        kid.textContent = 'kid';
        node.appendChild(kid);
        return node;
      },
      snapshot: function (ctx, node) {
        var kid = firstIn(node, '.csshc-kid');
        return {
          parentMarker: ctx.marker(node),
          parentDisplay: ctx.display(node),
          childMarker: ctx.marker(kid)
        };
      },
      verdict: function (fx, ctx) {
        var s = fx.phaseB.snapshot || {};
        var pm = ctx.markerText(s.parentMarker);
        var cm = ctx.markerText(s.childMarker);
        var pd = s.parentDisplay || '';
        var evidence = 'E08 parent="' + pm + '" child="' + cm + '"';
        if (!pm && pd !== 'none') {
          return { verdict: 'NEEDS-RULE', evidence, note: 'Parent has no marker: add HOST##.csshc-parent and reload.' };
        }
        if (!ctx.detected()) { return { verdict: 'NOT DETECTED', evidence, note: 'Parent marker seen without page canary detection.' }; }
        if (cm) {
          return {
            verdict: 'FAIL', evidence,
            note: 'The child inherited the marker; inherits:false did not hold.',
            failure: ctx.fail('E08/INHERIT', 'child .csshc-kid marker is empty', 'child marker="' + cm + '"',
              { selector: '.csshc-kid', element: firstIn(ctx.def._baitNode, '.csshc-kid'), detail: 'parent marker="' + pm + '"' })
          };
        }
        return { verdict: 'PASS', evidence, note: 'Parent marker present, child marker empty.' };
      }
    });

    defineScenario({
      id: 'E09', kind: 'attached', title: 'Native :has() selector',
      expect: 'A native :has() rule matches and marks the parent.',
      needsRule: ['.csshc-has:has(> .csshc-kid)'], windowMs: 600, phaseA: 'none',
      fixture: function () {
        var node = document.createElement('div');
        node.className = 'csshc-has';
        node.textContent = 'E09 has';
        var kid = document.createElement('span');
        kid.className = 'csshc-kid';
        kid.textContent = 'kid';
        node.appendChild(kid);
        return node;
      },
      snapshot: function (ctx, node) { return { marker: ctx.marker(node), display: ctx.display(node) }; },
      verdict: function (fx, ctx) {
        var s = fx.phaseB.snapshot || {};
        var m = ctx.markerText(s.marker);
        var d = s.display || '';
        var evidence = 'E09 marker="' + m + '" display=' + (d || '—');
        if (!m && d !== 'none') {
          return { verdict: 'NEEDS-RULE', evidence, note: 'No marker: add HOST##.csshc-has:has(> .csshc-kid) and reload.' };
        }
        if (!ctx.detected()) { return { verdict: 'NOT DETECTED', evidence, note: 'Rule effect seen without page canary detection.' }; }
        if (m) { return { verdict: 'PASS', evidence, note: 'Native :has() rule marked the parent.' }; }
        return { verdict: 'VERIFY', evidence, note: 'The element was hidden but no marker was readable.' };
      }
    });

    defineScenario({
      id: 'E10', kind: 'attached', title: 'Malformed page-owned marker',
      expect: 'Page-owned values such as adguard%ZZ and garbage must not make the counter throw.',
      windowMs: 600, phaseA: 'none',
      fixture: function () {
        var wrap = document.createElement('div');
        var a = document.createElement('div');
        a.className = 'csshc-badmark1';
        a.textContent = 'E10 adguard%ZZ';
        var b = document.createElement('div');
        b.className = 'csshc-badmark2';
        b.textContent = 'E10 garbage';
        wrap.appendChild(a);
        wrap.appendChild(b);
        return wrap;
      },
      snapshot: function (ctx, node) {
        var a = firstIn(node, '.csshc-badmark1');
        var b = firstIn(node, '.csshc-badmark2');
        return { v1: ctx.marker(a), v2: ctx.marker(b) };
      },
      verdict: function (fx, ctx) {
        var s = fx.phaseB.snapshot || {};
        var errs = ctx.errorsSince(fx.timings.startedAt);
        var evidence = 'E10 v1="' + (s.v1 || '') + '" v2="' + (s.v2 || '') + '" errors=' + errs.length;
        if (!ctx.detected()) {
          return { verdict: 'NOT DETECTED', evidence, note: 'The counter was not detected, so malformed-marker handling was not exercised.' };
        }
        if (errs.length) {
          return {
            verdict: 'FAIL', evidence,
            note: 'A window error was observed after the malformed markers existed: ' + errs[0].message,
            failure: ctx.fail('E10/MARKER_ERROR', 'no uncaught window error while malformed markers are attached',
              'window error: ' + (errs[0].message || 'unknown'),
              { selector: '.csshc-badmark1', element: firstIn(ctx.def._baitNode, '.csshc-badmark1'), rule: 'none', detail: 'errors=' + errs.length })
          };
        }
        return { verdict: 'PASS', evidence, note: 'No window error was observed while the malformed markers were attached.' };
      }
    });

    defineScenario({
      id: 'E11', kind: 'attached', title: 'ExtendedCss style rule',
      expect: 'A #$# rule applies its style and sets the native --adguard-hit marker; the page verifies the hit.',
      needsRule: ['#$#.csshc-ext { background: rgb(1, 2, 3) !important }'], windowMs: 600, phaseA: 'none',
      expectedHit: {
        rule: ['#$#.csshc-ext { background: rgb(1, 2, 3) !important }'],
        element: 'div.csshc-ext',
        count: 1,
        frame: null,
        note: 'the #$# rule applied; the marker identifies the rule'
      },
      note: '#$# is the correct AdGuard CSS-rule syntax; the earlier $# was a lab typo and was ignored. The #$# rule applies the style and sets the native --adguard-hit marker; the page decodes the marker to the rule. #$?# is used for ExtendedCss CSS rules.',
      fixture: function () {
        var node = document.createElement('div');
        node.className = 'csshc-ext';
        node.textContent = 'E11 ExtendedCss';
        return node;
      },
      snapshot: function (ctx) { return ctx.extStyle('.csshc-ext'); },
      verdict: function (fx, ctx) {
        var s = fx.phaseB.snapshot || {};
        var bg = s.background || '';
        var gate = probeOutcome('E11', s.marker, ctx.def._baitNode,
          ctx.def.expectedHit.element, ctx.def.expectedHit.rule, 'model:1',
          'background=' + (bg || '—'));
        var evidence = gate.evidence;
        if (!ctx.detected()) {
          return { verdict: 'NOT DETECTED', evidence, note: 'Counter not detected; no marker is observable.' };
        }
        if (gate.count > 1) { return ruleResult('E11', gate, ctx, 'ambiguous'); }
        if (!gate.hit.decoded.value) {
          if (gate.count === 1 && gate.expected) { return noMarkerFailure('E11', gate, ctx); }
          return { verdict: 'NEEDS-RULE', evidence, note: 'No marker: add the .csshc-ext #$# rule and reload.' };
        }
        if (!gate.hit.ok) { return markerFailure('E11', gate, ctx, 'filter id 0 and a decodable marker on the probe'); }
        if (gate.count === 0) { return ruleResult('E11', gate, ctx, 'none'); }
        if (!gate.expected) { return ruleResult('E11', gate, ctx, 'wrong'); }
        if (!gate.elementCheck.ok) { return elementFailure('E11', gate, ctx); }
        if (bg !== 'rgb(1, 2, 3)') {
          return effectFailure('E11', gate, ctx, 'EFFECT', 'background rgb(1, 2, 3)', 'background=' + (bg || '—'));
        }
        return {
          verdict: 'PASS', attribution: 'marker + unique rule + open tag + background', evidence,
          note: 'The marker is a user-filter hit, exactly one page rule matches the element, and the background effect is applied.'
        };
      }
    });

    defineScenario({
      id: 'E12', kind: 'attached', title: 'ExtendedCss with existing content',
      expect: 'A #$# rule sets content: keep and the native --adguard-hit marker; the page verifies the hit.',
      needsRule: ["#$#.csshc-content { content: 'keep' !important }"], windowMs: 600, phaseA: 'none',
      expectedHit: {
        rule: ["#$#.csshc-content { content: 'keep' !important }"],
        element: 'div.csshc-content',
        count: 1,
        frame: null,
        note: 'the #$# rule applied; content is keep and the marker identifies the rule'
      },
      note: '#$# is the correct AdGuard CSS-rule syntax; the earlier $# was a lab typo and was ignored. The #$# rule preserves content: keep and sets the native --adguard-hit marker; the page decodes the marker to the rule. #$?# is used for ExtendedCss CSS rules.',
      fixture: function () {
        var node = document.createElement('div');
        node.className = 'csshc-content';
        node.textContent = 'E12 content';
        return node;
      },
      snapshot: function (ctx) { return ctx.extContent('.csshc-content'); },
      verdict: function (fx, ctx) {
        var s = fx.phaseB.snapshot || {};
        var content = s.content || '';
        var gate = probeOutcome('E12', s.marker, ctx.def._baitNode,
          ctx.def.expectedHit.element, ctx.def.expectedHit.rule, 'model:1',
          'content=' + (content || '—'));
        var evidence = gate.evidence;
        if (!ctx.detected()) {
          return { verdict: 'NOT DETECTED', evidence, note: 'Counter not detected; no marker is observable.' };
        }
        if (gate.count > 1) { return ruleResult('E12', gate, ctx, 'ambiguous'); }
        if (!gate.hit.decoded.value) {
          if (gate.count === 1 && gate.expected) { return noMarkerFailure('E12', gate, ctx); }
          return { verdict: 'NEEDS-RULE', evidence, note: 'No marker: add the .csshc-content #$# rule and reload.' };
        }
        if (!gate.hit.ok) { return markerFailure('E12', gate, ctx, 'filter id 0 and a decodable marker on the probe'); }
        if (gate.count === 0) { return ruleResult('E12', gate, ctx, 'none'); }
        if (!gate.expected) { return ruleResult('E12', gate, ctx, 'wrong'); }
        if (!gate.elementCheck.ok) { return elementFailure('E12', gate, ctx); }
        if (content.indexOf('keep') === -1) {
          return effectFailure('E12', gate, ctx, 'EFFECT', 'content contains "keep"', 'content=' + (content || '—'));
        }
        return {
          verdict: 'PASS', attribution: 'marker + unique rule + open tag + content', evidence,
          note: 'The marker is a user-filter hit, exactly one page rule matches the element, and content: keep is preserved.'
        };
      }
    });

    defineScenario({
      id: 'E13', kind: 'attached', title: 'ExtendedCss :has() rule',
      expect: 'A #?# :has() rule hides or removes the matched element; no --adguard-hit marker is expected (VERIFY).',
      needsRule: ['#?#.csshc-exthas:has(> .csshc-kid)'], windowMs: 600, phaseA: 'none',
      expectedHit: {
        rule: ['#?#.csshc-exthas:has(> .csshc-kid)'],
        element: 'div.csshc-exthas',
        count: 1,
        frame: null,
        note: 'the #?# rule hides/removes the element; no --adguard-hit marker expectation (VERIFY path)'
      },
      fixture: function () {
        var node = document.createElement('div');
        node.className = 'csshc-exthas';
        node.textContent = 'E13 ext :has';
        var kid = document.createElement('span');
        kid.className = 'csshc-kid';
        kid.textContent = 'kid';
        node.appendChild(kid);
        return node;
      },
      snapshot: function (ctx) { return ctx.extHas('.csshc-exthas'); },
      verdict: function (fx, ctx) {
        var s = fx.phaseB.snapshot || {};
        var d = s.display || '';
        var connected = s.connected !== false;
        var hidden = d === 'none' || !connected;
        var gate = probeOutcome('E13', s.marker, ctx.def._baitNode,
          ctx.def.expectedHit.element, ctx.def.expectedHit.rule, 'model:1',
          'display=' + (d || '—') + ' connected=' + connected);
        var evidence = gate.evidence;
        if (!ctx.detected()) {
          return { verdict: 'NOT DETECTED', evidence, note: 'Counter not detected; no marker is observable.' };
        }
        if (gate.count === 0) { return ruleResult('E13', gate, ctx, 'none'); }
        if (gate.count > 1) { return ruleResult('E13', gate, ctx, 'ambiguous'); }
        if (!gate.expected) { return ruleResult('E13', gate, ctx, 'wrong'); }
        if (!gate.elementCheck.ok) { return elementFailure('E13', gate, ctx); }
        if (!hidden) {
          if (gate.hit.decoded.value && !gate.hit.ok) {
            return markerFailure('E13', gate, ctx, 'filter id 0 and a decodable marker');
          }
          if (!gate.hit.decoded.value) {
            return { verdict: 'NEEDS-RULE', evidence, note: 'Element still visible: add the .csshc-exthas #?# rule and reload.' };
          }
          return effectFailure('E13', gate, ctx, 'EFFECT', 'the #?# rule hides or removes the element',
            'display=' + (d || '—') + ' connected=' + connected);
        }
        if (gate.hit.decoded.value && !gate.hit.ok) {
          return markerFailure('E13', gate, ctx, 'filter id 0 and a decodable marker');
        }
        return {
          verdict: 'VERIFY', attribution: 'rule uniqueness + open tag + hidden effect', evidence,
          note: 'The #?# rule effect is visible and the element is uniquely matched; this rule exposes no --adguard-hit marker, so the hit itself stays VERIFY.'
        };
      }
    });
  }

  function defineScenario(def) {
    if (!def || !def.id) { throw new Error('scenario definition needs an id'); }
    var copy = {};
    for (var key in def) {
      if (Object.prototype.hasOwnProperty.call(def, key)) { copy[key] = def[key]; }
    }
    copy.page = copy.page || pageId;
    copy.kind = copy.kind || 'attached';
    copy.windowMs = copy.windowMs || WINDOW_MS;
    copy.needsRule = copy.needsRule || [];
    if (defById[copy.id]) {
      log('INFO', copy.id, 'scenario redefined; the last definition wins');
      for (var i = 0; i < defs.length; i++) {
        if (defs[i].id === copy.id) { defs[i] = copy; }
      }
    } else {
      defs.push(copy);
    }
    defById[copy.id] = copy;
    return copy;
  }

  /* ---------------------------------------------------------------- *
   * Boot
   * ---------------------------------------------------------------- */

  function boot() {
    if (state.booted) { return; }
    state.booted = true;
    state.startedAt = Date.now();
    initLogPool();
    log('BOOT', null, 'csshits lab ' + VERSION + ' · page=' + pageId + ' · ' + location.protocol + '//' + location.host);
    if (CONFIG.fileProtocol) {
      show($('file-banner'), true);
      log('FILE_PROTOCOL', null, 'Opened over file://: no content script; serve over http(s).');
    }
    installObserver();
    installErrorTrap();
    bootCanary();
    initNav();
    renderCards();
    wireControls();
    renderRules();
    if (pageId === 'index') { initHub(); }
    renderPageReport();
    updatePublishBadge();
    updateCanaryBadge();
    updateProgress(0, defs.length);
    setRunButtons(false);
    log('INFO', null, 'Boot canary inserted; waiting up to ' + (DETECT_WINDOW_MS / 1000) + ' s for detection');

    waitForDetection(DETECT_WINDOW_MS).then(function (detected) {
      log(detected ? 'CANARY' : 'NOT_DETECTED', null,
        detected ? 'Counter detected; starting the passive run' : 'Counter not detected; starting the passive run anyway');
      updateCanaryBadge();
      if (CONFIG.auto && defs.length) {
        runAll().catch(function (err) { log('ERROR', null, 'runAll: ' + errText(err)); });
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }

  /* ---------------------------------------------------------------- *
   * Public API — the only global
   * ---------------------------------------------------------------- */

  window.__csshc = {
    version: VERSION,
    pages: PAGES,
    page: page,
    config: CONFIG,
    define: defineScenario,
    defineAll: function (list) {
      for (var i = 0; i < (list || []).length; i++) { defineScenario(list[i]); }
    },
    run: runSingle,
    runAll: runAll,
    stop: stop,
    report: buildPagePayload,
    summary: summary,
    publish: publish,
    clear: clearResults,
    noteDetected: function (via) { markDetected(via || 'external'); },
    initHub: initHub,
    readPage: readPage,
    readAll: readAll,
    state: function () {
      var list = currentResults();
      return {
        version: VERSION,
        page: page.id,
        booted: state.booted,
        running: state.running,
        locked: state.locked,
        stopped: state.stopped,
        detected: state.detected,
        detectedVia: state.detectedVia,
        lastDetectedVia: state.lastDetectedVia,
        detectedAtMs: state.detectedAtMs,
        totalExternal: state.totalExternal,
        canary: { status: canary.status, insertions: canary.insertions, attempts: canary.attempts },
        headline: pageHeadline(list),
        counts: countVerdicts(list),
        publishStatus: state.publishStatus,
        logLength: state.log.length,
        ledgerDropped: ledgerDropped
      };
    },
    // Convenience for consoles and for the group pages in later phases.
    _definitions: defs
  };

  // The E suite is only registered on the hub page; other pages bring their
  // own inline definition script in later phases.
  if (pageId === 'index') { defineAllE(); }
})();
