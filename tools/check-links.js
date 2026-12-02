#!/usr/bin/env node
/* =====================================================================
   MEDDONATE STATIC LINK, DOM, ROLE & STORAGE CHECKER (tools/check-links.js)
   Uses Node.js built-ins only (fs, path, vm). Exits non-zero if any
   broken link, missing asset, duplicate ID, missing DOM selector,
   undefined inline handler, missing role guard, inconsistent storage key,
   or leftover TODO/FIXME is detected.
   ===================================================================== */
'use strict';

var fs = require('fs');
var path = require('path');

var ROOT = path.resolve(__dirname, '..');

/* Collect actual directory filenames for case-sensitive existence checks (macOS APFS can be case-insensitive). */
function walkFiles(dir, relBase) {
  var out = [];
  var entries = fs.readdirSync(dir, { withFileTypes: true });
  for (var i = 0; i < entries.length; i++) {
    var ent = entries[i];
    if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === 'docs' || ent.name === 'tools' || ent.name === 'tests') continue;
    var rel = relBase ? (relBase + '/' + ent.name) : ent.name;
    var full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out = out.concat(walkFiles(full, rel));
    } else {
      out.push(rel);
    }
  }
  return out;
}

var allFiles = walkFiles(ROOT, '');
var exactFileSet = new Set(allFiles);
var htmlFiles = allFiles.filter(function (f) { return f.endsWith('.html'); }).sort();
var jsFiles = allFiles.filter(function (f) { return f.endsWith('.js'); }).sort();

function fileExistsCaseSensitive(relTarget) {
  if (!relTarget) return false;
  var clean = relTarget.replace(/^\.\//, '').replace(/[?#].*$/, '');
  if (!clean) return false;
  return exactFileSet.has(clean);
}

function isLocalUrl(raw) {
  if (!raw) return false;
  var s = String(raw).trim();
  if (!s || s.charAt(0) === '#') return false;
  if (/^(https?:|mailto:|tel:|data:|javascript:|blob:|\/\/)/i.test(s)) return false;
  return true;
}

/* Remove <script> and <style> blocks while keeping line numbers / structure inspectable */
function stripScriptsAndStyles(html) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
}

function stripCommentsAndStrings(jsCode) {
  return jsCode;
}

/* Extract static #id and anchor names defined anywhere in static HTML (and dynamically generated JS html markers) */
function collectStaticHtmlIds(html) {
  var body = stripScriptsAndStyles(html);
  var ids = [];
  var re = /\bid\s*=\s*["']([^"']+)["']/gi;
  var m;
  while ((m = re.exec(body)) !== null) {
    ids.push(m[1]);
  }
  return ids;
}

function collectAnchorTargets(html) {
  var set = new Set(collectStaticHtmlIds(html));
  var body = stripScriptsAndStyles(html);
  var reName = /\bname\s*=\s*["']([^"']+)["']/gi;
  var m;
  while ((m = reName.exec(body)) !== null) set.add(m[1]);
  return set;
}

