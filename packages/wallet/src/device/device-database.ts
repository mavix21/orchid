export const deviceDatabaseName = "orchid-device";

export async function deviceMayHoldWallet(): Promise<boolean> {
  try {
    const databases = await indexedDB.databases();

    return databases.some(({ name }) => name === deviceDatabaseName);
  } catch {
    return true;
  }
}
