// Encrypted local store for settings, secrets and conversations.
//
// All records are encrypted with AES-GCM (256 bit) before they are written to IndexedDB.
// The AES key is either
//   - "device":   a non-extractable WebCrypto key persisted in IndexedDB (raw key bytes can never be read by script), or
//   - "password": derived from a master password with PBKDF2-SHA256 and only kept in memory while unlocked.
// The key never leaves this module; .NET only exchanges plaintext JSON strings while the store is unlocked.

const DbName = 'AiSidekickChat';
const DbVersion = 1;
const MetaStore = 'meta';
const DataStores = ['settings', 'conversations'];
const VaultKey = 'vault';
const DeviceKeyKey = 'deviceKey';
const Pbkdf2Iterations = 600000;
const CheckValue = 'AiSidekickChat-vault-check';

let db = null;
let currentKey = null;

function request(req) {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function transactionDone(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
    });
}

async function openDb() {
    if (db) {
        return db;
    }
    const req = indexedDB.open(DbName, DbVersion);
    req.onupgradeneeded = () => {
        const upgradeDb = req.result;
        if (!upgradeDb.objectStoreNames.contains(MetaStore)) {
            upgradeDb.createObjectStore(MetaStore);
        }
        for (const name of DataStores) {
            if (!upgradeDb.objectStoreNames.contains(name)) {
                upgradeDb.createObjectStore(name, { keyPath: 'id' });
            }
        }
    };
    db = await request(req);
    db.onversionchange = () => { db.close(); db = null; };
    return db;
}

async function getMeta(key) {
    const database = await openDb();
    return request(database.transaction(MetaStore, 'readonly').objectStore(MetaStore).get(key));
}

function assertStore(store) {
    if (!DataStores.includes(store)) {
        throw new Error(`Unknown store '${store}'`);
    }
}

function assertUnlocked() {
    if (!currentKey) {
        throw new Error('Store is locked');
    }
}

async function encryptWith(key, text) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
    return { iv, data: new Uint8Array(data) };
}

async function decryptWith(key, iv, data) {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return new TextDecoder().decode(plain);
}

function generateDeviceKey() {
    // extractable = false: the raw key material cannot be exported by any script.
    return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function derivePasswordKey(password, salt, iterations) {
    const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
        { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']);
}

async function buildVault(mode, password) {
    if (mode === 'password') {
        if (!password) {
            throw new Error('Password required');
        }
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const key = await derivePasswordKey(password, salt, Pbkdf2Iterations);
        const check = await encryptWith(key, CheckValue);
        return { key, deviceKey: null, vault: { mode, salt, iterations: Pbkdf2Iterations, check } };
    }
    const key = await generateDeviceKey();
    const check = await encryptWith(key, CheckValue);
    return { key, deviceKey: key, vault: { mode: 'device', check } };
}

async function verifyKey(key, vault) {
    try {
        return (await decryptWith(key, vault.check.iv, vault.check.data)) === CheckValue;
    } catch {
        return false;
    }
}

/** Returns { exists, mode } of the vault. */
export async function getStatus() {
    const vault = await getMeta(VaultKey);
    return { exists: !!vault, mode: vault?.mode ?? null, isUnlocked: !!currentKey };
}

/** Creates a new, empty vault in device mode and unlocks it. */
export async function createDeviceVault() {
    const database = await openDb();
    const built = await buildVault('device', null);
    const tx = database.transaction(MetaStore, 'readwrite');
    tx.objectStore(MetaStore).put(built.vault, VaultKey);
    tx.objectStore(MetaStore).put(built.deviceKey, DeviceKeyKey);
    await transactionDone(tx);
    currentKey = built.key;
}

/** Unlocks a device-mode vault. Returns false if the device key is missing or invalid. */
export async function unlockDevice() {
    const vault = await getMeta(VaultKey);
    const key = await getMeta(DeviceKeyKey);
    if (!vault || vault.mode !== 'device' || !key || !(await verifyKey(key, vault))) {
        return false;
    }
    currentKey = key;
    return true;
}

/** Unlocks a password-mode vault. Returns false if the password is wrong. */
export async function unlockPassword(password) {
    const vault = await getMeta(VaultKey);
    if (!vault || vault.mode !== 'password') {
        return false;
    }
    const key = await derivePasswordKey(password, vault.salt, vault.iterations);
    if (!(await verifyKey(key, vault))) {
        return false;
    }
    currentKey = key;
    return true;
}

/** Forgets the in-memory key. Only meaningful in password mode. */
export function lock() {
    currentKey = null;
}

/**
 * Re-encrypts all records with a new key for the given mode ('device' or 'password').
 * Requires an unlocked store. All records are re-written in a single transaction.
 */
export async function changeMode(mode, password) {
    assertUnlocked();
    const database = await openDb();

    const plainRecords = [];
    for (const store of DataStores) {
        const records = await request(database.transaction(store, 'readonly').objectStore(store).getAll());
        for (const record of records) {
            plainRecords.push({ store, id: record.id, json: await decryptWith(currentKey, record.iv, record.data) });
        }
    }

    const built = await buildVault(mode, password);
    const encrypted = [];
    for (const record of plainRecords) {
        const { iv, data } = await encryptWith(built.key, record.json);
        encrypted.push({ store: record.store, value: { id: record.id, iv, data } });
    }

    const tx = database.transaction([MetaStore, ...DataStores], 'readwrite');
    for (const record of encrypted) {
        tx.objectStore(record.store).put(record.value);
    }
    tx.objectStore(MetaStore).put(built.vault, VaultKey);
    if (built.deviceKey) {
        tx.objectStore(MetaStore).put(built.deviceKey, DeviceKeyKey);
    } else {
        tx.objectStore(MetaStore).delete(DeviceKeyKey);
    }
    await transactionDone(tx);
    currentKey = built.key;
}

export async function put(store, id, json) {
    assertStore(store);
    assertUnlocked();
    const { iv, data } = await encryptWith(currentKey, json);
    const database = await openDb();
    const tx = database.transaction(store, 'readwrite');
    tx.objectStore(store).put({ id, iv, data });
    await transactionDone(tx);
}

export async function get(store, id) {
    assertStore(store);
    assertUnlocked();
    const database = await openDb();
    const record = await request(database.transaction(store, 'readonly').objectStore(store).get(id));
    return record ? decryptWith(currentKey, record.iv, record.data) : null;
}

export async function getAll(store) {
    assertStore(store);
    assertUnlocked();
    const database = await openDb();
    const records = await request(database.transaction(store, 'readonly').objectStore(store).getAll());
    const result = [];
    for (const record of records) {
        result.push(await decryptWith(currentKey, record.iv, record.data));
    }
    return result;
}

export async function remove(store, id) {
    assertStore(store);
    const database = await openDb();
    const tx = database.transaction(store, 'readwrite');
    tx.objectStore(store).delete(id);
    await transactionDone(tx);
}

/** Deletes the whole database including keys. */
export async function wipe() {
    currentKey = null;
    if (db) {
        db.close();
        db = null;
    }
    await new Promise((resolve, reject) => {
        const req = indexedDB.deleteDatabase(DbName);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
        req.onblocked = () => resolve();
    });
}

/** Asks the browser to not evict the data under storage pressure. */
export async function requestPersistence() {
    if (navigator.storage?.persist) {
        try {
            return await navigator.storage.persist();
        } catch {
            return false;
        }
    }
    return false;
}
