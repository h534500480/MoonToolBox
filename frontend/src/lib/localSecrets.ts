// 功能说明：仅在用户主动保存时，将远程命令凭据加密保存在当前浏览器来源。
const DATABASE_NAME = "ros-platform-private-settings";
const STORE_NAME = "credentials";

interface CipherRecord {
  iv: number[];
  data: number[];
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

function readValue<T>(database: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(request.error);
  });
}

function writeValue(database: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(value, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

/** 密钥不可导出，但同源脚本仍能调用解密；它只能避免本地存储明文暴露。 */
export async function saveRemoteSecrets(value: { password: string; accessToken: string }): Promise<void> {
  if (!crypto.subtle || !globalThis.indexedDB) throw new Error("当前页面不支持安全的本机凭据保存");
  const database = await openDatabase();
  try {
    let key = await readValue<CryptoKey>(database, "key");
    if (!key) {
      key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      await writeValue(database, "key", key);
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key,
      new TextEncoder().encode(JSON.stringify(value)));
    await writeValue(database, "remote-command", { iv: [...iv], data: [...new Uint8Array(data)] } satisfies CipherRecord);
  } finally { database.close(); }
}

export async function loadRemoteSecrets(): Promise<{ password: string; accessToken: string } | null> {
  if (!crypto.subtle || !globalThis.indexedDB) return null;
  const database = await openDatabase();
  try {
    const key = await readValue<CryptoKey>(database, "key");
    const record = await readValue<CipherRecord>(database, "remote-command");
    if (!key || !record) return null;
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(record.iv) }, key,
      new Uint8Array(record.data));
    const parsed = JSON.parse(new TextDecoder().decode(plain));
    return typeof parsed?.password === "string" && typeof parsed?.accessToken === "string" ? parsed : null;
  } finally { database.close(); }
}
