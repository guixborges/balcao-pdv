// Regras de negócio do Balcão PDV. Todo valor em dinheiro é inteiro, em centavos.

export const PAYMENTS = { dinheiro: 'Dinheiro', pix: 'Pix', debito: 'Débito', credito: 'Crédito', prazo: 'A prazo' };
/** Formas aceitas para quitar uma conta a prazo. */
export const RECEIVE_METHODS = ['pix', 'dinheiro', 'debito', 'credito'];

/** Data local no formato AAAA-MM-DD (o mesmo do <input type="date">). */
export function dayKey(time = Date.now()) {
  const d = new Date(time);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const formatDay = (key) => key.split('-').reverse().join('/');

export function emptyState() {
  return { version: 1, store: { name: 'Minha Loja', doc: '', phone: '' }, products: [], categories: [], customers: [], sales: [], sessions: [], receipts: [], nextSale: 1 };
}

const fmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const money = (cents) => fmt.format(cents / 100);

/** "1.234,56" | "12,5" | "12.5" | "R$ 3" -> centavos; null se inválido ou negativo. */
export function parseMoney(text) {
  let s = String(text).replace(/R\$|\s/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

// Produtos por peso (unit 'kg'): preço por quilo; quantidade e estoque em gramas (inteiro).

/** "0,350" | "1.5" | "2" (kg) -> gramas; null se inválido. Zero é aceito. */
export function parseWeight(text) {
  const s = String(text).replace(/kg|\s/gi, '').replace(',', '.');
  return /^(\d+(\.\d{0,3})?|\.\d{1,3})$/.test(s) ? Math.round(Number(s) * 1000) : null;
}
export const kilos = (grams) => (grams / 1000).toFixed(3).replace('.', ',');
export const formatQty = (qty, unit) => (unit === 'kg' ? `${kilos(qty)} kg` : String(qty));
export const lineTotal = (price, qty, unit) => (unit === 'kg' ? Math.round((price * qty) / 1000) : price * qty);

/** Confere os dois dígitos verificadores; devolve "000.000.000-00" ou null se inválido. */
export function formatCPF(text) {
  if (!/^[\d.\-\s]+$/.test(text)) return null;
  const d = text.replace(/\D/g, '');
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return null;
  const digit = (n) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Number(d[i]) * (n + 1 - i);
    return ((sum * 10) % 11) % 10;
  };
  if (digit(9) !== Number(d[9]) || digit(10) !== Number(d[10])) return null;
  return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
}

/** Categorias criadas ou usadas por algum produto, em ordem alfabética. */
export const categories = (state) => [...new Set([...(state.categories ?? []), ...state.products.map((p) => p.category)].filter(Boolean))].sort((a, b) => a.localeCompare(b));

/** Reaproveita a grafia de uma categoria existente ("bebidas" -> "Bebidas"). */
export function categoryName(state, text) {
  const name = text.trim().replace(/\s+/g, ' ');
  return categories(state).find((c) => c.toLowerCase() === name.toLowerCase()) ?? name;
}

/** Registra a categoria (se ainda não existir) e devolve o nome; vazio devolve ''. */
export function addCategory(state, text) {
  const name = categoryName(state, text);
  state.categories ??= []; // dados gravados antes deste campo existir
  if (name && !state.categories.includes(name)) state.categories.push(name);
  return name;
}

/** Nome vazio tira os produtos da categoria; nome de outra categoria junta as duas. */
export function renameCategory(state, from, to) {
  const same = to.trim().toLowerCase() === from.toLowerCase(); // só mudou maiúsculas
  const name = same ? to.trim() : categoryName(state, to);
  for (const p of state.products) if (p.category === from) p.category = name;
  state.categories = (state.categories ?? []).filter((c) => c !== from);
  addCategory(state, name);
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const openSession = (state) => state.sessions.find((s) => !s.closedAt) || null;

export function openCash(state, amount, now = Date.now()) {
  if (openSession(state)) throw new Error('O caixa já está aberto.');
  const session = { id: uid(), openedAt: now, opening: amount, moves: [], closedAt: null, counted: null, expected: null };
  state.sessions.push(session);
  return session;
}

/** type: 'suprimento' (entrada) ou 'sangria' (retirada). */
export function cashMove(state, type, amount, note, now = Date.now()) {
  const session = openSession(state);
  if (!session) throw new Error('Abra o caixa primeiro.');
  if (!(amount > 0)) throw new Error('Informe um valor maior que zero.');
  if (type === 'sangria' && amount > expectedCash(state, session)) throw new Error('Sangria maior que o dinheiro em caixa.');
  session.moves.push({ type, amount, note, at: now });
}

export function expectedCash(state, session) {
  const sales = state.sales
    .filter((v) => v.sessionId === session.id && !v.cancelledAt && v.payment === 'dinheiro')
    .reduce((sum, v) => sum + v.total, 0);
  const moves = session.moves.reduce((sum, m) => sum + (m.type === 'sangria' ? -m.amount : m.amount), 0);
  const received = (state.receipts ?? [])
    .filter((r) => r.sessionId === session.id && r.method === 'dinheiro')
    .reduce((sum, r) => sum + r.amount, 0);
  return session.opening + sales + received + moves;
}

export function closeCash(state, counted, now = Date.now()) {
  const session = openSession(state);
  if (!session) throw new Error('O caixa não está aberto.');
  session.expected = expectedCash(state, session);
  session.counted = counted;
  session.closedAt = now;
  return session;
}

/** cart: [{ productId, qty }] */
export function cartTotals(state, cart, discount = 0) {
  const lines = cart.map(({ productId, qty }) => {
    const p = state.products.find((x) => x.id === productId);
    if (!p) throw new Error('Produto não encontrado.');
    const unit = p.unit === 'kg' ? 'kg' : 'un';
    return { productId, name: p.name, price: p.price, unit, qty, total: lineTotal(p.price, qty, unit) };
  });
  const subtotal = lines.reduce((sum, l) => sum + l.total, 0);
  const applied = Math.min(Math.max(discount, 0), subtotal);
  return { lines, subtotal, discount: applied, total: subtotal - applied };
}

export function finishSale(state, { cart, discount = 0, payment, received = null, customerId = null, dueDate = '' }, now = Date.now()) {
  const session = openSession(state);
  if (!session) throw new Error('Abra o caixa primeiro.');
  if (!cart.length) throw new Error('O carrinho está vazio.');
  if (!PAYMENTS[payment]) throw new Error('Escolha a forma de pagamento.');
  const totals = cartTotals(state, cart, discount);
  for (const line of totals.lines) {
    const p = state.products.find((x) => x.id === line.productId);
    if (p.stock !== null && line.qty > p.stock) throw new Error(`Estoque insuficiente: ${p.name} (restam ${formatQty(p.stock, p.unit)}).`);
  }
  const customer = state.customers.find((c) => c.id === customerId);
  const later = payment === 'prazo';
  if (later) {
    if (!customer) throw new Error('Venda a prazo precisa de um cliente.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || dueDate < dayKey(now)) throw new Error('Informe um vencimento de hoje em diante.');
    if (!totals.total) throw new Error('Não há valor para cobrar depois.');
  }
  const paid = payment === 'dinheiro' && received !== null ? received : totals.total;
  if (paid < totals.total) throw new Error('Valor recebido menor que o total.');
  for (const line of totals.lines) {
    const p = state.products.find((x) => x.id === line.productId);
    if (p.stock !== null) p.stock -= line.qty;
  }
  const sale = {
    id: uid(), number: state.nextSale++, at: now, sessionId: session.id,
    items: totals.lines, subtotal: totals.subtotal, discount: totals.discount, total: totals.total,
    payment, received: later ? 0 : paid, change: paid - totals.total,
    customer: customer ? customer.name : '', customerId: customer ? customer.id : null, cancelledAt: null,
    ...(later && { dueDate, paidAt: null }),
  };
  state.sales.push(sale);
  return sale;
}

/** A prazo: enquanto não for recebida. Demais: só no caixa em que foi feita. */
export const canCancel = (state, sale) => !sale.cancelledAt &&
  (sale.payment === 'prazo' ? !sale.paidAt : openSession(state)?.id === sale.sessionId);

/** Compras a prazo em aberto, agrupadas por cliente, do vencimento mais antigo ao mais novo. */
export function openAccounts(state) {
  const groups = new Map();
  for (const v of state.sales) {
    if (v.payment !== 'prazo' || v.paidAt || v.cancelledAt) continue;
    const g = groups.get(v.customerId) ?? { customerId: v.customerId, name: v.customer, sales: [], total: 0, due: v.dueDate };
    g.name = state.customers.find((c) => c.id === v.customerId)?.name ?? g.name;
    g.sales.push(v);
    g.total += v.total;
    if (v.dueDate < g.due) g.due = v.dueDate;
    groups.set(v.customerId, g);
  }
  return [...groups.values()].sort((a, b) => a.due.localeCompare(b.due));
}

/** Reagenda o pagamento de todas as compras em aberto do cliente. */
export function reschedule(state, customerId, dueDate, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || dueDate < dayKey(now)) throw new Error('Informe um vencimento de hoje em diante.');
  const account = openAccounts(state).find((a) => a.customerId === customerId);
  if (!account) throw new Error('Este cliente não tem contas em aberto.');
  for (const v of account.sales) v.dueDate = dueDate;
}

/** Quita exatamente as compras informadas (as que estavam na cobrança). */
export function receiveAccount(state, saleIds, method, now = Date.now()) {
  const session = openSession(state);
  if (!session) throw new Error('Abra o caixa para registrar o recebimento.');
  if (!RECEIVE_METHODS.includes(method)) throw new Error('Escolha a forma de pagamento.');
  const sales = saleIds.map((id) => state.sales.find((v) => v.id === id));
  if (!sales.length || sales.some((v) => !v || v.payment !== 'prazo' || v.paidAt || v.cancelledAt)) {
    throw new Error('A conta mudou. Abra a cobrança novamente.');
  }
  const receipt = {
    id: uid(), at: now, sessionId: session.id, method, saleIds,
    customerId: sales[0].customerId, customer: sales[0].customer,
    amount: sales.reduce((sum, v) => sum + v.total, 0),
  };
  for (const v of sales) v.paidAt = now;
  (state.receipts ??= []).push(receipt);
  return receipt;
}

export function cancelSale(state, saleId, now = Date.now()) {
  const sale = state.sales.find((v) => v.id === saleId);
  if (!sale || sale.cancelledAt) throw new Error('Venda não encontrada ou já cancelada.');
  if (!canCancel(state, sale)) throw new Error(sale.payment === 'prazo' ? 'Esta conta já foi recebida.' : 'Só é possível cancelar vendas do caixa aberto.');
  for (const line of sale.items) {
    const p = state.products.find((x) => x.id === line.productId);
    // se o produto mudou de unidade depois da venda, o número não é comparável
    if (p && p.stock !== null && (p.unit ?? 'un') === (line.unit ?? 'un')) p.stock += line.qty;
  }
  sale.cancelledAt = now;
}

export function report(state, from, to = Infinity) {
  const sales = state.sales.filter((v) => !v.cancelledAt && v.at >= from && v.at <= to);
  const total = sales.reduce((sum, v) => sum + v.total, 0);
  const byPayment = {};
  const products = new Map();
  for (const v of sales) {
    byPayment[v.payment] = (byPayment[v.payment] || 0) + v.total;
    for (const l of v.items) {
      const key = `${l.productId}:${l.unit ?? 'un'}`;
      const item = products.get(key) || { name: l.name, unit: l.unit ?? 'un', qty: 0, total: 0 };
      item.qty += l.qty;
      item.total += l.total;
      products.set(key, item);
    }
  }
  const top = [...products.values()].sort((a, b) => b.total - a.total).slice(0, 10); // por valor: kg e unidades não se comparam
  const received = (state.receipts ?? []).filter((r) => r.at >= from && r.at <= to).reduce((sum, r) => sum + r.amount, 0);
  return { received, count: sales.length, total, average: sales.length ? Math.round(total / sales.length) : 0, byPayment, top };
}

export function receiptText(state, sale) {
  const { store } = state;
  return [
    store.name, store.doc, store.phone,
    '--------------------------------',
    `Venda nº ${sale.number} - ${new Date(sale.at).toLocaleString('pt-BR')}`,
    sale.customer && `Cliente: ${sale.customer}`,
    '--------------------------------',
    ...sale.items.map((l) => `${formatQty(l.qty, l.unit)} x ${l.name}\n    ${money(l.price)}${l.unit === 'kg' ? '/kg' : ''} = ${money(l.total)}`),
    '--------------------------------',
    sale.discount ? `Subtotal: ${money(sale.subtotal)}\nDesconto: ${money(sale.discount)}` : '',
    `TOTAL: ${money(sale.total)}`,
    `Pagamento: ${PAYMENTS[sale.payment]}`,
    sale.change ? `Recebido: ${money(sale.received)}\nTroco: ${money(sale.change)}` : '',
    sale.dueDate ? (sale.paidAt ? `Pago em ${new Date(sale.paidAt).toLocaleDateString('pt-BR')}` : `Vencimento: ${formatDay(sale.dueDate)}`) : '',
    sale.cancelledAt ? '*** VENDA CANCELADA ***' : '',
    '', 'Documento sem valor fiscal',
  ].filter((line, i, all) => line || i === all.length - 2) // descarta campos vazios, mantém a linha antes do aviso
    .join('\n');
}

export function parseBackup(text) {
  const data = JSON.parse(text);
  const lists = ['products', 'customers', 'sales', 'sessions'];
  if (data?.version !== 1 || !data.store || !lists.every((k) => Array.isArray(data[k]))) {
    throw new Error('Arquivo de backup inválido.');
  }
  return data;
}
