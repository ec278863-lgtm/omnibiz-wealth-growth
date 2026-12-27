var form = document.getElementById('f'), out = document.getElementById('out');
function money(n) { return (n / 100).toFixed(2); }
function times(n) { return n === null ? '-' : n.toFixed(2) + 'x'; }
form.addEventListener('input', function () {
  try {
    var i = {};
    Array.prototype.forEach.call(form.elements, function (el) {
      var t = el.value.trim(), n = t === '' ? 0 : Number(t);
      if (!isFinite(n)) throw new Error('Use numbers only, without commas');
      i[el.name] = el.name === 'orders' ? n : Math.round(n * 100);
    });
    if (!i.price) { out.textContent = 'Enter a selling price.'; return; }
    var r = breakEven(i);
    var rows = [['Gross margin', money(r.grossMargin)], ['Left per order before ads', money(r.contribution)],
      ['Most you can pay for one sale (break-even CPA)', money(r.breakEvenCpa)],
      ['Break-even ROAS', times(r.breakEvenRoas)], ['Your ROAS', times(r.actualRoas)],
      ['Your cost per sale', r.actualCpa === null ? '-' : money(r.actualCpa)],
      ['Revenue', money(r.revenue)], ['Profit or loss after ads', money(r.net)],
      ['Profit margin', r.netMargin === null ? '-' : (r.netMargin * 100).toFixed(1) + '%']];
    out.innerHTML = (r.contribution <= 0 ? '<p><strong>You lose money on each sale before any ads.</strong></p>' : '') +
      '<dl>' + rows.map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + x[1] + '</dd>'; }).join('') + '</dl>';
  } catch (e) { out.textContent = e.message; }
});
