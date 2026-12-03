import { createRoot } from "react-dom/client";
import "../vendor/dsh/theme/base.css";
import "../vendor/dsh/theme/design-platform.css";
import "../vendor/dsh/theme/gradient-shadow-text.css";
import "../vendor/dsh/theme/corner-shape.css";
import "../vendor/dsh/theme/scrollbar.css";
import "../vendor/dsh/theme/focus.css";
import "../vendor/dsh/theme/shiki.css";
import "./app.css";
import { App } from "./App.tsx";

const dark = window.matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => {
  if (dark.matches) document.body.setAttribute("data-ds-dark-theme", "");
  else document.body.removeAttribute("data-ds-dark-theme");
};
applyTheme();
dark.addEventListener("change", applyTheme);
if (/Mac/.test(navigator.platform)) document.documentElement.dataset.platform = "darwin";

createRoot(document.getElementById("root")!).render(<App />);
