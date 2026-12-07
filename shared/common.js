/* Shared helpers for the HORECA expo tools (wheel + leads).
 * Loaded after the Firebase compat SDK and brands.js.
 * Exposes window.HORECA.
 */
(function(){
  "use strict";

  // ---------------- Firebase ----------------
  // Same Firebase project as the marketing weekly log (its Firestore rules are open).
  var FIREBASE_CONFIG = {
    apiKey: "AIzaSyDIFpqei0l3oksjBUldJ18TfXM3fXxSKts",
    authDomain: "nugttah-weekly-log.firebaseapp.com",
    projectId: "nugttah-weekly-log",
    storageBucket: "nugttah-weekly-log.firebasestorage.app",
    messagingSenderId: "1022176001097",
    appId: "1:1022176001097:web:70e081de340880ea429398"
  };

  // Dev copy: ?env=dev, or any local server. Dev writes to dev_horeca_* collections only.
  var params = new URLSearchParams(location.search);
  var DEV = params.get("env") === "dev" ||
    /^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/.test(location.hostname) ||
    location.protocol === "file:";
  var PREFIX = DEV ? "dev_horeca_" : "horeca_";

  // Codes: "wheel" opens the wheel site, "admin" opens the sheets. These are the defaults until
  // someone changes them from the wheel sheet; a changed code lives in <prefix>config/codes as a
  // PBKDF2 hash. Like everything here it only hides screens: the Firestore rules are open.
  var DEFAULT_CODES = { wheel: "2030", admin: "2019" };

  var db = null;
  try {
    if (window.firebase){
      firebase.initializeApp(FIREBASE_CONFIG);
      db = firebase.firestore();
      // Leads page only: keep queued writes across reloads if the expo Wi-Fi drops.
      // The wheel stays live-only, so a late write never makes the TV spin by surprise.
      if (window.HORECA_PERSIST){
        db.enablePersistence({ synchronizeTabs: true }).catch(function(){});
      }
    }
  } catch (e){ console.error("Firebase init failed", e); }

  function col(name){ return db ? db.collection(PREFIX + name) : null; }

  // Base URL of /shared/ (for the logo files).
  var SHARED_BASE = (function(){
    var s = document.currentScript && document.currentScript.src;
    return s ? s.replace(/[^\/]*$/, "") : "../shared/";
  })();

  // ---------------- Text helpers ----------------
  // Photos come from a publicly writable collection: only accept inline raster data URLs.
  function safePhoto(v){ return (typeof v === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/.test(v)) ? v : ""; }

  function escapeHtml(s){
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function toLatinDigits(s){
    return String(s == null ? "" : s)
      .replace(/[٠-٩]/g, function(d){ return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[۰-۹]/g, function(d){ return String(d.charCodeAt(0) - 0x06F0); });
  }

  function normalizeArabic(s){
    return toLatinDigits(s)
      .replace(/[أإآٱ]/g, "ا")
      .replace(/ى/g, "ي")
      .replace(/ة/g, "ه")
      .replace(/[ڤ]/g, "ف")
      .replace(/[ً-ْـ]/g, "")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  // Saudi numbers: accepts 05XXXXXXXX, 5XXXXXXXX, 9665XXXXXXXX, +966..., 00966..., Arabic digits.
  function normalizePhone(s){
    var d = toLatinDigits(s).replace(/\D/g, "");
    if (d.indexOf("00966") === 0) d = "0" + d.slice(5);
    else if (d.indexOf("966") === 0 && d.length >= 12) d = "0" + d.slice(3);
    else if (d.length === 9 && d.charAt(0) === "5") d = "0" + d;
    return d;
  }
  function isMobile(d){ return /^05\d{8}$/.test(d); }
  // Mobile 05XXXXXXXX, or a landline 01XXXXXXXX (011, 012, 013, ...). Always 10 digits.
  function isBusinessPhone(d){ return isMobile(d) || /^01\d{8}$/.test(d); }

  // ---------------- Brands (registered on Nugttah) ----------------
  // Generic leading words ("محمصة ومقهى كيكسترز" should match "كي" like a name that starts with it).
  var GENERIC = /^((محمصه|مقهي|ومقهي|مقهي|كوفي|كافيه|كافيه|كافه|كوفه|قهوه|مطعم|مطاعم|شاي|شاهي|ومحمصه|و|ال|the|cafe|coffee|caffe|café|roastery|roasters|restaurant)\s+)+/i;
  var BRANDS = (window.NUGTTAH_BRANDS || []).map(function(b){
    var ar = b.ar || b.en || "", en = b.en || b.ar || "";
    var nar = normalizeArabic(ar), nen = normalizeArabic(en);
    return { ar: ar, en: en, _ar: nar, _en: nen, _arCore: nar.replace(GENERIC, ""), _enCore: nen.replace(GENERIC, "") };
  });

  function findBrandMatches(query, limit){
    var q = normalizeArabic(query);
    if (!q) return [];
    limit = limit || 10;
    var starts = [], words = [], contains = [];
    for (var i = 0; i < BRANDS.length; i++){
      var b = BRANDS[i];
      if (b._ar.indexOf(q) === 0 || b._en.indexOf(q) === 0 || b._arCore.indexOf(q) === 0 || b._enCore.indexOf(q) === 0) starts.push(b);
      else if ((" " + b._ar).indexOf(" " + q) !== -1 || (" " + b._en).indexOf(" " + q) !== -1) words.push(b);
      else if (b._ar.indexOf(q) !== -1 || b._en.indexOf(q) !== -1) contains.push(b);
    }
    return starts.concat(words, contains).slice(0, limit);
  }

  function isRegisteredBrand(name){
    var n = normalizeArabic(name);
    if (!n) return false;
    for (var i = 0; i < BRANDS.length; i++){
      if (BRANDS[i]._ar === n || BRANDS[i]._en === n) return true;
    }
    return false;
  }

  // Autocomplete box under an <input>. getItems(query) returns [{title, sub, value}].
  function attachSuggest(input, box, getItems, onPick){
    function render(items){
      if (!items.length){ box.hidden = true; box.innerHTML = ""; return; }
      box.innerHTML = items.map(function(it){
        var sub = it.sub ? '<span class="en">' + escapeHtml(it.sub) + "</span>" : "";
        var img = safePhoto(it.photo) ? '<img class="sugg-photo" alt="" src="' + escapeHtml(safePhoto(it.photo)) + '">' : "";
        return '<div class="brand-suggestion" data-value="' + escapeHtml(it.value) + '">' + img +
          '<span class="sugg-text"><span class="ar">' + escapeHtml(it.title) + "</span>" + sub + "</span></div>";
      }).join("");
      box.hidden = false;
    }
    function pick(value){
      input.value = value;
      render([]);
      if (onPick) onPick(value);
    }
    input.addEventListener("input", function(){ render(getItems(input.value)); });
    input.addEventListener("focus", function(){ if (input.value) render(getItems(input.value)); });
    input.addEventListener("keydown", function(e){
      if (e.key === "Escape"){ render([]); return; }
      if (e.key === "Enter" && !box.hidden && box.firstChild){
        e.preventDefault();
        pick(box.firstChild.getAttribute("data-value"));
      }
    });
    input.addEventListener("blur", function(){ setTimeout(function(){ render([]); }, 150); });
    box.addEventListener("mousedown", function(e){
      var row = e.target.closest ? e.target.closest(".brand-suggestion") : null;
      if (!row) return;
      e.preventDefault();
      pick(row.getAttribute("data-value"));
    });
    return { close: function(){ render([]); } };
  }

  function brandSuggestItems(q){
    return findBrandMatches(q).map(function(b){
      return { title: b.ar, sub: (b.en && b.en !== b.ar) ? b.en : "", value: b.ar };
    });
  }

  // ---------------- Dates ----------------
  // Plain "2026-12-07 14:05" for exports: sorts right in Excel and has no hidden direction marks.
  function fmtDateTime(ms){
    if (!ms) return "";
    var d = new Date(ms);
    function p(n){ return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }
  // On-screen time with seconds, so two entries a few seconds apart are easy to tell apart.
  function fmtShort(ms){
    if (!ms) return "";
    var d = new Date(ms);
    function p(n){ return (n < 10 ? "0" : "") + n; }
    return p(d.getDate()) + "/" + p(d.getMonth() + 1) + " · " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }
  function stamp(){
    var d = new Date();
    function p(n){ return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "_" + p(d.getHours()) + p(d.getMinutes());
  }

  // ---------------- Downloads ----------------
  function download(filename, blob){
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function(){ URL.revokeObjectURL(url); a.remove(); }, 1500);
  }

  // CSV with BOM so Excel opens Arabic correctly.
  function toCsv(header, rows){
    function v(x){
      var s = String(x == null ? "" : x);
      // Text typed by anyone (brand, notes) must not run as a spreadsheet formula.
      // Look past leading spaces and invisible direction marks, which some apps skip.
      var t = s.replace(/^[\s​-‏‪-‮⁦-⁩﻿]+/, "");
      if (/^[=+\-@]/.test(t) || /^[\t\r]/.test(s)) s = "'" + s;
      if (/[",\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
      return s;
    }
    var lines = [header.map(v).join(",")];
    rows.forEach(function(r){ lines.push(r.map(v).join(",")); });
    return new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  }

  // ---------------- Minimal XLSX writer (no library) ----------------
  var CRC_TABLE = (function(){
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++){
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes){
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  // files: [{name, data(Uint8Array)}] -> zip (stored, no compression)
  function zipStore(files){
    var enc = new TextEncoder();
    var parts = [], central = [], offset = 0;
    function u16(n){ return [n & 0xFF, (n >>> 8) & 0xFF]; }
    function u32(n){ return [n & 0xFF, (n >>> 8) & 0xFF, (n >>> 16) & 0xFF, (n >>> 24) & 0xFF]; }
    files.forEach(function(f){
      var name = enc.encode(f.name);
      var crc = crc32(f.data);
      var size = f.data.length;
      var local = [].concat(u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21),
        u32(crc), u32(size), u32(size), u16(name.length), u16(0));
      parts.push(new Uint8Array(local), name, f.data);
      var cd = [].concat(u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21),
        u32(crc), u32(size), u32(size), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset));
      central.push(new Uint8Array(cd), name);
      offset += local.length + name.length + size;
    });
    var cdSize = central.reduce(function(s, p){ return s + p.length; }, 0);
    var end = new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length),
      u32(cdSize), u32(offset), u16(0)));
    return new Blob(parts.concat(central, [end]), {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
  }

  function xmlEsc(s){
    return String(s == null ? "" : s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function colName(i){
    var s = "";
    i++;
    while (i > 0){ var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }
  // sheets: [{name, header:[...], rows:[[...]], widths:[...]}]. Numbers stay numbers, everything else is text.
  function toXlsx(sheets){
    var enc = new TextEncoder();
    var NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    var NSR = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    var files = [];
    function add(name, text){ files.push({ name: name, data: enc.encode(text) }); }
    var head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

    var ct = head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>';
    sheets.forEach(function(_, i){
      ct += '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
    });
    ct += "</Types>";
    add("[Content_Types].xml", ct);

    add("_rels/.rels", head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');

    var wb = head + "<workbook " + NS + " " + NSR + "><sheets>";
    var wbRels = head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
    sheets.forEach(function(s, i){
      var nm = String(s.name || ("Sheet" + (i + 1))).replace(/[\[\]\*\?\/\\:]/g, " ").slice(0, 31);
      wb += '<sheet name="' + xmlEsc(nm) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
      wbRels += '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
    });
    wb += "</sheets></workbook>";
    wbRels += '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
    add("xl/workbook.xml", wb);
    add("xl/_rels/workbook.xml.rels", wbRels);

    add("xl/styles.xml", head + "<styleSheet " + NS + ">" +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
      '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FF0D425F"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');

    sheets.forEach(function(s, si){
      var x = head + "<worksheet " + NS + " " + NSR + ">" +
        '<sheetViews><sheetView workbookViewId="0" rightToLeft="1"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>';
      if (s.widths && s.widths.length){
        x += "<cols>";
        s.widths.forEach(function(w, i){ x += '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; });
        x += "</cols>";
      }
      x += "<sheetData>";
      var all = [s.header].concat(s.rows);
      all.forEach(function(r, ri){
        x += '<row r="' + (ri + 1) + '">';
        r.forEach(function(v, ci){
          var ref = colName(ci) + (ri + 1);
          if (ri === 0){
            x += '<c r="' + ref + '" t="inlineStr" s="1"><is><t>' + xmlEsc(v) + "</t></is></c>";
          } else if (typeof v === "number" && isFinite(v)){
            x += '<c r="' + ref + '"><v>' + v + "</v></c>";
          } else if (v !== null && v !== undefined && v !== ""){
            x += '<c r="' + ref + '" t="inlineStr" s="2"><is><t xml:space="preserve">' + xmlEsc(v) + "</t></is></c>";
          }
        });
        x += "</row>";
      });
      x += "</sheetData></worksheet>";
      add("xl/worksheets/sheet" + (si + 1) + ".xml", x);
    });
    return zipStore(files);
  }

  // ---------------- Branded PDF (browser print -> Save as PDF) ----------------
  var PRINT_CSS =
    "#horecaPrint{display:none}" +
    "@media print{" +
    "@page{size:A4 landscape;margin:12mm}" +
    "html,body{background:#fff!important;}" +
    "body.horeca-printing > *:not(#horecaPrint){display:none!important}" +
    "body.horeca-printing #horecaPrint{display:block!important}" +
    "#horecaPrint{color:#0D425F;font-family:Tajawal,Cairo,sans-serif;direction:rtl;-webkit-print-color-adjust:exact;print-color-adjust:exact}" +
    "#horecaPrint .p-head{display:flex;align-items:center;justify-content:space-between;background:#0D425F;color:#fff;border-radius:14px;padding:16px 22px;position:relative;overflow:hidden}" +
    "#horecaPrint .p-head img{height:46px;position:relative;z-index:1}" +
    "#horecaPrint .p-head .p-rings{position:absolute;left:-60px;top:-90px;width:260px;height:260px;border-radius:50%;box-shadow:0 0 0 1px rgba(255,255,255,.18),0 0 0 26px #0D425F,0 0 0 27px rgba(255,255,255,.14),0 0 0 52px #0D425F,0 0 0 53px rgba(255,255,255,.1)}" +
    "#horecaPrint .p-title{font-family:Cairo,sans-serif;font-weight:800;font-size:22px;margin:0;position:relative;z-index:1}" +
    "#horecaPrint .p-sub{font-size:12px;opacity:.85;margin-top:4px;position:relative;z-index:1}" +
    "#horecaPrint .p-tiles{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}" +
    "#horecaPrint .p-tile{border-radius:10px;padding:8px 12px;min-width:110px;break-inside:avoid}" +
    "#horecaPrint .p-tile .n{font-family:Cairo,sans-serif;font-weight:800;font-size:20px;display:block}" +
    "#horecaPrint .p-tile .l{font-size:11px}" +
    "#horecaPrint .t0{background:#0D425F;color:#fff}#horecaPrint .t1{background:#90DEC1}#horecaPrint .t2{background:#F8AE4E}#horecaPrint .t3{background:#ECB1D1}#horecaPrint .t4{background:#E5E6E7}" +
    "#horecaPrint table{width:100%;border-collapse:collapse;font-size:11px}" +
    "#horecaPrint thead{display:table-header-group}" +
    "#horecaPrint th{background:#0D425F;color:#fff;text-align:right;padding:7px 8px;font-weight:700}" +
    "#horecaPrint td{padding:6px 8px;border-bottom:1px solid #E5E6E7;text-align:right;vertical-align:top}" +
    "#horecaPrint tr{break-inside:avoid}" +
    "#horecaPrint tbody tr:nth-child(even) td{background:#F4F5F5}" +
    "#horecaPrint td.ltr{direction:ltr;text-align:right;font-variant-numeric:tabular-nums}" +
    "#horecaPrint .p-foot{margin-top:10px;font-size:10px;color:#6b7f8c;display:flex;justify-content:space-between}" +
    "}";

  (function injectPrintCss(){
    var st = document.createElement("style");
    st.textContent = PRINT_CSS;
    document.head.appendChild(st);
  })();

  // opts: {title, subtitle, tiles:[{n,l}], header:[...], rows:[[...]], ltrCols:[indexes]}
  function printReport(opts){
    var root = document.getElementById("horecaPrint");
    if (!root){ root = document.createElement("div"); root.id = "horecaPrint"; document.body.appendChild(root); }
    var ltr = opts.ltrCols || [];
    var html = '<div class="p-head"><div><h1 class="p-title">' + escapeHtml(opts.title) + "</h1>" +
      '<div class="p-sub">' + escapeHtml(opts.subtitle || "") + '</div></div><div class="p-rings"></div>' +
      '<img src="' + SHARED_BASE + 'logo-white.svg" alt="نقطة"></div>';
    if (opts.tiles && opts.tiles.length){
      html += '<div class="p-tiles">' + opts.tiles.map(function(t, i){
        return '<div class="p-tile t' + (i === 0 ? 0 : 1 + ((i - 1) % 4)) + '"><span class="n">' + escapeHtml(t.n) +
          '</span><span class="l">' + escapeHtml(t.l) + "</span></div>";
      }).join("") + "</div>";
    }
    html += "<table><thead><tr>" + opts.header.map(function(h){ return "<th>" + escapeHtml(h) + "</th>"; }).join("") +
      "</tr></thead><tbody>";
    opts.rows.forEach(function(r){
      html += "<tr>" + r.map(function(c, i){
        return "<td" + (ltr.indexOf(i) !== -1 ? ' class="ltr"' : "") + ">" + escapeHtml(c) + "</td>";
      }).join("") + "</tr>";
    });
    html += "</tbody></table>" +
      '<div class="p-foot"><span>نقطة · NUGTTAH</span><span dir="ltr">' + escapeHtml(fmtDateTime(Date.now())) + "</span></div>";
    root.innerHTML = html;
    document.body.classList.add("horeca-printing");
    var img = root.querySelector("img");
    function go(){
      setTimeout(function(){
        window.print();
        setTimeout(function(){ document.body.classList.remove("horeca-printing"); }, 500);
      }, 120);
    }
    if (img && !img.complete){ img.onload = go; img.onerror = go; } else go();
  }

  // ---------------- Codes (wheel entry + sheets) ----------------
  // The wheel code is remembered on the device; the sheet code for the browser tab.
  // Tokens for the defaults match what devices unlocked before codes became changeable hold.
  var CODE_STORE = { wheel: ["local", "nugttah_horeca_wheel_gate", "2030"], admin: ["session", "horeca_pin_ok", "1"] };
  var codes = { wheel: null, admin: null }, codesReady = false, codeListeners = [], readyWaiters = [];
  function codesDoc(){ return db ? db.collection(PREFIX + "config").doc("codes") : null; }
  function markReady(){
    codesReady = true;
    readyWaiters.splice(0).forEach(function(f){ f(); });
    codeListeners.forEach(function(f){ try { f(); } catch (e){ console.error(e); } });
  }
  if (db){
    codesDoc().onSnapshot({ includeMetadataChanges: true }, function(doc){
      // An offline cache that has never seen the doc says nothing about the real codes.
      if (!doc.exists && doc.metadata && doc.metadata.fromCache) return;
      var x = (doc.exists && doc.data()) || {};
      codes.wheel = x.wheel && x.wheel.hash ? x.wheel : null;
      codes.admin = x.admin && x.admin.hash ? x.admin : null;
      markReady();
    }, function(){});
  }
  function whenCodesReady(){ return new Promise(function(res){ if (codesReady) res(); else readyWaiters.push(res); }); }
  function onCodesChange(f){ codeListeners.push(f); }
  function codeToken(kind){ return codes[kind] ? codes[kind].hash : CODE_STORE[kind][2]; }
  function codeStorage(kind){ return CODE_STORE[kind][0] === "local" ? localStorage : sessionStorage; }
  function codeUnlocked(kind){
    if (!codesReady) return false;
    try { return codeStorage(kind).getItem(CODE_STORE[kind][1]) === codeToken(kind); } catch (e){ return false; }
  }
  function hexOf(buf){ return Array.prototype.map.call(new Uint8Array(buf), function(b){ return ("0" + b.toString(16)).slice(-2); }).join(""); }
  function newSalt(){ var a = new Uint8Array(16); crypto.getRandomValues(a); return hexOf(a); }
  function pbkdf2(pass, salt){
    var enc = new TextEncoder();
    return crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]).then(function(key){
      return crypto.subtle.deriveBits({ name: "PBKDF2", salt: enc.encode(salt), iterations: 210000, hash: "SHA-256" }, key, 256);
    }).then(hexOf);
  }
  function checkCode(kind, v){
    v = toLatinDigits(v).trim();
    return whenCodesReady().then(function(){
      var c = codes[kind];
      return c ? pbkdf2(v, c.salt).then(function(h){ return h === c.hash; }) : (v === DEFAULT_CODES[kind]);
    }).then(function(ok){
      if (ok){ try { codeStorage(kind).setItem(CODE_STORE[kind][1], codeToken(kind)); } catch (e){} }
      return ok;
    });
  }
  // New code: 4 to 8 digits. The device that changes it stays unlocked.
  function setCode(kind, v){
    v = toLatinDigits(v).trim();
    if (!/^\d{4,8}$/.test(v)) return Promise.reject(new Error("format"));
    var salt = newSalt();
    return pbkdf2(v, salt).then(function(hash){
      var entry = { hash: hash, salt: salt, updatedAt: Date.now() }, upd = {};
      upd[kind] = entry;
      return codesDoc().set(upd, { merge: true }).then(function(){
        codes[kind] = entry;
        try { codeStorage(kind).setItem(CODE_STORE[kind][1], hash); } catch (e){}
      });
    });
  }
  function pinUnlocked(){ return codeUnlocked("admin"); }
  function checkPin(v){ return checkCode("admin", v); }

  // ---------------- Images (staff photos) ----------------
  // Resize to a square JPEG data URL (~15-30 KB) so it fits inside a Firestore doc.
  function fileToAvatar(file, size){
    size = size || 320;
    return new Promise(function(resolve, reject){
      var reader = new FileReader();
      reader.onerror = reject;
      reader.onload = function(){
        var img = new Image();
        img.onerror = reject;
        img.onload = function(){
          var s = Math.min(img.width, img.height);
          var c = document.createElement("canvas");
          c.width = size; c.height = size;
          var ctx = c.getContext("2d");
          ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
          resolve(c.toDataURL("image/jpeg", 0.82));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  window.HORECA = {
    DEV: DEV, PREFIX: PREFIX, db: db, col: col, SHARED_BASE: SHARED_BASE,
    escapeHtml: escapeHtml, safePhoto: safePhoto, normalizeArabic: normalizeArabic, toLatinDigits: toLatinDigits,
    normalizePhone: normalizePhone, isMobile: isMobile, isBusinessPhone: isBusinessPhone,
    BRANDS: BRANDS, findBrandMatches: findBrandMatches, isRegisteredBrand: isRegisteredBrand,
    attachSuggest: attachSuggest, brandSuggestItems: brandSuggestItems,
    fmtDateTime: fmtDateTime, fmtShort: fmtShort, stamp: stamp,
    download: download, toCsv: toCsv, toXlsx: toXlsx, printReport: printReport,
    pinUnlocked: pinUnlocked, checkPin: checkPin, fileToAvatar: fileToAvatar,
    codeUnlocked: codeUnlocked, checkCode: checkCode, setCode: setCode, onCodesChange: onCodesChange,
    whenCodesReady: whenCodesReady, isCodesReady: function(){ return codesReady; }
  };
})();
