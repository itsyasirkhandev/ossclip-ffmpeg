import React from "react";
import ReactDOM from "react-dom/client";
import "@fontsource-variable/inter";
import { App } from "./App";
import "./index.css";
import "./motion.css";
import "./responsive.css";

const root = ReactDOM.createRoot(document.getElementById("root")!);
let mountKey = 0;
function renderApp() {
  mountKey += 1;
  root.render(
    <React.StrictMode>
      <App key={mountKey} />
    </React.StrictMode>,
  );
}
window.addEventListener("ossclip:reload-production", renderApp);
renderApp();
