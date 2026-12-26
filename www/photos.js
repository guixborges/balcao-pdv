// Fotos dos produtos. Ficam no IndexedDB (comporta muito mais que o localStorage)
// e são carregadas para a memória ao abrir o app, para as telas desenharem na hora.

export const photos = new Map(); // id do produto -> "data:image/jpeg;base64,..."

const STORE = 'fotos';
const SIZE = 600;

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

function open() {
  const request = indexedDB.open('balcao-fotos', 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  return done(request);
}

async function write(change) {
  const db = await open();
  const tx = db.transaction(STORE, 'readwrite');
  change(tx.objectStore(STORE));
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}

const valid = (url) => typeof url === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url);

export async function loadPhotos() {
  const db = await open();
  const store = db.transaction(STORE).objectStore(STORE);
  const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
  keys.forEach((key, i) => photos.set(key, values[i]));
  db.close();
}

/** url null apaga a foto. */
export async function setPhoto(id, url) {
  await write((store) => (url ? store.put(url, id) : store.delete(id)));
  if (url) photos.set(id, url);
  else photos.delete(id);
}

/** Troca todas as fotos (restauração de backup). */
export async function replacePhotos(byId) {
  const entries = Object.entries(byId).filter(([, url]) => valid(url));
  await write((store) => {
    store.clear();
    for (const [id, url] of entries) store.put(url, id);
  });
  photos.clear();
  for (const [id, url] of entries) photos.set(id, url);
}

/** Corta no centro em quadrado e reduz: uma foto de câmera cai de vários MB para dezenas de KB. */
export async function resizePhoto(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(SIZE, side);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // fundo para imagens com transparência
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.8);
}
