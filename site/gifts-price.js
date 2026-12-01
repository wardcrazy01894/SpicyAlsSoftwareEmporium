// Price helpers for the gift registry, kept apart from gifts.js so they can be
// tested without a page. An item's price is a range in whole dollars,
// priceMin..priceMax; a single price has both equal, and no price has both null.
;(function (root) {
  'use strict'

  function dollars(n) {
    return '$' + Number(n).toLocaleString('en-US')
  }

  // "$25", "$40–$120", or "" when the item has no price.
  function text(item) {
    if (item.priceMin == null || item.priceMax == null) return ''
    return item.priceMin === item.priceMax
      ? dollars(item.priceMin)
      : dollars(item.priceMin) + '–' + dollars(item.priceMax)
  }

  // A sorted copy. 'low' orders by the bottom of each range, cheapest first;
  // 'high' by the top of each range, dearest first. Items without a price go
  // last either way, and ties keep the order they came in (newest first).
  // Any other mode returns the items as they came.
  function sort(items, mode) {
    if (mode !== 'low' && mode !== 'high') return items.slice()
    var key = mode === 'low' ? 'priceMin' : 'priceMax'
    var dir = mode === 'low' ? 1 : -1
    return items
      .map(function (item, i) {
        return { item: item, i: i }
      })
      .sort(function (a, b) {
        var pa = a.item[key]
        var pb = b.item[key]
        if (pa == null || pb == null) return (pa == null) - (pb == null) || a.i - b.i
        return (pa - pb) * dir || a.i - b.i
      })
      .map(function (x) {
        return x.item
      })
  }

  // Sorting is only worth offering when there is a choice to make: at least
  // two items, and at least one price to sort by.
  function sortable(items) {
    return (
      items.length > 1 &&
      items.some(function (item) {
        return item.priceMin != null
      })
    )
  }

  // What a price box holds, as the worker wants it: null for an empty box,
  // otherwise a number (the worker rejects anything but whole dollars).
  function parse(value) {
    var v = String(value == null ? '' : value).trim()
    return v === '' ? null : Number(v)
  }

  // The two boxes of the edit form for an item. A single price goes back the
  // way it was typed: in the first box only.
  function boxes(item) {
    var min = item.priceMin == null ? '' : String(item.priceMin)
    var max = item.priceMax == null || item.priceMax === item.priceMin ? '' : String(item.priceMax)
    return { min: min, max: max }
  }

  root.GiftPrice = { text: text, sort: sort, sortable: sortable, parse: parse, boxes: boxes }
})(typeof globalThis !== 'undefined' ? globalThis : window)
