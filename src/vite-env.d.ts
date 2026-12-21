/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional Mappls proxy URL override; this is an endpoint, never a credential. */
  readonly VITE_MAPPLS_PROXY_BASE?: string
  /** MITHRA API origin for the Android app build (e.g. http://192.168.1.20:8787). Empty on the web. */
  readonly VITE_API_BASE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
