import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { LanguageProvider } from "./lib/i18n";
import { installRemoteApi } from "./lib/remote-api";
import { installPhoneFit } from "./lib/phone-fit";
import "./styles/theme-december-03.css";
import "./styles/neutral.css";

installRemoteApi();
installPhoneFit();

ReactDOM.createRoot(
  document.getElementById("root")!
).render(
  <React.StrictMode>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </React.StrictMode>
);
