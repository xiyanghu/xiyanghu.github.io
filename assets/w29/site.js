// w29 site script: the dark-mode toggle, and the research-area filter on the publications page.
// The home page accordion is plain <details name="areas"> and needs no script.

// Dark mode. The <head> script sets data-theme before the first paint; this wires up the button.
(function () {
  "use strict";
  var root = document.documentElement;
  var btn = document.querySelector(".mode");
  var media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  function saved() {
    try { return localStorage.getItem("theme"); } catch (e) { return null; }
  }
  function show(theme) {
    root.setAttribute("data-theme", theme);
    if (btn) {
      var label = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
    }
  }

  show(root.getAttribute("data-theme") === "dark" ? "dark" : "light");
  if (btn) {
    btn.addEventListener("click", function () {
      var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      try { localStorage.setItem("theme", next); } catch (e) {}
      show(next);
    });
  }
  // Until the visitor picks a mode, follow the system setting as it changes.
  if (media && media.addEventListener) {
    media.addEventListener("change", function (e) {
      var t = saved();
      if (t !== "light" && t !== "dark") show(e.matches ? "dark" : "light");
    });
  }
})();

// Home page, desktop only (on phones the page is long and the rows stack their keywords anyway):
// 1. Research Areas: give every row the height of the tallest one (a long keyword list can wrap to a
//    second line on narrower screens).
// 2. When the window is taller than the page, the footer sits at the bottom of the window and the
//    spare height would all land between the content and the sponsors. Move half of it above the
//    content so the gap under the nav bar matches the gap above the sponsors. This is measured on
//    load and on resize only, so opening or closing a row never makes the content jump.
(function () {
  "use strict";
  var acc = document.querySelector(".acc");
  var main = document.querySelector(".main");
  var bar = document.querySelector(".bar");
  var spons = document.querySelector(".spons-row");
  if (!acc || !window.matchMedia) return;
  var wide = window.matchMedia("(min-width: 901px)");
  function even() {
    acc.style.removeProperty("--hd-h");
    if (!wide.matches) return;
    var max = 0;
    acc.querySelectorAll(".hd").forEach(function (h) { max = Math.max(max, h.offsetHeight); });
    acc.style.setProperty("--hd-h", max + "px");
  }
  function balance() {
    if (!main || !bar || !spons) return;
    main.style.removeProperty("--lift");
    if (!wide.matches) return;
    var bottom = 0;
    main.querySelectorAll(":scope > *").forEach(function (el) {
      bottom = Math.max(bottom, el.getBoundingClientRect().bottom);
    });
    var above = acc.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
    var below = spons.getBoundingClientRect().top - bottom;
    var lift = Math.floor((below - above) / 2);
    if (lift > 0) main.style.setProperty("--lift", lift + "px");
  }
  function layout() { even(); balance(); }
  layout();
  window.addEventListener("resize", layout);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
})();

