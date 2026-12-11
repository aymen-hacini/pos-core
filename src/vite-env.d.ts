/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_EDITION?: string;
  /** Supabase project for cloud sync (public URL and anon key; not secrets). */
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
}
