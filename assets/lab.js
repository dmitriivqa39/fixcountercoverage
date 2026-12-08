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
      area: 'Overview', ids: 'E01–E13', runtime: '~8 s',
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
      id: 'forms', file: 'csshits-forms.html', title: 'Dropdowns, choices and typing',
      area: 'Choices', ids: 'S01–S08, S27, S28, S31', runtime: '~16 s',
      rules: [
        '##.csshc-opt', '##.csshc-multi-opt', '##.csshc-optgroup',
        '##.csshc-radio', '##.csshc-check', '##.csshc-autofocus',
        '##.csshc-input', '##.csshc-textarea', '##.csshc-opt-attr',
        '##.csshc-opt-idl', '##.csshc-opt-plain'
      ]
    },
    {
      id: 'css', file: 'csshits-css.html', title: 'Animations, dialogs and drawings',
      area: 'Visuals', ids: 'S10–S15, S22, S30', runtime: '~11 s',
      rules: [
        '##.csshc-start', '##.csshc-hasbait', '##.csshc-counter',
        '##.csshc-anim', '##.csshc-dialog', '##.csshc-pop',
        '##.csshc-canvas'
      ]
    },
    {
      id: 'dom', file: 'csshits-dom.html', title: 'What AdGuard should never put back',
      area: 'Structure', ids: 'S16, S16b, S17–S24, S29, N01–N05', runtime: '~16 s',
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
      id: 'mechanics', file: 'csshits-mechanics.html', title: 'AdGuard’s own limits',
      area: 'Limits', ids: 'M01–M06', runtime: '~40 s',
      rules: [
        '##.csshc-hit', '##.csshc-cap', '##.csshc-batch',
        '##.csshc-late', '##.csshc-restricted'
      ]
    },
    {
      id: 'frames', file: 'csshits-frames.html', title: 'Pages inside pages',
      area: 'Frames', ids: 'F01–F05', runtime: '~9 s',
      rules: ['##.csshc-opt', '##.csshc-srcdoc', '##.csshc-framehit']
    },
    {
      id: 'modern', file: 'csshits-modern.html', title: 'Pages that update themselves',
      area: 'Updating', ids: 'H-SPA1, H-SPA2, H30, H9, H10, H26, H33, H32b, H34, H-IME', runtime: '~13 s',
      rules: [
        '##.csshc-route-opt', '##.csshc-ce-edit', '##.csshc-sel',
        '##.csshc-slide', '##.csshc-fs', '##.csshc-sentinel', '##.csshc-ro'
      ]
    },
    {
      id: 'allowlist', file: 'csshits-allowlist.html', title: 'Paused or excepted pages',
      area: 'Paused pages', ids: 'A01', runtime: '~5 s',
      rules: ['##.csshc-ctl']
    }
  ];

  var PAGE_MAP = {};
  for (var pi = 0; pi < PAGES.length; pi++) { PAGE_MAP[PAGES[pi].id] = PAGES[pi]; }

  // Visible wording. Every card title, expectation and result sentence comes
  // from here so the page never shows selectors, tag names or extension
  // internals. The technical block is the only place those belong.
  var PLAIN = {
    E01: { title: 'AdGuard puts back a removed item', expect: 'AdGuard puts back an item the page removed while it counts filter use.' },
    E02: { title: 'Connection check', expect: 'The page is opened over the web so AdGuard can run on it.' },
    E03: { title: 'A filtered item is hidden', expect: 'An item that an AdGuard filter matches is hidden from view.', problem: 'the filtered item is not hidden' },
    E04: { title: 'The note AdGuard leaves on an item', expect: 'An item hidden by an AdGuard filter carries a readable note from AdGuard.', problem: 'the note AdGuard leaves is malformed' },
    E05: { title: 'Two filters could match one item', expect: 'Only the filter written for this item counts when two filters could match.', problem: 'the wrong filter is credited' },
    E06: { title: 'The report names the item', expect: 'The report names the exact item AdGuard acted on.', problem: 'the wrong item is named' },
    E07: { title: 'Text added before an item', expect: 'Text added before an item is not counted as a change to the item itself.', problem: 'text before an item is counted as the item', pass: 'AdGuard’s note stayed on the text added before the item; the item itself was not marked.' },
    E08: { title: 'A child does not inherit a note', expect: 'A child item does not inherit a note that belongs to its parent.', problem: 'a child inherits a parent’s note' },
    E09: { title: 'A filter for a parent item', expect: 'A filter that targets a parent through a child hides the parent.', problem: 'the parent item is not hidden' },
    E10: { title: 'Strange values do not crash AdGuard', expect: 'Odd values left on the page do not make AdGuard fail.', problem: 'a strange value makes AdGuard fail' },
    E11: { title: 'A filter changes an item’s background', expect: 'An AdGuard filter that sets a background colour applies it.', problem: 'the background change is missing', note: 'This check confirms that the filter changes the item’s background and leaves a note AdGuard can read.' },
    E12: { title: 'A filter sets an item’s text', expect: 'An AdGuard filter that sets text keeps that text.', problem: 'the text change is missing', note: 'This check confirms that the filter sets the text and leaves a note AdGuard can read.' },
    E13: {
      title: 'A filter hides a parent through a child',
      expect: 'An AdGuard filter hides the parent item.',
      problem: 'the parent item is not hidden',
      pass: 'The parent item that has a nested item inside it was hidden, by the filter that targets it through that nested item.',
      note: 'The page sees that the item is hidden but cannot read how often the filter matched, so it does not claim a number.'
    },

    S01: {
      title: 'The dropdown loses the visitor’s choice',
      expect: 'The dropdown keeps the page’s choice of “c” after AdGuard puts a removed item back.',
      problem: 'the dropdown loses the visitor’s choice',
      pass: 'The dropdown kept the page’s chosen option after AdGuard put the removed item back.',
      fail: function (r) {
        var b = r.phaseB || {};
        var f = b.snapshot || {};
        var n = b.external || 0;
        var from = b.afterDetach && b.afterDetach.value;
        var to = f.value;
        return 'AdGuard put back an item the page had removed ' + n + ' time' + (n === 1 ? '' : 's') +
          ', and the dropdown jumped from ' + optionText(from) + ' to ' + optionText(to) + ' without telling the page.';
      }
    },
    S02: { title: 'Several options chosen at once', expect: 'Removing an unchosen item does not change the chosen items.', problem: 'the dropdown loses an option the visitor had chosen' },
    S03: { title: 'A group of options', expect: 'Removing a group that holds the chosen item does not change the rest of the dropdown.', problem: 'the dropdown changes after a group of options is removed', note: 'The dropdown changes because the page itself removed the group holding the chosen item; AdGuard adds no further change.' },
    S04: { title: 'Radio buttons', expect: 'Removing one radio button does not uncheck the other.', problem: 'the other radio button becomes unchecked', pass: 'The other radio button stayed checked.' },
    S05: { title: 'A ticked checkbox', expect: 'A ticked checkbox stays ticked and keeps its mixed state.', problem: 'the checkbox loses its tick or mixed state' },
    S06: { title: 'A field keeps focus', expect: 'A field the visitor is using keeps focus.', problem: 'the field the visitor is using loses focus' },
    S07: { title: 'A text field keeps its text and cursor', expect: 'Text and cursor position stay where the visitor left them.', problem: 'the text field loses its text or cursor' },
    S08: { title: 'A text box keeps its text and scroll', expect: 'Text and scroll position stay where the visitor left them.', problem: 'the text box loses its text or scroll position' },
    S27: {
      title: 'The dropdown’s choice made in different ways',
      expect: 'Every way the page can choose an option survives AdGuard putting back a removed item.',
      problem: 'the dropdown falls back to the first option whichever way the page chose it',
      fail: function (r) {
        var b = r.phaseB || {};
        var pre = b.afterDetach || {};
        var final = b.snapshot || {};
        var cases = [
          { key: 'attr', phrase: 'with the selected attribute' },
          { key: 'idl', phrase: 'by setting the value' },
          { key: 'plain', phrase: 'by choosing it directly' }
        ];
        var lost = [];
        var lostKeys = [];
        for (var i = 0; i < cases.length; i++) {
          var p = pre[cases[i].key];
          var f = final[cases[i].key];
          if (p && f && p.index === 2 && f.index === 0) {
            lost.push(cases[i].phrase);
            lostKeys.push(cases[i].key);
          }
        }
        var change = ((final.attr && final.attr.change) || 0) +
          ((final.idl && final.idl.change) || 0) +
          ((final.plain && final.plain.change) || 0);
        var first = lostKeys.length ? lostKeys[0] : 'attr';
        var before = pre[first] && pre[first].value;
        var after = final[first] && final[first].value;
        var opening = lost.length >= 3
          ? 'Whichever of the three ways the page picked the option'
          : 'When the page picked the option ' + (lost.length ? lost.join(' and ') : 'the way this check set it up');
        return opening + ', the choice fell back to the first item: the dropdown was on ' +
          optionText(before) + ' and ended on ' + optionText(after) +
          (change === 0 ? ' without telling the page.' : '.');
      }
    },
    S28: { title: 'Focus with an always-visible field', expect: 'A field the visitor is using does not lose focus when AdGuard puts back a visible autofocus item.', problem: 'the visible autofocus item takes focus from the field' },
    S31: {
      title: 'The same item removed twice',
      expect: 'AdGuard acts once on the first removal and not again on the second.',
      problem: 'the first removal is put back more than once',
      pass: 'The first removal was put back once and the second was not.',
      fail: function (r) {
        var rounds = (r.phaseB && r.phaseB.snapshot && r.phaseB.snapshot.rounds) || [0, 0];
        var r1 = rounds[0] || 0;
        var r2 = rounds[1] || 0;
        if (r2 > 0) {
          return 'AdGuard put the same item back again on the second removal (' + r2 +
            ' time' + (r2 === 1 ? '' : 's') + '), although it had already handled the first removal.';
        }
        return 'AdGuard put the item back ' + r1 + ' time' + (r1 === 1 ? '' : 's') +
          ' on the first removal; it should be once.';
      }
    },

    F01: {
      title: 'A page inside a frame keeps its choice',
      expect: 'The child page’s dropdown keeps its choice when AdGuard acts.',
      problem: 'the child page’s dropdown changed after AdGuard put an item back',
      fail: function (r) {
        var b = (r.phaseB && r.phaseB.child) || {};
        var pre = b.pre || {};
        var final = b.final || {};
        var n = b.ext || 0;
        return 'The child page’s dropdown jumped from ' + optionText(pre.value) +
          ' to ' + optionText(final.value) + ' after AdGuard put a removed item back ' +
          n + ' time' + (n === 1 ? '' : 's') + '.';
      }
    },
    F02: { title: 'A frame written inside the page', expect: 'AdGuard acts inside a frame written directly into the page.', info: 'The page reports whether AdGuard ran inside the embedded frame; it does not call that a problem.' },
    F03: { title: 'An empty frame', expect: 'AdGuard reaches a frame whose content the page writes itself.', info: 'The page reports whether AdGuard reached the frame; it does not call that a problem.' },
    F04: { title: 'Which frame an action belongs to', expect: 'The report says which frame AdGuard acted in.', problem: 'the action is credited to the wrong frame' },
    F05: { title: 'A child page that runs on its own timing', expect: 'The child page sees AdGuard even when the parent page is slow.', problem: 'the child page does not see AdGuard' },

    M01: {
      title: 'AdGuard stops trying after a match',
      expect: 'Round 1 places the removed block 1 to 6 times: one placement while it is watching, plus at most five retries. After a filtered item matches, the next round places it exactly once.',
      problem: 'the first round puts the removed block back more than six times, or the round after a match does not put it back exactly once',
      pass: function (r) {
        var s = (r.phaseB && r.phaseB.snapshot) || {};
        var n1 = s.n1 || 0;
        var n3 = s.n3 || 0;
        if (n1 === 6) {
          return 'In the first round AdGuard put the removed block back 6 times: one placement while it was watching plus five retries, the code’s maximum. After a filtered item matched, it put the block back once, so the retry-stop behaviour held.';
        }
        return 'In the first round AdGuard put the removed block back ' + n1 +
          ' time' + (n1 === 1 ? '' : 's') +
          ', within the code’s maximum of six (one placement plus up to five retries). After a filtered item matched, it put the block back ' +
          n3 + ' time' + (n3 === 1 ? '' : 's') + '.';
      },
      fail: function (r) {
        var s = (r.phaseB && r.phaseB.snapshot) || {};
        var n1 = s.n1 || 0;
        var n3 = s.n3 || 0;
        if (n3 !== 1) {
          return 'In the round after a filtered item matched, AdGuard put the removed block back ' + n3 +
            ' time' + (n3 === 1 ? '' : 's') + '; it should put it back exactly once after a match.';
        }
        if (n1 > 6) {
          return 'In the first round AdGuard put the removed block back ' + n1 +
            ' times: one placement while it was watching, plus ' + (n1 - 1) +
            ' retries. The code allows one placement plus at most five retries (six in total), so this round does ' +
            (n1 - 6) + ' more than allowed.';
        }
        if (n1 === 0) {
          return 'AdGuard never put the removed block back in the first round; the code allows one placement plus up to five retries.';
        }
        return 'In the first round AdGuard put the removed block back ' + n1 +
          ' times; the round after a match ' + n3 + ' time' + (n3 === 1 ? '' : 's') + '.';
      }
    },
    M02: { title: 'Only the first 500 removed items are handled', expect: 'With 600 items removed, AdGuard handles the first 500 and drops the rest.', problem: 'AdGuard handles the wrong 500 items' },
    M03: { title: 'Removed items are handled in batches', expect: 'AdGuard handles 60 removed items in about three short batches.', problem: 'removed items are not handled in batches' },
    M04: { title: 'AdGuard stops after 30 seconds', expect: 'An item removed after 30 seconds is not put back.', problem: 'an item removed after 30 seconds is put back' },
    M05: { title: 'A block containing an image', expect: 'A block with an image inside is not put back.', problem: 'a block containing an image is put back' },
    M06: { title: 'The page body is never touched', expect: 'AdGuard never puts back the page body or the whole page.', info: 'AdGuard never puts back the page body or the whole page; this is a note, not a test.' },

    'H-SPA1': {
      title: 'Page navigation removes the chosen option',
      expect: 'After the page removes “c”, the dropdown keeps “b” and does not jump to “a”.',
      problem: 'AdGuard puts the removed option back after a view change and resets the dropdown to the first item',
      fail: function (r) {
        var b = r.phaseB || {};
        var pre = b.afterDetach || {};
        var final = b.snapshot || {};
        var n = b.external || 0;
        return 'After the page changed view, AdGuard put the removed option back' +
          (n === 1 ? ' once' : ' ' + n + ' times') +
          ' and the dropdown went from the second item (' + optionText(pre.value) +
          ') to the first (' + optionText(final.value) + ').';
      }
    },
    'H-SPA2': {
      title: 'Back navigation keeps the choice',
      expect: 'Going back in the page does not reset the dropdown again.',
      problem: 'AdGuard puts the removed option back after going back and resets the dropdown to the first item',
      fail: function (r) {
        var failure = r.failure || {};
        if (String(failure.check || '').indexOf('/ERROR') !== -1) {
          return 'Going back in the page caused a script error.';
        }
        var b = r.phaseB || {};
        var pre = b.afterDetach || {};
        var final = b.snapshot || {};
        var n = b.external || 0;
        return 'After the page went back, AdGuard put the removed option back' +
          (n === 1 ? ' once' : ' ' + n + ' times') +
          ' and the dropdown went from the second item (' + optionText(pre.value) +
          ') to the first (' + optionText(final.value) + ').';
      }
    },
    H30: { title: 'Text cursor in an editable block', expect: 'The cursor stays where the visitor left it after the page removes the block.', problem: 'the cursor jumps after the block is removed' },
    H9: { title: 'Old text selection does not come back', expect: 'An old text selection does not reappear after the page removes the text.', problem: 'an old text selection comes back' },
    H10: { title: 'The page does not scroll by itself', expect: 'The page stays where it was after a slide is removed.', problem: 'the page scrolls by itself' },
    H26: { title: 'Full-screen container', expect: 'A container the page removed does not go full screen again.', info: 'This check needs a click, then reports whether the removed container went full screen again.' },
    H33: { title: 'A visibility check the page removed', expect: 'A removed visibility check does not report a result later.', problem: 'a removed visibility check reports a result later' },
    H32b: { title: 'Endless resizing', expect: 'AdGuard does not trigger endless resizing.', problem: 'resizing never stops' },
    H34: { title: 'Live announcement', expect: 'The page reports what a screen reader would announce.', info: 'The page reports what a screen reader would announce; it does not judge it.' },
    'H-IME': { title: 'Typing and autofill', expect: 'The page reports typing and autofill events.', info: 'The page reports typing and autofill events; it does not judge them.' },

    S10: { title: 'Entry animation does not start', expect: 'A hidden item that AdGuard puts back briefly does not start an entry animation.', problem: 'a hidden item starts an entry animation' },
    S11: { title: 'Sibling animation and trailing content', expect: 'A hidden item put back briefly does not animate a sibling or leave trailing content.', problem: 'a hidden item animates a sibling or leaves trailing content' },
    S12: { title: 'Numbered list', expect: 'Removing a middle item leaves the remaining numbers as the page set them.', problem: 'the numbered list changes its numbers' },
    S13: { title: 'Endless animation does not restart', expect: 'A hidden item put back briefly does not restart its endless animation.', problem: 'a hidden item restarts its endless animation' },
    S14: { title: 'Modal dialog', expect: 'A dialog the page removed does not become modal again.', problem: 'a removed dialog becomes modal again' },
    S15: { title: 'Popover card', expect: 'A card the page removed does not reopen.', problem: 'a removed card reopens' },
    S22: { title: 'A drawing area and resizing', expect: 'A hidden item put back briefly does not resize a drawing area or keep resizing itself.', problem: 'a drawing area is resized or keeps resizing itself' },
    S30: { title: 'A transition left behind', expect: 'A briefly put-back item does not leave a transition running.', problem: 'a transition is left running' },

    S16: { title: 'A special page element is not put back', expect: 'A special page element the page removed is not put back; a second item proves AdGuard is active.', problem: 'a special page element is put back' },
    S16b: { title: 'A block with a special page element', expect: 'A block that contains a special page element is not put back.', problem: 'a block with a special page element is put back' },
    S17: { title: 'An item inside a hidden part of the page', expect: 'An item inside a hidden part of the page is not put back.', problem: 'an item inside a hidden part of the page is put back' },
    S18: { title: 'A hidden part of the page removed', expect: 'The outer part may be put back, but what is inside stays untouched.', problem: 'what is inside the hidden part is changed' },
    S19: { title: 'Images, videos and frames', expect: 'Images, videos and frames are not put back; a second item proves AdGuard is active.', problem: 'an image, video or frame is put back' },
    S20: { title: 'The root of a drawing', expect: 'The root of a drawing is not put back; a second item proves AdGuard is active.', problem: 'a drawing root is put back' },
    S21: { title: 'A drawing inside a block', expect: 'A block containing a drawing is put back, and the drawing is reported separately.', problem: 'the drawing is changed or its animation restarts' },
    S23: { title: 'Middle table row', expect: 'The middle row is put back in its place and the other rows do not shift.', problem: 'the table rows shift' },
    S24: { title: '40 items removed at once', expect: 'Each of the 40 removed items is put back once, with no leftovers.', problem: 'some of the 40 items are missed or put back more than once' },
    S29: { title: 'An item moved into a named spot', expect: 'The page reports how many change events happen when the item is removed; it does not judge timing.', info: 'The page reports how many change events happen after the item is removed; it does not judge timing.' },
    N01: { title: 'Nested items', expect: 'A parent and an item nested inside it are both put back, parent first.', problem: 'the nested items are put back in the wrong order' },
    N02: { title: 'An item that was never on the page', expect: 'An item that was never on the page is not put back; a second item proves AdGuard is active.', problem: 'an item that was never on the page is put back' },
    N03: { title: 'An item the page puts back itself', expect: 'The item stays in the same place, is not duplicated, and carries a note from AdGuard.', problem: 'the item is moved, duplicated, or loses its note from AdGuard', pass: 'The item stayed in place, was not duplicated, and carried a note from AdGuard.' },
    N04: { title: '30 nested items', expect: 'The removed outer item is put back with all 30 nested items intact.', problem: 'the 30 nested items are damaged or missing' },
    N05: { title: 'A block with a script', expect: 'The block is put back, but its script does not run again.', problem: 'the script runs again' },

    A01: {
      title: 'A paused or excepted page is left alone',
      expect: 'When this page is paused or in the exceptions list, AdGuard does not change anything on it.',
      problem: 'AdGuard changes a page it was told to leave alone',
      why: 'A page the visitor paused or excepted must not be changed behind their back.',
      setup: 'AdGuard is still filtering this page: the test item is hidden. Pause it or add it to the exceptions list, then reload. Nothing is judged yet. On a filtered page AdGuard is expected to put back removed items (#3684, covered by the other pages); this check is judged only after the page is paused or excepted.',
      noActivity: 'AdGuard did not touch this page. That is good only if you set it up that way, but it is not proof that the feature was on.',
      fail: function (r) {
        var b = r.phaseB || {};
        var f = b.snapshot || {};
        var c = b.canaryInsertions || 0;
        var s = b.selectExternal || 0;
        var from = b.afterDetach && b.afterDetach.value;
        var to = f.value;
        var change = f.change || 0;
        var fromKnown = from !== undefined && from !== null && from !== '';
        var toKnown = to !== undefined && to !== null && to !== '';
        var dropdown;
        if (!fromKnown && !toKnown) {
          dropdown = 'the selection could not be read before or after the run, so it is recorded as unchanged';
        } else if (!fromKnown || !toKnown) {
          dropdown = 'the selection was readable only ' + (fromKnown ? 'before' : 'after') +
            ' the run (' + optionText(fromKnown ? from : to) + ')';
        } else if (from === to) {
          dropdown = 'the dropdown ended on the same item, ' + optionText(to);
        } else {
          dropdown = 'the dropdown jumped from ' + optionText(from) + ' to ' + optionText(to);
        }
        var told = change === 0
          ? ', and the page was told nothing.'
          : (change === 1 ? ', and the page was told once.' : ', and the page was told ' + change + ' times.');
        return 'AdGuard touched a page where protection is paused or the page is in the exceptions list: it put back a removed test item ' +
          c + ' time' + (c === 1 ? '' : 's') + ' and put the removed “Loading…” item back into the dropdown ' +
          s + ' time' + (s === 1 ? '' : 's') + '; ' + dropdown + told;
      }
    }
  };

  var PLAIN_WHY = {
    forms: 'A field that changes on its own can send the wrong value or lose what the visitor typed.',
    css: 'Content that should stay hidden can flash back into view or animate when it should not.',
    dom: 'Content the page removed can come back or run again without the visitor asking.',
    mechanics: 'AdGuard is doing more work than its own limits allow.',
    frames: 'A page inside a frame can change without the main page knowing.',
    modern: 'A page that updates itself can lose the visitor’s place or input.',
    allowlist: 'A page the visitor paused or excepted must not be changed behind their back.',
    index: 'AdGuard is changing the page while it checks it.'
  };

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

  function lowerFirst(text) {
    var s = String(text || '');
    if (/^(The|A|An)\b/.test(s)) { return s.charAt(0).toLowerCase() + s.slice(1); }
    return s;
  }

  function plainOf(id) { return PLAIN[id] || null; }

  function plainTitle(def) {
    var entry = plainOf(def.id);
    return (entry && entry.title) || def.title;
  }

  function plainExpect(def) {
    var entry = plainOf(def.id);
    return (entry && entry.expect) || def.expect || '';
  }

  function plainNote(def) {
    var entry = plainOf(def.id);
    return (entry && entry.note) || '';
  }

  function plainWhy(def) {
    var entry = plainOf(def.id);
    return (entry && entry.why) || PLAIN_WHY[pageId] || PLAIN_WHY.index;
  }

  function failureStory(def, result) {
    var entry = plainOf(def.id) || {};
    var failure = result.failure || {};
    var what = result.plain;
    if (!what && entry.fail && result.failure) {
      try { what = entry.fail(result); } catch (err) { what = ''; }
    }
    if (!what) {
      what = 'The check did not match: ' + (result.problem || entry.problem || 'the page did not behave as expected') + '.';
    }
    var expected = entry.expect || failure.expected || 'the page should not have changed.';
    return { what: what, expected: expected, why: plainWhy(def) };
  }

  function plainObservation(def, result) {
    var entry = plainOf(def.id) || {};
    switch (result.verdict) {
      case 'FAIL':
        return failureStory(def, result).what;
      case 'PASS':
        return result.plain || (typeof entry.pass === 'function' ? entry.pass(result) : entry.pass) ||
          ('The check matched: ' + lowerFirst(entry.expect || def.expect || 'the page behaved as expected'));
      case 'INFO':
        return result.plain || entry.info || ('Observation: ' + lowerFirst(entry.expect || 'no verdict'));
      case 'NOT DETECTED':
        return state.detected
          ? 'AdGuard was seen on the page, but this check did not see the change it waits for, so nothing was confirmed.'
          : 'AdGuard did not run here, so nothing was checked.';
      case 'NEEDS-RULE':
        return 'This check is not set up yet: the AdGuard filter it needs is missing.';
      case 'SETUP':
        return entry.setup || 'This scenario is not set up yet; nothing was judged.';
      case 'NO ACTIVITY':
        return entry.noActivity || 'AdGuard did not touch this page. That is good only if you set it up that way, but it is not proof that the feature was on.';
      case 'SKIP':
        return 'This check cannot run in this context.';
      case 'STOPPED':
        return 'The run was stopped before this check finished.';
      case 'PENDING':
      case 'RUNNING':
        return 'This check has not finished yet.';
      default:
        return result.plain || 'No result yet.';
    }
  }

  function optionText(value, fallback) {
    var text = value;
    if (text === undefined || text === null || text === '') { text = fallback; }
    if (text === undefined || text === null || text === '') { return '"?"'; }
    return '"' + String(text) + '"';
  }

  function readableValue(value) {
    var text = String(value == null ? '' : value).trim();
    if (!text) { return ''; }
    var parts = text
      .replace(/\s+/g, ' ')
      .replace(/\s*→\s*/g, ' to ')
      .replace(/\s*=\s*/g, ' is ')
      .split(';')
      .map(function (part) { return part.trim(); })
      .filter(Boolean)
      .map(function (part) { return part.charAt(0).toUpperCase() + part.slice(1); });
    var out = parts.join('. ');
    if (!/[.!?]$/.test(out)) { out += '.'; }
    return out;
  }

  function stageLabel(phase) {
    if (phase === 'B') { return 'the measured run'; }
    if (phase === 'A') { return 'the setup run'; }
    return String(phase || 'the measured run');
  }

  function technicalRows(failure) {
    var at = typeof failure.atMs === 'number' ? (failure.atMs / 1000).toFixed(2) + ' s' : '—';
    var rows = [
      ['Check', String(failure.check || '—')],
      ['What was expected', readableValue(failure.expected)],
      ['What was observed', readableValue(failure.actual)],
      ['CSS selector', failure.selector || '—'],
      ['Element', failure.element || '—'],
      ['AdGuard filter', failure.rule || 'none'],
      ['Stage', stageLabel(failure.phase)],
      ['Observed after', at],
      ['Before that', readableValue(failure.baseline || '—')]
    ];
    if (failure.rows && failure.rows.length) {
      for (var i = 0; i < failure.rows.length; i++) {
        rows.push([String(failure.rows[i][0]), readableValue(failure.rows[i][1])]);
      }
    }
    rows.push(['Extra measurements', readableValue(failure.detail || '—')]);
    return rows;
  }

  function renderTechnicalList(host, failure) {
    host.textContent = '';
    var rows = technicalRows(failure || {});
    for (var i = 0; i < rows.length; i++) {
      host.appendChild(create('dt', null, rows[i][0]));
      host.appendChild(create('dd', null, rows[i][1]));
    }
  }

  function failureCopyText(def, result) {
    var story = failureStory(def, result);
    var lines = [
      'What happened: ' + story.what,
      'What should have happened: ' + story.expected,
      'Why it matters: ' + story.why,
      '',
      'Technical details (for debugging AdGuard):'
    ];
    var rows = technicalRows(result.failure || {});
    for (var i = 0; i < rows.length; i++) {
      lines.push(rows[i][0] + ': ' + rows[i][1]);
    }
    return lines.join('\n');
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
        verdict: 'INFO', evidence: gate.evidence,
        plain: 'Two AdGuard filters could match this item, so the page cannot tell which one did the work. This is an observation, not a verdict.',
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

  function eventLabel(type) {
    var labels = {
      BOOT: 'Page loaded',
      CANARY: 'Checking for AdGuard',
      REMOVE: 'Test item removed',
      DETECTED: 'AdGuard seen',
      NOT_DETECTED: 'AdGuard not seen',
      VERDICT: 'Check finished',
      EXTERNAL_REINSERT: 'AdGuard put something back',
      EXTERNAL_SUMMARY: 'AdGuard put something back',
      PHASE_A_ECHO: 'Setup step',
      ERROR: 'Something went wrong',
      RUN_START: 'Run started',
      STOP: 'Run stopped',
      INFO: 'Note',
      FILE_PROTOCOL: 'Opened as a local file',
      SNAPSHOT: 'Measurement taken',
      SCENARIO_START: 'Check started',
      CONTROL: 'Control step'
    };
    return labels[type] || type;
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
    setText($('last-event'), eventLabel(type) + (scenario ? ' · ' + scenario : ''));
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
    badge.textContent = status === 'detected' ? 'AdGuard seen' : status === 'checking' ? 'looking…' : 'not seen';
    setText($('canary-via'), state.detected
      ? 'AdGuard was first seen ' + (Math.round((state.detectedAtMs || 0) / 100) / 10) + ' s after the page loaded.'
      : 'AdGuard has not been seen on this page.');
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
          rows: extra.rows || null,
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
      plain: '',
      problem: '',
      failure: null,
      needsRule: (def.needsRule || []).slice(),
      expectedHit: resultExpectedHit(def.expectedHit),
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
    if (verdict === 'NEEDS-RULE' || verdict === 'SETUP') { return 'warn'; }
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
    if (def._evidence) {
      var failedEvidence = label === 'FAIL';
      def._evidence.hidden = failedEvidence;
      if (!failedEvidence) { def._evidence.textContent = plainObservation(def, result); }
    }
    if (def._hint) { def._hint.hidden = label !== 'NEEDS-RULE'; }
    if (def._failureBox) {
      var failed = label === 'FAIL' && !!result.failure;
      def._failureBox.hidden = !failed;
      if (failed) {
        var story = failureStory(def, result);
        if (def._failureWhat) { def._failureWhat.textContent = story.what; }
        if (def._failureExpected) { def._failureExpected.textContent = 'What should have happened: ' + story.expected; }
        if (def._failureWhy) { def._failureWhy.textContent = 'Why it matters: ' + story.why; }
        renderTechnicalList(def._failureList, result.failure);
        def._failureText = failureCopyText(def, result);
        if (def._failureTech) { def._failureTech.open = false; }
      } else {
        def._failureText = '';
        if (def._failureList) { def._failureList.textContent = ''; }
        if (def._failureTech) { def._failureTech.open = false; }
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
    result.plain = (out && out.plain) || result.plain || '';
    result.problem = (out && out.problem) ||
      (plainOf(def.id) && plainOf(def.id).problem) || '';
    if (result.verdict === 'FAIL' && !result.plain) {
      result.plain = failureStory(def, result).what;
    }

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
      needsRule: 0, setup: 0, info: 0
    };
    for (var i = 0; i < list.length; i++) {
      switch (list[i].verdict) {
        case 'PASS': counts.pass++; break;
        case 'FAIL': counts.fail++; break;
        case 'NOT DETECTED': counts.notDetected++; break;
        case 'SKIP': counts.skip++; break;
        case 'NEEDS-RULE': counts.needsRule++; break;
        case 'SETUP': counts.setup++; break;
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
        return { verdict: 'FAIL', text: 'Checked and broken: at least one check saw AdGuard change the page.' };
      }
    }
    var allNoActivity = list.length > 0;
    for (i = 0; i < list.length; i++) {
      if (list[i].verdict !== 'NO ACTIVITY') { allNoActivity = false; }
    }
    if (allNoActivity) {
      return {
        verdict: 'NO ACTIVITY',
        text: 'AdGuard did not touch this page. That is good only if you set it up that way, but it is not proof that the feature was on.'
      };
    }
    if (!state.detected) {
      return {
        verdict: 'INCONCLUSIVE',
        text: 'AdGuard did not run here, so nothing could be checked.'
      };
    }
    var blocking = ['NOT DETECTED', 'SKIP', 'NEEDS-RULE', 'SETUP', 'NO ACTIVITY', 'STOPPED', 'PENDING', 'RUNNING'];
    for (i = 0; i < list.length; i++) {
      if (blocking.indexOf(list[i].verdict) !== -1) {
        return {
          verdict: 'PARTIAL',
          text: 'No problems were found, but some checks are not set up or could not run.'
        };
      }
    }
    // INFO observations are reported but do not block the page verdict.
    return { verdict: 'PASS', text: 'Checked and fine: every check that could run matched.' };
  }

  function headlineClass(verdict) {
    if (verdict === 'PASS') { return 'ok'; }
    if (verdict === 'FAIL') { return 'err'; }
    if (verdict === 'PARTIAL') { return 'warn'; }
    return 'off';
  }

  function countsText(counts) {
    var parts = [counts.total === 1 ? '1 check' : counts.total + ' checks'];
    if (counts.pass) { parts.push(counts.pass + ' fine'); }
    if (counts.fail) { parts.push(counts.fail + ' broken'); }
    if (counts.notDetected) { parts.push(counts.notDetected + ' not run'); }
    if (counts.needsRule) { parts.push(counts.needsRule + ' not set up'); }
    if (counts.setup) { parts.push(counts.setup + ' waiting for setup'); }
    if (counts.skip) { parts.push(counts.skip + ' skipped'); }
    if (counts.info) { parts.push(counts.info + ' observation' + (counts.info === 1 ? '' : 's')); }
    return parts.join(' · ');
  }

  function pageSummaryText(list) {
    if (!list.length) { return 'Run the checks to see whether AdGuard changes anything on this page.'; }
    var fails = [];
    var blocked = [];
    var allNoActivity = true;
    var anySetup = false;
    for (var i = 0; i < list.length; i++) {
      var result = list[i];
      if (result.verdict === 'FAIL') { fails.push(result.problem || 'a check did not match'); }
      if (['NOT DETECTED', 'NEEDS-RULE', 'SETUP', 'NO ACTIVITY', 'SKIP', 'STOPPED', 'PENDING', 'RUNNING'].indexOf(result.verdict) !== -1) {
        blocked.push(result);
      }
      if (result.verdict !== 'NO ACTIVITY') { allNoActivity = false; }
      if (result.verdict === 'SETUP') { anySetup = true; }
    }
    if (fails.length) {
      return (fails.length === 1 ? 'One thing breaks here' : fails.length + ' things break here') +
        ': ' + fails.join('; ') + '. Open each broken check to see what happened.';
    }
    if (allNoActivity) {
      return 'AdGuard did not touch this page. That is good only if you set it up that way, but it is not proof that the feature was on.';
    }
    if (anySetup) {
      return 'This page is not set up yet: AdGuard is still filtering it. Pause it or add it to the exceptions list, then reload and run again.';
    }
    if (!state.detected) { return 'AdGuard did not run here, so nothing could be checked.'; }
    if (blocked.length) {
      return 'Nothing is broken in the checks that could run, but some checks are not set up or could not run.';
    }
    return 'Nothing is broken on this page: every check that could run matched.';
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
    var summary = $('page-summary');
    if (!summary) {
      summary = create('p', 'page-summary', '');
      summary.id = 'page-summary';
      var head = document.querySelector('.page-head');
      if (head && head.parentNode) { head.parentNode.insertBefore(summary, head.nextSibling); }
      else if (node && node.parentNode) { node.parentNode.insertBefore(summary, node); }
    }
    summary.textContent = pageSummaryText(list);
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
      summary: pageSummaryText(list),
      problems: list.filter(function (r) { return r.verdict === 'FAIL'; })
        .map(function (r) { return r.problem || 'a check did not match'; }),
      counts: counts,
      scenarios: list.map(function (result) {
        return {
          id: result.id, title: result.title, verdict: result.verdict,
          attribution: result.attribution, evidence: result.evidence,
          plain: result.plain, problem: result.problem,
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
      return { verdict: 'INCONCLUSIVE', text: 'No page has published results yet.' };
    }
    for (var f = 0; f < withData.length; f++) {
      if (withData[f].data.headline && withData[f].data.headline.verdict === 'FAIL') {
        return { verdict: 'FAIL', text: 'Checked and broken: at least one page saw AdGuard change something it should not.' };
      }
    }
    var indexRow = null;
    for (var x = 0; x < all.pages.length; x++) {
      if (all.pages[x].id === 'index') { indexRow = all.pages[x]; }
    }
    if (!indexRow || !indexRow.data || !indexRow.data.counter || !indexRow.data.counter.detected) {
      return {
        verdict: 'INCONCLUSIVE',
        text: 'AdGuard did not run on the hub page, so the page results cannot be trusted.'
      };
    }
    var missing = [];
    for (var m = 0; m < all.pages.length; m++) {
      if (!all.pages[m].data) { missing.push(all.pages[m].id); }
    }
    if (missing.length) {
      return { verdict: 'PARTIAL', text: 'Some pages have not been run yet: ' + missing.join(', ') + '.' };
    }
    for (var p = 0; p < withData.length; p++) {
      if (!withData[p].data.headline || withData[p].data.headline.verdict !== 'PASS') {
        return {
          verdict: 'PARTIAL',
          text: 'No problems were found, but some pages have checks that are not set up or could not run.'
        };
      }
    }
    return { verdict: 'PASS', text: 'Checked and fine: all eight pages matched.' };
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
        var sub = create('div', 'sub', meta.ids || meta.area || '');
        tdPage.appendChild(sub);

        var tdArea = create('td', null, meta.area || '—');
        var tdRun = create('td', 'mono', '—');
        var tdCounter = document.createElement('td');
        var counterBadge = create('span', 'badge off', '—');
        tdCounter.appendChild(counterBadge);
        var tdVerdict = document.createElement('td');
        var verdictBadge = create('span', 'badge off', 'not run');
        tdVerdict.appendChild(verdictBadge);
        var tdCounts = document.createElement('td');
        var plainLine = create('div', 'hub-plain', '—');
        var countsLine = create('div', 'sub', '—');
        tdCounts.appendChild(plainLine);
        tdCounts.appendChild(countsLine);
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
          run: tdRun, counter: counterBadge, verdict: verdictBadge,
          counts: countsLine, plain: plainLine
        });
      }
      state.hubReady = true;
    }

    var chipHost = $('hub-chips');
    if (chipHost && !state.hubChipsReady) {
      for (var c = 0; c < PAGES.length; c++) {
        var chip = create('span', 'chip');
        var id = create('span', 'chip-id', PAGES[c].area || PAGES[c].id);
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

  function hubPlainLine(data) {
    if (!data) { return 'not run yet'; }
    var problems = data.problems || [];
    if (problems.length) {
      return problems.length + ' problem' + (problems.length === 1 ? '' : 's') + ': ' + problems.join('; ');
    }
    if (!data.counter || !data.counter.detected) { return 'AdGuard did not run here'; }
    if (data.headline && data.headline.verdict === 'PASS') { return 'no problems found'; }
    return 'no problems found, but some checks did not run';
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
      setText(cells.plain, hubPlainLine(data));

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
        appendRuleItem(hostname, setupRules[s], setupList, true);
      }
      setupBox.appendChild(setupList);
      setupHost.appendChild(setupBox);
      if (pageId !== 'index') {
        setupHost.appendChild(create('p', 'sub',
          'AdGuard is detected without any filter. The filters above only exercise the extra checks.'));
      }
    }

    var copyAll = $('copy-all-rules');
    if (copyAll) {
      copyAll.textContent = 'Copy ALL filters (' + ALL_RULES.length + ')';
      if (!copyAll._csshcWired) {
        copyAll._csshcWired = true;
        copyAll.addEventListener('click', function () {
          var button = this;
          var label = 'Copy ALL filters (' + ALL_RULES.length + ')';
          var text = ALL_RULES.map(function (rule) { return hostname + rule; }).join('\n');
          copyText(text, 'all filters').then(function (ok) {
            button.textContent = ok ? 'Copied ALL filters (' + ALL_RULES.length + ')' : 'See fallback';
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
        copyText(text, 'page filters').then(function (ok) {
          button.textContent = ok ? 'Copied page rules' : 'See fallback';
          setTimeout(function () { button.textContent = label; }, 1800);
        });
      });
    }

    var setupNote = $('setup-all-note');
    if (!setupNote && copyAll && copyAll.parentNode && copyAll.parentNode.parentNode) {
      setupNote = create('p', 'sub setup-all-note',
        'One paste is safe: each filter only affects the page it belongs to. Use “Only this page” for narrow runs such as M01. Never add a filter for the page body; it would hide the whole page.');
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
        details.appendChild(create('summary', null, meta.title + ' — ' + meta.ids));
        var list = document.createElement('ul');
        for (var j = 0; j < meta.rules.length; j++) {
          appendRuleItem(hostname, meta.rules[j], list);
        }
        details.appendChild(list);
        reference.appendChild(details);
      }
    }
  }

  var ruleItemSeq = 0;

  function appendRuleItem(hostname, suffix, list, friendly) {
    var rule = hostname + suffix;
    var li = document.createElement('li');
    var label = friendly ? 'AdGuard filter ' + (++ruleItemSeq) : rule;
    var code = create('code', friendly ? 'rule-label' : null, label);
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
      title.appendChild(create('span', 'name', plainTitle(def)));
      var badge = create('span', 'badge off', 'PENDING');
      head.appendChild(title);
      head.appendChild(badge);
      card.appendChild(head);

      var expectText = plainExpect(def);
      if (expectText) { card.appendChild(create('p', 'expect', expectText)); }
      var noteText = plainNote(def);
      if (noteText) { card.appendChild(create('p', 'scenario-note', noteText)); }

      var evidence = create('p', 'evidence observation', '—');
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

      var failureBox = document.createElement('div');
      failureBox.className = 'failure-story';
      failureBox.hidden = true;
      var failureWhat = create('p', 'failure-what', '');
      var failureExpected = create('p', 'failure-expected', '');
      var failureWhy = create('p', 'failure-why', '');
      failureBox.appendChild(failureWhat);
      failureBox.appendChild(failureExpected);
      failureBox.appendChild(failureWhy);

      var failureTech = document.createElement('details');
      failureTech.className = 'failure-tech';
      failureTech.appendChild(create('summary', null, 'Technical details (for whoever debugs AdGuard)'));
      var failureList = create('dl', 'failure-fields', '');
      failureTech.appendChild(failureList);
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
      failureTech.appendChild(failureButton);
      failureBox.appendChild(failureTech);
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
      details.appendChild(create('summary', null, 'Raw measurements (technical)'));
      var pre = create('pre', null, 'not run yet');
      details.appendChild(pre);
      card.appendChild(details);

      host.appendChild(card);
      def._card = card;
      def._badge = badge;
      def._evidence = evidence;
      def._hint = hint;
      def._failureBox = failureBox;
      def._failureWhat = failureWhat;
      def._failureExpected = failureExpected;
      def._failureWhy = failureWhy;
      def._failureList = failureList;
      def._failureTech = failureTech;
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
          plain: 'The item was hidden by a matched AdGuard filter.',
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
          plain: 'Of the two candidate filters, only the one written for this block counted the item; the other one did not.',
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
          plain: 'The report named the block that says “E06 element string”.',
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
        return {
          verdict: 'FAIL', evidence,
          plain: 'AdGuard left its note on the item itself, although the filter was supposed to add text before it.',
          note: 'The element marker was non-empty; the documented pseudo false negative did not reproduce.',
          failure: ctx.fail('E07/ELEMENT_MARKER', 'the element itself carries no filter mark', 'element marker="' + em + '"',
            { selector: '.csshc-pseudo', element: ctx.def._baitNode, detail: 'before marker="' + bm + '"' })
        };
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
        return { verdict: 'PASS', evidence, plain: 'The parent carried a note from AdGuard and the child did not.', note: 'Parent marker present, child marker empty.' };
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
        return {
          verdict: 'PASS', evidence,
          note: 'The element was hidden, so the :has() rule matched it. The hit marker was not readable on this path; the page does not claim a hit count.'
        };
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
        return { verdict: 'PASS', evidence, plain: 'AdGuard kept working while the strange values were on the page.', note: 'No window error was observed while the malformed markers were attached.' };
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
          plain: 'The item’s background became ' + bg + '.',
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
          plain: 'The text stayed as “keep”.',
          note: 'The marker is a user-filter hit, exactly one page rule matches the element, and content: keep is preserved.'
        };
      }
    });

    defineScenario({
      id: 'E13', kind: 'attached', title: 'ExtendedCss :has() rule',
      expect: 'A #?# :has() rule hides or removes the matched element; no --adguard-hit marker is expected.',
      needsRule: ['#?#.csshc-exthas:has(> .csshc-kid)'], windowMs: 600, phaseA: 'none',
      expectedHit: {
        rule: ['#?#.csshc-exthas:has(> .csshc-kid)'],
        element: 'div.csshc-exthas',
        count: 1,
        frame: null,
        note: 'the #?# rule hides/removes the element; no --adguard-hit marker expectation'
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
          verdict: 'PASS', attribution: 'rule uniqueness + open tag + hidden effect', evidence,
          note: 'The #?# rule effect is visible and the element is uniquely matched. This rule exposes no --adguard-hit marker, so the page does not claim a hit count.'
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
    updatePageVerdict();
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
    optionText: optionText,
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
