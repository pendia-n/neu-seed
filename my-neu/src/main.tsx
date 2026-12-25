import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";
import { SharedGarden } from "./SharedGarden";
const link = new URLSearchParams(location.search).get("garden");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {link ? <SharedGarden link={link}/> : <App />}
  </StrictMode>,
);

if ("serviceWorker" in navigator)
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
