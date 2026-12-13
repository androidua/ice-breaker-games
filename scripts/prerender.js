// Renders the start screen to HTML at build time, so the page has its heading
// and text before any JavaScript runs: crawlers and link previews that don't
// run scripts used to get an empty <div>. React replaces this markup with the
// same markup when it loads, so there is one copy of the text, in src/.
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

export async function renderStartScreen() {
  const vite = await createServer({
    configFile: false,
    root: fileURLToPath(new URL("..", import.meta.url)),
    plugins: [react()],
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const { default: App } = await vite.ssrLoadModule("/src/App.jsx");
    return renderToString(createElement(App));
  } finally {
    await vite.close();
  }
}

const EMPTY_ROOT = '<div id="root"></div>';

export function prerenderStartScreen() {
  return {
    name: "prerender-start-screen",
    apply: "build",
    async transformIndexHtml(html) {
      if (!html.includes(EMPTY_ROOT)) throw new Error(`index.html must contain ${EMPTY_ROOT}`);
      const markup = await renderStartScreen();
      return html.replace(EMPTY_ROOT, () => `<div id="root">${markup}</div>`);
    },
  };
}
