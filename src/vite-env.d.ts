/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of cctv-api including `/api/v1`. */
  readonly VITE_API_BASE_URL?: string;
  /** Product name shown in the shell and document titles. */
  readonly VITE_APP_NAME?: string;
  /** Development only: `"true"` serves the API from MSW mocks. */
  readonly VITE_ENABLE_MOCKS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
