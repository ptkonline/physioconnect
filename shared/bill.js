// Price list and bills.
import { api, busy, esc, fmtDate, localDate, modal, rupees, toast } from './core.js';

/** Common physiotherapy services, like the test menu of a lab. The doctor only fills in the price. */
export const SERVICE_MENU = [
  ['Check-up', ['Consultation & assessment', 'Follow-up session', 'Posture assessment', 'Gait (walking) assessment']],
  ['Machine therapy', ['TENS', 'IFT (Interferential therapy)', 'Ultrasound therapy', 'Laser therapy', 'Shortwave diathermy (SWD)', 'Muscle stimulation (EMS)', 'Cervical traction', 'Lumbar traction', 'Shockwave therapy']],
  ['Hand therapy', ['Manual therapy', 'Joint mobilization', 'Myofascial release', 'Therapeutic massage', 'Dry needling', 'Cupping therapy', 'Kinesio taping']],
  ['Exercise', ['Exercise therapy session', 'Stretching session', 'Strength training', 'Balance training', 'Walking (gait) training', 'Chest physiotherapy', 'Pelvic floor exercises']],
  ['Special care', ['Stroke / paralysis rehab', 'Post-surgery rehab', 'Sports injury rehab', 'Child physiotherapy', 'Elderly care session']],
  ['Other', ['Hot pack', 'Cold pack', 'Wax therapy']],
];
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Tap-to-add menu; services in `have` are left out. */
export function serviceMenu(have = []) {
  return SERVICE_MENU.map(([group, names]) => {
    const left = names.filter((n) => !have.some((h) => same(h.name, n)));
    return left.length ? `<div class="menu-group"><div class="tiny muted">${esc(group)}</div>${left.map((n) => `<button type="button" class="chip" data-menu="${esc(n)}">+ ${esc(n)}</button>`).join('')}</div>` : '';
  }).join('');
}
/** Adds the tapped service as a line and asks for its price. */
export function wireMenu(root, ed) {
  root.querySelectorAll('[data-menu]').forEach((b) => {
    b.onclick = () => { b.remove(); ed.add({ name: b.dataset.menu, price: '', qty: 1 }).querySelector('[data-p]').focus(); };
  });
}

/** Editable lines (name, price, quantity). Returns { items(), add(line) }. */
export function linesEditor(box, start, { qty = false, onChange = () => {} } = {}) {
  const add = (x = { name: '', price: '', qty: 1 }) => {
    const row = document.createElement('div');
    row.className = 'line' + (qty ? ' q' : '');
    row.innerHTML = `<input data-n maxlength="80" placeholder="Service / exercise" aria-label="Name" value="${esc(x.name)}">
      <input data-p type="number" inputmode="numeric" min="0" max="100000" placeholder="₹" aria-label="Price" value="${esc(x.price)}">
      ${qty ? `<input data-q type="number" inputmode="numeric" min="1" max="100" aria-label="Quantity" value="${esc(x.qty ?? 1)}">` : ''}
      <button type="button" class="btn ghost sm" data-rm aria-label="Remove line">✕</button>`;
    row.querySelector('[data-rm]').onclick = () => { row.remove(); onChange(); };
    row.oninput = onChange;
    box.append(row);
    onChange();
    return row;
  };
  start.forEach(add);
  const items = () => [...box.querySelectorAll('.line')].map((r) => ({
    name: r.querySelector('[data-n]').value.trim(), price: r.querySelector('[data-p]').value.trim(),
    ...(qty ? { qty: Number(r.querySelector('[data-q]').value) || 1 } : {}),
  })).filter((x) => x.name || x.price).map((x) => ({ ...x, price: x.price === '' ? '' : Number(x.price) }));
  return { items, add };
}
export function checkLines(items) {
  for (const x of items) {
    if (x.name.length < 2) throw new Error('Write a name for each line.');
    if (x.price === '' || !Number.isInteger(x.price) || x.price < 0) throw new Error(`Write the price for "${x.name}".`);
  }
  return items;
}
const sum = (items) => items.reduce((n, x) => n + (Number(x.price) || 0) * (x.qty || 1), 0);

