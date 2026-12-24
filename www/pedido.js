// Página que o cliente abre pelo link: escolhe os itens e envia o pedido pelo WhatsApp da loja.
import { money, lineTotal, parseWeight } from './core.js';
import { readCatalog, orderMessage } from './catalog.js';

const view = document.querySelector('#view');
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Quantidade digitada -> unidades ou gramas; 0 se vazio, null se inválida. */
function quantity(input, product) {
  const text = input.value.trim();
  if (!text) return 0;
  if (product.unit === 'kg') return parseWeight(text);
  return /^\d{1,4}$/.test(text) ? Number(text) : null;
}

async function start() {
  const catalog = await readCatalog(location.hash);
  document.querySelector('#title').textContent = catalog.store;
  let last = null;
  view.innerHTML = `<form>${catalog.products.map((p, i) => {
    const title = p.category !== last ? `<h2>${esc((last = p.category) || 'Outros')}</h2>` : '';
    return `${title}<div class="item card"><div><b>${esc(p.name)}</b><small>${money(p.price)}${p.unit === 'kg' ? '/kg' : ''}</small></div>
      <input class="qty" data-i="${i}" inputmode="${p.unit === 'kg' ? 'decimal' : 'numeric'}" placeholder="${p.unit === 'kg' ? 'kg' : 'qtd.'}" aria-label="Quantidade de ${esc(p.name)}"></div>`;
  }).join('')}
    <label>Seu nome<input name="customer" required maxlength="60"></label>
    <label>Observação (endereço, horário de retirada…)<input name="note" maxlength="200"></label>
    <h2 id="sum">Total estimado: ${money(0)}</h2>
    <button class="primary wide">Enviar pedido pelo WhatsApp</button>
    <p class="muted" id="error"></p></form>`;

  const form = view.querySelector('form');
  const read = () => [...form.querySelectorAll('.qty')].map((input) => {
    const product = catalog.products[input.dataset.i];
    return { product, qty: quantity(input, product) };
  });
  form.oninput = () => {
    const total = read().reduce((sum, i) => sum + lineTotal(i.product.price, i.qty ?? 0, i.product.unit), 0);
    form.querySelector('#sum').textContent = `Total estimado: ${money(total)}`;
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const all = read();
    const bad = all.find((i) => i.qty === null);
    const items = all.filter((i) => i.qty);
    const error = bad ? `Quantidade inválida em ${bad.product.name}.` : !items.length ? 'Escolha pelo menos um item.' : '';
    form.querySelector('#error').textContent = error;
    if (error) return;
    const message = orderMessage(catalog.store, items, form.elements.customer.value.trim(), form.elements.note.value.trim());
    location.href = `https://wa.me/${catalog.phone}?text=${encodeURIComponent(message)}`;
  };
}

start().catch(() => { view.innerHTML = '<p>Este link de catálogo está incompleto ou inválido. Peça um novo à loja.</p>'; });
addEventListener('hashchange', () => location.reload());
