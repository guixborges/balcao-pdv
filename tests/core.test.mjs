import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../www/core.js';
import { catalogText, catalogLink, readCatalog, orderMessage, parseOrder } from '../www/catalog.js';
import { crc16, pixKey, pixPayload, pixList, savePixKey, removePixKey } from '../www/pix.js';

function setup() {
  const s = core.emptyState();
  s.products.push({ id: 'a', name: 'Café', code: '1', price: 550, stock: 10 });
  core.openCash(s, 10000);
  return s;
}
const sell = (s, extra = {}) => core.finishSale(s, { cart: [{ productId: 'a', qty: 2 }], payment: 'dinheiro', ...extra });

test('parseMoney', () => {
  assert.equal(core.parseMoney('1.234,56'), 123456);
  assert.equal(core.parseMoney('12,5'), 1250);
  assert.equal(core.parseMoney('12.5'), 1250);
  assert.equal(core.parseMoney('R$ 1.000'), 100000);
  for (const bad of ['', 'abc', '-1', '1,234']) assert.equal(core.parseMoney(bad), null);
});

test('venda baixa estoque, calcula desconto e troco', () => {
  const s = setup();
  const v = sell(s, { discount: 100, received: 2000 });
  assert.deepEqual([v.total, v.change, s.products[0].stock], [1000, 1000, 8]);
  assert.match(core.receiptText(s, v), /TOTAL: R\$\s10,00/);
});

test('venda recusada não altera nada', () => {
  const s = setup();
  assert.throws(() => sell(s, { received: 500 }), /menor que o total/);
  assert.throws(() => core.finishSale(s, { cart: [{ productId: 'a', qty: 11 }], payment: 'pix' }), /Estoque/);
  assert.deepEqual([s.sales.length, s.products[0].stock, s.nextSale], [0, 10, 1]);
});

test('caixa: só dinheiro entra na gaveta; sangria e fechamento', () => {
  const s = setup();
  sell(s);
  sell(s, { payment: 'pix' });
  core.cashMove(s, 'sangria', 1000, 'troco');
  assert.throws(() => core.cashMove(s, 'sangria', 999999, ''), /maior/);
  const closed = core.closeCash(s, 10000);
  assert.equal(closed.expected, 10000 + 1100 - 1000);
  assert.throws(() => sell(s), /Abra o caixa/);
});

test('cancelamento devolve estoque e sai do relatório', () => {
  const s = setup();
  const v = sell(s);
  core.cancelSale(s, v.id);
  assert.equal(s.products[0].stock, 10);
  assert.equal(core.report(s, 0).count, 0);
  assert.throws(() => core.cancelSale(s, v.id));
});

test('backup ida e volta', () => {
  const s = setup();
  assert.deepEqual(core.parseBackup(JSON.stringify(s)), s);
  assert.throws(() => core.parseBackup('{}'), /inválido/);
});

test('formatCPF', () => {
  assert.equal(core.formatCPF('52998224725'), '529.982.247-25');
  assert.equal(core.formatCPF('529.982.247-25'), '529.982.247-25');
  for (const bad of ['529.982.247-24', '111.111.111-11', '123', 'abc52998224725']) assert.equal(core.formatCPF(bad), null);
});

test('categorias: reaproveita grafia, renomeia, junta e remove', () => {
  const s = setup();
  s.products[0].category = 'Bebidas';
  s.products.push({ id: 'b', name: 'Pão', category: 'Lanches' }, { id: 'c', name: 'Antigo, sem o campo' });
  assert.equal(core.categoryName(s, '  bebidas '), 'Bebidas');
  assert.deepEqual(core.categories(s), ['Bebidas', 'Lanches']);
  core.renameCategory(s, 'Bebidas', 'BEBIDAS');
  assert.equal(s.products[0].category, 'BEBIDAS');
  core.renameCategory(s, 'Lanches', 'bebidas');
  assert.deepEqual(core.categories(s), ['BEBIDAS']);
  core.renameCategory(s, 'BEBIDAS', '');
  assert.deepEqual(core.categories(s), []);
});

test('categoria pode existir sem produtos, inclusive em dados antigos', () => {
  const s = setup();
  delete s.categories;
  assert.equal(core.addCategory(s, ' Doces '), 'Doces');
  core.addCategory(s, 'doces');
  assert.deepEqual(core.categories(s), ['Doces']);
  core.renameCategory(s, 'Doces', 'Sobremesas');
  assert.deepEqual(core.categories(s), ['Sobremesas']);
  core.renameCategory(s, 'Sobremesas', '');
  assert.deepEqual(core.categories(s), []);
});