/** Doctor: make or correct the bill of a visit. */
export function editBill(a, services, done, onServices = () => {}) {
  const first = a.bill?.items || [{ name: a.visit_type === 'home' ? 'Home visit' : 'Clinic visit', price: a.fee, qty: 1 }];
  const { el, close } = modal(`<div class="between"><h2>🧾 ${a.bill ? 'Change bill' : 'Make bill'}</h2><button class="btn ghost sm" data-x>Close</button></div>
    <p class="small muted">${esc(a.patient_name || '')} · ${esc(fmtDate(a.date))}</p>
    ${services.length ? `<p class="small" style="margin:0">Tap the services this patient took:</p><div class="chips">${services.map((s, i) => `<button type="button" class="chip" data-s="${i}">+ ${esc(s.name)} ${rupees(s.price)}</button>`).join('')}</div>`
    : ''}
    <details class="menu" ${services.length ? '' : 'open'}><summary>${services.length ? 'More services' : 'Choose services'}</summary>${serviceMenu(services)}</details>
    <div class="line q head tiny muted"><span>Service / exercise</span><span>Price ₹</span><span>Qty</span><span></span></div>
    <div data-lines></div>
    <button type="button" class="btn ghost sm" data-add>+ Write another service</button>
    <label class="check small"><input type="checkbox" data-keep checked> Remember new services and prices for next time</label>
    <div class="summary"><div class="between"><b>Total</b><b data-total></b></div>
      ${a.paid_amount ? `<div class="between"><span>Already paid</span><span>${rupees(a.paid_amount)}</span></div>` : ''}</div>
    <div class="form-error"></div><button class="btn block big" data-save>Save & send bill to patient</button>`);
  const ed = linesEditor(el.querySelector('[data-lines]'), [], { qty: true, onChange: () => { el.querySelector('[data-total]').textContent = rupees(sum(ed?.items() || [])); } });
  first.forEach(ed.add);
  wireMenu(el, ed);
  el.querySelector('[data-x]').onclick = close;
  el.querySelector('[data-add]').onclick = () => ed.add().querySelector('input').focus();
  el.querySelectorAll('[data-s]').forEach((b) => {
    b.onclick = () => {
      const s = services[b.dataset.s];
      const line = [...el.querySelectorAll('.line:not(.head)')].find((r) => r.querySelector('[data-n]').value === s.name && Number(r.querySelector('[data-p]').value) === s.price);
      if (line) { const i = line.querySelector('[data-q]'); i.value = Number(i.value) + 1; line.oninput(); } else ed.add({ ...s, qty: 1 });
    };
  });
  el.querySelector('[data-save]').onclick = async (e) => {
    const err = el.querySelector('.form-error'); err.textContent = '';
    try {
      const items = checkLines(ed.items());
      if (!items.length) throw new Error('Add at least one line.');
      await busy(e.target, () => api(`/appointments/${a.id}/bill`, { method: 'POST', body: { items } }));
      const fresh = items.filter((x, i) => !/^(home|clinic) visit$/i.test(x.name) && !services.some((s) => same(s.name, x.name)) && items.findIndex((y) => same(y.name, x.name)) === i);
      if (fresh.length && el.querySelector('[data-keep]').checked) {
        const all = [...services, ...fresh.map(({ name, price }) => ({ name, price }))].slice(0, 40);
        await api('/me', { method: 'PUT', body: { services: all } }).then(onServices).catch(() => toast('Bill sent, but the new services were not saved to your list.', true));
      }
      close(); toast('Bill sent to the patient ✓'); done();
    } catch (ex) { err.textContent = ex.message; }
  };
}

/** Shows the bill on the clinic's name, ready to print or save as PDF. */
export function showBill(a) {
  const b = a.bill;
  const paid = Math.min(a.paid_amount || 0, b.total), due = b.total - paid;
  const { el, close } = modal(`<div class="between no-print"><h2>Bill</h2><button class="btn ghost sm" data-x>Close</button></div>
    <div class="bill">
      <div class="bill-head"><h2>${esc(b.clinic_name || b.doctor_name)}</h2>
        ${b.clinic_address ? `<div class="small">${esc(b.clinic_address)}</div>` : ''}<div class="small">📞 ${esc(b.doctor_phone)}</div></div>
      <div class="between small"><span>Bill no: <b>${esc(b.no)}</b></span><span>${esc(new Date(b.made_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }))}</span></div>
      <div class="small" style="margin:.5rem 0">Patient: <b>${esc(b.patient_name)}</b> · ${esc(b.patient_phone)}<br>
        Doctor: <b>${esc(b.doctor_name)}</b>${b.qualification ? ', ' + esc(b.qualification) : ''} · ${esc(b.specialty)}<br>
        Visit: ${esc(new Date(a.date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }))} · ${a.visit_type === 'home' ? 'Home visit' : 'At clinic'}</div>
      <table><thead><tr><th>Service / exercise</th><th>Price</th><th>Qty</th><th>Amount</th></tr></thead>
        <tbody>${b.items.map((x) => `<tr><td>${esc(x.name)}</td><td>${rupees(x.price)}</td><td>${esc(x.qty)}</td><td>${rupees(x.price * x.qty)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><th colspan="3">Total</th><th>${rupees(b.total)}</th></tr>
          <tr><td colspan="3">Paid${paid && a.pay_method ? ` (${a.pay_method === 'cash' ? 'cash' : 'UPI'})` : ''}</td><td>${rupees(paid)}</td></tr>
          <tr><th colspan="3">${due ? 'To pay' : 'Fully paid ✓'}</th><th>${due ? rupees(due) : ''}</th></tr></tfoot></table>
      <p class="tiny muted center" style="margin:.8rem 0 0">Thank you. Get well soon!</p>
    </div>
    <button class="btn block big no-print" data-print>🖨️ Print / Save as PDF</button>`);
  el.querySelector('[data-x]').onclick = close;
  el.querySelector('[data-print]').onclick = () => {
    const title = document.title;
    document.title = `Bill ${b.no} ${b.patient_name} ${localDate(new Date(b.made_at))}`; // becomes the PDF file name
    document.body.classList.add('printing');
    const after = () => { document.body.classList.remove('printing'); document.title = title; window.removeEventListener('afterprint', after); };
    window.addEventListener('afterprint', after);
    window.print();
  };
}