// Figure viewer: click a paper's figure to open it in a popup; the mouse wheel (or pinch) zooms
// around the pointer, drag pans, double-click toggles zoom, Esc / ✕ / a click outside closes.
(function () {
  "use strict";
  var thumbs = Array.prototype.slice.call(document.querySelectorAll(".pp .th img"));
  if (!thumbs.length || typeof HTMLDialogElement !== "function") return;

  var MIN = 0.01, MAX = 8;   // zoom range: 1% – 800%
  var dlg, stage, pic, cap, pct;
  var s = 1, tx = 0, ty = 0;          // scale and translation (px, from the centered position)
  var pointers = {}, last = null, pinch = null, lastFocus = null;

  function icon(id) { return '<svg class="ic" aria-hidden="true"><use href="#' + id + '"/></svg>'; }

  function build() {
    dlg = document.createElement("dialog");
    dlg.className = "lbx";
    dlg.setAttribute("aria-label", "Figure viewer");
    dlg.innerHTML =
      '<div class="lbx-bar">' +
      '<button type="button" data-act="out" aria-label="Zoom out" title="Zoom out">' + icon("i-minus") + "</button>" +
      '<span class="lbx-pct" aria-live="polite">100%</span>' +
      '<button type="button" data-act="in" aria-label="Zoom in" title="Zoom in">' + icon("i-plus") + "</button>" +
      '<button type="button" data-act="fit" aria-label="Fit to screen" title="Fit to screen">' + icon("i-fit") + "</button>" +
      '<button type="button" data-act="close" aria-label="Close" title="Close (Esc)">' + icon("i-x") + "</button>" +
      "</div>" +
      '<div class="lbx-stage" tabindex="-1"><img class="lbx-img" alt="" draggable="false"></div>' +
      '<p class="lbx-cap"></p>';
    document.body.appendChild(dlg);
    stage = dlg.querySelector(".lbx-stage");
    pic = dlg.querySelector(".lbx-img");
    cap = dlg.querySelector(".lbx-cap");
    pct = dlg.querySelector(".lbx-pct");

    dlg.querySelector(".lbx-bar").addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (!b) return;
      var act = b.getAttribute("data-act");
      if (act === "close") dlg.close();
      else if (act === "fit") set(1, 0, 0);
      else zoomAt(null, act === "in" ? 1.5 : 1 / 1.5);
    });
    dlg.addEventListener("close", function () {
      if (dlg.open) return;   // reopened before this (asynchronous) event arrived
      document.documentElement.classList.remove("lbx-open");
      pic.removeAttribute("src");
      if (lastFocus) lastFocus.focus();
    });
    // a click on the dark area around the figure closes the viewer
    // (pointer capture retargets clicks to the stage, so remember where the press started)
    stage.addEventListener("click", function () { if (stage.downOnBg && !stage.moved) dlg.close(); });
    dlg.addEventListener("keydown", function (e) {
      if (e.key === "+" || e.key === "=") zoomAt(null, 1.25);
      else if (e.key === "-" || e.key === "_") zoomAt(null, 0.8);
      else if (e.key === "0") set(1, 0, 0);
    });

    stage.addEventListener("wheel", function (e) {
      e.preventDefault();
      var dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;   // lines -> px
      zoomAt(e, Math.exp(-dy * 0.0022));
    }, { passive: false });
    pic.addEventListener("dblclick", function (e) {
      if (Math.abs(s - 1) > 0.01) set(1, 0, 0);   // back to 100% from any zoom
      else zoomAt(e, 2.5);
    });

    stage.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      stage.downOnBg = e.target === stage;
      stage.setPointerCapture(e.pointerId);
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      stage.moved = false;
      var ids = Object.keys(pointers);
      if (ids.length === 1) last = { x: e.clientX, y: e.clientY };
      if (ids.length === 2) {
        var a = pointers[ids[0]], b = pointers[ids[1]];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: s };
      }
    });
    stage.addEventListener("pointermove", function (e) {
      if (!pointers[e.pointerId]) return;
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pointers);
      if (ids.length === 2 && pinch) {
        var a = pointers[ids[0]], b = pointers[ids[1]];
        var mid = { clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 };
        zoomAt(mid, (pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d) / s);
        stage.moved = true;
      } else if (ids.length === 1 && last) {
        var dx = e.clientX - last.x, dy = e.clientY - last.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) stage.moved = true;
        last = { x: e.clientX, y: e.clientY };
        if (s > 1) set(s, tx + dx, ty + dy);
      }
    });
    function up(e) {
      delete pointers[e.pointerId];
      if (Object.keys(pointers).length < 2) pinch = null;
      last = null;
      setTimeout(function () { stage.moved = false; }, 0);
    }
    stage.addEventListener("pointerup", up);
    stage.addEventListener("pointercancel", up);
  }

  // keep the zoomed figure covering the stage instead of drifting off it
  function clamp(scale, x, y) {
    var w = pic.offsetWidth * scale, h = pic.offsetHeight * scale;
    var mx = Math.max(0, (w - stage.clientWidth) / 2), my = Math.max(0, (h - stage.clientHeight) / 2);
    return [Math.min(mx, Math.max(-mx, x)), Math.min(my, Math.max(-my, y))];
  }
  function set(scale, x, y) {
    s = Math.min(MAX, Math.max(MIN, scale));
    var c = clamp(s, x, y);
    tx = c[0]; ty = c[1];
    pic.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + s + ")";
    pct.textContent = Math.round(s * 100) + "%";
    stage.classList.toggle("zoomed", s > 1.01);
  }
  // zoom by `factor`, keeping the point under the pointer (or the stage center) still
  function zoomAt(e, factor) {
    var next = Math.min(MAX, Math.max(MIN, s * factor));
    var r = stage.getBoundingClientRect();
    var px = e ? e.clientX - (r.left + r.width / 2) : 0;
    var py = e ? e.clientY - (r.top + r.height / 2) : 0;
    set(next, px - (px - tx) * next / s, py - (py - ty) * next / s);
  }

  function open(img) {
    if (!dlg) build();
    lastFocus = document.activeElement;
    var card = img.closest(".pp");
    var title = card && card.querySelector(".pt");
    cap.textContent = title ? title.textContent.trim() : "";
    pic.alt = title ? "Figure from: " + cap.textContent : "Figure";
    pic.src = img.getAttribute("src");   // the full-size file, not the small WebP the card shows
    set(1, 0, 0);
    document.documentElement.classList.add("lbx-open");
    dlg.showModal();
    stage.focus({ preventScroll: true });   // keyboard zoom works at once, no focus ring on a button
  }

  thumbs.forEach(function (img) {
    var box = img.closest(".th");
    box.classList.add("zoomable");
    box.setAttribute("role", "button");
    box.setAttribute("tabindex", "0");
    var card = img.closest(".pp"), title = card && card.querySelector(".pt");
    box.setAttribute("aria-label", "Enlarge figure" + (title ? ": " + title.textContent.trim() : ""));
    box.addEventListener("click", function () { open(img); });
    box.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(img); }
    });
  });
})();

