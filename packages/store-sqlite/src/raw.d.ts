// Migration SQL is bundled as text by Vite (electron-vite and Vitest both support `?raw`).
declare module '*.sql?raw' {
  const sql: string;
  export default sql;
}
