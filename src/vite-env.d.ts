/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Mappls World publishable key (mpk_…). Never an msk_ secret key. */
  readonly VITE_MAPPLS_PUBLIC_KEY?: string
  /** MITHRA API origin for the Android app build (e.g. http://192.168.1.20:8787). Empty on the web. */
  readonly VITE_API_BASE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