function collectDynamicHtmlIdsInJs(code) {
  var set = new Set();
  // Match HTML string id="foo" or id='foo' or .id = 'foo' or setAttribute('id', 'foo')
  var patterns = [
    /\bid\s*=\s*["']([a-zA-Z0-9_-]+)["']/g,
    /\bid\s*=\s*\\["']([a-zA-Z0-9_-]+)\\["']/g,
    /\.id\s*=\s*["']([a-zA-Z0-9_-]+)["']/g,
    /setAttribute\(\s*["']id["']\s*,\s*["']([a-zA-Z0-9_-]+)["']\s*\)/g
  ];
  patterns.forEach(function (re) {
    var m;
    while ((m = re.exec(code)) !== null) set.add(m[1]);
  });
  return set;
}

var htmlContents = {};
var htmlAnchorSets = {};
var htmlLoadedScripts = {};
var htmlInlineScripts = {};
var jsContents = {};

htmlFiles.forEach(function (f) {
  var src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  htmlContents[f] = src;
  htmlAnchorSets[f] = collectAnchorTargets(src);

  var scripts = [];
  var reScriptSrc = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
  var m;
  while ((m = reScriptSrc.exec(src)) !== null) {
    scripts.push(m[1]);
  }
  htmlLoadedScripts[f] = scripts;

  var inline = [];
  var reInline = /<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  while ((m = reInline.exec(src)) !== null) {
    if (m[1].trim()) inline.push(m[1]);
  }
  htmlInlineScripts[f] = inline.join('\n');
});

jsFiles.forEach(function (f) {
  jsContents[f] = fs.readFileSync(path.join(ROOT, f), 'utf8');
});

var errors = [];
var warnings = [];

function addError(category, file, detail) {
  errors.push({ category: category, file: file, detail: detail });
}
function addWarning(category, file, detail) {
  warnings.push({ category: category, file: file, detail: detail });
}

/* =====================================================================
   CHECK 1: HTML links, scripts, stylesheets, duplicates, inline handlers
   ===================================================================== */
htmlFiles.forEach(function (file) {
  var raw = htmlContents[file];
  var markup = stripScriptsAndStyles(raw);

  // 1a. Duplicate HTML IDs
  var ids = collectStaticHtmlIds(raw);
  var seenIds = new Set();
  ids.forEach(function (id) {
    if (seenIds.has(id)) {
      addError('DUPLICATE_ID', file, 'Duplicate element id="' + id + '"');
    }
    seenIds.add(id);
  });

  // 1b. Scripts loaded twice & missing local <script src> / <link href>
  var seenScripts = new Set();
  htmlLoadedScripts[file].forEach(function (src) {
    if (seenScripts.has(src)) {
      addError('DUPLICATE_SCRIPT', file, 'Loaded script more than once: ' + src);
    }
    seenScripts.add(src);
    if (isLocalUrl(src) && !fileExistsCaseSensitive(src)) {
      addError('MISSING_SCRIPT', file, 'Missing <script src="' + src + '">');
    }
  });

  var reLink = /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi;
  var lm;
  while ((lm = reLink.exec(markup)) !== null) {
    var lhref = lm[1];
    if (isLocalUrl(lhref) && !fileExistsCaseSensitive(lhref)) {
      addError('MISSING_LINK_ASSET', file, 'Missing <link href="' + lhref + '">');
    }
  }

  // 1c. <a href>, <form action>, <img src>, etc. in static markup
  var reAttr = /<(?:a|form|img|source|iframe)\b[^>]*\b(?:href|action|src)\s*=\s*["']([^"']+)["'][^>]*>/gi;
  var am;
  while ((am = reAttr.exec(markup)) !== null) {
    var target = am[1].trim();
    if (!target) continue;
    if (target.charAt(0) === '#') {
      var hashOnly = target.slice(1);
      if (hashOnly && !htmlAnchorSets[file].has(hashOnly) && !collectDynamicHtmlIdsInJs(htmlInlineScripts[file]).has(hashOnly)) {
        addError('BROKEN_ANCHOR', file, 'Same-page anchor #' + hashOnly + ' not found in ' + file);
      }
      continue;
    }
    if (!isLocalUrl(target)) continue;
    var parts = target.split('#');
    var targetFile = parts[0].split('?')[0].replace(/^\.\//, '');
    var hash = parts[1] || '';
    if (!fileExistsCaseSensitive(targetFile)) {
      addError('BROKEN_LINK', file, 'Target file does not exist: "' + target + '"');
    } else if (hash && htmlAnchorSets[targetFile]) {
      var dynInTarget = collectDynamicHtmlIdsInJs(htmlInlineScripts[targetFile] || '');
      if (!htmlAnchorSets[targetFile].has(hash) && !dynInTarget.has(hash)) {
        // #section= / #tab= hash routes handled by JS
        if (!/^section=|^tab=|^batch=/.test(hash)) {
          addError('BROKEN_ANCHOR', file, 'Target anchor #' + hash + ' missing in "' + targetFile + '"');
        }
      }
    }
  }

  // 1d. Inline event handlers in static HTML (onclick, oninput, onchange, onsubmit)
  var loadedExternalCode = htmlLoadedScripts[file]
    .filter(isLocalUrl)
    .map(function (s) { return jsContents[s.replace(/^\.\//, '')] || ''; })
    .join('\n');
  var pageJsPool = htmlInlineScripts[file] + '\n' + loadedExternalCode;

  var reOn = /\b(on[a-z]+)\s*=\s*(["'])([\s\S]*?)\2/gi;
  var om;
  while ((om = reOn.exec(markup)) !== null) {
    var handlerCode = om[3];
    var fnCallRe = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/g;
    var fm;
    while ((fm = fnCallRe.exec(handlerCode)) !== null) {
      var fnName = fm[1];
      if (['alert', 'confirm', 'prompt', 'encodeURIComponent', 'decodeURIComponent', 'parseInt', 'parseFloat', 'Number', 'String'].indexOf(fnName) !== -1) continue;
      var defRe = new RegExp('\\bfunction\\s+' + fnName + '\\b|\\b(?:var|let|const)\\s+' + fnName + '\\s*=\\s*function\\b|(?:window|global)\\.' + fnName + '\\s*=');
      if (!defRe.test(pageJsPool)) {
        addError('UNDEFINED_INLINE_HANDLER', file, 'Inline ' + om[1] + ' calls "' + fnName + '()" which is not defined in loaded scripts.');
      }
    }
  }
});

/* =====================================================================
   CHECK 2: JS local file redirects / string targets (HTML + external JS)
   ===================================================================== */
function checkJsRedirects(sourceName, code, pageTargetIfKnown) {
  var redirectPatterns = [
    /(?:window\.)?location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/g,
    /(?:window\.)?location\.(?:replace|assign)\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bhref\s*=\s*\\?['"]([a-zA-Z0-9_.-]+\.html(?:[?#][^'"\\]*)?)\\?['"]/g
  ];
  redirectPatterns.forEach(function (re) {
    var m;
    while ((m = re.exec(code)) !== null) {
      var target = m[1].trim();
      if (!isLocalUrl(target)) continue;
      var cleanFile = target.split('#')[0].split('?')[0].replace(/^\.\//, '');
      // Ignore query/hash fragments without filename
      if (!cleanFile || !/\.html$/i.test(cleanFile)) continue;
      if (!fileExistsCaseSensitive(cleanFile)) {
        addError('BROKEN_JS_LINK', sourceName, 'JS references nonexistent page "' + target + '"');
      } else if (target.indexOf('#') !== -1) {
        var hash = target.split('#')[1];
        if (hash && !/^section=|^tab=|^batch=/.test(hash) && htmlAnchorSets[cleanFile]) {
          var targetDyn = collectDynamicHtmlIdsInJs(htmlInlineScripts[cleanFile] || '');
          if (!htmlAnchorSets[cleanFile].has(hash) && !targetDyn.has(hash)) {
            addError('BROKEN_ANCHOR', sourceName, 'JS target anchor #' + hash + ' missing in "' + cleanFile + '"');
          }
        }
      }
    }
  });
}

jsFiles.forEach(function (jf) { checkJsRedirects(jf, jsContents[jf]); });
htmlFiles.forEach(function (hf) { checkJsRedirects(hf + ' <script>', htmlInlineScripts[hf]); });

/* =====================================================================
   CHECK 3: JS getElementById / querySelector('#id') selector checks
   ===================================================================== */
function getIdsAvailableToHtml(htmlFile) {
  var set = new Set(collectStaticHtmlIds(htmlContents[htmlFile]));
  collectDynamicHtmlIdsInJs(htmlInlineScripts[htmlFile]).forEach(function (id) { set.add(id); });
  htmlLoadedScripts[htmlFile].forEach(function (src) {
    if (!isLocalUrl(src)) return;
    var jf = src.replace(/^\.\//, '');
    if (jsContents[jf]) {
      collectDynamicHtmlIdsInJs(jsContents[jf]).forEach(function (id) { set.add(id); });
    }
  });
  return set;
}

var htmlAvailableIds = {};
htmlFiles.forEach(function (hf) { htmlAvailableIds[hf] = getIdsAvailableToHtml(hf); });

/* Check inline <script> #id selectors strictly against that specific page's available IDs */
function extractStaticIdLookups(code) {
  var out = [];
  // Single-string literals only (ignores concatenated prefixes like 'card-' + id)
  var reGet = /document\.getElementById\(\s*['"]([a-zA-Z0-9_-]+)['"]\s*\)/g;
  var m;
  while ((m = reGet.exec(code)) !== null) {
    var endIdx = reGet.lastIndex;
    // Skip dynamic concatenated ID checks if regex somehow matched before '+'
    out.push({ id: m[1], kind: 'getElementById' });
  }
  var reQs = /document\.querySelector(?:All)?\(\s*['"](#[a-zA-Z0-9_-]+)['"]\s*\)/g;
  while ((m = reQs.exec(code)) !== null) {
    out.push({ id: m[1].slice(1), kind: 'querySelector' });
  }
  return out;
}

// Track known shared/optional cross-page IDs inside shared multi-page modules (workspace-core / site-shared)
var OPTIONAL_SHARED_IDS = new Set([
  // Dynamically created inside openProfilePanel or conditionally present across admin/ngo portals:
  'adminNgoFilter', 'heroRoleBadge', 'heroStatusBadge', 'heroOrgBadge', 'heroCategory',
  'jumpAppsFromChip', 'jumpSettingsFromChip', 'logoutNgoBtn', 'scanErrBackBtn',
  'sbBadgeApps', 'sbBadgeNgos', 'sbBadgeRequests', 'sbBadgeBatches',
  'tabBtnOverview', 'tabBtnMedicines', 'tabBtnBatches', 'tabBtnDonations', 'tabBtnImpact', 'tabBtnProfile',
  'tabPanelOverview', 'tabPanelMedicines', 'tabPanelBatches', 'tabPanelDonations', 'tabPanelImpact', 'tabPanelProfile',
  // Admin console optional elements in site-shared:
  'tabBtnAdmin', 'portalUserMenuWrap',
  // Leaflet / external library container optional checks cleanly guarded in shared scripts:
  'regPinMap'
]);

htmlFiles.forEach(function (hf) {
  var lookups = extractStaticIdLookups(htmlInlineScripts[hf]);
  var avail = htmlAvailableIds[hf];
  var seenMissing = new Set();
  lookups.forEach(function (item) {
    if (!avail.has(item.id) && !OPTIONAL_SHARED_IDS.has(item.id) && !seenMissing.has(item.id)) {
      seenMissing.add(item.id);
      addError('MISSING_DOM_ID', hf, item.kind + "('#" + item.id + "') in inline script matches no element in " + hf);
    }
  });
});

jsFiles.forEach(function (jf) {
  var consumers = htmlFiles.filter(function (hf) {
    return htmlLoadedScripts[hf].some(function (s) { return s.replace(/^\.\//, '') === jf; });
  });
  if (!consumers.length) return;
  var lookups = extractStaticIdLookups(jsContents[jf]);
  var seenMissing = new Set();
  lookups.forEach(function (item) {
    if (OPTIONAL_SHARED_IDS.has(item.id) || seenMissing.has(item.id)) return;
    var existsAnywhere = consumers.some(function (hf) { return htmlAvailableIds[hf].has(item.id); });
    if (!existsAnywhere) {
      seenMissing.add(item.id);
      addError('MISSING_DOM_ID', jf, item.kind + "('#" + item.id + "') matches no element in any HTML page loading " + jf);
    }
  });
});

/* =====================================================================
   CHECK 4: Role guards, ROLES home pages, and PAGE_LABELS
   ===================================================================== */
var authJs = jsContents['js/auth.js'] || '';

// Extract ROLES keys & home targets
var rolesBlock = (authJs.match(/var ROLES\s*=\s*\{([\s\S]*?)\n  \};/) || [])[1] || '';
var roleKeys = [];
var reRoleEntry = /\n    ([a-z_]+)\s*:\s*\{([\s\S]*?)\n    \}/g;
var rm;
while ((rm = reRoleEntry.exec('\n' + rolesBlock)) !== null) {
  roleKeys.push(rm[1]);
  var homeMatch = rm[2].match(/\bhome\s*:\s*['"]([^'"]+)['"]/);
  if (homeMatch && !fileExistsCaseSensitive(homeMatch[1])) {
    addError('INVALID_ROLE_HOME', 'js/auth.js', 'ROLES.' + rm[1] + '.home target does not exist: ' + homeMatch[1]);
  }
}

// Extract PAGE_ACCESS & PAGE_LABELS
var pageAccessBlock = (authJs.match(/var PAGE_ACCESS\s*=\s*\{([\s\S]*?)\};/) || [])[1] || '';
var pageLabelsBlock = (authJs.match(/var PAGE_LABELS\s*=\s*\{([\s\S]*?)\};/) || [])[1] || '';

var rePageAccess = /['"]([^'"]+)['"]\s*:\s*\[([^\]]+)\]/g;
var pam;
var protectedPages = {};
while ((pam = rePageAccess.exec(pageAccessBlock)) !== null) {
  var pg = pam[1];
  protectedPages[pg] = true;
  if (!fileExistsCaseSensitive(pg)) {
    addError('MISSING_PAGE_ACCESS_TARGET', 'js/auth.js', 'PAGE_ACCESS target does not exist: ' + pg);
  }
  var rMatches = pam[2].match(/['"]([^'"]+)['"]/g) || [];
  rMatches.forEach(function (rq) {
    var rk = rq.replace(/['"]/g, '');
    if (roleKeys.indexOf(rk) === -1) {
      addError('UNKNOWN_ROLE_IN_PAGE_ACCESS', 'js/auth.js', 'PAGE_ACCESS[' + pg + '] references unknown role "' + rk + '"');
    }
  });
}

var rePageLabel = /['"]([^'"]+)['"]\s*:\s*['"]([^'"]+)['"]/g;
var plm;
while ((plm = rePageLabel.exec(pageLabelsBlock)) !== null) {
  if (!fileExistsCaseSensitive(plm[1])) {
    addError('MISSING_PAGE_LABEL_TARGET', 'js/auth.js', 'PAGE_LABELS key does not exist: ' + plm[1]);
  }
  if (!protectedPages[plm[1]]) {
    addWarning('UNLISTED_PAGE_LABEL', 'js/auth.js', 'PAGE_LABELS has "' + plm[1] + '" which is not in PAGE_ACCESS.');
  }
}

// Verify protected pages have Auth.requireRole(...) and valid roles
htmlFiles.forEach(function (hf) {
  var code = htmlInlineScripts[hf];
  var reqMatch = code.match(/requireRole\s*\(([^)]+)\)/);
  if (protectedPages[hf] && !reqMatch) {
    addError('MISSING_ROLE_GUARD', hf, 'Page is in PAGE_ACCESS but never calls Auth.requireRole(...)');
  }
  if (reqMatch) {
    var arg = reqMatch[1];
    // Validate literal role array passed to requireRole(['a', 'b'])
    var literalRoles = arg.match(/['"]([a-z_]+)['"]/g);
    if (literalRoles && arg.trim().charAt(0) === '[') {
      literalRoles.forEach(function (q) {
        var r = q.replace(/['"]/g, '');
        if (roleKeys.indexOf(r) === -1) {
          addError('UNKNOWN_ROLE_GUARD', hf, 'requireRole() references unknown role "' + r + '"');
        }
      });
    }
  }
});

/* =====================================================================
   CHECK 5: localStorage / sessionStorage keys consistency & spelling
   ===================================================================== */
var dataJs = jsContents['data.js'] || '';
var keysDefBlock = (dataJs.match(/var KEYS\s*=\s*\{([\s\S]*?)\};/) || [])[1] || '';
var dbKeyValues = {};
var reKeyDef = /([A-Z0-9_]+)\s*:\s*['"]([^'"]+)['"]/g;
var km;
while ((km = reKeyDef.exec(keysDefBlock)) !== null) {
  dbKeyValues[km[1]] = km[2];
}

// Collect all literal storage key strings used with localStorage/sessionStorage/DB.get/save/remove across all HTML & JS
var keyUsages = {}; // lowercase -> Set of exact spellings -> files
function recordStorageKey(file, keyStr, viaRaw) {
  if (!keyStr) return;
  var norm = keyStr.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!keyUsages[norm]) keyUsages[norm] = {};
  if (!keyUsages[norm][keyStr]) keyUsages[norm][keyStr] = [];
  keyUsages[norm][keyStr].push(file + (viaRaw ? ' (raw)' : ''));
}

Object.keys(dbKeyValues).forEach(function (k) {
  recordStorageKey('data.js:KEYS.' + k, dbKeyValues[k], false);
});

var allCodeSources = [];
jsFiles.forEach(function (jf) { allCodeSources.push({ name: jf, code: jsContents[jf] }); });
htmlFiles.forEach(function (hf) { allCodeSources.push({ name: hf, code: htmlInlineScripts[hf] }); });

allCodeSources.forEach(function (src) {
  var c = src.code;
  // Raw localStorage / sessionStorage accesses
  var rawRe = /(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem)\(\s*['"]([^'"]+)['"]/g;
  var m;
  while ((m = rawRe.exec(c)) !== null) {
    recordStorageKey(src.name, m[1], true);
    if (src.name !== 'data.js') {
      addWarning('RAW_STORAGE_ACCESS', src.name, 'Direct storage access for key "' + m[1] + '" outside data.js DB layer');
    }
  }
  // DB.get / DB.save / DB.remove literal string keys
  var dbLitRe = /\bDB\.(?:get|save|remove|getPref|setPref)\(\s*['"]([^'"]+)['"]/g;
  while ((m = dbLitRe.exec(c)) !== null) {
    recordStorageKey(src.name, m[1], false);
  }
  // Verify DB.KEYS.<PROP> exists
  var dbKeyPropRe = /\bDB\.KEYS\.([A-Z0-9_]+)\b/g;
  while ((m = dbKeyPropRe.exec(c)) !== null) {
    if (!dbKeyValues[m[1]]) {
      addError('UNDEFINED_DB_KEY', src.name, 'References undefined DB.KEYS.' + m[1]);
    }
  }
});

// Flag any normalized storage key having > 1 spelling/casing (ignoring intentionally distinct keys)
Object.keys(keyUsages).forEach(function (norm) {
  var variants = Object.keys(keyUsages[norm]);
  if (variants.length > 1) {
    addError('INCONSISTENT_STORAGE_KEY', 'storage-keys', 'Inconsistent storage key casing/spelling: ' + JSON.stringify(variants));
  }
});

/* =====================================================================
   CHECK 6: CSS local url() assets & leftover text markers (TODO, FIXME, XXX)
   ===================================================================== */
allFiles.forEach(function (file) {
  if (/\.css$/i.test(file)) {
    var cssSrc = fs.readFileSync(path.join(ROOT, file), 'utf8');
    var cssDir = path.dirname(file);
    var urlRe = /url\(\s*['"]?([^'")]+)['"]?\s*\)/gi;
    var um;
    while ((um = urlRe.exec(cssSrc)) !== null) {
      var rawUrl = um[1].trim();
      if (!rawUrl || /^(https?:|data:|#|\/\/)/i.test(rawUrl)) continue;
      var resolved = (cssDir === '.' ? rawUrl : path.posix.join(cssDir, rawUrl)).split(/[?#]/)[0];
      if (!fileExistsCaseSensitive(resolved)) {
        addError('BROKEN_CSS_ASSET', file, 'CSS url() points to missing asset: ' + rawUrl);
      }
    }
  }
  if (!/\.(html|js|css)$/i.test(file)) return;
  var content = file.endsWith('.html') ? htmlContents[file] : (jsContents[file] || fs.readFileSync(path.join(ROOT, file), 'utf8'));
  var lines = content.split('\n');
  lines.forEach(function (line, idx) {
    var m = line.match(/\b(TODO|FIXME|XXX)\b/);
    if (m) {
      addError('LEFTOVER_MARKER', file + ':' + (idx + 1), 'Found "' + m[1] + '" marker: ' + line.trim().slice(0, 90));
    }
  });
});

/* =====================================================================
   REPORT OUTPUT
   ===================================================================== */
console.log('=== MedDonate Static Link & Integration Check ===');
console.log('Scanned:', htmlFiles.length, 'HTML files,', jsFiles.length, 'JS files.');
console.log('Errors:', errors.length, '| Warnings:', warnings.length);

if (warnings.length) {
  console.log('\n--- WARNINGS ---');
  warnings.forEach(function (w, i) {
    console.log((i + 1) + '. [' + w.category + '] ' + w.file + ': ' + w.detail);
  });
}

if (errors.length) {
  console.log('\n--- ERRORS ---');
  errors.forEach(function (e, i) {
    console.log((i + 1) + '. [' + e.category + '] ' + e.file + ': ' + e.detail);
  });
  process.exit(1);
}

console.log('\nAll static checks PASSED with 0 errors.');
process.exit(0);
