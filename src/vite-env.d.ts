/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DEFAULT_SHEET?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
