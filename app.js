import * as core from './core.js';
import { PIX_TYPES, pixKey, pixPayload, pixList, savePixKey, removePixKey } from './pix.js';
import { qrSvg } from './qr.js';
import { catalogText, catalogLink, parseOrder } from './catalog.js';
import { photos, loadPhotos, setPhoto, replacePhotos, resizePhoto } from './photos.js';
import { catalogImages } from './catalog-images.js';
const { money, parseMoney, PAYMENTS, formatDay, dayKey, formatQty } = core;

const KEY = 'balcao-pdv';
const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');
const modal = $('#modal');

let state = load();
let tab = 'vender';
let cart = [];
let search = '';
let category = null; // filtro da tela Vender: null = todas, '' = sem categoria
let period = 'hoje';

function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return core.emptyState();
  try {
    return core.parseBackup(raw);
  } catch {
    localStorage.setItem(`${KEY}-corrompido-${Date.now()}`, raw); // preserva para recuperação
    return core.emptyState();
  }
}

/** Aplica uma alteração e grava; se algo falhar, volta ao último estado salvo. */
function commit(change) {
  const before = JSON.stringify(state);
  try {
    const result = change();
    localStorage.setItem(KEY, JSON.stringify(state));
    return { ok: true, result };
  } catch (err) {
    state = JSON.parse(before);
    toast(err.name === 'QuotaExceededError' ? 'Armazenamento cheio. Faça um backup.' : err.message);
    return { ok: false };
  }
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const photoTag = (id, cls) => (photos.has(id) ? `<img class="${cls}" src="${esc(photos.get(id))}" alt="">` : '');
const photoFailed = () => toast('Não foi possível guardar a foto. Verifique o espaço do aparelho.');
let pendingPhoto; // foto escolhida no formulário: undefined = sem mudança, null = remover
let resizing = false;
const priceLabel = (p) => money(p.price) + (p.unit === 'kg' ? '/kg' : '');
const centsInput = (c) => (c / 100).toFixed(2).replace('.', ',');
const when = (t) => new Date(t).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

let toastTimer;
function toast(text) {
  const el = $('#toast');
  (modal.open ? modal : document.body).append(el); // acima do dialog
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

function openModal(title, html) {
  document.body.append($('#toast'));
  modal.innerHTML = `<div class="row"><h2>${esc(title)}</h2><button data-act="close" style="flex:0">✕</button></div>${html}`;
  if (!modal.open) modal.showModal();
}
const closeModal = () => { document.body.append($('#toast')); modal.close(); };

/** Formulário em modal. onSave recebe os campos e devolve false para não fechar. */
function form(title, fields, onSave, extra = '') {
  openModal(title, `<form>${fields}<button class="primary wide">Salvar</button>${extra}</form>`);
  $('form', modal).onsubmit = (e) => {
    e.preventDefault();
    if (onSave(Object.fromEntries(new FormData(e.target))) === false) return;
    closeModal();
    render();
  };
}

const field = (label, name, value = '', attrs = '') => `<label>${label}<input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const moneyField = (label, name, value = '') => field(label, name, value, 'inputmode="decimal" autocomplete="off" required');

function readMoney(text) {
  const cents = parseMoney(text);
  if (cents === null) toast('Valor inválido.');
  return cents;
}

/* ---------- Telas ---------- */

const screens = {
  vender() {
    if (!core.openSession(state)) {
      return `<div class="card"><h2>Caixa fechado</h2><p class="muted">Abra o caixa para começar a vender.</p><button class="primary wide" data-act="open-cash">Abrir caixa</button></div>`;
    }
    if (!state.products.length) {
      return `<div class="card"><h2>Nenhum produto</h2><p class="muted">Cadastre o primeiro produto para vender.</p><button class="primary wide" data-act="product">Cadastrar produto</button></div>`;
    }
    // um item pesado conta como 1, não como a quantidade de gramas
    const qty = cart.reduce((n, i) => n + (state.products.find((p) => p.id === i.productId)?.unit === 'kg' ? 1 : i.qty), 0);
    const bar = qty ? `<div id="cartbar"><button data-act="cart"><span>${qty} ${qty > 1 ? 'itens' : 'item'}</span><span>${money(core.cartTotals(state, cart).total)} ›</span></button></div>` : '';
    return `<input type="search" id="search" placeholder="Buscar nome ou código" value="${esc(search)}"><button class="wide" data-act="order">📥 Colar pedido do cliente</button>${categoryChips()}<div class="grid" id="list">${tiles()}</div>${bar}`;
  },

  produtos() {
    const list = [...state.products].sort((a, b) => a.name.localeCompare(b.name));
    const row = (p) => `<button class="item" data-act="product" data-id="${esc(p.id)}">${photoTag(p.id, 'thumb')}<div class="grow"><b>${esc(p.name)}</b><small>${esc(p.code) || 'sem código'} · ${p.stock === null ? 'sem controle de estoque' : `estoque: ${esc(formatQty(p.stock, p.unit))}`}</small></div><span>${priceLabel(p)}</span></button>`;
    const names = core.categories(state);
    const groups = [...names, ''].map((name) => {
      const items = list.filter((p) => (p.category || '') === name);
      if (!items.length && !name) return '';
      const title = names.length ? `<div class="row group"><h2>${esc(name || 'Sem categoria')} (${items.length})</h2>${name ? `<button data-act="rename-category" data-name="${esc(name)}">Editar</button>` : ''}</div>` : '';
      return title + items.map(row).join('');
    }).join('');
    return `<button class="primary wide" data-act="product">+ Novo produto</button><button class="wide" data-act="new-category">+ Nova categoria</button><button class="wide" data-act="catalog">📤 Enviar catálogo para clientes</button><h2>${list.length} cadastrado(s)</h2>${groups}`;
  },

  cobrancas() {
    const accounts = core.openAccounts(state);
    const today = dayKey();
    const sum = (list) => list.reduce((n, v) => n + v.total, 0);
    const overdue = sum(accounts.flatMap((a) => a.sales).filter((v) => v.dueDate < today));
    const keys = pixList(state.store).length;
    return `<div class="stats"><div class="card">A receber<b>${money(sum(accounts))}</b></div><div class="card">Vencido<b class="${overdue ? 'danger' : ''}">${money(overdue)}</b></div></div>
      <button class="wide" data-act="${keys ? 'pix-keys' : 'pix-config'}">${keys ? `Chaves Pix (${keys})` : 'Cadastrar chave Pix'}</button>
      <h2>Contas em aberto</h2>` + (accounts.map((a) => `<button class="item" data-act="account" data-id="${esc(a.customerId)}"><div><b>${esc(a.name)}</b><small class="${a.due < today ? 'danger' : ''}">${a.sales.length} compra(s) · ${a.due < today ? 'vencida desde' : a.due === today ? 'vence hoje,' : 'vence em'} ${formatDay(a.due)}</small></div><span>${money(a.total)}</span></button>`).join('')
      || '<p class="muted">Nenhuma conta em aberto. Para criar uma, venda escolhendo a forma de pagamento “A prazo”.</p>');
  },

  caixa() {
    const s = core.openSession(state);
    const history = state.sessions.filter((x) => x.closedAt).reverse().slice(0, 15).map((x) => {
      const diff = x.counted - x.expected;
      return `<div class="item card"><div><b>${when(x.openedAt)} → ${when(x.closedAt)}</b><small>Esperado ${money(x.expected)} · contado ${money(x.counted)}</small></div><span class="${diff < 0 ? 'danger' : ''}">${diff === 0 ? 'Conferido' : (diff > 0 ? 'Sobra ' : 'Falta ') + money(Math.abs(diff))}</span></div>`;
    }).join('');
    const current = s ? `<div class="card"><small class="muted">Aberto em ${when(s.openedAt)} · fundo ${money(s.opening)}</small><h2>Dinheiro em caixa: ${money(core.expectedCash(state, s))}</h2>
      <div class="row"><button data-act="move" data-type="suprimento">+ Suprimento</button><button data-act="move" data-type="sangria">− Sangria</button></div>
      <button class="primary wide" data-act="close-cash">Fechar caixa</button></div>` +
      s.moves.map((m) => `<div class="item card"><div><b>${m.type === 'sangria' ? 'Sangria' : 'Suprimento'}</b><small>${when(m.at)} ${esc(m.note)}</small></div><span>${money(m.amount)}</span></div>`).join('')
      : `<div class="card"><h2>Caixa fechado</h2><button class="primary wide" data-act="open-cash">Abrir caixa</button></div>`;
    return current + (history ? `<h2>Fechamentos anteriores</h2>${history}` : '');
  },

  relatorios() {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    if (period === '7') start.setDate(start.getDate() - 6);
    if (period === '30') start.setDate(start.getDate() - 29);
    const from = period === 'tudo' ? 0 : start.getTime();
    const r = core.report(state, from);
    const sales = state.sales.filter((v) => v.at >= from).reverse();
    return `<select id="period">${[['hoje', 'Hoje'], ['7', 'Últimos 7 dias'], ['30', 'Últimos 30 dias'], ['tudo', 'Todo o período']].map(([v, l]) => `<option value="${v}" ${v === period ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <h2>Resumo</h2><div class="stats"><div class="card">Vendido<b>${money(r.total)}</b></div><div class="card">Vendas<b>${r.count}</b></div><div class="card">Ticket médio<b>${money(r.average)}</b></div><div class="card">Contas recebidas<b>${money(r.received)}</b></div></div>
      <h2>Por forma de pagamento</h2><div class="card">${Object.entries(PAYMENTS).map(([k, l]) => `<div class="row"><span>${l}</span><b style="text-align:right">${money(r.byPayment[k] || 0)}</b></div>`).join('')}</div>
      <h2>Mais vendidos</h2><div class="card">${r.top.map((p) => `<div class="row"><span>${esc(formatQty(p.qty, p.unit))} × ${esc(p.name)}</span><b style="text-align:right">${money(p.total)}</b></div>`).join('') || '<span class="muted">Sem vendas no período.</span>'}</div>
      <h2>Vendas</h2>${sales.slice(0, 100).map((v) => `<button class="item ${v.cancelledAt ? 'cancelled' : ''}" data-act="receipt" data-id="${esc(v.id)}"><div><b>Venda nº ${esc(v.number)}</b><small>${when(v.at)} · ${PAYMENTS[v.payment] ?? ''}</small></div><span>${money(v.total)}</span></button>`).join('')}`;
  },

  mais() {
    return `<div class="card"><h2>Dados da loja</h2><p>${esc(state.store.name)}<br><small class="muted">${esc(state.store.doc)} ${esc(state.store.phone)}</small></p><button class="wide" data-act="store">Editar</button></div>
      <div class="card"><h2>Clientes</h2><button class="wide" data-act="customer">+ Novo cliente</button>${state.customers.map((c) => `<button class="item" data-act="customer" data-id="${esc(c.id)}"><div><b>${esc(c.name)}</b><small>${[c.cpf, c.phone, c.email].filter(Boolean).map(esc).join(' · ')}</small></div></button>`).join('')}</div>
      <div class="card"><h2>Backup</h2><p class="muted">Os dados ficam só neste aparelho. Exporte um backup com frequência.</p><button class="wide" data-act="export">Exportar backup</button><label>Restaurar backup<input type="file" id="import" accept=".json,application/json"></label></div>`;
  },
};

function categoryChips() {
  const names = core.categories(state).filter((n) => state.products.some((p) => p.category === n));
  if (!names.length) { category = null; return ''; }
  const options = [[null, 'Todos'], ...names.map((n) => [n, n])];
  if (state.products.some((p) => !p.category)) options.push(['', 'Sem categoria']);
  if (!options.some(([value]) => value === category)) category = null;
  return `<div class="chips">${options.map(([value, label]) => `<button data-act="filter" ${value === null ? '' : `data-name="${esc(value)}"`} class="${value === category ? 'selected' : ''}">${esc(label)}</button>`).join('')}</div>`;
}

function tiles() {
  const q = search.trim().toLowerCase();
  return state.products
    .filter((p) => category === null || (p.category || '') === category)
    .filter((p) => !q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => `<button class="tile" data-act="add" data-id="${esc(p.id)}" ${p.stock === 0 ? 'disabled' : ''}>${photoTag(p.id, 'cover')}<span>${esc(p.name)}</span><strong>${priceLabel(p)}</strong>${p.stock === null ? '' : `<small>${esc(formatQty(p.stock, p.unit))} em estoque</small>`}</button>`)
    .join('') || '<p class="muted">Nada encontrado.</p>';
}

const TITLES = { vender: 'Vender', produtos: 'Produtos', cobrancas: 'Cobranças', caixa: 'Caixa', relatorios: 'Relatórios', mais: 'Mais' };

function render() {
  $('#title').textContent = TITLES[tab];
  $('#status').textContent = core.openSession(state) ? '● Caixa aberto' : '○ Caixa fechado';
  view.innerHTML = screens[tab]();
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('active', b.dataset.tab === tab);
}

/* ---------- Carrinho e pagamento ---------- */

function addToCart(id, delta = 1) {
  const p = state.products.find((x) => x.id === id);
  if (p.unit === 'kg') { weightModal(id); return; }
  let item = cart.find((i) => i.productId === id);
  if (!item) cart.push((item = { productId: id, qty: 0 }));
  if (delta > 0 && p.stock !== null && item.qty + delta > p.stock) toast('Sem mais estoque deste produto.');
  else item.qty += delta;
  cart = cart.filter((i) => i.qty > 0);
}

/** replace: corrige o peso que está no carrinho; senão soma mais uma pesagem. */
function weightModal(id, replace = false) {
  const p = state.products.find((x) => x.id === id);
  const current = cart.find((i) => i.productId === id)?.qty ?? 0;
  openModal(p.name, `<form><p class="muted">${priceLabel(p)}${current && !replace ? ` · já no carrinho: ${formatQty(current, 'kg')}` : ''}</p>
    ${field('Peso (kg)', 'weight', replace ? core.kilos(current) : '', 'inputmode="decimal" autocomplete="off" placeholder="0,350" required autofocus')}
    <h2 id="sum">${money(replace ? core.lineTotal(p.price, current, 'kg') : 0)}</h2>
    <button class="primary wide">${replace ? 'Salvar peso' : 'Adicionar'}</button></form>`);
  const f = $('form', modal);
  f.oninput = () => { $('#sum', modal).textContent = money(core.lineTotal(p.price, core.parseWeight(f.weight.value) ?? 0, 'kg')); };
  f.onsubmit = (e) => {
    e.preventDefault();
    const grams = core.parseWeight(f.weight.value);
    if (!grams) return toast('Informe o peso em kg, por exemplo 0,350.');
    const qty = replace ? grams : current + grams;
    if (p.stock !== null && qty > p.stock) return toast(`Estoque insuficiente: restam ${formatQty(p.stock, 'kg')}.`);
    cart = [...cart.filter((i) => i.productId !== id), { productId: id, qty }];
    render();
    if (replace) cartModal();
    else closeModal();
  };
}

function cartModal() {
  if (!cart.length) { closeModal(); return; }
  const { lines, total } = core.cartTotals(state, cart);
  openModal('Carrinho', lines.map((l) => `<div class="item"><div><b>${esc(l.name)}</b><small>${money(l.total)}</small></div><div style="flex-direction:row;align-items:center;gap:8px">${l.unit === 'kg'
      ? `<button data-act="weigh" data-id="${esc(l.productId)}">${formatQty(l.qty, l.unit)} ✎</button><button data-act="remove" data-id="${esc(l.productId)}" aria-label="Remover">✕</button>`
      : `<button data-act="qty" data-id="${esc(l.productId)}" data-d="-1">−</button><b>${l.qty}</b><button data-act="qty" data-id="${esc(l.productId)}" data-d="1">+</button>`}</div></div>`).join('') +
    `<h2>Total: ${money(total)}</h2><button class="primary wide" data-act="pay">Cobrar</button><button class="wide danger" data-act="clear">Esvaziar carrinho</button>`);
}

function payModal() {
  const { subtotal } = core.cartTotals(state, cart);
  openModal('Pagamento', `<form>
    ${field('Desconto (R$)', 'discount', '', 'inputmode="decimal" placeholder="0,00"')}
    <label>Cliente<select name="customer"><option value="">Não informado</option>${state.customers.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>
    <label>Forma de pagamento<select name="payment">${Object.entries(PAYMENTS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label>
    <div id="cash">${field('Valor recebido (R$)', 'received', '', 'inputmode="decimal" placeholder="valor exato"')}</div>
    <div id="due">${field('Vencimento (pagamento agendado)', 'due', dayKey(Date.now() + 30 * 864e5), `type="date" min="${dayKey()}"`)}</div>
    <h2 id="sum"></h2><p class="muted" id="hint"></p>
    <button class="primary wide">Confirmar venda</button></form>`);
  const f = $('form', modal);
  const read = () => ({
    discount: f.discount.value.trim() ? parseMoney(f.discount.value) : 0,
    received: f.payment.value === 'dinheiro' && f.received.value.trim() ? parseMoney(f.received.value) : null,
  });
  const update = () => {
    const { discount, received } = read();
    const total = subtotal - Math.min(discount || 0, subtotal);
    const cash = f.payment.value === 'dinheiro';
    $('#cash', modal).hidden = !cash;
    const later = f.payment.value === 'prazo';
    $('#due', modal).hidden = !later;
    $('#sum', modal).textContent = `Total: ${money(total)}`;
    $('#hint', modal).textContent = later ? (state.customers.length ? 'Escolha o cliente. A compra entra na conta dele.' : 'Cadastre o cliente em Mais → Clientes para vender a prazo.')
      : !cash ? 'Cobre na maquininha ou confira o Pix antes de confirmar.'
      : received !== null && received >= total ? `Troco: ${money(received - total)}` : '';
  };
  f.oninput = update;
  update();
  f.onsubmit = (e) => {
    e.preventDefault();
    const { discount, received } = read();
    if (discount === null || (f.payment.value === 'dinheiro' && f.received.value.trim() && received === null)) return toast('Valor inválido.');
    if (discount > subtotal) return toast('Desconto maior que o total.');
    const { ok, result } = commit(() => core.finishSale(state, { cart, discount, received, payment: f.payment.value, customerId: f.customer.value || null, dueDate: f.due.value }));
    if (!ok) return;
    cart = [];
    search = '';
    render();
    receiptModal(result.id);
  };
}

function receiptModal(id) {
  const sale = state.sales.find((v) => v.id === id);
  const canCancel = core.canCancel(state, sale);
  openModal(`Venda nº ${sale.number}`, `<pre>${esc(core.receiptText(state, sale))}</pre>
    <div class="row"><button data-act="share" data-id="${esc(id)}">Compartilhar</button><button data-act="print">Imprimir</button></div>
    ${canCancel ? `<button class="wide danger" data-act="cancel" data-id="${esc(id)}">Cancelar venda</button>` : ''}
    <button class="primary wide" data-act="close">Concluir</button>`);
}

/* ---------- Catálogo e pedidos ---------- */

/** Endereço da página de pedidos: só serve ao cliente se for público (https). */
function orderPageUrl() {
  const local = /^(localhost|127\.|\[::1\])/.test(location.hostname) || location.protocol !== 'https:';
  return state.store.catalog?.url || (local ? '' : new URL('pedido.html', location.href).href);
}

let pages = []; // imagens do catálogo, também preparadas antes do toque
let link = ''; // preparado antes do toque: o compartilhamento do Android exige resposta imediata

async function catalogModal() {
  if (!state.products.length) { toast('Cadastre um produto primeiro.'); return; }
  const url = orderPageUrl();
  const phone = state.store.catalog?.phone ? pixKey('telefone', state.store.catalog.phone) : null;
  link = url && phone ? await catalogLink(state, url, phone) : '';
  openModal('Enviar catálogo', '<p class="muted">Preparando o catálogo…</p>');
  pages = await catalogImages(state, photos);
  if (!modal.open) return;
  const withPhoto = state.products.filter((p) => photos.has(p.id)).length;
  const parts = Math.ceil(pages.length / 10); // o Android aceita poucos arquivos por envio
  const imageButtons = Array.from({ length: parts }, (_, i) => `<button class="primary wide" data-act="share-images" data-part="${i}">${parts > 1 ? `Compartilhar fotos, parte ${i + 1} de ${parts}` : 'Compartilhar catálogo com fotos'}</button>`).join('');
  openModal('Enviar catálogo', `<h2>Catálogo com fotos</h2><p class="muted">${pages.length} imagem(ns) com nome e preço. ${withPhoto} de ${state.products.length} produto(s) com foto.</p>
    ${pages.length ? imageButtons : '<p class="muted">Nenhum produto disponível em estoque.</p>'}
    <h2>Lista em texto</h2><p class="muted">O cliente lê os preços e responde escrevendo o pedido.</p>
    <button class="primary wide" data-act="share-catalog">Compartilhar lista</button>
    <h2>Página de pedidos</h2><p class="muted">O cliente escolhe os itens e o pedido volta pronto no seu WhatsApp.</p>
    ${link ? '<button class="primary wide" data-act="share-link">Compartilhar link</button>'
      : `<p class="muted"><b>Falta ${[!phone && 'informar seu WhatsApp', !url && 'publicar o app na internet'].filter(Boolean).join(' e ')}.</b></p>`}
    <button class="wide" data-act="catalog-config">Configurar WhatsApp e endereço</button>`);
}

/* ---------- Cobranças ---------- */

const findAccount = (customerId) => core.openAccounts(state).find((a) => a.customerId === customerId);

function accountModal(customerId) {
  const a = findAccount(customerId);
  if (!a) { closeModal(); return; }
  const id = esc(customerId);
  openModal(a.name, a.sales.map((v) => `<button class="item" data-act="receipt" data-id="${esc(v.id)}"><div><b>Venda nº ${esc(v.number)}</b><small>${when(v.at)} · vence ${formatDay(v.dueDate)}</small></div><span>${money(v.total)}</span></button>`).join('') +
    `<h2>Total: ${money(a.total)}</h2>
    <button class="primary wide" data-act="pix" data-id="${id}">Gerar QR Code Pix</button>
    <button class="wide" data-act="receive" data-id="${id}">Registrar pagamento</button>
    <button class="wide" data-act="reschedule" data-id="${id}">Mudar vencimento</button>`);
}

let charge = null; // cobrança exibida no QR: valor e compras congelados

function chargeText() {
  const lines = charge.sales.map((v) => `Venda nº ${v.number} de ${new Date(v.at).toLocaleDateString('pt-BR')}: ${money(v.total)}`);
  return [state.store.name, `Cobrança para ${charge.name}`, ...lines, `Total: ${money(charge.total)}`, '', 'Pix copia e cola:', charge.code].join('\n');
}

const pixName = (k) => k.label || `${PIX_TYPES[k.type]}: ${k.key}`;

function pixModal(customerId, keyId) {
  const keys = pixList(state.store);
  if (!keys.length) { actions['pix-config']({}); toast('Cadastre sua chave Pix primeiro.'); return; }
  const key = keys.find((k) => k.id === keyId) ?? keys[0];
  const a = findAccount(customerId);
  try {
    charge = { ...a, code: pixPayload(key, a.total) };
    const choices = keys.length > 1
      ? `<small class="muted">Receber em:</small><div class="chips">${keys.map((k) => `<button data-act="pix" data-id="${esc(customerId)}" data-key="${esc(k.id)}" class="${k === key ? 'selected' : ''}">${esc(pixName(k))}</button>`).join('')}</div>`
      : '';
    openModal('Cobrança Pix', `${choices}<div class="center"><b>${esc(a.name)}</b><h2>${money(a.total)}</h2>${qrSvg(charge.code)}
      <small class="muted">Recebedor: ${esc(key.name)} · chave ${esc(key.key)}</small></div>
      <textarea readonly rows="4">${esc(charge.code)}</textarea>
      <div class="row"><button data-act="copy-pix">Copiar código</button><button data-act="share-pix">Compartilhar</button></div>
      <p class="muted">O app não recebe aviso do banco. Confira o Pix no seu extrato antes de confirmar.</p>
      <button class="primary wide" data-act="pix-paid">Pix recebido</button>`);
  } catch (err) {
    toast(err.message);
  }
}

function pixKeysModal() {
  const keys = pixList(state.store);
  openModal('Chaves Pix', keys.map((k, i) => `<button class="item" data-act="pix-config" data-id="${esc(k.id)}"><div><b>${esc(pixName(k))}</b><small>${esc(k.key)} · ${esc(k.name)}</small></div>${i === 0 ? '<small>Principal</small>' : ''}</button>`).join('') +
    '<button class="primary wide" data-act="pix-config">+ Adicionar chave</button>');
}

function settle(sales, method) {
  if (!commit(() => core.receiveAccount(state, sales.map((v) => v.id), method)).ok) return false;
  toast('Pagamento registrado.');
  return true;
}

async function shareText(text) {
  try {
    if (navigator.share) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); toast('Texto copiado.'); }
  } catch (err) {
    if (err.name !== 'AbortError') toast('Não foi possível compartilhar.');
  }
}