test('a prazo: acumula por cliente, reagenda, recebe e entra no caixa', () => {
  const s = setup();
  s.customers.push({ id: 'm', name: 'Maria' });
  const due = core.dayKey(Date.now() + 864e5);
  assert.throws(() => sell(s, { payment: 'prazo', dueDate: due }), /cliente/);
  assert.throws(() => sell(s, { payment: 'prazo', customerId: 'm', dueDate: '2000-01-01' }), /vencimento/);
  const v1 = sell(s, { payment: 'prazo', customerId: 'm', dueDate: due });
  const v2 = sell(s, { payment: 'prazo', customerId: 'm', dueDate: core.dayKey() });
  const [account] = core.openAccounts(s);
  assert.deepEqual([account.total, account.sales.length, account.due], [2200, 2, core.dayKey()]);
  assert.equal(core.expectedCash(s, core.openSession(s)), 10000);
  core.reschedule(s, 'm', due);
  assert.equal(core.openAccounts(s)[0].due, due);
  const receipt = core.receiveAccount(s, [v1.id, v2.id], 'dinheiro');
  assert.equal(receipt.amount, 2200);
  assert.equal(core.expectedCash(s, core.openSession(s)), 12200);
  assert.deepEqual(core.openAccounts(s), []);
  assert.throws(() => core.receiveAccount(s, [v1.id], 'pix'), /mudou/);
  assert.throws(() => core.cancelSale(s, v1.id), /recebida/);
  assert.equal(core.report(s, 0).received, 2200);
});

test('conta a prazo pode ser cancelada depois de fechar o caixa', () => {
  const s = setup();
  s.customers.push({ id: 'm', name: 'Maria' });
  const v = sell(s, { payment: 'prazo', customerId: 'm', dueDate: core.dayKey() });
  core.closeCash(s, 10000);
  assert.throws(() => core.receiveAccount(s, [v.id], 'pix'), /Abra o caixa/);
  core.cancelSale(s, v.id);
  assert.deepEqual([core.openAccounts(s).length, s.products[0].stock], [0, 10]);
});

test('Pix copia e cola: CRC, chaves e valor', () => {
  assert.equal(crc16('123456789'), '29B1');
  assert.equal(pixKey('telefone', '(11) 98765-4321'), '+5511987654321');
  assert.equal(pixKey('cpf', '529.982.247-25'), '52998224725');
  assert.equal(pixKey('email', 'sem-arroba'), null);
  const code = pixPayload({ type: 'email', key: 'Loja@Example.com', name: 'João da Silva', city: 'São Paulo' }, 123456);
  assert.match(code, /^000201/);
  assert.ok(code.includes('54071234.56') && code.includes('5913JOAO DA SILVA') && code.includes('6009SAO PAULO'));
  assert.ok(code.includes('0116loja@example.com'));
  assert.equal(code.slice(-4), crc16(code.slice(0, -4)));
});

test('venda por peso: valor, estoque em gramas, recibo e relatório', () => {
  const s = setup();
  s.products.push({ id: 'q', name: 'Queijo', code: '', price: 4990, unit: 'kg', stock: 2000 });
  assert.deepEqual(['0,350', '1.5', '2 kg', 'x', '1,2345'].map(core.parseWeight), [350, 1500, 2000, null, null]);
  const v = core.finishSale(s, { cart: [{ productId: 'q', qty: 350 }], payment: 'pix' });
  assert.deepEqual([v.total, s.products[1].stock], [1747, 1650]);
  assert.match(core.receiptText(s, v), /0,350 kg x Queijo\n\s+R\$\s49,90\/kg = R\$\s17,47/);
  assert.equal(core.report(s, 0).top[0].qty, 350);
  assert.throws(() => core.finishSale(s, { cart: [{ productId: 'q', qty: 1700 }], payment: 'pix' }), /1,650 kg/);
  core.cancelSale(s, v.id);
  assert.equal(s.products[1].stock, 2000);
});

test('catálogo: texto, link de ida e volta e pedido importado', async () => {
  const s = setup();
  s.products.push({ id: 'q', name: 'Queijo', price: 4990, unit: 'kg', stock: null, category: 'Frios' });
  s.products.push({ id: 'z', name: 'Esgotado', price: 1, stock: 0 });
  const text = catalogText(s);
  assert.match(text, /\*Frios\*\n• Queijo: R\$\s49,90\/kg/);
  assert.doesNotMatch(text, /Esgotado/);

  const link = await catalogLink(s, 'https://example.com/pedido.html', '+5511987654321');
  const catalog = await readCatalog(new URL(link).hash);
  assert.deepEqual([catalog.phone, catalog.products.map((p) => p.id)], ['5511987654321', ['q', 'a']]);
  await assert.rejects(readCatalog('#abc'));

  const message = orderMessage(catalog.store, [{ product: catalog.products[0], qty: 500 }, { product: catalog.products[1], qty: 2 }], 'Ana', '');
  assert.deepEqual(parseOrder(s, message), { cart: [{ productId: 'q', qty: 500 }, { productId: 'a', qty: 2 }], problems: [] });
  const partial = parseOrder(s, '#BP1 a:99;sumiu:1;q:100');
  assert.deepEqual([partial.cart.length, partial.problems.length], [1, 2]);
  assert.throws(() => parseOrder(s, 'oi, quero um café'), /código/);
});

test('várias chaves Pix: mantém a antiga, troca a principal e exclui', () => {
  const store = { pix: { type: 'email', key: 'a@example.com', name: 'A', city: 'B' } };
  assert.equal(pixList(store)[0].key, 'a@example.com');
  savePixKey(store, { id: '2', key: 'b@example.com' });
  assert.deepEqual([pixList(store).map((k) => k.id), store.pix], [['principal', '2'], undefined]);
  savePixKey(store, { id: '2', key: 'c@example.com' }, true);
  assert.deepEqual(pixList(store).map((k) => k.key), ['c@example.com', 'a@example.com']);
  removePixKey(store, '2');
  removePixKey(store, 'principal');
  assert.deepEqual(pixList(store), []);
});
