import path from "node:path";

// Where the app keeps its files: saved secret lists (<vault>.json), recent vaults
// (_recent.json) and the sign-in token cache (_auth.json). Names starting with
// "_" can never be vault names. In Docker this is the /data volume.
export const CACHE_DIR = path.resolve(process.env.KEYVAULT_CACHE_DIR ?? ".cache/keyvault");
