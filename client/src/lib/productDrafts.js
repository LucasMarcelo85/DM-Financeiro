const DB_NAME = 'dm-financeiro';
const STORE_NAME = 'product-drafts';
const DB_VERSION = 1;

function openDraftDatabase() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('Este navegador não oferece armazenamento local para rascunhos.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Não foi possível abrir o armazenamento de rascunhos.'));
  });
}

async function runDraftRequest(mode, key, value) {
  const database = await openDraftDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    const request = mode === 'readonly' ? store.get(key) : store.put(value, key);
    request.onerror = () => {
      database.close();
      reject(request.error || new Error('Não foi possível acessar o rascunho do produto.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('Não foi possível salvar o rascunho do produto.'));
    };
    transaction.oncomplete = () => {
      database.close();
      resolve(request.result);
    };
  });
}

export async function loadProductDraft(key) {
  return runDraftRequest('readonly', key);
}

export async function saveProductDraft(key, value) {
  await runDraftRequest('readwrite', key, value);
}

export async function removeProductDraft(key) {
  const database = await openDraftDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(key);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => reject(transaction.error || new Error('Não foi possível remover o rascunho salvo.'));
    transaction.onabort = () => reject(transaction.error || new Error('Não foi possível remover o rascunho salvo.'));
  });
}