// Publications filter.
(function () {
  "use strict";

  var bar = document.querySelector(".flt");
  if (!bar) return;

  var chips = Array.prototype.slice.call(bar.querySelectorAll(".chip"));
  var papers = Array.prototype.slice.call(document.querySelectorAll(".pubs-main .pp"));
  var years = Array.prototype.slice.call(document.querySelectorAll(".pubs-main .yr"));
  var empty = document.querySelector(".flt-empty");
  var known = chips.map(function (c) { return c.getAttribute("data-tag"); });

  function apply(tag, push) {
    if (known.indexOf(tag) < 0) tag = "";
    chips.forEach(function (c) {
      c.setAttribute("aria-pressed", c.getAttribute("data-tag") === tag ? "true" : "false");
    });
    papers.forEach(function (p) {
      var areas = (p.getAttribute("data-areas") || "").split(" ");
      p.hidden = tag !== "" && areas.indexOf(tag) < 0;
    });
    var any = false;
    years.forEach(function (y) {
      var shown = y.querySelector(".pp:not([hidden])") !== null;
      y.hidden = !shown;
      any = any || shown;
    });
    if (empty) empty.hidden = any;
    if (push) {
      var url = new URL(window.location.href);
      if (tag) url.searchParams.set("tag", tag);
      else url.searchParams.delete("tag");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  }

  chips.forEach(function (c) {
    c.addEventListener("click", function () {
      var tag = c.getAttribute("data-tag");
      if (c.getAttribute("aria-pressed") === "true" && tag !== "") tag = "";
      apply(tag, true);
      var top = bar.getBoundingClientRect().top + window.pageYOffset;
      if (window.pageYOffset > top) window.scrollTo(0, top);
    });
  });

  // Draw a rule under the filter bar once it sticks to the top of the window.
  if ("IntersectionObserver" in window) {
    var mark = document.createElement("div");
    bar.parentNode.insertBefore(mark, bar);
    new IntersectionObserver(function (entries) {
      bar.classList.toggle("stuck", !entries[0].isIntersecting);
    }).observe(mark);
  }

  apply(new URLSearchParams(window.location.search).get("tag") || "", false);
})();
