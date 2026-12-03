// Azure Key Vault naming rules: 3-24 characters, letters, digits and hyphens,
// starts with a letter, ends with a letter or digit, no consecutive hyphens.
// Checking this before building a URL also keeps requests on *.vault.azure.net.
const VAULT_NAME = /^[a-zA-Z](?!.*--)[a-zA-Z0-9-]{1,22}[a-zA-Z0-9]$/;

export function isValidVaultName(name: string): boolean {
  return VAULT_NAME.test(name);
}

// Secret names: 1-127 characters, letters, digits and hyphens.
const SECRET_NAME = /^[a-zA-Z0-9-]{1,127}$/;

export function isValidSecretName(name: string): boolean {
  return SECRET_NAME.test(name);
}
