/*!
 * SquarelyMarkUp v1.2
 * Live site feedback pins for Squarespace.
 * One script tag in Code Injection > Footer covers every page of the site.
 * Dormant for real visitors. Activates via ?markup=TOKEN, or automatically
 * for a logged in Squarespace admin. Turn off in page, or with ?markup=off
 */
(function () {
  "use strict";

  var S = document.currentScript || (function () {
    var all = document.getElementsByTagName("script");
    return all[all.length - 1];
  })();
  var D = (S && S.dataset) || {};

  var CFG = {
    url: D.supabaseUrl || "https://YOUR-PROJECT.supabase.co",
    key: D.supabaseKey || "YOUR-ANON-KEY",
    site: D.siteKey || "site",
    token: D.token || "review",
    table: D.table || "smk_comments"
  };

  /* ------------------------------------------------------------------ *
   * Activation
   *
   * data-mode="both"   default. Token link OR a logged in Squarespace admin.
   *           "token"  client review only. Invisible to you unless you use a link.
   *           "admin"  you only. Clients cannot see it even with a valid token.
   *
   * data-hosts limits which domains it may run on. Default is anywhere, so it
   * keeps working after the site moves to its real domain. Narrow it with
   * data-hosts="*.squarespace.com" if you want it to die at go live.
   * ------------------------------------------------------------------ */
  var MODE = (D.mode || "both").toLowerCase();

  var HOSTS = (D.hosts || "*").split(",")
    .map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
  var here = location.hostname.toLowerCase();
  var hostOk = HOSTS.some(function (p) {
    if (p === "*") return true;
    if (p.slice(0, 2) === "*.") {
      var base = p.slice(2);
      return here === base || here.slice(-(base.length + 1)) === "." + base;
    }
    return here === p;
  });
  if (!hostOk) return;

  /* Never run inside the Squarespace page editor. The editor loads the site in
     an iframe and intercepts clicks to select blocks, so pin placement would
     fight it. Use Preview, or view the site logged in, instead. */
  var framed = true;
  try { framed = window.self !== window.top; } catch (e) { framed = true; }
  if (framed && D.allowFrame !== "true") return;

  var FLAG = "smk:on:" + CFG.site;
  var HIDE = "smk:hide:" + CFG.site;
  var NAME = "smk:name";
  var ls = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };

  /* Logged in Squarespace admin, so the widget appears for you without a link.
     Best effort across templates. Falls back to the token path if it misses. */
  function isAdmin() {
    try {
      var c = window.Static && window.Static.SQUARESPACE_CONTEXT;
      if (c && c.authenticatedAccount) return true;
    } catch (e) {}
    try {
      var cl = document.documentElement.className + " " + (document.body ? document.body.className : "");
      if (/sqs-edit-mode|sqs-is-authenticated|squarespace-authenticated/.test(cl)) return true;
    } catch (e) {}
    return false;
  }

  var q = new URLSearchParams(location.search).get("markup");
  if (q === "off") { ls.del(FLAG); ls.set(HIDE, "1"); return; }
  if (q === "on" || (q && q === CFG.token)) { ls.del(HIDE); ls.set(FLAG, "1"); }

  var byToken = MODE !== "admin" && ls.get(FLAG) === "1";
  var byAdmin = MODE !== "token" && ls.get(HIDE) !== "1" && isAdmin();
  var ADMIN = byAdmin && !byToken;
  if (!byToken && !byAdmin) return;

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  function api(method, qs, body) {
    var opts = {
      method: method,
      headers: {
        apikey: CFG.key,
        Authorization: "Bearer " + CFG.key,
        "Content-Type": "application/json",
        Prefer: method === "POST" ? "return=representation" : "return=minimal"
      }
    };
    if (body) opts.body = JSON.stringify(body);
    return fetch(CFG.url + "/rest/v1/" + CFG.table + (qs || ""), opts).then(function (r) {
      if (!r.ok) throw new Error(r.status + " " + r.statusText);
      return r.status === 204 ? null : r.json();
    });
  }

  var PATH = location.pathname.replace(/\/+$/, "") || "/";
  var items = [], me = ls.get(NAME) || "", pinning = false;
  var host, root, layer, fab, count, sheet, popover, banner;

  /* ---------- anchoring ---------- */
  function selectorFor(el) {
    if (!el || el === document.body || el.nodeType !== 1) return "body";
    var parts = [], n = el, depth = 0;
    while (n && n.nodeType === 1 && depth < 8) {
      if (n.dataset && n.dataset.blockId) { parts.unshift('[data-block-id="' + n.dataset.blockId + '"]'); break; }
      if (n.dataset && n.dataset.sectionId) { parts.unshift('[data-section-id="' + n.dataset.sectionId + '"]'); break; }
      if (n.id && !/^\d/.test(n.id) && document.querySelectorAll("#" + cssEsc(n.id)).length === 1) {
        parts.unshift("#" + cssEsc(n.id)); break;
      }
      var p = n.parentElement;
      if (!p || p === document.documentElement) { parts.unshift(n.tagName.toLowerCase()); break; }
      parts.unshift(n.tagName.toLowerCase() + ":nth-child(" + (Array.prototype.indexOf.call(p.children, n) + 1) + ")");
      n = p; depth++;
    }
    return parts.join(" > ");
  }
  function cssEsc(s) { return window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/[^a-zA-Z0-9_-]/g, "\\$&"); }

  function docHeight() { return Math.max(document.body.scrollHeight, document.documentElement.scrollHeight); }

  function docPos(c) {
    var el = null;
    try { el = c.selector ? document.querySelector(c.selector) : null; } catch (e) {}
    if (el) {
      var r = el.getBoundingClientRect();
      if (r.width || r.height) {
        return { x: r.left + window.scrollX + r.width * (c.rx || 0),
                 y: r.top + window.scrollY + r.height * (c.ry || 0) };
      }
    }
    return { x: (c.dx || 0) * document.documentElement.scrollWidth,
             y: (c.dy || 0) * docHeight() };
  }

  /* ---------- boot ---------- */
  function boot() {
    host = document.createElement("div");
    host.id = "smk-host";
    host.style.cssText = "position:absolute;top:0;left:0;width:0;height:0;z-index:2147483000";
    document.body.appendChild(host);
    root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    root.innerHTML = css() + shell();

    layer = root.getElementById("layer");
    fab = root.getElementById("fab");
    count = root.getElementById("count");
    sheet = root.getElementById("sheet");
    popover = root.getElementById("pop");
    banner = root.getElementById("banner");

    fab.addEventListener("click", function () { setPinning(!pinning); });
    root.getElementById("listBtn").addEventListener("click", toggleSheet);
    root.getElementById("closeSheet").addEventListener("click", toggleSheet);
    root.getElementById("quit").addEventListener("click", function () {
      ls.del(FLAG); ls.set(HIDE, "1"); location.href = location.pathname;
    });
    if (ADMIN) root.getElementById("sheet").classList.add("admin");

    document.addEventListener("click", onDocClick, true);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { setPinning(false); hidePop(); }
    });
    window.addEventListener("resize", place);
    window.addEventListener("load", place);
    setInterval(place, 1200);
    setInterval(pull, 15000);
    pull();
  }

  function pull() {
    api("GET", "?site_key=eq." + encodeURIComponent(CFG.site) +
                "&path=eq." + encodeURIComponent(PATH) +
                "&order=created_at.asc")
      .then(function (rows) { items = rows || []; draw(); })
      .catch(function (e) { toast("Cannot reach the comment store. " + e.message); });
  }

  /* ---------- pinning ---------- */
  function setPinning(on) {
    pinning = on;
    document.documentElement.style.cursor = on ? "crosshair" : "";
    fab.classList.toggle("on", on);
    fab.textContent = on ? "Cancel" : "Add comment";
    banner.style.display = on ? "block" : "none";
    if (on) { sheet.classList.remove("open"); hidePop(); }
  }

  function onDocClick(e) {
    if (!pinning) return;
    if (e.target && e.target.id === "smk-host") return;
    if (e.target && e.target.closest && e.target.closest("#smk-host")) return;
    e.preventDefault(); e.stopPropagation();
    setPinning(false);

    var el = e.target, r = el.getBoundingClientRect();
    var draft = {
      site_key: CFG.site,
      path: PATH,
      url: location.href.split("?")[0],
      page_title: (document.title || "").slice(0, 120),
      selector: selectorFor(el),
      rx: r.width ? (e.clientX - r.left) / r.width : 0.5,
      ry: r.height ? (e.clientY - r.top) / r.height : 0.5,
      dx: (e.clientX + window.scrollX) / document.documentElement.scrollWidth,
      dy: (e.clientY + window.scrollY) / docHeight(),
      vw: window.innerWidth,
      viewport: window.innerWidth < 768 ? "mobile" : "desktop",
      ua: navigator.userAgent.slice(0, 200),
      author: me || "", body: "", status: "open", replies: []
    };
    compose(draft, e.clientX + window.scrollX, e.clientY + window.scrollY);
  }

  function compose(draft, x, y) {
    showPop(x, y,
      '<div class="ph">New comment</div>' +
      '<input id="pn" placeholder="Your name" value="' + esc(me) + '">' +
      '<textarea id="pt" placeholder="What needs to change here?"></textarea>' +
      '<div class="pr"><button id="pc" class="ghost">Cancel</button><button id="ps" class="solid">Add comment</button></div>');
    var t = root.getElementById(me ? "pt" : "pn");
    if (t) setTimeout(function () { t.focus(); }, 40);
    root.getElementById("pc").onclick = hidePop;
    root.getElementById("ps").onclick = function () {
      var txt = root.getElementById("pt").value.trim();
      if (!txt) return;
      me = root.getElementById("pn").value.trim() || "Client";
      ls.set(NAME, me);
      draft.author = me; draft.body = txt;
      hidePop();
      api("POST", "", draft).then(function (rows) {
        items.push(rows && rows[0] ? rows[0] : draft);
        draw(); toast("Comment added");
      }).catch(function (e) { toast("Could not save: " + e.message); });
    };
  }

  /* ---------- render ---------- */
  function draw() {
    layer.innerHTML = "";
    items.forEach(function (c, i) {
      var p = document.createElement("button");
      p.className = "pin" + (c.status === "done" ? " done" : "");
      p.textContent = i + 1;
      p.onclick = function (ev) { ev.stopPropagation(); openPin(i); };
      layer.appendChild(p);
    });
    place();
    var open = items.filter(function (c) { return c.status !== "done"; }).length;
    count.textContent = open;
    count.style.display = open ? "grid" : "none";
    drawList();
  }

  function place() {
    if (!layer) return;
    for (var i = 0; i < layer.children.length; i++) {
      var el = layer.children[i], c = items[i];
      if (!c) continue;
      var p = docPos(c);
      el.style.left = p.x + "px";
      el.style.top = p.y + "px";
    }
  }

  function openPin(i) {
    var c = items[i], p = docPos(c);
    var reps = (c.replies || []).map(function (r) {
      return '<div class="rep"><b>' + esc(r.author) + '</b> ' + esc(r.text) + '</div>';
    }).join("");
    showPop(p.x, p.y,
      '<div class="ph"><span class="tag' + (c.status === "done" ? " done" : "") + '">' + (i + 1) + '</span> ' + esc(c.author) + '</div>' +
      '<div class="pb">' + esc(c.body) + '</div>' + reps +
      '<textarea id="pr" placeholder="Reply"></textarea>' +
      '<div class="pr"><button id="pd" class="ghost danger">Delete</button>' +
      '<button id="pk" class="ghost">' + (c.status === "done" ? "Reopen" : "Resolve") + '</button>' +
      '<button id="pp" class="solid">Reply</button></div>');

    root.getElementById("pk").onclick = function () {
      var next = c.status === "done" ? "open" : "done";
      api("PATCH", "?id=eq." + c.id, { status: next }).then(function () { c.status = next; hidePop(); draw(); });
    };
    root.getElementById("pd").onclick = function () {
      api("DELETE", "?id=eq." + c.id).then(function () {
        items = items.filter(function (x) { return x.id !== c.id; });
        hidePop(); draw();
      });
    };
    root.getElementById("pp").onclick = function () {
      var txt = root.getElementById("pr").value.trim();
      if (!txt) return;
      me = me || "Client";
      var reps2 = (c.replies || []).concat([{ author: me, text: txt, at: Date.now() }]);
      api("PATCH", "?id=eq." + c.id, { replies: reps2 }).then(function () {
        c.replies = reps2; hidePop(); draw(); toast("Reply posted");
      });
    };
  }

  function drawList() {
    var box = root.getElementById("rows");
    if (!items.length) { box.innerHTML = '<div class="none">No comments on this page yet.</div>'; return; }
    box.innerHTML = items.map(function (c, i) {
      return '<div class="row' + (c.status === "done" ? " done" : "") + '" data-i="' + i + '">' +
        '<span class="tag' + (c.status === "done" ? " done" : "") + '">' + (i + 1) + '</span>' +
        '<div><b>' + esc(c.author) + '</b><div class="rb">' + esc(c.body) + '</div></div></div>';
    }).join("");
    Array.prototype.forEach.call(box.querySelectorAll(".row"), function (r) {
      r.onclick = function () {
        var i = +r.dataset.i, p = docPos(items[i]);
        sheet.classList.remove("open");
        window.scrollTo({ top: Math.max(0, p.y - window.innerHeight / 2), behavior: "smooth" });
        setTimeout(function () { openPin(i); }, 420);
      };
    });
  }

  function toggleSheet() { sheet.classList.toggle("open"); hidePop(); }

  function showPop(x, y, html) {
    popover.innerHTML = html;
    popover.style.display = "block";
    var w = 300;
    popover.style.left = Math.min(Math.max(8, x - w / 2), document.documentElement.scrollWidth - w - 8) + "px";
    popover.style.top = (y + 14) + "px";
    popover.style.width = w + "px";
    var r = popover.getBoundingClientRect();
    if (r.bottom > window.innerHeight + window.scrollY - 10) {
      popover.style.top = Math.max(8, y - r.height - 14) + "px";
    }
  }
  function hidePop() { popover.style.display = "none"; popover.innerHTML = ""; }

  function toast(msg) {
    var t = root.getElementById("toast");
    t.textContent = msg; t.classList.add("on");
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { t.classList.remove("on"); }, 2600);
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function shell() {
    return '<div id="layer"></div><div id="pop"></div>' +
      '<div id="banner">Click the spot you want to comment on</div>' +
      '<div id="dock">' +
        '<button id="listBtn" class="chip">Comments<span id="count">0</span></button>' +
        '<button id="fab" class="chip go">Add comment</button>' +
      '</div>' +
      '<div id="sheet">' +
        '<div class="sh"><b>This page</b><span class="brand">SquarelyMarkUp</span><span class="adm">admin</span>' +
          '<span style="flex:1"></span>' +
          '<button id="quit" class="lnk">Turn off</button>' +
          '<button id="closeSheet" class="lnk">Close</button></div>' +
        '<div id="rows"></div>' +
      '</div><div id="toast"></div>';
  }

  function css() {
    return '<style>' +
      ':host,*{box-sizing:border-box}' +
      'button{font:inherit;cursor:pointer;border:none;background:none}' +
      '#layer,#pop,#dock,#sheet,#banner,#toast{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#12151C}' +
      '#layer{position:absolute;top:0;left:0}' +
      '.pin{position:absolute;transform:translate(-50%,-100%);width:28px;height:34px;display:grid;place-items:center;' +
        'font:700 12px ui-monospace,Menlo,monospace;color:#12151C;padding-bottom:6px;' +
        'filter:drop-shadow(0 2px 5px rgba(18,21,28,.4));pointer-events:auto;transition:transform .12s}' +
      '.pin::before{content:"";position:absolute;inset:0;background:#FFC300;' +
        'clip-path:polygon(50% 100%,0% 62%,0% 0%,100% 0%,100% 62%);border-radius:7px 7px 0 0;z-index:-1}' +
      '.pin:hover{transform:translate(-50%,-100%) scale(1.15)}' +
      '.pin.done{color:#fff}.pin.done::before{background:#0E7C66}' +
      '#pop{position:absolute;display:none;background:#fff;border:1px solid #DDE1E8;border-radius:12px;padding:12px;' +
        'box-shadow:0 12px 34px rgba(18,21,28,.22);pointer-events:auto}' +
      '.ph{font-size:13px;font-weight:700;margin-bottom:8px;display:flex;align-items:center;gap:7px}' +
      '.pb{font-size:14px;line-height:1.5;margin-bottom:9px;white-space:pre-wrap}' +
      '.rep{font-size:13px;line-height:1.45;padding-left:9px;border-left:2px solid #DDE1E8;margin-bottom:7px}' +
      '#pop input,#pop textarea{width:100%;border:1px solid #DDE1E8;border-radius:8px;padding:9px;font-size:14px;' +
        'margin-bottom:7px;font-family:inherit;background:#fff}' +
      '#pop textarea{min-height:74px;resize:vertical;line-height:1.45}' +
      '.pr{display:flex;gap:6px}.pr button{flex:1;padding:9px;border-radius:8px;font-size:13px;font-weight:650}' +
      '.ghost{border:1px solid #DDE1E8;color:#5A6172}.danger{color:#C62B2B}.solid{background:#2B44E8;color:#fff}' +
      '.tag{font:700 11px ui-monospace,monospace;background:#FFC300;border-radius:5px;padding:2px 6px}' +
      '.tag.done{background:#0E7C66;color:#fff}' +
      '#dock{position:fixed;right:14px;bottom:14px;display:flex;gap:8px;pointer-events:auto;z-index:5}' +
      '.chip{background:#fff;border:1px solid #DDE1E8;border-radius:22px;padding:11px 16px;font-size:14px;font-weight:650;' +
        'box-shadow:0 6px 20px rgba(18,21,28,.18);display:flex;align-items:center;gap:7px}' +
      '.chip.go{background:#FFC300;border-color:#E0A400}.chip.go.on{background:#2B44E8;color:#fff;border-color:#2B44E8}' +
      '#count{background:#12151C;color:#fff;font:700 11px ui-monospace,monospace;min-width:19px;height:19px;' +
        'border-radius:10px;display:grid;place-items:center;padding:0 5px}' +
      '#banner{position:fixed;top:14px;left:50%;transform:translateX(-50%);display:none;background:#2B44E8;color:#fff;' +
        'font-size:13px;font-weight:650;padding:8px 15px;border-radius:20px;pointer-events:none;z-index:6}' +
      '#sheet{position:fixed;right:14px;bottom:70px;width:330px;max-width:calc(100vw - 28px);max-height:60vh;background:#fff;' +
        'border:1px solid #DDE1E8;border-radius:12px;box-shadow:0 14px 40px rgba(18,21,28,.22);display:none;' +
        'flex-direction:column;pointer-events:auto;z-index:5;overflow:hidden}' +
      '#sheet.open{display:flex}' +
      '.sh{display:flex;align-items:center;gap:8px;padding:11px 12px;border-bottom:1px solid #DDE1E8;font-size:13px}' +
      '.brand{font:600 9.5px ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;color:#9AA1B1}' +
      '.adm{display:none;font:700 9.5px ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;' +
        'background:#12151C;color:#FFC300;border-radius:4px;padding:2px 5px}' +
      '#sheet.admin .adm{display:inline-block}' +
      '.lnk{font-size:12px;font-weight:650;color:#5A6172}' +
      '#rows{overflow-y:auto;padding:8px}' +
      '.row{display:flex;gap:9px;padding:9px;border-radius:9px;cursor:pointer;align-items:flex-start}' +
      '.row:hover{background:#F2F4F8}.row.done{opacity:.55}' +
      '.rb{font-size:13px;line-height:1.45;margin-top:2px}.row b{font-size:12px}' +
      '.none{padding:22px;text-align:center;color:#9AA1B1;font-size:13px}' +
      '#toast{position:fixed;left:50%;bottom:80px;transform:translateX(-50%) translateY(10px);background:#12151C;color:#fff;' +
        'font-size:13px;font-weight:600;padding:10px 15px;border-radius:9px;opacity:0;transition:opacity .2s,transform .2s;' +
        'pointer-events:none;z-index:7;max-width:88vw;text-align:center}' +
      '#toast.on{opacity:1;transform:translateX(-50%) translateY(0)}' +
      '@media(max-width:520px){#sheet{left:14px;right:14px;width:auto}}' +
      '@media(prefers-reduced-motion:reduce){*{transition:none!important}}' +
    '</style>';
  }
})();
