// Catálogo para clientes: lista em texto, link da página de pedidos e leitura do pedido recebido.
import { money, categories, formatQty, lineTotal } from './core.js';

const ORDER_TAG = '#BP1';
const byName = (a, b) => a.name.localeCompare(b.name);
const price = (p) => money(p.price) + (p.unit === 'kg' ? '/kg' : '');

/** Produtos disponíveis (sem estoque zerado), agrupados por categoria. */
export function catalogGroups(state) {
  const available = state.products.filter((p) => p.stock !== 0).sort(byName);
  return [...categories(state), '']
    .map((category) => ({ category, products: available.filter((p) => (p.category || '') === category) }))
    .filter((g) => g.products.length);
}

export function catalogText(state) {
  const groups = catalogGroups(state);
  const lines = [`*${state.store.name}* - Catálogo`];
  for (const g of groups) {
    lines.push('');
    if (groups.length > 1 || g.category) lines.push(`*${g.category || 'Outros'}*`);
    lines.push(...g.products.map((p) => `• ${p.name}: ${price(p)}`));
  }
  lines.push('', 'Para pedir, responda com os itens e as quantidades.');
  return lines.join('\n');
}

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
const toBase64 = (bytes) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

/** O catálogo vai compactado dentro do próprio link; não há servidor. phone no formato +55... */
export async function catalogLink(state, pageUrl, phone) {
  const data = {
    s: state.store.name,
    t: phone.replace(/\D/g, ''),
    p: catalogGroups(state).flatMap((g) => g.products.map((p) => [p.id, p.name, p.price, p.unit === 'kg' ? 1 : 0, g.category])),
  };
  const packed = await pipe(new TextEncoder().encode(JSON.stringify(data)), new CompressionStream('deflate-raw'));
  return `${pageUrl.split('#')[0]}#${toBase64(packed)}`;
}

export async function readCatalog(hash) {
  const bytes = await pipe(fromBase64(hash.replace(/^#/, '')), new DecompressionStream('deflate-raw'));
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (typeof data.s !== 'string' || !/^\d{12,13}$/.test(data.t) || !Array.isArray(data.p)) throw new Error('Catálogo inválido.');
  return {
    store: data.s,
    phone: data.t,
    products: data.p.map(([id, name, cents, kg, category]) => {
      if (!/^[\w-]+$/.test(id) || !Number.isInteger(cents) || cents < 0) throw new Error('Catálogo inválido.');
      return { id, name: String(name), price: cents, unit: kg ? 'kg' : 'un', category: String(category) };
    }),
  };
}

/** items: [{ product, qty }] — qty em unidades ou gramas. */
export function orderMessage(store, items, customer, note) {
  const total = items.reduce((sum, i) => sum + lineTotal(i.product.price, i.qty, i.product.unit), 0);
  return [
    `Pedido para ${store}`,
    `Cliente: ${customer}`,
    ...items.map((i) => `• ${formatQty(i.qty, i.product.unit)} x ${i.product.name} = ${money(lineTotal(i.product.price, i.qty, i.product.unit))}`),
    `Total estimado: ${money(total)}`,
    note && `Obs.: ${note}`,
    '',
    `${ORDER_TAG} ${items.map((i) => `${i.product.id}:${i.qty}`).join(';')}`,
  ].filter((line) => line !== '' && line !== undefined).join('\n');
}

/** Monta o carrinho a partir da mensagem colada. Os preços são sempre os atuais do app. */
export function parseOrder(state, text) {
  const match = String(text).match(/#BP1\s+((?:[\w-]+:\d+;?)+)/);
  if (!match) throw new Error('Não encontrei o código do pedido. Cole a mensagem inteira.');
  const cart = [];
  const problems = [];
  for (const part of match[1].split(';').filter(Boolean)) {
    const [productId, amount] = part.split(':');
    const qty = Number(amount);
    const p = state.products.find((x) => x.id === productId);
    if (!p) problems.push('Um item do pedido não existe mais no cadastro.');
    else if (!qty) continue;
    else if (p.stock !== null && qty > p.stock) problems.push(`${p.name}: pediu ${formatQty(qty, p.unit)}, há ${formatQty(p.stock, p.unit)}.`);
    else cart.push({ productId, qty });
  }
  return { cart, problems };
}
