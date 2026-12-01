// The gift registry page (gifts.html). The list lives in the emporium-gifts
// worker, so unlike the home page this one needs JavaScript to show anything
// beyond its heading. Everything from the worker is written with textContent,
// never as HTML.
;(function () {
  'use strict'

  var section = document.querySelector('[data-gifts]')
  if (!section) return
  var endpoint = section.getAttribute('data-gifts-endpoint')
  var list = section.querySelector('[data-gift-list]')
  var status = section.querySelector('[data-gift-status]')
  var count = section.querySelector('[data-gift-count]')
  var sortWrap = section.querySelector('[data-gift-sort-wrap]')
  var sortSelect = section.querySelector('[data-gift-sort]')
  var GiftPrice = window.GiftPrice // gifts-price.js
  var GiftLinks = window.GiftLinks // gifts-links.js
  // A browser holding an older copy of the page can pair it with this newer
  // script. Say so rather than fail halfway through drawing the list.
  if (!GiftPrice || !GiftLinks || !sortSelect) {
    status.textContent = 'This page has been updated. Reload it to see the list.'
    return
  }

  var admin = document.querySelector('[data-gift-admin]')
  var form = admin.querySelector('[data-gift-form]')
  var formTitle = admin.querySelector('[data-gift-form-title]')
  var formError = admin.querySelector('[data-gift-form-error]')
  var saveButton = admin.querySelector('[data-gift-save]')
  var cancelButton = admin.querySelector('[data-gift-cancel]')
  var boughtList = admin.querySelector('[data-gift-bought]')
  var boughtEmpty = admin.querySelector('[data-gift-bought-empty]')

  var loginOpen = document.querySelector('[data-gift-login-open]')
  var loginDialog = document.querySelector('[data-gift-login]')
  var loginForm = loginDialog.querySelector('[data-gift-login-form]')
  var loginError = loginDialog.querySelector('[data-gift-login-error]')
  var loginSend = loginDialog.querySelector('[data-gift-login-send]')

  var TOKEN_KEY = 'emporium:gifts:token'
  var token = null
  try {
    token = localStorage.getItem(TOKEN_KEY)
  } catch (e) {
    /* private mode: sign in again each visit */
  }
  // "I bought this": the undo key the worker gave this browser, by item id.
  var CLAIMS_KEY = 'emporium:gifts:claims'
  var claims = {}
  try {
    var savedClaims = JSON.parse(localStorage.getItem(CLAIMS_KEY))
    if (savedClaims && typeof savedClaims === 'object' && !Array.isArray(savedClaims))
      claims = savedClaims
  } catch (e) {
    /* private mode or a damaged value: nothing to undo from here */
  }
  function saveClaims() {
    try {
      localStorage.setItem(CLAIMS_KEY, JSON.stringify(claims))
    } catch (e) {
      /* the undo then lasts until the tab closes */
    }
  }
  var openId = null // the item to draw open again after a claim redraws the list
  var claimMessage = '' // why the last claim on it did not go through
  var items = []
  var editing = null // the item loaded into the form, or null when adding
  var busy = false

  function setToken(value) {
    token = value
    try {
      if (value) localStorage.setItem(TOKEN_KEY, value)
      else localStorage.removeItem(TOKEN_KEY)
    } catch (e) {
      /* the session then lasts until the tab closes */
    }
  }

  // Resolves with the worker's JSON, or rejects with an Error carrying its
  // message and HTTP status. `asVisitor` leaves the session out, so the owner's
  // expired one cannot fail something anyone may do.
  function api(method, path, body, asVisitor) {
    var headers = {}
    if (body) headers['Content-Type'] = 'application/json'
    if (token && !asVisitor) headers.Authorization = 'Bearer ' + token
    return fetch(endpoint + path, {
      method: method,
      headers: headers,
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      return r
        .json()
        .catch(function () {
          return {}
        })
        .then(function (data) {
          if (r.ok) return data
          var err = new Error((data && data.error) || 'HTTP ' + r.status)
          err.status = r.status
          throw err
        })
    })
  }

  function el(tag, className, text) {
    var node = document.createElement(tag)
    if (className) node.className = className
    if (text) node.textContent = text
    return node
  }
  function button(label, onClick, className) {
    var b = el('button', className || 'key', label)
    b.type = 'button'
    b.addEventListener('click', onClick)
    return b
  }

  function row(item) {
    var li = el('li', 'gift')
    var details = el('details')
    var summary = el('summary')
    summary.appendChild(el('span', 'gift-title', item.title))
    var price = GiftPrice.text(item)
    if (price) summary.appendChild(el('span', 'gift-price', price))
    details.appendChild(summary)
    if (item.id === openId) details.open = true
    var more = el('div', 'gift-more')
    var mine = item.claimed && Object.prototype.hasOwnProperty.call(claims, item.id)
    if (item.claimed && !item.bought) {
      // The closed row gives nothing away, so a glance down the list keeps the
      // surprise: this class only changes how the item looks once it is open.
      li.className = 'gift gift-is-claimed'
      var note = el('div', 'gift-claimed')
      note.setAttribute('role', 'note')
      note.appendChild(
        el('strong', 'gift-claimed-head', mine ? '🤫 You bought this one' : '🛑 Already bought'),
      )
      note.appendChild(
        el(
          'p',
          '',
          mine
            ? 'You marked it as bought, and everyone else is told it’s taken.'
            : 'Someone has already bought this one. Please pick something else, so Spicy doesn’t end up with two.',
        ),
      )
      if (mine) {
        note.appendChild(
          button('Undo: I didn’t buy it', function () {
            unclaim(item)
          }),
        )
      }
      more.appendChild(note)
    }
    more.appendChild(
      item.details
        ? el('p', 'gift-details', item.details)
        : el('p', 'gift-none', 'No extra notes on this one. Any kind will do.'),
    )
    // The worker only stores https links; GiftLinks.safe checks again.
    var links = GiftLinks.safe(item.links)
    if (links.length) {
      var linkRow = el('div', 'gift-links')
      links.forEach(function (l) {
        var link = el('a', 'key', GiftLinks.label(l) + ' ↗')
        link.href = l.url
        link.target = '_blank'
        link.rel = 'noopener'
        linkRow.appendChild(link)
      })
      more.appendChild(linkRow)
    }
    if (!item.claimed && !item.bought) {
      var offer = el('div', 'gift-claim')
      offer.appendChild(
        button('🤫 I bought this', function () {
          claim(item)
        }),
      )
      offer.appendChild(
        el(
          'p',
          'bug-note',
          'It stays on the list looking the same, so the surprise holds. Anyone who opens it is told it’s taken.',
        ),
      )
      more.appendChild(offer)
    }
    if (item.id === openId && claimMessage) {
      var problem = el('p', 'bug-error', claimMessage)
      problem.setAttribute('role', 'alert')
      more.appendChild(problem)
    }
    if (token) {
      var tools = el('div', 'gift-tools')
      if (item.claimed && !item.bought) {
        tools.appendChild(
          button('Clear “already bought”', function () {
            change(item, { claimed: false })
          }),
        )
      }
      tools.appendChild(
        item.bought
          ? button('↩ Put back on the list', function () {
              change(item, { bought: false })
            })
          : button(
              '✓ Mark as bought',
              function () {
                change(item, { bought: true })
              },
              'key key-go',
            ),
      )
      tools.appendChild(
        button('Edit', function () {
          startEdit(item)
        }),
      )
      tools.appendChild(
        button('Delete', function () {
          remove(item)
        }),
      )
      more.appendChild(tools)
    }
    details.appendChild(more)
    li.appendChild(details)
    return li
  }

  function fill(target, rows) {
    target.textContent = ''
    rows.forEach(function (item) {
      target.appendChild(row(item))
    })
  }

  function paint() {
    var wanted = items.filter(function (i) {
      return !i.bought
    })
    var bought = items.filter(function (i) {
      return i.bought
    })
    sortWrap.hidden = !GiftPrice.sortable(wanted)
    var mode = sortWrap.hidden ? 'new' : sortSelect.value
    fill(list, GiftPrice.sort(wanted, mode))
    status.hidden = wanted.length > 0
    status.textContent = 'Nothing on the list right now. Al is suspiciously content.'
    count.hidden = wanted.length === 0
    count.textContent = wanted.length === 1 ? '1 idea' : wanted.length + ' ideas'

    admin.hidden = !token
    // The wrapper, so its "·" separator goes with the button.
    if (loginOpen) loginOpen.parentNode.hidden = Boolean(token)
    if (token) {
      fill(boughtList, GiftPrice.sort(bought, mode))
      boughtEmpty.hidden = bought.length > 0
    }
  }

  function load() {
    return api('GET', '/items').then(
      function (data) {
        items = Array.isArray(data.items) ? data.items : []
        forgetStaleClaims()
        paint()
      },
      function (err) {
        // A saved session the worker no longer accepts: drop it and show the
        // public list instead.
        if (err.status === 401 && token) {
          setToken(null)
          return load()
        }
        // The owner's tools stay put while signed in, so a blip right after a
        // save still leaves the form, its error and Sign out on screen.
        list.textContent = ''
        sortWrap.hidden = true
        count.hidden = true
        admin.hidden = !token
        status.hidden = false
        status.textContent = "Couldn't load the list. Try again in a moment."
      },
    )
  }

  // ---- "I bought this", open to everyone ----
  // An undo key is only good while its claim stands. Once the owner has
  // cleared it or taken the item off the list, the key is dropped.
  function forgetStaleClaims() {
    var changed = false
    Object.keys(claims).forEach(function (id) {
      var stands = items.some(function (i) {
        return String(i.id) === id && i.claimed && !i.bought
      })
      if (!stands) {
        delete claims[id]
        changed = true
      }
    })
    if (changed) saveClaims()
  }
  function visitorRun(item, send) {
    if (busy) return
    setBusy(true)
    openId = item.id
    claimMessage = ''
    var done = function () {
      setBusy(false)
    }
    send()
      .catch(function (err) {
        // 409: somebody got there first. 403: the claim is no longer this
        // browser's. Either way the redrawn list says what is true now.
        if (err.status === 403) {
          delete claims[item.id]
          saveClaims()
        }
        if (err.status !== 409 && err.status !== 403) {
          claimMessage =
            err.status === 429
              ? 'Too many tries. Wait a minute and try again.'
              : "That didn't go through. Try again in a moment."
        }
      })
      .then(load)
      .then(done, done)
  }
  function claim(item) {
    if (busy) return
    if (
      !window.confirm(
        'Mark "' +
          item.title +
          '" as bought? It stays on the list looking the same, but anyone who opens it is told it\'s taken.',
      )
    )
      return
    visitorRun(item, function () {
      return api('POST', '/items/' + item.id + '/claim', null, true).then(function (data) {
        if (data.undo) {
          claims[item.id] = data.undo
          saveClaims()
        }
      })
    })
  }
  function unclaim(item) {
    visitorRun(item, function () {
      return api('DELETE', '/items/' + item.id + '/claim', { undo: claims[item.id] }, true).then(
        function () {
          delete claims[item.id]
          saveClaims()
        },
      )
    })
  }

  // ---- owner actions ----
  function fail(err) {
    if (err.status === 401) {
      // Signed out underneath us: back to the public view, and ask again.
      setToken(null)
      stopEdit()
      load()
      openLogin('Your session ended. Sign in again.')
      return
    }
    formError.textContent = "That didn't save: " + err.message + '.'
    formError.hidden = false
    admin.scrollIntoView({ block: 'nearest' })
  }
  // One change at a time. While it is in flight every item button is
  // disabled, so a click is never silently dropped; `send` starts the request.
  function setBusy(on) {
    busy = on
    saveButton.disabled = on
    document
      .querySelectorAll('.gift-tools button, .gift-claim button, .gift-claimed button')
      .forEach(function (b) {
        b.disabled = on
      })
  }
  function run(send) {
    if (busy) return
    setBusy(true)
    formError.hidden = true
    var done = function () {
      setBusy(false)
    }
    // Both arms, so nothing thrown along the way can leave the page stuck busy.
    send().then(load, fail).then(done, done)
  }
  function change(item, fields) {
    run(function () {
      return api('PATCH', '/items/' + item.id, fields)
    })
  }
  function remove(item) {
    if (busy) return
    if (!window.confirm('Delete "' + item.title + '" for good? Mark it bought to keep a record.'))
      return
    if (editing && editing.id === item.id) stopEdit()
    run(function () {
      return api('DELETE', '/items/' + item.id)
    })
  }
  function startEdit(item) {
    if (busy) return
    editing = item
    form.elements.title.value = item.title
    form.elements.details.value = item.details
    form.elements.links.value = GiftLinks.format(GiftLinks.safe(item.links))
    var boxes = GiftPrice.boxes(item)
    form.elements.priceMin.value = boxes.min
    form.elements.priceMax.value = boxes.max
    formTitle.textContent = 'Edit “' + item.title + '”'
    saveButton.textContent = 'Save changes'
    cancelButton.hidden = false
    formError.hidden = true
    admin.scrollIntoView({ block: 'start' })
    form.elements.title.focus()
  }
  function stopEdit() {
    editing = null
    form.reset()
    formTitle.textContent = 'Add an item'
    saveButton.textContent = 'Add to the list'
    cancelButton.hidden = true
    formError.hidden = true
  }
  cancelButton.addEventListener('click', stopEdit)
  sortSelect.addEventListener('change', paint)
  form.addEventListener('submit', function (e) {
    e.preventDefault()
    var typed = GiftLinks.parse(form.elements.links.value)
    if (typed.error) {
      formError.textContent = typed.error + '.'
      formError.hidden = false
      form.elements.links.focus()
      return
    }
    var fields = {
      title: form.elements.title.value.trim(),
      details: form.elements.details.value.trim(),
      links: typed.links,
      priceMin: GiftPrice.parse(form.elements.priceMin.value),
      priceMax: GiftPrice.parse(form.elements.priceMax.value),
    }
    if (!fields.title) {
      form.elements.title.value = ''
      if (form.reportValidity) form.reportValidity()
      return
    }
    var target = editing
    run(function () {
      return (
        target ? api('PATCH', '/items/' + target.id, fields) : api('POST', '/items', fields)
      ).then(stopEdit)
    })
  })
  admin.querySelector('[data-gift-logout]').addEventListener('click', function () {
    setToken(null)
    stopEdit()
    load()
  })

  // ---- owner sign-in ----
  function openLogin(message) {
    if (typeof loginDialog.showModal !== 'function') return
    loginError.textContent = message || ''
    loginError.hidden = !message
    loginForm.reset()
    if (!loginDialog.open) loginDialog.showModal()
    loginForm.elements.password.focus()
  }
  if (loginOpen) {
    loginOpen.addEventListener('click', function () {
      openLogin()
    })
  }
  loginDialog.querySelector('[data-gift-login-close]').addEventListener('click', function () {
    loginDialog.close()
  })
  loginForm.addEventListener('submit', function (e) {
    e.preventDefault()
    if (loginSend.disabled) return
    loginSend.disabled = true
    loginError.hidden = true
    api('POST', '/login', { password: loginForm.elements.password.value })
      .then(
        function (data) {
          if (!data.token) throw new Error('no session returned')
          setToken(data.token)
          loginDialog.close()
          loginForm.reset()
          return load()
        },
        function (err) {
          loginError.textContent =
            err.status === 401
              ? 'Wrong password.'
              : err.status === 429
                ? 'Too many tries. Wait a minute and try again.'
                : "Couldn't sign in right now. Try again in a moment."
          loginError.hidden = false
          loginForm.elements.password.select()
        },
      )
      .then(function () {
        loginSend.disabled = false
      })
  })

  // ---- Venmo ----
  var venmo = document.querySelector('[data-venmo]')
  var handle = venmo ? venmo.getAttribute('data-venmo') : ''
  if (venmo && /^[A-Za-z0-9_-]{1,30}$/.test(handle)) {
    var venmoLink = venmo.querySelector('[data-venmo-link]')
    venmoLink.href = 'https://venmo.com/u/' + handle
    venmoLink.textContent = '@' + handle + ' on Venmo'
    venmo.hidden = false
  }

  if (!endpoint) {
    status.textContent = 'The list is not set up yet. Check back soon.'
    return
  }
  status.textContent = 'Loading the list…'
  load()
})()
