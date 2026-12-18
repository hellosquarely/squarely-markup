/*!
 * SquarelyMarkUp v2.3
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

  /* Config may come from window.SMK (preferred, nothing to misparse)
     or from data- attributes on the script tag. */
  var G = window.SMK || {};

  function log(msg) { try { console.log("[SquarelyMarkUp] " + msg); } catch (e) {} }

  var CFG = {
    url: G.url || D.supabaseUrl || "",
    key: G.key || D.supabaseKey || "",
    site: G.site || D.siteKey || "",
    token: G.token || D.token || "",
    teamToken: G.team || D.teamToken || "",
    table: G.table || D.table || "smk_comments",
    bucket: G.bucket || D.bucket || "smk",
    accent: G.accent || D.accent || "#FFC300",
    accentText: G.accentText || D.accentText || "#12151C",
    sendColor: G.sendColor || D.sendColor || "#0E7C66",
    mobileWidth: parseInt(G.mobileWidth || D.mobileWidth || "390", 10)
  };

  if (!CFG.url || !CFG.key || !CFG.site || !CFG.token) {
    log("config missing. url=" + !!CFG.url + " key=" + !!CFG.key +
        " site=" + JSON.stringify(CFG.site) + " token=" + JSON.stringify(CFG.token) +
        ". Set window.SMK before this script, or fix the data- attributes.");
    return;
  }

  /* Activation. data-mode="both" (default) | "token" | "admin" */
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
  if (!hostOk) { log("host " + here + " not in allowed list"); return; }

  var QS = new URLSearchParams(location.search);
  var FRAME = QS.get("smkframe") === "1";

  var framed = true;
  try { framed = window.self !== window.top; } catch (e) { framed = true; }
  /* Refuse the Squarespace page editor iframe, but allow our own mobile frame. */
  if (framed && !FRAME && D.allowFrame !== "true" && G.allowFrame !== true) {
    log("running inside an iframe (the Squarespace editor). Add allowFrame:true to override.");
    return;
  }

  var FLAG = "smk:on:" + CFG.site;
  var HIDE = "smk:hide:" + CFG.site;
  var PINS = "smk:pins:" + CFG.site;
  var TEAM = "smk:team:" + CFG.site;
  var ls = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };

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

  var q = QS.get("markup");
  if (q === "off") { ls.del(FLAG); ls.del(TEAM); ls.set(HIDE, "1"); return; }

  if (q && CFG.teamToken && q === CFG.teamToken) {
    /* Your own permanent link. Never rotates, works logged in or out. */
    ls.del(HIDE); ls.set(FLAG, "1"); ls.set(TEAM, "1");
  } else if (q && q === CFG.token) {
    ls.del(HIDE); ls.set(FLAG, "1"); ls.del(TEAM);
  } else if (q === "on") {
    ls.del(HIDE); ls.set(FLAG, "1");
  }

  var isTeam = ls.get(TEAM) === "1";
  var byToken = ls.get(FLAG) === "1" && (MODE !== "admin" || isTeam);
  var byAdmin = MODE !== "token" && ls.get(HIDE) !== "1" && isAdmin();
  var ADMIN = isTeam || (byAdmin && !byToken);
  if (!byToken && !byAdmin) {
    log("not active. url token=" + JSON.stringify(q) +
        " | expected client=" + JSON.stringify(CFG.token) +
        " team=" + JSON.stringify(CFG.teamToken) +
        " | stored=" + JSON.stringify(ls.get(FLAG)) +
        " hidden=" + JSON.stringify(ls.get(HIDE)));
    return;
  }
  log("active" + (ADMIN ? " (admin)" : "") + " on " + location.pathname);

  /* Mobile preview: the outer page becomes a shell holding the real page in a
     narrow same origin iframe, so the site's own media queries actually fire. */
  if (QS.get("smkview") === "mobile" && !framed) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mobileShell);
    else mobileShell();
    return;
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  /* ---------------- data ---------------- */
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

  function upload(file) {
    var bits = (file.name || "file").split(".");
    var ext = bits.length > 1 ? bits.pop().toLowerCase().replace(/[^a-z0-9]/g, "") : "bin";
    var path = CFG.site + "/" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7) + "." + ext;
    return fetch(CFG.url + "/storage/v1/object/" + CFG.bucket + "/" + path, {
      method: "POST",
      headers: {
        apikey: CFG.key,
        Authorization: "Bearer " + CFG.key,
        "Content-Type": file.type || "application/octet-stream",
        "x-upsert": "true"
      },
      body: file
    }).then(function (r) {
      if (!r.ok) throw new Error("upload " + r.status);
      return {
        url: CFG.url + "/storage/v1/object/public/" + CFG.bucket + "/" + path,
        name: (file.name || "file").slice(0, 90),
        type: file.type || "",
        size: file.size
      };
    });
  }

  var PATH = location.pathname.replace(/\/+$/, "") || "/";
  var MAXFILE = 15 * 1024 * 1024;
  var items = [], pinning = false, staged = [], scope = FRAME ? "mobile" : "global";
  var host, root, layer, fab, count, sheet, popover, banner;

  /* ---------------- mobile shell ---------------- */
  function mobileShell() {
    var w = CFG.mobileWidth;
    document.documentElement.style.overflow = "hidden";
    var h = document.createElement("div");
    h.id = "smk-mobile";
    h.style.cssText = "position:fixed;inset:0;z-index:2147483600;background:#12151C;display:flex;flex-direction:column";
    h.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px;padding:9px 12px;color:#fff;' +
        'font:650 13px -apple-system,BlinkMacSystemFont,sans-serif;flex:0 0 auto">' +
        '<span style="font:700 10px ui-monospace,monospace;letter-spacing:.08em;color:#FFC300">MOBILE PREVIEW</span>' +
        '<span style="flex:1"></span>' +
        '<button id="smkx" style="background:#FFC300;color:#12151C;border:none;border-radius:16px;' +
          'padding:7px 13px;font:650 13px inherit;cursor:pointer">Exit</button></div>' +
      '<div style="flex:1 1 auto;display:flex;justify-content:center;overflow:hidden;padding-bottom:10px">' +
        '<iframe id="smkf" style="width:' + w + 'px;max-width:100%;height:100%;border:none;' +
          'background:#fff;border-radius:10px;box-shadow:0 10px 40px rgba(0,0,0,.5)"></iframe></div>' +
'';
    document.body.appendChild(h);
    var f = h.querySelector("#smkf");
    f.src = location.pathname + "?smkframe=1";
    h.querySelector("#smkx").onclick = function () { location.href = location.pathname; };

  }

  /* ---------------- anchoring ---------------- */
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

  /* ---------------- boot ---------------- */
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
      ls.del(FLAG); ls.del(TEAM); ls.set(HIDE, "1");
      (FRAME ? window.top : window).location.href = location.pathname;
    });
    root.getElementById("eye").addEventListener("click", function () {
      setPins(ls.get(PINS) === "0");
    });
    setPins(ls.get(PINS) !== "0");
    root.getElementById("mob").addEventListener("click", function () {
      if (FRAME) window.top.location.href = location.pathname;
      else location.href = location.pathname + "?smkview=mobile";
    });
    if (ADMIN) sheet.classList.add("admin");
    root.getElementById("send").addEventListener("click", submitAll);
    if (FRAME) root.getElementById("mob").textContent = "Exit mobile";

    document.addEventListener("click", onDocClick, true);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { setPinning(false); hidePop(); }
    });
    window.addEventListener("resize", place);
    window.addEventListener("load", place);
    setInterval(place, 1200);
    startPolling();
    pull();
  }

  /* Polling guardrails (v2.3): a forgotten review tab must not burn
     Supabase egress. Poll at most once a minute, only while the tab is
     visible and the reviewer has interacted in the last 10 minutes.
     Returning to the tab refreshes immediately. */
  var POLL_MS = 60000, IDLE_MS = 10 * 60 * 1000;
  var lastActive = Date.now(), pollTimer = null;
  function markActive() { lastActive = Date.now(); }
  function startPolling() {
    ["pointerdown", "keydown", "scroll", "touchstart"].forEach(function (ev) {
      document.addEventListener(ev, markActive, { passive: true });
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) { markActive(); pull(); }
    });
    pollTimer = setInterval(function () {
      if (document.hidden) return;
      if (Date.now() - lastActive > IDLE_MS) return;
      pull();
    }, POLL_MS);
  }

  function pull() {
    if (document.hidden) return;
    api("GET", "?site_key=eq." + encodeURIComponent(CFG.site) +
                "&path=eq." + encodeURIComponent(PATH) +
                "&select=id,path,selector,rx,ry,dx,dy,author,body,body_html,status,replies,attachments,scope,round,resolved_by,submitted_at,created_at" +
                "&order=created_at.asc")
      .then(function (rows) { items = rows || []; draw(); })
      .catch(function (e) { toast("Cannot reach the comment store. " + e.message); });
  }

  /* ---------------- pinning ---------------- */
  function setPins(on) {
    ls.set(PINS, on ? "1" : "0");
    if (layer) layer.style.display = on ? "block" : "none";
    var b = root.getElementById("eye");
    if (b) { b.textContent = on ? "Hide pins" : "Show pins"; b.classList.toggle("off", !on); }
    if (!on) hidePop();
  }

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
    staged = [];
    scope = FRAME ? "mobile" : "global";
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
      author: ADMIN ? "Squarely" : "Client",
      body: "", status: "open", replies: [], attachments: [], scope: scope
    };
    compose(draft, e.clientX + window.scrollX, e.clientY + window.scrollY);
  }

  function scopeBar() {
    return '<div class="sc">' + ["global", "desktop", "mobile"].map(function (v) {
      return '<button data-sc="' + v + '"' + (v === scope ? ' class="on"' : '') + '>' +
             (v === "global" ? "All devices" : v === "desktop" ? "Desktop" : "Mobile") + '</button>';
    }).join("") + '</div>';
  }

  function compose(draft, x, y) {
    showPop(x, y,
      '<div class="ph">New comment</div>' +
      '<div class="tb">' +
        '<button data-cmd="bold" title="Bold"><b>B</b></button>' +
        '<button data-cmd="italic" title="Italic"><i>I</i></button>' +
        '<button data-cmd="underline" title="Underline"><u>U</u></button>' +
        '<button data-cmd="insertUnorderedList" title="List">&#8226;</button>' +
        '<button data-cmd="link" title="Link">&#128279;</button>' +
        '<button data-cmd="removeFormat" title="Clear">&#10005;</button>' +
      '</div>' +
      '<div id="pt" class="rte" contenteditable="true" data-ph="What needs to change here?"></div>' +
      scopeBar() +
      '<div class="att" id="att"></div>' +
      '<button class="attbtn" id="pf">Attach image or file</button>' +
      '<input type="file" id="pfi" multiple style="display:none">' +
      '<div class="pr"><button id="pc" class="ghost">Cancel</button>' +
      '<button id="ps" class="solid">Add comment</button></div>');

    setTimeout(function () { var t = root.getElementById("pt"); if (t) t.focus(); }, 40);
    wireScope();
    wireToolbar();

    var fi = root.getElementById("pfi");
    root.getElementById("pf").onclick = function () { fi.click(); };
    fi.onchange = function () {
      Array.prototype.forEach.call(fi.files, function (f) {
        if (f.size > MAXFILE) { toast(f.name + " is over 15MB"); return; }
        staged.push(f);
      });
      fi.value = "";
      drawStaged();
    };

    root.getElementById("pc").onclick = function () { staged = []; hidePop(); };
    root.getElementById("ps").onclick = function () {
      var ed = root.getElementById("pt");
      var html = clean(ed.innerHTML);
      var txt = plain(html);
      if (!txt && !staged.length) return;
      draft.body = txt || "(see attachment)";
      draft.body_html = txt ? html : "";
      draft.scope = scope;
      var btn = root.getElementById("ps");
      btn.disabled = true;
      btn.textContent = staged.length ? "Uploading..." : "Saving...";

      Promise.all(staged.map(upload)).then(function (files) {
        draft.attachments = files;
        return api("POST", "", draft);
      }).then(function (rows) {
        items.push(rows && rows[0] ? rows[0] : draft);
        staged = []; hidePop(); setPins(true); draw(); toast("Comment added");
      }).catch(function (e) {
        btn.disabled = false; btn.textContent = "Add comment";
        toast("Could not save: " + e.message);
      });
    };
  }

  function wireToolbar() {
    Array.prototype.forEach.call(root.querySelectorAll("[data-cmd]"), function (b) {
      b.onmousedown = function (e) { e.preventDefault(); };
      b.onclick = function (e) {
        e.preventDefault();
        var ed = root.getElementById("pt");
        if (ed) ed.focus();
        if (b.dataset.cmd === "link") {
          var u = window.prompt("Link address", "https://");
          if (u) document.execCommand("createLink", false, u);
          return;
        }
        document.execCommand(b.dataset.cmd, false, null);
      };
    });
  }

  function wireScope() {
    Array.prototype.forEach.call(root.querySelectorAll("[data-sc]"), function (b) {
      b.onclick = function () {
        scope = b.dataset.sc;
        Array.prototype.forEach.call(root.querySelectorAll("[data-sc]"), function (x) { x.classList.remove("on"); });
        b.classList.add("on");
      };
    });
  }

  function drawStaged() {
    var box = root.getElementById("att");
    if (!box) return;
    box.innerHTML = staged.map(function (f, i) {
      return '<span class="chip2">' + esc(f.name.slice(0, 22)) + '<button data-x="' + i + '">&times;</button></span>';
    }).join("");
    Array.prototype.forEach.call(box.querySelectorAll("[data-x]"), function (b) {
      b.onclick = function () { staged.splice(+b.dataset.x, 1); drawStaged(); };
    });
  }

  /* ---------------- render ---------------- */
  function draw() {
    layer.innerHTML = "";
    items.forEach(function (c, i) {
      var p = document.createElement("button");
      p.className = "pin" + (c.status === "done" ? " done" : "") +
                    (c.scope === "mobile" ? " m" : c.scope === "desktop" ? " d" : "");
      if (c.status === "done") p.innerHTML = TICK;
      else p.textContent = i + 1;
      p.onclick = function (ev) { ev.stopPropagation(); openPin(i); };
      layer.appendChild(p);
    });
    place();
    var open = items.filter(function (c) { return c.status !== "done"; }).length;
    count.textContent = open;
    count.style.display = open ? "grid" : "none";
    var unsent = items.filter(function (c) { return !c.submitted_at; }).length;
    var sb = root.getElementById("send");
    if (sb && !sb.disabled) sb.style.display = unsent ? "flex" : "none";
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

  function scopeLabel(s) { return s === "mobile" ? "Mobile" : s === "desktop" ? "Desktop" : "All devices"; }

  function attHtml(list) {
    return (list || []).map(function (a) {
      if (/^image\//.test(a.type || "")) {
        return '<a class="thumb" href="' + esc(a.url) + '" target="_blank" rel="noopener">' +
               '<img src="' + esc(a.url) + '" alt=""></a>';
      }
      return '<a class="file" href="' + esc(a.url) + '" target="_blank" rel="noopener">' + esc(a.name) + '</a>';
    }).join("");
  }

  function openPin(i) {
    var c = items[i], p = docPos(c);
    var reps = (c.replies || []).map(function (r) {
      var mine = /squarely/i.test(r.author || "");
      return '<div class="rep' + (mine ? " me" : "") + '"><b>' + esc(r.author) + '</b> ' + esc(r.text) + '</div>';
    }).join("");
    showPop(p.x, p.y,
      '<div class="ph"><span class="tag' + (c.status === "done" ? " done" : "") + '">' +
        (c.status === "done" ? TICK : (i + 1)) + '</span> ' +
        esc(c.author) + (c.round ? ' <span class="rnd">Round ' + c.round + '</span>' : '') +
        '<span class="scp">' + scopeLabel(c.scope) + '</span></div>' +
      '<div class="pb">' + bodyHtml(c) + '</div>' +
      (c.attachments && c.attachments.length ? '<div class="atts">' + attHtml(c.attachments) + '</div>' : '') +
      (c.status === "done" ? '<div class="dn">Done' + (c.resolved_by ? " by " + esc(c.resolved_by) : "") + '</div>' : '') +
      reps +
      '<textarea id="pr" placeholder="Reply"></textarea>' +
      '<div class="pr">' +
      (ADMIN
        ? '<button id="pd" class="ghost danger">Delete</button>' +
          '<button id="pk" class="ghost">' + (c.status === "done" ? "Reopen" : "Resolve") + '</button>'
        : '') +
      '<button id="pp" class="solid">Reply</button></div>');

    if (ADMIN) {
    root.getElementById("pk").onclick = function () {
      var on = c.status !== "done";
      var patch = on
        ? { status: "done", resolved_at: new Date().toISOString(), resolved_by: ADMIN ? "Squarely" : "Client" }
        : { status: "open", resolved_at: null, resolved_by: null };
      api("PATCH", "?id=eq." + c.id, patch).then(function () {
        c.status = patch.status; c.resolved_by = patch.resolved_by;
        hidePop(); draw();
      });
    };
    root.getElementById("pd").onclick = function () {
      api("DELETE", "?id=eq." + c.id).then(function () {
        items = items.filter(function (x) { return x.id !== c.id; });
        hidePop(); draw();
      });
    };
    }
    root.getElementById("pp").onclick = function () {
      var txt = root.getElementById("pr").value.trim();
      if (!txt) return;
      var reps2 = (c.replies || []).concat([{ author: ADMIN ? "Squarely" : "Client", text: txt, at: Date.now() }]);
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
        '<span class="tag' + (c.status === "done" ? " done" : "") + '">' +
          (c.status === "done" ? TICK : (i + 1)) + '</span>' +
        '<div><b>' + esc(c.author) + '</b><span class="scp">' + scopeLabel(c.scope) + '</span>' +
        (c.round ? '<span class="rnd">R' + c.round + '</span>' : '') +
        '<div class="rb">' + bodyHtml(c) + '</div></div></div>';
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

  function submitAll() {
    var b = root.getElementById("send");
    if (b.disabled) return;
    b.disabled = true; b.textContent = "Sending...";
    fetch(CFG.url + "/functions/v1/smk-notify", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + CFG.key, apikey: CFG.key },
      body: JSON.stringify({ site_key: CFG.site })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d.error) throw new Error(d.error);
      b.textContent = d.sent ? "Sent" : "Nothing new";
      toast(d.sent ? "Sent to Squarely. " + d.sent + " comment" + (d.sent > 1 ? "s" : "") + "."
                   : "Everything has already been sent.");
      setTimeout(function () { b.disabled = false; b.textContent = "Send"; pull(); }, 5000);
    }).catch(function (e) {
      b.disabled = false; b.textContent = "Send";
      toast("Could not send: " + e.message);
    });
  }

  function toggleSheet() { sheet.classList.toggle("open"); hidePop(); }

  function showPop(x, y, html) {
    popover.innerHTML = html;
    popover.style.display = "block";
    var w = Math.min(310, window.innerWidth - 20);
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
    toast.t = setTimeout(function () { t.classList.remove("on"); }, 3200);
  }

  var TICK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" ' +
    'stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5.2 5.2L20 7"/></svg>';

  var OKTAG = { B:1, STRONG:1, I:1, EM:1, U:1, A:1, BR:1, DIV:1, P:1, SPAN:1, UL:1, OL:1, LI:1 };

  function clean(html) {
    var d = document.createElement("div");
    d.innerHTML = String(html || "");
    (function walk(n) {
      Array.prototype.slice.call(n.childNodes).forEach(function (c) {
        if (c.nodeType === 1) {
          if (!OKTAG[c.tagName]) {
            while (c.firstChild) n.insertBefore(c.firstChild, c);
            n.removeChild(c);
            return;
          }
          Array.prototype.slice.call(c.attributes).forEach(function (a) {
            if (c.tagName === "A" && a.name.toLowerCase() === "href") {
              if (!/^(https?:|mailto:)/i.test(a.value)) c.removeAttribute("href");
            } else {
              c.removeAttribute(a.name);
            }
          });
          if (c.tagName === "A") { c.setAttribute("target", "_blank"); c.setAttribute("rel", "noopener"); }
          walk(c);
        } else if (c.nodeType !== 3) {
          n.removeChild(c);
        }
      });
    })(d);
    return d.innerHTML;
  }

  function plain(html) {
    var d = document.createElement("div");
    d.innerHTML = String(html || "");
    return (d.textContent || "").replace(/\s+/g, " ").trim();
  }

  function bodyHtml(c) {
    return c.body_html ? clean(c.body_html) : esc(c.body).replace(/\n/g, "<br>");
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
        '<button id="eye" class="chip sm">Hide pins</button>' +
        '<button id="mob" class="chip sm">Mobile</button>' +
        '<button id="listBtn" class="chip">Comments<span id="count">0</span></button>' +
        '<button id="fab" class="chip go">Add comment</button>' +
        '<button id="send" class="chip send">Send</button></div>' +
      '<div id="sheet">' +
        '<div class="sh"><b>This page</b><span class="brand">SquarelyMarkUp</span><span class="adm">admin</span>' +
          '<span style="flex:1"></span>' +
          '<button id="quit" class="lnk">Exit review</button>' +
          '<button id="closeSheet" class="lnk">Close</button></div>' +
        '<div id="rows"></div></div><div id="toast"></div>';
  }

  function css() {
    return '<style>' +
      ':host{--acc:' + CFG.accent + ';--acc-t:' + CFG.accentText + ';--send:' + CFG.sendColor + '}' +
      ':host,*{box-sizing:border-box}' +
      'button{font:inherit;cursor:pointer;border:none;background:none}' +
      '#layer,#pop,#dock,#sheet,#banner,#toast{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#12151C}' +
      '#layer{position:absolute;top:0;left:0}' +
      '.pin{position:absolute;transform:translate(-50%,-100%);width:28px;height:34px;display:grid;place-items:center;' +
        'font:700 12px ui-monospace,Menlo,monospace;color:var(--acc-t);padding-bottom:6px;' +
        'filter:drop-shadow(0 2px 5px rgba(18,21,28,.4));pointer-events:auto;transition:transform .12s}' +
      '.pin::before{content:"";position:absolute;inset:0;background:var(--acc);' +
        'clip-path:polygon(50% 100%,0% 62%,0% 0%,100% 0%,100% 62%);border-radius:7px 7px 0 0;z-index:-1}' +
      '.pin::after{content:"";position:absolute;top:-3px;right:-3px;width:9px;height:9px;border-radius:50%;' +
        'border:1.5px solid #fff;display:none}' +
      '.pin.m::after{display:block;background:#2B44E8}' +
      '.pin.d::after{display:block;background:#5A6172}' +
      '.pin:hover{transform:translate(-50%,-100%) scale(1.15)}' +
      '.pin.done{color:#fff}.pin.done::before{background:#0E7C66}' +
      '.pin svg{margin-top:-2px}' +
      '#pop{position:absolute;display:none;background:#fff;border:1px solid #DDE1E8;border-radius:12px;padding:12px;' +
        'box-shadow:0 12px 34px rgba(18,21,28,.22);pointer-events:auto}' +
      '.ph{font-size:13px;font-weight:700;margin-bottom:8px;display:flex;align-items:center;gap:7px}' +
      '.scp{font:600 9.5px ui-monospace,monospace;letter-spacing:.05em;text-transform:uppercase;color:#5A6172;' +
        'border:1px solid #DDE1E8;border-radius:4px;padding:2px 5px;margin-left:auto}' +
      '.pb{font-size:14px;line-height:1.5;margin-bottom:9px;white-space:pre-wrap}' +
      '.rep{font-size:13px;line-height:1.45;padding-left:9px;border-left:2px solid #DDE1E8;margin-bottom:7px}' +
      '.rep.me{border-left-color:#2B44E8;background:#F5F7FF;border-radius:0 6px 6px 0;padding:6px 8px}' +
      '.dn{font:700 10.5px ui-monospace,monospace;letter-spacing:.05em;text-transform:uppercase;' +
        'color:#0E7C66;background:#EDF7F4;border-radius:5px;padding:5px 8px;margin-bottom:9px;display:inline-block}' +
      '#pop textarea{width:100%;border:1px solid #DDE1E8;border-radius:8px;padding:9px;font-size:14px;' +
        'margin-bottom:8px;font-family:inherit;background:#fff;min-height:74px;resize:vertical;line-height:1.45}' +
      '.sc{display:flex;gap:4px;margin-bottom:8px}' +
      '.sc button{flex:1;border:1px solid #DDE1E8;border-radius:7px;padding:7px 4px;font:600 11.5px inherit;color:#5A6172}' +
      '.sc button.on{background:#12151C;color:#fff;border-color:#12151C}' +
      '.attbtn{width:100%;border:1px dashed #9AA1B1;border-radius:8px;padding:9px;' +
        'font:650 12px inherit;color:#5A6172;margin-bottom:8px}' +
      '.att{display:flex;flex-wrap:wrap;gap:5px}.att:not(:empty){margin-bottom:8px}' +
      '.chip2{display:inline-flex;align-items:center;gap:5px;background:#F2F4F8;border-radius:6px;' +
        'padding:4px 7px;font:600 11px ui-monospace,monospace}' +
      '.chip2 button{font-size:14px;line-height:1;color:#C62B2B}' +
      '.atts{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:9px}' +
      '.thumb img{width:62px;height:62px;object-fit:cover;border-radius:7px;border:1px solid #DDE1E8;display:block}' +
      '.file{font:600 11px ui-monospace,monospace;color:#2B44E8;background:#F2F4F8;border-radius:6px;' +
        'padding:6px 8px;text-decoration:none}' +
      '.pr{display:flex;gap:6px}.pr button{flex:1;padding:9px;border-radius:8px;font-size:13px;font-weight:650}' +
      '.pr button[disabled]{opacity:.6}' +
      '.ghost{border:1px solid #DDE1E8;color:#5A6172}.danger{color:#C62B2B}.solid{background:#2B44E8;color:#fff}' +
      '.tag{font:700 11px ui-monospace,monospace;background:var(--acc);color:var(--acc-t);border-radius:5px;' +
        'padding:2px 6px;display:inline-flex;align-items:center;justify-content:center;min-width:20px}' +
      '.tag svg{display:block}' +
      '.rnd{font:700 9.5px ui-monospace,monospace;letter-spacing:.04em;background:#EEF1FF;color:#2B44E8;' +
        'border-radius:4px;padding:2px 5px;margin-left:6px}' +
      '.tb{display:flex;gap:3px;margin-bottom:6px}' +
      '.tb button{width:30px;height:28px;border:1px solid #DDE1E8;border-radius:6px;font-size:12.5px;' +
        'color:#5A6172;display:grid;place-items:center}' +
      '.tb button:hover{background:#F2F4F8;color:#12151C}' +
      '.rte{width:100%;min-height:84px;max-height:190px;overflow-y:auto;border:1px solid #DDE1E8;' +
        'border-radius:8px;padding:9px;font-size:14px;line-height:1.45;margin-bottom:8px;background:#fff;' +
        'text-align:left;outline:none}' +
      '.rte:focus{border-color:#2B44E8}' +
      '.rte:empty::before{content:attr(data-ph);color:#9AA1B1}' +
      '.rte a{color:#2B44E8}' +
      '.pb a{color:#2B44E8}.pb b,.pb strong{font-weight:700}' +
      '.tag.done{background:#0E7C66;color:#fff}' +
      '#dock{position:fixed;right:14px;bottom:14px;left:14px;display:flex;gap:8px;flex-wrap:wrap;' +
        'justify-content:flex-end;pointer-events:none;z-index:5}' +
      '#dock>button{pointer-events:auto}' +
      '.chip{background:#fff;border:1px solid #DDE1E8;border-radius:22px;padding:11px 16px;font-size:14px;font-weight:650;' +
        'box-shadow:0 6px 20px rgba(18,21,28,.18);display:flex;align-items:center;gap:7px}' +
      '.chip.sm{padding:11px 13px;font-size:13px;color:#5A6172}' +
      '.chip.sm.off{background:#12151C;color:#fff;border-color:#12151C}' +
      '.chip.go{background:var(--acc);color:var(--acc-t);border-color:transparent}' +
      '.chip.go.on{background:#2B44E8;color:#fff;border-color:#2B44E8}' +
      '.chip.send{background:var(--send);color:#fff;border-color:transparent}' +
      '.chip.send[disabled]{opacity:.75;cursor:default}' +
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
      '.row .scp{margin-left:6px}' +
      '.rb{font-size:13px;line-height:1.45;margin-top:3px}.row b{font-size:12px}' +
      '.none{padding:22px;text-align:center;color:#9AA1B1;font-size:13px}' +
      '#toast{position:fixed;left:50%;bottom:80px;transform:translateX(-50%) translateY(10px);background:#12151C;color:#fff;' +
        'font-size:13px;font-weight:600;padding:10px 15px;border-radius:9px;opacity:0;transition:opacity .2s,transform .2s;' +
        'pointer-events:none;z-index:7;max-width:88vw;text-align:center}' +
      '#toast.on{opacity:1;transform:translateX(-50%) translateY(0)}' +
      '@media(max-width:520px){#sheet{left:14px;right:14px;width:auto}.chip{padding:10px 13px;font-size:13px}}' +
      '@media(prefers-reduced-motion:reduce){*{transition:none!important}}' +
    '</style>';
  }
})();
