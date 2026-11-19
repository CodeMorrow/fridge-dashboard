// Phase 0 stub: proves page -> /api/state works. Real views arrive in Phase 1.
fetch('/api/state')
  .then(function (r) { return r.json(); })
  .then(function (s) {
    document.getElementById('app').textContent =
      s.calendar.events.length + ' events, ' + s.lists.groceries.items.length + ' groceries (mock data)';
  })
  .catch(function () { document.getElementById('app').textContent = 'Offline'; });
