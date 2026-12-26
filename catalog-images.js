// Catálogo com fotos: páginas em imagem, para o cliente ver direto na conversa do WhatsApp.
import { money } from './core.js';
import { catalogGroups } from './catalog.js';

const W = 1080;
const H = 1620;
const PER_PAGE = 6;
const CARD_W = 495;
const CARD_H = 450;
const PHOTO_H = 300;

function image(url) {
  const img = new Image();
  img.src = url;
  return img.decode().then(() => img, () => null);
}

/** Quebra em no máximo `max` linhas; a última ganha reticências se não couber. */
function lines(ctx, text, width, max) {
  const out = [''];
  for (const word of text.split(' ')) {
    const last = out[out.length - 1];
    const next = last ? `${last} ${word}` : word;
    if (!last || ctx.measureText(next).width <= width || out.length === max) out[out.length - 1] = next;
    else out.push(word);
  }
  return out.map((line) => {
    if (ctx.measureText(line).width <= width) return line;
    while (line && ctx.measureText(`${line}…`).width > width) line = line.slice(0, -1);
    return `${line}…`;
  });
}

async function card(ctx, product, photo, x, y) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, CARD_W, CARD_H, 24);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.clip();
  const img = photo && (await image(photo));
  if (img) {
    // a foto é quadrada: recorta a faixa central para preencher a área
    const h = img.width * (PHOTO_H / CARD_W);
    ctx.drawImage(img, 0, (img.height - h) / 2, img.width, h, x, y, CARD_W, PHOTO_H);
  } else {
    ctx.fillStyle = '#e3efeb';
    ctx.fillRect(x, y, CARD_W, PHOTO_H);
    ctx.fillStyle = '#0f5c4a';
    ctx.font = 'bold 120px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(product.name.charAt(0).toUpperCase(), x + CARD_W / 2, y + PHOTO_H / 2 + 42);
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1d2321';
  ctx.font = '32px sans-serif';
  lines(ctx, product.name, CARD_W - 40, 2).forEach((line, i) => ctx.fillText(line, x + 20, y + PHOTO_H + 42 + i * 36));
  ctx.fillStyle = '#0f5c4a';
  ctx.font = 'bold 38px sans-serif';
  ctx.fillText(money(product.price) + (product.unit === 'kg' ? '/kg' : ''), x + 20, y + CARD_H - 20);
  ctx.restore();
}

/** Devolve um File JPEG por página, com 6 produtos cada, na ordem das categorias. */
export async function catalogImages(state, photos) {
  const products = catalogGroups(state).flatMap((g) => g.products);
  const pages = Math.ceil(products.length / PER_PAGE);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const files = [];
  for (let page = 0; page < pages; page++) {
    ctx.fillStyle = '#f4f5f3';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#0f5c4a';
    ctx.fillRect(0, 0, W, 150);
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 54px sans-serif';
    ctx.fillText(lines(ctx, state.store.name, W - 80, 1)[0], W / 2, 80);
    ctx.font = '30px sans-serif';
    ctx.fillText(pages > 1 ? `Catálogo · página ${page + 1} de ${pages}` : 'Catálogo', W / 2, 126);
    const items = products.slice(page * PER_PAGE, (page + 1) * PER_PAGE);
    for (const [i, p] of items.entries()) {
      await card(ctx, p, photos.get(p.id), 30 + (i % 2) * (CARD_W + 30), 180 + Math.floor(i / 2) * (CARD_H + 25));
    }
    ctx.fillStyle = '#66706c';
    ctx.textAlign = 'center';
    ctx.font = '32px sans-serif';
    const contact = state.store.catalog?.phone || state.store.phone;
    ctx.fillText(contact ? `Peça pelo WhatsApp ${contact}` : 'Faça seu pedido respondendo esta mensagem', W / 2, H - 30);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
    files.push(new File([blob], `catalogo-${page + 1}.jpg`, { type: 'image/jpeg' }));
  }
  return files;
}
