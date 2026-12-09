import { fileURLToPath } from "node:url";

/** @type {import('next').NextConfig} */
const config = {
  poweredByHeader: false,
  turbopack: { root: fileURLToPath(new URL(".", import.meta.url)) },
  serverExternalPackages: ["@electric-sql/pglite", "pg", "sharp", "nodemailer"],
  outputFileTracingExcludes: { "/*": ["./.nexus-local/**", "./.env*"] },
};

export default config;
