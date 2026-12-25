// Código "Pix copia e cola" estático (BR Code, padrão EMV do Banco Central).
import { formatCPF } from './core.js';

export const PIX_TYPES = { cpf: 'CPF', cnpj: 'CNPJ', telefone: 'Celular', email: 'E-mail', aleatoria: 'Chave aleatória' };

/** Deixa a chave no formato que o Pix exige; null se não corresponder ao tipo. */
export function pixKey(type, text) {
  const raw = String(text).trim();
  if (type === 'cpf') return formatCPF(raw)?.replace(/\D/g, '') ?? null;
  if (type === 'cnpj') {
    const key = raw.toUpperCase().replace(/[.\-/\s]/g, '');
    return /^[0-9A-Z]{12}\d{2}$/.test(key) ? key : null;
  }
  if (type === 'telefone') {
    if (!/^[+\d()\-\s]+$/.test(raw)) return null;
    let d = raw.replace(/\D/g, '');
    if (raw.startsWith('+') && d.startsWith('55')) d = d.slice(2);
    return /^\d{10,11}$/.test(d) ? `+55${d}` : null;
  }
  if (type === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw) && raw.length <= 77 ? raw.toLowerCase() : null;
  if (type === 'aleatoria') return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(raw) ? raw.toLowerCase() : null;
  return null;
}

export function crc16(text) {
  let crc = 0xffff;
  for (const ch of text) {
    crc ^= ch.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

const tlv = (id, value) => id + String(value.length).padStart(2, '0') + value;
const plain = (text, max) => text.normalize('NFD').replace(/[^A-Za-z0-9 ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, max).trim();

/** Chaves cadastradas; a primeira é a principal. Aceita o formato antigo, de uma chave só. */
export const pixList = (store) => store.pixKeys ?? (store.pix ? [{ id: 'principal', label: '', ...store.pix }] : []);

/** Inclui ou altera uma chave. */
export function savePixKey(store, entry, primary = false) {
  const list = [...pixList(store)];
  const at = list.findIndex((k) => k.id === entry.id);
  if (at < 0) list.push(entry);
  else list[at] = entry;
  if (primary) list.sort((a, b) => (b.id === entry.id) - (a.id === entry.id));
  store.pixKeys = list;
  delete store.pix;
}

export function removePixKey(store, id) {
  store.pixKeys = pixList(store).filter((k) => k.id !== id);
  delete store.pix;
}

/** amount em centavos. */
export function pixPayload({ type, key, name, city }, amount) {
  const k = pixKey(type, key);
  if (!k || !plain(name, 25) || !plain(city, 15)) throw new Error('Configure a chave Pix, o nome e a cidade.');
  if (!(amount > 0)) throw new Error('Valor da cobrança inválido.');
  const body = tlv('00', '01') +
    tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', k)) +
    tlv('52', '0000') + tlv('53', '986') + tlv('54', (amount / 100).toFixed(2)) +
    tlv('58', 'BR') + tlv('59', plain(name, 25)) + tlv('60', plain(city, 15)) +
    tlv('62', tlv('05', '***')) + '6304';
  return body + crc16(body);
}
