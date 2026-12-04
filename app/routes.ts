import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("auth/login", "routes/auth-login.tsx"),
  route("auth/logout", "routes/auth-logout.tsx"),
  route("vaults/:vaultName/secrets", "routes/vault-secrets.tsx"),
  route("vaults/:vaultName/secrets/:secretName", "routes/secret-edit.tsx"),
] satisfies RouteConfig;
