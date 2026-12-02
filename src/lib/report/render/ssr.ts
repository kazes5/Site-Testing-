// OWNER: dev B (Phase 3).
// Next 14 compiles route handlers in the React Server Components layer, where importing
// react-dom/server is a build error ("You're importing a component that imports
// react-dom/server") and the bundled React lacks the internals the renderer needs. So the
// installed react-dom/server is loaded at runtime with Node's own require, outside webpack
// (resolved from the project root, where the server and the CLI run).
// The template's elements are plain objects (Symbol.for("react.element")), identical in the
// bundled and the installed React 18, and ReportDocument uses no hooks or context, so the
// installed renderer can render them.
import nodeModule from "module";
import path from "path";
import type { ReactElement } from "react";

type Renderer = { renderToStaticMarkup(element: ReactElement): string };
let renderer: Renderer | null = null;

// Inside a webpack bundle this is Node's real require. Webpack rewrites a direct
// createRequire(<anything but import.meta.url>) call to undefined, so createRequire is only
// used outside webpack (vitest, tsx/CLI).
declare const __non_webpack_require__: NodeRequire | undefined;

function outsideWebpackRequire(): NodeRequire {
  // Read through a variable so webpack doesn't try to statically resolve the call.
  const create = nodeModule.createRequire;
  const nodeRequire = create(path.join(process.cwd(), "package.json"));
  // tsconfig has "jsx": "preserve" (Next compiles JSX itself); esbuild-based runners (vitest,
  // tsx) then fall back to the classic runtime, which calls a global React.createElement.
  const g = globalThis as { React?: unknown };
  g.React ??= nodeRequire("react");
  return nodeRequire;
}

export function renderToStaticMarkup(element: ReactElement): string {
  if (!renderer) {
    const nodeRequire = typeof __non_webpack_require__ === "function" ? __non_webpack_require__ : outsideWebpackRequire();
    renderer = nodeRequire("react-dom/server") as Renderer;
  }
  return renderer.renderToStaticMarkup(element);
}
