// Break-even CPA / ROAS. All money values are integer minor units (pesewas, cents).
// Costs are per order. Percentages are basis points (100 = 1%).
(function (root) {
  function pct(amount, bps) { return Math.round((amount * bps) / 10000); }
  function breakEven(i) {
    var keys = ['price', 'productCost', 'shipping', 'otherCost', 'paymentFeeBps',
      'paymentFeeFixed', 'commissionBps', 'refundBps', 'adSpend', 'orders'];
    var v = {};
    keys.forEach(function (k) {
      var n = i[k] === undefined ? 0 : i[k];
      if (!Number.isSafeInteger(n) || n < 0) throw new Error(k + ' must be a whole number, 0 or more');
      v[k] = n;
    });
    if (v.price === 0) throw new Error('price must be above 0');
    var paymentFee = pct(v.price, v.paymentFeeBps) + v.paymentFeeFixed;
    var commission = pct(v.price, v.commissionBps);
    // Assumption: a refunded or lost order loses its revenue and recovers no costs.
    var refundLoss = pct(v.price, v.refundBps);
    var grossMargin = v.price - v.productCost - v.shipping;
    var contribution = grossMargin - v.otherCost - paymentFee - commission - refundLoss;
    var revenue = v.price * v.orders;
    var net = contribution * v.orders - v.adSpend;
    return {
      grossMargin: grossMargin,
      paymentFee: paymentFee,
      commission: commission,
      refundLoss: refundLoss,
      contribution: contribution,
      breakEvenCpa: Math.max(contribution, 0),
      breakEvenRoas: contribution > 0 ? v.price / contribution : null,
      revenue: revenue,
      actualRoas: v.adSpend > 0 ? revenue / v.adSpend : null,
      actualCpa: v.orders > 0 ? v.adSpend / v.orders : null,
      net: net,
      netMargin: revenue > 0 ? net / revenue : null
    };
  }
  if (typeof module !== 'undefined') module.exports = { breakEven: breakEven };
  else root.breakEven = breakEven;
})(this);
