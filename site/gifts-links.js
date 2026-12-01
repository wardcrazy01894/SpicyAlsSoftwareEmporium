// Link helpers for the gift registry, kept apart from gifts.js so they can be
// tested without a page. An item has a short list of links, each
// { label, url }. The owner types them one per line, with an optional name in
// front of the address:
//
//   Example pair https://shoes.example/pair
//   https://shoes.example/another
;(function (root) {
  'use strict'

  // What a link's button says when it was given no name.
  var FALLBACK = 'See it'

  // The owner's text -> { links } or { error }.
  function parse(text) {
    var links = []
    var lines = String(text == null ? '' : text).split('\n')
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim()
      if (!line) continue
      var m = line.match(/^(.*?)(https:\/\/\S+)$/i)
      if (!m) {
        return {
          error: 'Each link line must end with an address starting with https:// ("' + line + '")',
        }
      }
      // "Example pair: https://…" and "Example pair - https://…" read naturally.
      var label = m[1].replace(/[\s:|(–-]+$/, '').trim()
      // Punctuation that belongs to the sentence, not the address: "…/x." or
      // "(https://…/x)". A closing bracket stays if the address opened one.
      var url = m[2].replace(/[.,;]+$/, '')
      if (url.indexOf('(') === -1) url = url.replace(/[).,;]+$/, '')
      links.push({ label: label, url: url })
    }
    return { links: links }
  }

  // An item's links back into the text the owner would have typed.
  function format(links) {
    return (links || [])
      .map(function (link) {
        return (link.label ? link.label + ' ' : '') + link.url
      })
      .join('\n')
  }

  function label(link) {
    return (link && link.label) || FALLBACK
  }

  // Only https links are ever made live, whatever the worker sent.
  function safe(links) {
    return (Array.isArray(links) ? links : []).filter(function (link) {
      return link && typeof link.url === 'string' && link.url.indexOf('https://') === 0
    })
  }

  root.GiftLinks = { parse: parse, format: format, label: label, safe: safe }
})(typeof globalThis !== 'undefined' ? globalThis : window)
