// Hooks de module pour tester la VRAIE route client-acces hors ligne :
//  (1) "@supabase/supabase-js" → mock local ;
//  (2) "@/lib/verify-admin"    → mock local ;
//  (3) "next/server"           → mock local ;
//  (4) la route .js (CJS par défaut dans ce projet) forcée en ESM.
import { readFile } from "node:fs/promises";

const SUPA_MOCK = new URL("./supabase-mock.mjs", import.meta.url).href;
const VERIFY_MOCK = new URL("./verify-admin-mock.mjs", import.meta.url).href;
const NEXT_MOCK = new URL("./next-server-mock.mjs", import.meta.url).href;

export async function resolve(specifier, context, next) {
  if (specifier === "@supabase/supabase-js") return { url: SUPA_MOCK, shortCircuit: true };
  if (specifier === "@/lib/verify-admin") return { url: VERIFY_MOCK, shortCircuit: true };
  if (specifier === "next/server") return { url: NEXT_MOCK, shortCircuit: true };
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (url.includes("/app/api/client-acces/") && url.endsWith("/route.js")) {
    const source = await readFile(new URL(url), "utf8");
    return { format: "module", source, shortCircuit: true };
  }
  return next(url, context);
}
