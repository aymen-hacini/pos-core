import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./i18n";
import { App } from "./ui/App";
import { EDITION } from "./edition";
import { CustomerDisplay, isDisplayPage } from "./ui/display";

document.title = EDITION.name.fr;

// The customer screen is the same app in a second window: it only draws what the till sends.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isDisplayPage() ? <CustomerDisplay /> : <App />}
  </StrictMode>,
);