/* ---------- Ações ---------- */

const actions = {
  close: closeModal,
  add: ({ id }) => { addToCart(id); render(); },
  cart: cartModal,
  filter: ({ name }) => { category = name ?? null; render(); },
  qty: ({ id, d }) => { addToCart(id, Number(d)); render(); cartModal(); },
  weigh: ({ id }) => weightModal(id, true),
  remove: ({ id }) => { cart = cart.filter((i) => i.productId !== id); render(); cartModal(); },
  clear: () => { cart = []; closeModal(); render(); },
  pay: payModal,
  print: () => window.print(),
  receipt: ({ id }) => receiptModal(id),

  share: ({ id }) => shareText(core.receiptText(state, state.sales.find((v) => v.id === id))),

  catalog: catalogModal,
  async 'share-images'({ part }) {
    const files = pages.slice(part * 10, part * 10 + 10);
    const text = link ? `Faça seu pedido na ${state.store.name}: ${link}` : `Catálogo ${state.store.name}`;
    if (navigator.canShare?.({ files })) {
      try { await navigator.share({ files, text }); }
      catch (err) { if (err.name !== 'AbortError') toast('Não foi possível compartilhar.'); }
      return;
    }
    for (const file of files) { // sem compartilhamento de arquivos: baixa as imagens
      const url = URL.createObjectURL(file);
      Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    toast('Imagens salvas em Downloads. Envie pelo WhatsApp.');
  },
  'share-catalog': () => shareText(catalogText(state)),
  'share-link': () => shareText(`Faça seu pedido na ${state.store.name}: ${link}`),

  'catalog-config'() {
    const c = state.store.catalog ?? { phone: state.store.phone, url: '' };
    openModal('Página de pedidos', `<form>${field('Seu WhatsApp (com DDD)', 'phone', c.phone, 'type="tel" required')}
      ${field('Endereço da página (vazio = automático)', 'url', c.url, 'type="url" placeholder="https://…/pedido.html"')}
      <button class="primary wide">Salvar</button></form>`);
    $('form', modal).onsubmit = (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(e.target));
      if (!pixKey('telefone', d.phone)) return toast('Informe o número com DDD.');
      if (d.url && !d.url.startsWith('https://')) return toast('O endereço precisa começar com https://');
      if (commit(() => { state.store.catalog = { phone: d.phone.trim(), url: d.url.trim() }; }).ok) catalogModal();
    };
  },

  order() {
    openModal('Pedido do cliente', `<form><p class="muted">Copie a mensagem recebida no WhatsApp e cole aqui. Vale para pedidos feitos pela página de pedidos.</p>
      <textarea name="text" rows="8" required></textarea><button class="primary wide">Montar carrinho</button></form>`);
    $('form', modal).onsubmit = (e) => {
      e.preventDefault();
      try {
        const order = parseOrder(state, e.target.elements.text.value);
        if (!order.cart.length) return toast(order.problems[0] ?? 'Pedido vazio.');
        if (cart.length && !confirm('Substituir o carrinho atual por este pedido?')) return;
        cart = order.cart;
        render();
        cartModal();
        if (order.problems.length) alert(`Itens que ficaram de fora:\n${order.problems.join('\n')}`);
      } catch (err) {
        toast(err.message);
      }
    };
  },

  account: ({ id }) => accountModal(id),
  pix: ({ id, key }) => pixModal(id, key),
  'pix-keys': pixKeysModal,
  'share-pix': () => shareText(chargeText()),
  async 'copy-pix'() {
    try { await navigator.clipboard.writeText(charge.code); toast('Código Pix copiado.'); }
    catch { $('textarea', modal).select(); toast('Selecione e copie o código.'); }
  },
  'pix-paid'() {
    if (!confirm(`Confirmar que o Pix de ${money(charge.total)} caiu na conta?`)) return;
    if (settle(charge.sales, 'pix')) { closeModal(); render(); }
  },

  receive({ id }) {
    const a = findAccount(id);
    form(`Receber ${money(a.total)}`, `<label>Forma de pagamento<select name="method">${core.RECEIVE_METHODS.map((m) => `<option value="${m}">${PAYMENTS[m]}</option>`).join('')}</select></label>`,
      (d) => settle(a.sales, d.method));
  },

  reschedule({ id }) {
    const a = findAccount(id);
    form('Mudar vencimento', field('Novo vencimento', 'due', a.due < dayKey() ? dayKey() : a.due, `type="date" min="${dayKey()}" required`),
      (d) => commit(() => core.reschedule(state, id, d.due)).ok);
  },

  'pix-config'({ id }) {
    const keys = pixList(state.store);
    const current = keys.find((k) => k.id === id);
    const p = current ?? { type: 'cpf', key: '', label: '', name: keys[0]?.name ?? '', city: keys[0]?.city ?? '' };
    form(current ? 'Editar chave Pix' : 'Nova chave Pix',
      field('Apelido (opcional)', 'label', p.label, 'maxlength="30" placeholder="Ex.: Banco da loja"') +
      `<label>Tipo de chave<select name="type">${Object.entries(PIX_TYPES).map(([v, l]) => `<option value="${v}" ${v === p.type ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` +
      field('Chave Pix', 'key', p.key, 'required autocomplete="off"') +
      field('Nome de quem recebe', 'name', p.name, 'required maxlength="25"') + field('Cidade', 'city', p.city, 'required maxlength="15"') +
      `<label><input type="checkbox" name="primary" style="width:auto" ${keys[0] === current ? 'checked' : ''}> Usar como principal</label>`,
      (d) => {
        const normalized = pixKey(d.type, d.key);
        if (!normalized) { toast(`Chave inválida para o tipo ${PIX_TYPES[d.type]}.`); return false; }
        if (keys.some((k) => k.id !== id && pixKey(k.type, k.key) === normalized)) { toast('Esta chave já está cadastrada.'); return false; }
        const entry = { id: current?.id ?? core.uid(), label: d.label.trim(), type: d.type, key: d.key.trim(), name: d.name.trim(), city: d.city.trim() };
        if (commit(() => savePixKey(state.store, entry, d.primary === 'on')).ok) { render(); pixKeysModal(); }
        return false; // a lista de chaves já substituiu o formulário
      },
      current ? `<button type="button" class="wide danger" data-act="del-pix" data-id="${esc(current.id)}">Excluir chave</button>` : '');
  },

  'del-pix'({ id }) {
    if (!confirm('Excluir esta chave Pix?')) return;
    if (commit(() => removePixKey(state.store, id)).ok) { render(); pixKeysModal(); }
  },

  cancel({ id }) {
    if (!confirm('Cancelar esta venda? O estoque será devolvido.')) return;
    if (commit(() => core.cancelSale(state, id)).ok) { render(); receiptModal(id); }
  },

  product({ id }) {
    const p = state.products.find((x) => x.id === id);
    pendingPhoto = undefined;
    resizing = false;
    form(p ? 'Editar produto' : 'Novo produto',
      `<div id="preview">${p ? photoTag(p.id, 'preview') : ''}</div>
      <label>Foto do produto (câmera ou galeria)<input type="file" id="photo" accept="image/*"></label>
      <button type="button" class="wide" data-act="remove-photo" ${p && photos.has(p.id) ? '' : 'hidden'}>Remover foto</button>` +
      field('Nome', 'name', p?.name, 'required') +
      field('Categoria (toque numa abaixo ou digite uma nova)', 'category', p?.category, 'autocomplete="off" placeholder="Ex.: Bebidas"') +
      `<div class="chips">${core.categories(state).map((n) => `<button type="button" data-act="pick-category" data-name="${esc(n)}">${esc(n)}</button>`).join('')}</div>` +
      `<label>Vendido por<select name="unit"><option value="un">Unidade</option><option value="kg" ${p?.unit === 'kg' ? 'selected' : ''}>Peso (kg)</option></select></label>` +
      moneyField('Preço (R$) por unidade ou por kg', 'price', p ? centsInput(p.price) : '') +
      field('Código / código de barras', 'code', p?.code) + field('Estoque em unidades ou kg (vazio = não controlar)', 'stock', p?.stock == null ? '' : p.unit === 'kg' ? core.kilos(p.stock) : p.stock, 'inputmode="decimal" autocomplete="off"'),
      (d) => {
        if (resizing) { toast('Aguarde a foto carregar.'); return false; }
        const price = readMoney(d.price);
        if (price === null || !d.name.trim()) return false;
        const text = d.stock.trim();
        const stock = text === '' ? null : d.unit === 'kg' ? core.parseWeight(text) : /^\d+$/.test(text) ? Number(text) : null;
        if (text !== '' && stock === null) { toast(d.unit === 'kg' ? 'Estoque inválido. Use kg, por exemplo 12,500.' : 'Estoque deve ser um número inteiro.'); return false; }
        const data = { name: d.name.trim(), price, unit: d.unit, code: d.code.trim(), category: d.category, stock };
        if (p && (p.unit ?? 'un') !== d.unit) cart = cart.filter((i) => i.productId !== id);
        const productId = p ? id : core.uid();
        const saved = commit(() => {
          data.category = core.addCategory(state, data.category);
          const target = state.products.find((x) => x.id === productId);
          if (target) Object.assign(target, data);
          else state.products.push({ id: productId, ...data });
        }).ok;
        if (saved && pendingPhoto !== undefined) setPhoto(productId, pendingPhoto).then(render, photoFailed);
        return saved;
      }, p ? `<button type="button" class="wide danger" data-act="del-product" data-id="${esc(id)}">Excluir</button>` : '');
  },

  'remove-photo'() {
    pendingPhoto = null;
    $('#preview', modal).innerHTML = '';
    $('#photo', modal).value = '';
    $('[data-act=remove-photo]', modal).hidden = true;
  },

  'pick-category': ({ name }) => { $('form', modal).elements.category.value = name; },

  'new-category'() {
    form('Nova categoria', field('Nome', 'name', '', 'required autocomplete="off" placeholder="Ex.: Bebidas"'), (d) => {
      const name = core.categoryName(state, d.name);
      if (!name) return false;
      if (core.categories(state).includes(name)) { toast('Essa categoria já existe.'); return false; }
      return commit(() => core.addCategory(state, name)).ok;
    });
  },

  'rename-category'({ name }) {
    form('Editar categoria', field('Nome', 'to', name, 'required autocomplete="off"'),
      (d) => !!d.to.trim() && commit(() => core.renameCategory(state, name, d.to)).ok,
      `<button type="button" class="wide danger" data-act="del-category" data-name="${esc(name)}">Excluir categoria</button>`);
  },

  'del-category'({ name }) {
    if (!confirm('Excluir esta categoria? Os produtos dela ficam sem categoria.')) return;
    if (!commit(() => core.renameCategory(state, name, '')).ok) return;
    closeModal();
    render();
  },

  'del-product'({ id }) {
    if (!confirm('Excluir este produto? As vendas já feitas são mantidas.')) return;
    if (!commit(() => { state.products = state.products.filter((x) => x.id !== id); }).ok) return;
    setPhoto(id, null).catch(() => {});
    cart = cart.filter((i) => i.productId !== id);
    closeModal();
    render();
  },

  customer({ id }) {
    const c = state.customers.find((x) => x.id === id);
    form(c ? 'Editar cliente' : 'Novo cliente',
      field('Nome', 'name', c?.name, 'required') + field('CPF', 'cpf', c?.cpf, 'inputmode="numeric" maxlength="14" placeholder="000.000.000-00"') +
      field('Telefone', 'phone', c?.phone, 'type="tel"') + field('E-mail', 'email', c?.email, 'type="email"'),
      (d) => {
        const cpf = d.cpf.trim() ? core.formatCPF(d.cpf.trim()) : '';
        if (cpf === null) { toast('CPF inválido.'); return false; }
        if (cpf && state.customers.some((x) => x.id !== id && x.cpf === cpf)) { toast('Já existe um cliente com este CPF.'); return false; }
        const data = { name: d.name.trim(), cpf, phone: d.phone.trim(), email: d.email.trim() };
        return commit(() => {
          const target = state.customers.find((x) => x.id === id);
          if (target) Object.assign(target, data);
          else state.customers.push({ id: core.uid(), ...data });
        }).ok;
      });
  },

  store() {
    const s = state.store;
    form('Dados da loja', field('Nome', 'name', s.name, 'required') + field('CNPJ / CPF', 'doc', s.doc) + field('Telefone', 'phone', s.phone, 'type="tel"'),
      (d) => commit(() => { Object.assign(state.store, d); }).ok);
  },

  'open-cash'() {
    form('Abrir caixa', moneyField('Dinheiro inicial (fundo de troco)', 'amount', '0,00'), (d) => {
      const amount = readMoney(d.amount);
      return amount !== null && commit(() => core.openCash(state, amount)).ok;
    });
  },

  move({ type }) {
    form(type === 'sangria' ? 'Sangria (retirada)' : 'Suprimento (entrada)', moneyField('Valor (R$)', 'amount') + field('Motivo', 'note'), (d) => {
      const amount = readMoney(d.amount);
      return amount !== null && commit(() => core.cashMove(state, type, amount, d.note.trim())).ok;
    });
  },

  'close-cash'() {
    form('Fechar caixa', `<p class="muted">Conte o dinheiro da gaveta e informe o valor.</p>` + moneyField('Dinheiro contado (R$)', 'counted'), (d) => {
      const counted = readMoney(d.counted);
      if (counted === null || !commit(() => core.closeCash(state, counted)).ok) return false;
      cart = [];
    });
  },

  export() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ ...state, photos: Object.fromEntries(photos) })], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `balcao-backup-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};

modal.addEventListener('change', async (e) => {
  if (e.target.id !== 'photo' || !e.target.files[0]) return;
  const input = e.target;
  resizing = true;
  try {
    const url = await resizePhoto(input.files[0]);
    if (!input.isConnected) return; // o formulário já foi fechado
    pendingPhoto = url;
    $('#preview', modal).innerHTML = `<img class="preview" src="${url}" alt="">`;
    $('[data-act=remove-photo]', modal).hidden = false;
  } catch {
    toast('Não consegui abrir essa imagem. Tente uma foto JPG ou PNG.');
    input.value = '';
  } finally {
    resizing = false;
  }
});

document.addEventListener('click', (e) => {
  const tabButton = e.target.closest('[data-tab]');
  if (tabButton) { tab = tabButton.dataset.tab; render(); window.scrollTo(0, 0); return; }
  const el = e.target.closest('[data-act]');
  if (el) actions[el.dataset.act](el.dataset);
});

view.addEventListener('input', (e) => {
  if (e.target.id === 'search') { search = e.target.value; $('#list').innerHTML = tiles(); }
});

// Enter na busca: adiciona pelo código exato (leitor de código de barras funciona como teclado).
view.addEventListener('keydown', (e) => {
  if (e.target.id !== 'search' || e.key !== 'Enter') return;
  const p = state.products.find((x) => x.code && x.code.toLowerCase() === search.trim().toLowerCase());
  if (!p) return;
  addToCart(p.id);
  search = '';
  render();
  if (!modal.open) $('#search').focus();
});

view.addEventListener('change', async (e) => {
  if (e.target.id === 'period') { period = e.target.value; render(); }
  if (e.target.id === 'import' && e.target.files[0]) {
    try {
      const data = core.parseBackup(await e.target.files[0].text());
      const images = data.photos ?? {};
      delete data.photos; // as fotos não vão para o localStorage
      if (confirm('Substituir todos os dados atuais pelos do backup?') && commit(() => { state = data; }).ok) {
        cart = [];
        await replacePhotos(images).catch(photoFailed);
        toast('Backup restaurado.');
      }
    } catch {
      toast('Arquivo de backup inválido.');
    }
    render();
  }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
navigator.storage?.persist?.();
render();
loadPhotos().then(render, () => toast('Não foi possível carregar as fotos.'));
