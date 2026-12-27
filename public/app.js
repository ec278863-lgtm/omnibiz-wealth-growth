'use strict';
(function () {
  var main = document.getElementById('main');
  var statusEl = document.getElementById('status');
  var demo = false, categories = [], turn = 0, me = null;

  // ---------- helpers ----------
  // All text goes in as text nodes, so seller content can never run as HTML.
  function h(tag, attrs) {
    var el = document.createElement(tag), i;
    for (var k in attrs || {}) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) continue;
      if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (Array.isArray(c)) c.forEach(function (x) { add(el, x); });
    else if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : String(c));
  }
  function money(minor, currency) { return currency + ' ' + (minor / 100).toFixed(2); }
  function toMinor(text) {
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(String(text).trim())) throw new Error('Enter an amount such as 25 or 25.50');
    return Math.round(Number(text) * 100);
  }
  function say(text) { statusEl.textContent = ''; statusEl.textContent = text; }
  // The session lives in an HttpOnly cookie, which scripts cannot read.
  function session() { return me; }
  function refresh() { return api('auth/me').then(function (r) { me = r.user; return me; }); }

  function api(path, method, body) {
    var headers = { 'X-Requested-With': 'omnibiz' };
    if (body) headers['Content-Type'] = 'application/json';
    return fetch(path.charAt(0) === '/' ? path : '/api/v1/' + path, { method: method || 'GET', headers: headers, body: body && JSON.stringify(body) })
      .catch(function () { throw new Error('No connection. Check your internet and try again.'); })
      .then(function (res) {
        if (res.status === 204) return null;
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (res.ok) return data;
          if (res.status === 401) me = null;
          var message = data.error || 'Something went wrong';
          try { message = JSON.parse(message).map(function (x) { return (x.path.join('.') + ' ' + x.message).trim(); }).join('. '); } catch (e) { /* plain text */ }
          var error = new Error(res.status === 429 ? 'Too many requests. Wait a minute and try again.' : message);
          error.status = res.status;
          throw error;
        });
      });
  }

  function empty(text) { return h('p', { class: 'panel muted' }, text); }
  function errorBox(e, retry) {
    return h('div', { class: 'panel error', role: 'alert' }, h('p', null, e.message),
      retry && h('button', { type: 'button', class: 'alt', onclick: retry }, 'Try again'));
  }
  /** Runs an action from a button or form, blocking double taps and showing errors beside it. */
  function act(control, fn) {
    var box = control.parentNode.querySelector(':scope > .error');
    if (box) box.remove();
    var buttons = control.tagName === 'FORM' ? control.querySelectorAll('button') : [control];
    buttons.forEach(function (b) { b.disabled = true; });
    Promise.resolve().then(fn).catch(function (e) { control.after(errorBox(e)); })
      .finally(function () { buttons.forEach(function (b) { b.disabled = false; }); });
  }
  function button(label, fn, alt) {
    return h('button', { type: 'button', class: alt ? 'alt' : null, onclick: function (ev) { act(ev.target, fn); } }, label);
  }
  function form(submitLabel, fields, fn) {
    return h('form', { onsubmit: function (ev) { ev.preventDefault(); act(ev.target, function () { return fn(Object.fromEntries(new FormData(ev.target)), ev.target); }); } },
      fields, h('div', { class: 'actions' }, h('button', { type: 'submit' }, submitLabel)));
  }
  function field(label, name, attrs) {
    return h('label', null, label, h(attrs && attrs.rows ? 'textarea' : 'input', Object.assign({ name: name }, attrs)));
  }
  function select(label, name, options, value) {
    return h('label', null, label, h('select', { name: name }, options.map(function (o) {
      return h('option', { value: o[0], selected: o[0] === value }, o[1]);
    })));
  }

  // ---------- shared pieces ----------
  function cover(p) {
    var fallback = h('div', { class: 'cover', 'aria-hidden': 'true' }, p.title.replace(/^Sample: /, '').charAt(0).toUpperCase());
    if (!p.previewUrl) return fallback;
    var img = h('img', { class: 'cover', src: p.previewUrl, alt: p.title, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', function () { img.replaceWith(fallback); });
    return img;
  }
  function productCard(p) {
    return h('article', { class: 'card' }, cover(p), h('div', null,
      h('h3', null, p.title),
      h('p', { class: 'muted' }, p.shortDescription || p.description.slice(0, 120)),
      h('p', { class: 'price' }, money(p.priceMinor, p.currency)),
      h('a', { class: 'btn', href: '#/product/' + p.id, 'aria-label': 'View and buy ' + p.title }, 'View and buy')));
  }
  function bundleCard(b) {
    return h('article', { class: 'card' }, h('div', null,
      h('span', null, h('span', { class: 'tag' }, 'Bundle of ' + b.items.length)),
      h('h3', null, b.title),
      h('ul', { class: 'plain' }, b.items.map(function (i) {
        return h('li', null, i.title, i.isGift && h('span', { class: 'tag' }, 'Free gift'));
      })),
      h('p', { class: 'price' }, money(b.priceMinor, b.currency)),
      b.savingsMinor > 0 && h('p', { class: 'save' }, 'Save ' + money(b.savingsMinor, b.currency) + ' compared with buying separately'),
      h('a', { class: 'btn', href: '#/bundle/' + b.id, 'aria-label': 'View bundle ' + b.title }, 'View bundle')));
  }

  function checkout(order, label) {
    if (!session()) return h('a', { class: 'btn', href: '#/account' }, 'Sign in to buy');
    return form(label, field('Email for your receipt', 'email', { type: 'email', required: true, value: me.isDemo ? 'buyer@example.com' : me.email, autocomplete: 'email' }), function (v) {
      return api('orders/checkout', 'POST', Object.assign({ buyerEmail: v.email, callbackUrl: location.origin + '/' }, order()))
        .then(function (r) { showOrder(r); });
    });
  }
  function showOrder(r) {
    var o = r.order;
    var pay = demo ? button('Simulate successful test payment', function () {
      return api('demo/pay/' + o.id, 'POST').then(function () { say('Test payment complete'); location.hash = '#/purchases'; });
    }) : r.authorizationUrl && h('a', { class: 'btn', href: r.authorizationUrl }, 'Continue to payment (test)');
    main.replaceChildren(h('h1', null, 'Your order'),
      h('div', { class: 'panel' }, h('ul', { class: 'plain' }, r.items.map(function (i) {
        return h('li', null, i.title + ' x ' + i.quantity + ' - ' + (i.isGift ? 'Free gift' : money(i.priceMinor * i.quantity, i.currency)));
      })), h('p', { class: 'price' }, 'Total ' + money(o.totalMinor, o.currency)), h('div', { class: 'actions' }, pay)));
    say('Order created');
    main.focus();
  }

  // ---------- files ----------
  var MIME = { pdf: 'application/pdf', epub: 'application/epub+zip', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip: 'application/zip', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
  var FILE_STATUS = { quarantined: 'Waiting for moderator review', approved: 'Approved', rejected: 'Rejected', replaced: 'Replaced by a newer file' };

  function saveFile(url) {
    var a = h('a', { href: url, download: '', rel: 'noreferrer' });
    document.body.append(a);
    a.click();
    a.remove();
  }

  /** XMLHttpRequest is used because it reports upload progress. */
  function sendFile(productId, file, onProgress) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open('PUT', '/api/v1/products/' + productId + '/files?name=' + encodeURIComponent(file.name));
      x.setRequestHeader('X-Requested-With', 'omnibiz');
      x.setRequestHeader('Content-Type', MIME[file.name.split('.').pop().toLowerCase()] || file.type || 'application/octet-stream');
      x.upload.onprogress = function (e) { if (e.lengthComputable) onProgress(Math.round(e.loaded / e.total * 100)); };
      x.onerror = function () { reject(new Error('Upload failed. Check your connection and try again.')); };
      x.onload = function () {
        var data = {};
        try { data = JSON.parse(x.responseText); } catch (e) { /* not JSON */ }
        x.status === 201 ? resolve(data) : reject(new Error(data.error || 'Upload failed'));
      };
      x.send(file);
    });
  }

  function fileManager(product, limits, reload) {
    var list = h('div', null, h('p', { class: 'muted' }, 'Loading files...'));
    api('products/' + product.id + '/files').then(function (r) {
      list.replaceChildren();
      add(list, r.files.length ? r.files.map(function (f) {
        return h('div', { class: 'file' },
          h('p', null, f.name + ' (' + Math.ceil(f.sizeBytes / 1024) + ' KB)'),
          h('p', { class: 'muted' }, FILE_STATUS[f.status] + (f.isCurrent ? '. Buyers get this file.' : '') + (f.reason ? ' Reason: ' + f.reason : '')),
          h('div', { class: 'actions' }, button('Delete file', function () { return api('files/' + f.id, 'DELETE').then(reload); }, true)));
      }) : h('p', { class: 'muted' }, 'No file yet.'));
    }).catch(function (e) { list.replaceChildren(errorBox(e)); });
    var bar = h('progress', { max: 100, value: 0, hidden: true, 'aria-label': 'Upload progress' });
    var note = h('p', { class: 'muted', 'aria-live': 'polite' });
    return h('details', null, h('summary', null, 'File'), list,
      form('Upload file', [
        h('label', null, list.childNodes.length ? 'Choose a file' : 'File', h('input', { type: 'file', name: 'file', required: true, accept: limits.allowedTypes.map(function (t) { return '.' + t; }).join(',') })),
        h('p', { class: 'muted' }, 'Up to ' + Math.floor(limits.maxBytes / 1048576) + ' MB: ' + limits.allowedTypes.join(', ') + '. A moderator checks each file. This is not a virus scan.'), bar, note
      ], function (v, el) {
        var file = el.elements.file.files[0];
        if (file.size > limits.maxBytes) throw new Error('The file is too large');
        bar.hidden = false;
        return sendFile(product.id, file, function (p) { bar.value = p; note.textContent = 'Uploading ' + p + '%'; })
          .then(function () { say('File uploaded and waiting for review'); return reload(); })
          .finally(function () { bar.hidden = true; note.textContent = ''; });
      }));
  }

  function moderate() {
    if (!me) return needSignIn('Moderation');
    if (me.roles.indexOf('moderator') < 0) return [h('h1', null, 'Moderation'), empty('Moderators only.')];
    return api('moderation/queue').then(function (q) {
      function decide(path, label, needsReason) {
        var reason = h('input', { 'aria-label': 'Reason for rejecting ' + label, placeholder: 'Reason (needed to reject a file)' });
        function send(decision) {
          return api(path, 'POST', needsReason ? { decision: decision, reason: reason.value || undefined } : { decision: decision }).then(function () { say(decision + ' saved'); return render(); });
        }
        return [needsReason && reason, h('div', { class: 'actions' },
          button('Approve ' + label, function () { return send('approve'); }), button('Reject ' + label, function () { return send('reject'); }, true))];
      }
      return [h('h1', null, 'Moderation'),
        h('p', { class: 'panel' }, 'Files have not been virus scanned. Open them only on a device you can trust to check them.'),
        h('h2', null, 'Files (' + q.files.length + ')'),
        q.files.map(function (f) {
          return h('div', { class: 'panel' }, h('h3', null, f.name), h('p', { class: 'muted' }, 'For: ' + f.productTitle + '. ' + Math.ceil(f.sizeBytes / 1024) + ' KB.'),
            f.sameContentElsewhere && h('p', { class: 'save' }, 'Warning: another seller uploaded the same file.'),
            button('Download to check', function () { return api('files/' + f.id + '/link', 'POST').then(function (r) { saveFile(r.url); }); }, true),
            decide('files/' + f.id + '/review', 'file', true));
        }),
        h('h2', null, 'Products (' + q.products.length + ')'),
        q.products.map(function (p) {
          return h('div', { class: 'panel' }, h('h3', null, p.title), h('p', null, p.description), h('p', { class: 'price' }, money(p.priceMinor, p.currency)),
            p.hasApprovedFile ? decide('products/' + p.id + '/moderate', 'product') : h('p', { class: 'muted' }, 'Approve its file first.'));
        }),
        h('h2', null, 'Bundles (' + q.bundles.length + ')'),
        q.bundles.map(function (b) {
          return h('div', { class: 'panel' }, h('h3', null, b.title), h('p', { class: 'price' }, money(b.priceMinor, b.currency)), decide('bundles/' + b.id + '/moderate', 'bundle'));
        })];
    });
  }

  // ---------- pages ----------
  function home() {
    var results = h('div', { 'aria-busy': 'true' }), more = h('div', { class: 'actions' }), bundleArea = h('section');
    var offset = 0, query = '', request = 0;
    var filters = h('form', { class: 'panel', role: 'search', onsubmit: function (ev) { ev.preventDefault(); search(); } },
      field('Search', 'q', { type: 'search', maxlength: 100, placeholder: 'Guides, templates...' }),
      h('details', null, h('summary', null, 'Filters and sorting'), h('div', { class: 'row' },
        select('Category', 'categoryId', [['', 'All']].concat(categories.map(function (c) { return [c.id, c.name]; }))),
        select('Type', 'type', [['', 'All'], ['guide', 'Guide'], ['ebook', 'Ebook'], ['template', 'Template'], ['research_pack', 'Research pack'], ['educational', 'Educational'], ['business_kit', 'Business kit'], ['other', 'Other']]),
        select('Currency', 'currency', ['', 'GHS', 'NGN', 'KES', 'ZAR', 'USD', 'EUR', 'GBP'].map(function (c) { return [c, c || 'All']; })),
        select('Sort', 'sort', [['newest', 'Newest'], ['price_asc', 'Price: low to high'], ['price_desc', 'Price: high to low']]),
        field('Min price', 'min', { inputmode: 'decimal' }), field('Max price', 'max', { inputmode: 'decimal' })),
        h('p', { class: 'muted' }, 'Choose a currency to filter or sort by price.')),
      h('div', { class: 'actions' }, h('button', { type: 'submit' }, 'Search')));

    function search() {
      try {
        var v = Object.fromEntries(new FormData(filters)), p = new URLSearchParams();
        ['q', 'categoryId', 'type', 'currency', 'sort'].forEach(function (k) { if (v[k]) p.set(k, v[k]); });
        if (v.min) p.set('minPrice', toMinor(v.min));
        if (v.max) p.set('maxPrice', toMinor(v.max));
        query = p.toString();
        offset = 0;
        load();
      } catch (e) { results.replaceChildren(errorBox(e)); }
    }
    function load() {
      var mine = ++request;
      if (!offset) results.replaceChildren(empty('Loading products...'));
      more.replaceChildren();
      results.setAttribute('aria-busy', 'true');
      api('products/search?' + query + '&offset=' + offset).then(function (r) {
        if (mine !== request) return; // a newer search replaced this one
        if (!offset) results.replaceChildren(h('div', { class: 'grid' }));
        if (!r.total) results.replaceChildren(empty('No products match your search.'));
        else results.firstChild.append.apply(results.firstChild, r.products.map(productCard));
        offset += r.products.length;
        if (r.products.length && offset < r.total) more.append(h('button', { type: 'button', class: 'alt', onclick: load }, 'Load more'));
        say(r.total + ' products found');
      }).catch(function (e) { if (mine === request) results.replaceChildren(errorBox(e, load)); })
        .finally(function () { results.setAttribute('aria-busy', 'false'); });
    }
    api('bundles').then(function (r) {
      if (r.bundles.length) bundleArea.append(h('h2', null, 'Bundles'), h('div', { class: 'grid' }, r.bundles.map(bundleCard)));
    }).catch(function (e) { bundleArea.append(errorBox(e)); });
    load();
    return [h('h1', null, 'Store'), filters, h('h2', null, 'Products'), results, more, bundleArea];
  }

  function sellerInfo(sellerId) {
    var box = h('div', { class: 'panel' }, h('h3', null, 'Seller'));
    api('storefronts/' + sellerId).then(function (r) {
      box.append(h('p', null, r.shop.displayName), h('p', { class: 'muted' }, r.shop.bio), h('a', { href: '#/shop/' + sellerId }, 'Visit shop'));
    }).catch(function (e) {
      box.append(e.status === 404 ? h('p', { class: 'muted' }, 'This seller has not set up a shop page.') : errorBox(e));
    });
    return box;
  }

  function productPage(id) {
    return Promise.all([api('products/' + id), api('bundles/tiers/' + id), api('bundles?productId=' + id)]).then(function (all) {
      var p = all[0], tiers = all[1].tiers, related = all[2].bundles;
      if (p.status !== 'approved') throw Object.assign(new Error('unavailable'), { status: 404 });
      var priceLine = h('p', { class: 'price', 'aria-live': 'polite' }), quantity = 1;
      function unit(q) {
        var best = tiers.reduce(function (m, t) { return q >= t.minQuantity ? Math.max(m, t.discountBps) : m; }, 0);
        return p.priceMinor - Math.round(p.priceMinor * best / 10000);
      }
      function showPrice() {
        priceLine.textContent = money(unit(quantity) * quantity, p.currency) + (quantity > 1 ? ' for ' + quantity : '');
      }
      showPrice();
      var picker = h('label', null, 'Licences (quantity)', h('select', { onchange: function (ev) { quantity = Number(ev.target.value); showPrice(); } },
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (n) { return h('option', { value: n }, n); })));
      var gifts = h('div');
      api('bundles/gift-offers/' + p.sellerId).then(function (r) {
        r.offers.filter(function (o) { return o.currency === p.currency && o.giftProductId !== p.id; }).forEach(function (o) {
          gifts.append(h('p', { class: 'save' }, 'Free gift: ' + o.title + ' (normally ' + money(o.valueMinor, o.currency) + ') when you spend ' + money(o.thresholdMinor, o.currency) + ' or more with this seller.'));
        });
      }).catch(function (e) { gifts.append(errorBox(e)); });
      var category = categories.filter(function (c) { return c.id === p.categoryId; })[0];
      return [h('div', { class: 'split product' },
        h('div', { class: 'intro' }, h('div', { class: 'card' }, cover(p)), h('h1', null, p.title),
          h('p', null, h('span', { class: 'tag' }, p.type.replace('_', ' ')), category && h('span', { class: 'tag' }, category.name)),
          h('p', { class: 'muted' }, 'No ratings or reviews yet.')),
        h('div', { class: 'details' },
          p.benefits.length > 0 && [h('h2', null, 'Benefits'), h('ul', null, p.benefits.map(function (b) { return h('li', null, b); }))],
          h('h2', null, 'About this product'), h('p', null, p.description),
          p.licenceText && [h('h2', null, 'Licence'), h('p', null, p.licenceText)]),
        h('div', { class: 'buy' },
          h('div', { class: 'panel' }, priceLine, picker,
            tiers.length > 0 && h('ul', { class: 'plain' }, tiers.map(function (t) {
              return h('li', { class: 'save' }, 'Buy ' + t.minQuantity + ' or more: ' + (t.discountBps / 100) + '% off each');
            })), gifts,
            checkout(function () { return { productId: p.id, quantity: quantity }; }, 'Buy now'),
            h('p', { class: 'muted' }, 'Digital product. No shipping.')),
          sellerInfo(p.sellerId))),
        related.length > 0 && [h('h2', null, 'Save with a bundle'), h('div', { class: 'grid' }, related.map(bundleCard))]];
    });
  }

  function bundlePage(id) {
    return api('bundles/' + id).then(function (b) {
      return [h('h1', null, b.title), h('div', { class: 'split' },
        h('div', { class: 'panel' }, h('h2', null, 'What you get'), h('ul', { class: 'plain' }, b.items.map(function (i) {
          return h('li', null, h('a', { href: '#/product/' + i.productId }, i.title), ' ',
            i.isGift ? h('span', { class: 'tag' }, 'Free gift, normally ' + money(i.listPriceMinor, b.currency)) : money(i.listPriceMinor, b.currency));
        }))),
        h('div', null, h('div', { class: 'panel' }, h('p', { class: 'price' }, money(b.priceMinor, b.currency)),
          b.savingsMinor > 0 && h('p', { class: 'save' }, 'Save ' + money(b.savingsMinor, b.currency) + '. Bought separately: ' + money(b.listTotalMinor, b.currency)),
          checkout(function () { return { bundleId: b.id }; }, 'Buy bundle')), sellerInfo(b.sellerId)))];
    });
  }

  function shopPage(sellerId) {
    return Promise.all([api('storefronts/' + sellerId), api('products/search?limit=48&sellerId=' + sellerId), api('bundles?sellerId=' + sellerId)]).then(function (all) {
      var shop = all[0].shop, list = all[1].products, sets = all[2].bundles;
      return [h('h1', null, shop.displayName), h('p', { class: 'muted' }, shop.bio),
        h('h2', null, 'Products'), list.length ? h('div', { class: 'grid' }, list.map(productCard)) : empty('This shop has no products for sale yet.'),
        all[1].total > list.length && h('p', { class: 'muted' }, 'Showing the newest ' + list.length + ' of ' + all[1].total + '.'),
        sets.length > 0 && [h('h2', null, 'Bundles'), h('div', { class: 'grid' }, sets.map(bundleCard))]];
    });
  }

  var newPassword = { type: 'password', required: true, minlength: 10, maxlength: 200, autocomplete: 'new-password' };
  var emailAttrs = { type: 'email', required: true, autocomplete: 'email' };

  /** Recovery codes are shown once and are never stored in the browser. */
  function showCodes(codes, note) {
    main.replaceChildren(h('h1', null, 'Save your recovery codes'),
      h('div', { class: 'panel' }, h('p', null, note + ' Write these down or screenshot them. Each works once, and they are the only way back in if you forget your password.'),
        h('ul', { class: 'plain' }, codes.map(function (c) { return h('li', null, h('code', null, c)); })),
        h('div', { class: 'actions' }, button('I have saved them', function () { location.hash = '#/account'; return render(); }))));
    main.focus();
  }

  function account() {
    if (me) return [h('h1', null, 'Account'),
      me.roles.indexOf('moderator') >= 0 && h('p', null, h('a', { class: 'btn', href: '#/moderate' }, 'Moderation queue')),
      h('div', { class: 'panel' }, h('p', null, me.isDemo ? 'Signed in to a demo account.' : 'Signed in as ' + me.email),
        h('p', { class: 'muted' }, 'Roles: ' + me.roles.join(', ')),
        h('div', { class: 'actions' },
          me.roles.indexOf('seller') < 0 && button('Become a seller', function () {
            return api('auth/become-seller', 'POST').then(refresh).then(function () { location.hash = '#/sell'; });
          }),
          button('Sign out', function () { return api('auth/logout', 'POST').then(refresh).then(render); }, true))),
      !me.isDemo && h('div', { class: 'panel' }, h('h2', null, 'Change password'),
        form('Change password', [field('Current password', 'currentPassword', { type: 'password', required: true, autocomplete: 'current-password' }), field('New password (10 or more characters)', 'newPassword', newPassword)], function (v) {
          return api('auth/password', 'POST', v).then(function (r) { showCodes(r.recoveryCodes, 'Password changed. Your old codes no longer work.'); });
        }))];
    function demoLogin(as) {
      return function () {
        return api('demo/login', 'POST', { as: as }).then(refresh).then(function () { location.hash = as === 'seller' ? '#/sell' : '#/'; });
      };
    }
    return [h('h1', null, 'Sign in'),
      h('div', { class: 'panel' }, form('Sign in', [field('Email', 'email', emailAttrs), field('Password', 'password', { type: 'password', required: true, autocomplete: 'current-password' })], function (v) {
        return api('auth/login', 'POST', v).then(refresh).then(render);
      })),
      h('details', { class: 'panel' }, h('summary', null, 'Create an account'),
        form('Create account', [field('Your email', 'email', emailAttrs), field('Choose a password (10 or more characters)', 'password', newPassword),
          h('label', null, h('input', { type: 'checkbox', name: 'seller' }), 'I also want to sell')], function (v) {
          return api('auth/register', 'POST', { email: v.email, password: v.password, seller: v.seller === 'on' }).then(function (r) {
            me = r.user;
            showCodes(r.recoveryCodes, 'Account created.');
          });
        })),
      h('details', { class: 'panel' }, h('summary', null, 'Forgot password'),
        form('Reset password', [field('Account email', 'email', emailAttrs), field('One recovery code', 'code', { required: true, autocomplete: 'off', autocapitalize: 'none' }), field('New password', 'newPassword', newPassword)], function (v) {
          return api('auth/recover', 'POST', v).then(function (r) { showCodes(r.recoveryCodes, 'Password reset. Sign in with your new password.'); });
        })),
      demo && h('div', { class: 'panel' }, h('h2', null, 'Demo sign-in'), h('p', null, 'For testing only, with sample data.'),
        h('div', { class: 'actions' }, button('Sign in as demo buyer', demoLogin('buyer'), true), button('Sign in as demo seller', demoLogin('seller'), true)))];
  }

  function needSignIn(title) {
    return [h('h1', null, title), h('div', { class: 'panel' }, h('p', null, 'Please sign in first.'), h('a', { class: 'btn', href: '#/account' }, 'Sign in'))];
  }

  function purchases() {
    if (!session()) return needSignIn('Your purchases');
    return api('orders/entitlements/me').then(function (r) {
      return Promise.all(r.entitlements.map(function (e) {
        return api('products/' + e.productId).then(function (p) { return p.title; }, function () { return 'Product no longer listed'; })
          .then(function (title) {
            var until = new Date(e.expiresAt);
            var note = h('p', { class: 'muted' }, e.revokedAt ? 'Access was withdrawn'
              : until < new Date() ? 'Access ended on ' + until.toISOString().slice(0, 10)
              : (e.downloadLimit - e.downloadCount) + ' downloads left, until ' + until.toISOString().slice(0, 10));
            return h('div', { class: 'panel' }, h('h3', null, title), note, button('Get download', function () {
              return api('orders/entitlements/' + e.id + '/token', 'POST').then(function (t) {
                return api('orders/download/redeem', 'POST', { token: t.token });
              }).then(function (d) {
                note.textContent = 'Your link works for ' + d.expiresInSeconds + ' seconds.';
                saveFile(d.signedUrl);
              });
            }, true));
          });
      })).then(function (rows) { return [h('h1', null, 'Your purchases'), rows.length ? rows : empty('You have not bought anything yet.')]; });
    });
  }

  function sell() {
    var s = session();
    if (!s) return needSignIn('Sell');
    if (s.roles.indexOf('seller') < 0) return [h('h1', null, 'Sell'), h('div', { class: 'panel' }, h('p', null, 'Your account is a buyer account.'), h('a', { class: 'btn', href: '#/account' }, 'Become a seller'))];
    return Promise.all([api('storefronts/me'), api('products/seller/me'), api('bundles/mine'), api('orders/earnings/me'), api('bundles/gift-offers/' + s.id), api('files/limits')]).then(function (all) {
      var shop = all[0].shop, list = all[1].products, sets = all[2].bundles, sum = all[3].summary, offers = all[4].offers, limits = all[5];
      var live = list.filter(function (p) { return p.status === 'approved'; });
      function done(text) { say(text); return render(); }
      return [h('h1', null, 'Seller dashboard'),
        h('div', { class: 'panel' }, h('h2', null, 'Earnings (test)'), Object.keys(sum.byCurrency).length
          ? Object.keys(sum.byCurrency).map(function (c) { return h('p', null, 'Net ' + money(sum.byCurrency[c], c)); })
          : h('p', { class: 'muted' }, 'No sales yet.')),
        h('div', { class: 'panel' }, h('h2', null, 'Your shop page'),
          shop && h('a', { href: '#/shop/' + s.id }, 'View your shop'),
          form('Save shop', [field('Shop name', 'displayName', { required: true, minlength: 2, maxlength: 60, value: shop && shop.displayName }),
            h('label', null, 'About your shop', h('textarea', { name: 'bio', rows: 3, maxlength: 500 }, shop && shop.bio))], function (v) {
            return api('storefronts/me', 'PUT', v).then(function () { return done('Shop saved'); });
          })),
        h('h2', null, 'Your products'),
        list.length ? list.map(function (p) {
          return h('div', { class: 'panel' }, h('h3', null, p.title), h('p', { class: 'muted' }, money(p.priceMinor, p.currency) + ' - ' + p.status.replace('_', ' ')),
            (p.status === 'draft' || p.status === 'rejected') && button('Submit for review', function () {
              return api('products/' + p.id + '/submit', 'POST').then(function () { return done('Submitted'); });
            }, true),
            fileManager(p, limits, render),
            p.status === 'approved' && h('details', null, h('summary', null, 'Discounts and gifts'),
              form('Save quantity discount', h('div', { class: 'row' }, field('Buy at least', 'qty', { type: 'number', min: 2, max: 10, required: true }), field('Percent off', 'off', { type: 'number', min: 1, max: 90, required: true })), function (v) {
                return api('bundles/tiers/' + p.id, 'PUT', { tiers: [{ minQuantity: Number(v.qty), discountBps: Number(v.off) * 100 }] }).then(function () { return done('Discount saved'); });
              }),
              form('Offer as free gift', field('When a buyer spends at least (' + p.currency + ')', 'min', { inputmode: 'decimal', required: true }), function (v) {
                return api('bundles/gift-offers', 'POST', { giftProductId: p.id, thresholdMinor: toMinor(v.min) }).then(function () { return done('Gift offer saved'); });
              })));
        }) : empty('No products yet.'),
        offers.length > 0 && h('div', { class: 'panel' }, h('h3', null, 'Active gift offers'), offers.map(function (o) {
          return h('div', { class: 'actions' }, h('span', null, o.title + ' over ' + money(o.thresholdMinor, o.currency)),
            button('Remove offer', function () { return api('bundles/gift-offers/' + o.id, 'DELETE').then(function () { return done('Offer removed'); }); }, true));
        })),
        h('div', { class: 'panel' }, h('h2', null, 'New product'),
          h('p', { class: 'muted' }, 'Save the draft, upload its file, then submit it for review.'),
          form('Save draft', [field('Title', 'title', { required: true, minlength: 3, maxlength: 200 }),
            field('Description', 'description', { rows: 4, required: true, minlength: 10 }),
            h('div', { class: 'row' }, field('Price', 'price', { inputmode: 'decimal', required: true }), select('Currency', 'currency', [['GHS', 'GHS'], ['NGN', 'NGN'], ['KES', 'KES'], ['ZAR', 'ZAR'], ['USD', 'USD'], ['EUR', 'EUR'], ['GBP', 'GBP']]),
              select('Type', 'type', [['guide', 'Guide'], ['ebook', 'Ebook'], ['template', 'Template'], ['educational', 'Educational'], ['business_kit', 'Business kit'], ['other', 'Other']]),
              select('Category', 'categoryId', categories.map(function (c) { return [c.id, c.name]; }))),
            field('Image link (https, optional)', 'previewUrl', { type: 'url' }),
            field('Benefits, one per line (up to 3)', 'benefits', { rows: 3 })], function (v) {
            var body = { title: v.title, description: v.description, priceMinor: toMinor(v.price), currency: v.currency, type: v.type, categoryId: v.categoryId,
              metadata: { benefits: v.benefits.split('\n').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 3) } };
            if (v.previewUrl) body.previewUrl = v.previewUrl;
            return api('products', 'POST', body).then(function () { return done('Draft saved'); });
          })),
        h('h2', null, 'Your bundles'),
        sets.length ? sets.map(function (b) {
          var result = h('p', { class: 'muted', 'aria-live': 'polite' });
          return h('div', { class: 'panel' }, h('h3', null, b.title), h('p', { class: 'muted' }, money(b.priceMinor, b.currency) + ' - ' + b.status.replace('_', ' ') + (b.status === 'approved' && !b.available ? ' (unavailable: a product changed)' : '')),
            h('div', { class: 'actions' }, button('Check profit', function () {
              return api('bundles/' + b.id + '/profit').then(function (r) {
                result.textContent = 'You keep ' + money(r.keptPerBundleMinor, r.currency) + ' per bundle, or ' + money(r.keptSellingSeparatelyMinor, r.currency) + ' if the paid items are bought separately. ' + r.note;
              });
            }, true), b.status !== 'archived' && button('Archive', function () { return api('bundles/' + b.id + '/archive', 'POST').then(function () { return done('Archived'); }); }, true)), result);
        }) : empty('No bundles yet.'),
        h('div', { class: 'panel' }, h('h2', null, 'New bundle'), live.length < 2 ? h('p', { class: 'muted' }, 'You need at least 2 approved products.') :
          form('Send bundle for review', [field('Bundle name', 'title', { required: true, minlength: 3 }), field('Bundle price', 'price', { inputmode: 'decimal', required: true }),
            live.map(function (p) {
              return select(p.title + ' (' + money(p.priceMinor, p.currency) + ')', 'item_' + p.id, [['', 'Leave out'], ['paid', 'Include'], ['gift', 'Include as free gift']]);
            })], function (v) {
            var items = live.filter(function (p) { return v['item_' + p.id]; }).map(function (p) { return { productId: p.id, isGift: v['item_' + p.id] === 'gift' }; });
            return api('bundles', 'POST', { title: v.title, priceMinor: toMinor(v.price), items: items }).then(function () { return done('Bundle sent for review'); });
          }))];
    });
  }

  // ---------- router ----------
  function render() {
    var mine = ++turn, parts = location.hash.replace(/^#\/?/, '').split('/'), name = parts[0], id = encodeURIComponent(parts[1] || '');
    if (location.hash === '#main') { main.focus(); return; }
    var pages = { '': home, product: productPage, bundle: bundlePage, shop: shopPage, account: account, purchases: purchases, sell: sell, moderate: moderate };
    document.querySelectorAll('nav a').forEach(function (a) {
      a.getAttribute('href') === '#/' + name ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
    });
    main.replaceChildren(empty('Loading...'));
    refresh().then(function () {
      var page = Object.prototype.hasOwnProperty.call(pages, name) && pages[name];
      if (!page) throw Object.assign(new Error('missing'), { status: 404 });
      return page(id);
    }).then(function (nodes) {
      if (mine !== turn) return;
      main.replaceChildren();
      add(main, nodes);
      main.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }).catch(function (e) {
      if (mine !== turn) return;
      if (e.status === 404 || (e.status === 400 && /product|bundle|shop/.test(name))) {
        main.replaceChildren(h('h1', null, 'Not available'), h('p', null, 'This page does not exist or is no longer for sale.'), h('a', { class: 'btn', href: '#/' }, 'Back to the store'));
      } else main.replaceChildren(errorBox(e, render));
    });
  }

  window.addEventListener('hashchange', render);
  Promise.all([api('/health'), api('storefronts/categories')]).then(function (r) {
    demo = r[0].payments.some(function (p) { return p.name === 'mock' && p.configured; });
    categories = r[1].categories;
    var mode = document.getElementById('mode');
    if (r[0].environment === 'staging') {
      mode.textContent = 'STAGING (test copy). No real money is taken.';
      document.title = 'STAGING - ' + document.title;
    }
    mode.hidden = false;
    render();
  }).catch(function (e) {
    main.replaceChildren(errorBox(e, function () { location.reload(); }));
  });
})();
