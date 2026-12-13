export function idb<T>(
	store: 'handles' | 'drafts',
	mode: IDBTransactionMode,
	run: (store: IDBObjectStore) => IDBRequest<T>
) {
	return new Promise<T>((resolve, reject) => {
		const open = indexedDB.open(store === 'handles' ? 'vaalglass-folders' : 'vaalglass-builds', 1)
		open.onupgradeneeded = () => open.result.createObjectStore(store)
		open.onerror = () => reject(open.error)
		open.onsuccess = () => {
			try {
				const transaction = open.result.transaction(store, mode)
				const request = run(transaction.objectStore(store))
				transaction.oncomplete = () => resolve(request.result)
				transaction.onabort = () => reject(transaction.error)
			} catch (error) {
				reject(error)
			} finally {
				open.result.close()
			}
		}
	})
}
