export const deviceDatabaseName = "orchid-device";

const probeDatabaseName = "orchid-device-probe";

export async function deviceMayHoldWallet(): Promise<boolean> {
  try {
    const databases = await indexedDB.databases();

    return databases.some(({ name }) => name === deviceDatabaseName);
  } catch {
    return true;
  }
}

export function deviceStorageOpens(): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(probeDatabaseName);

      request.addEventListener("success", () => {
        request.result.close();
        indexedDB.deleteDatabase(probeDatabaseName);
        resolve(true);
      });
      request.addEventListener("error", () => resolve(false));
      request.addEventListener("blocked", () => resolve(false));
    } catch {
      resolve(false);
    }
  });
}
