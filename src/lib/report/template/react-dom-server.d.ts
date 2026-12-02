// Minimal types for react-dom/server: @types/react-dom is not installed, and the report template is
// rendered with renderToStaticMarkup (HTML export, specimen script, unit tests). Remove this file if
// @types/react-dom is added (identical declarations would merge harmlessly as overloads anyway).
declare module "react-dom/server" {
  import type { ReactElement } from "react";
  export function renderToStaticMarkup(element: ReactElement): string;
  export function renderToString(element: ReactElement): string;
}
