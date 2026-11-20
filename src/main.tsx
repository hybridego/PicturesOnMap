import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./styles/index.css";

window.addEventListener("error", (event) => {
  const err = event.error ?? event.message;
  window.__pomLastError = err;
  console.error("[window.error]", err);
});

window.addEventListener("unhandledrejection", (event) => {
  window.__pomLastError = event.reason;
  console.error("[window.unhandledrejection]", event.reason);
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
