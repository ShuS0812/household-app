import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
// Demo build (VITE_DEMO=1): no database library, sample data, local storage only.
export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(new Date().toISOString()) },
  resolve: process.env.VITE_DEMO
    ? { alias: { '@supabase/supabase-js': fileURLToPath(new URL('./src/stubs/supabase.js', import.meta.url)) } }
    : {},
});
