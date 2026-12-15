import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import "./app/style.css";
import "./app/update.css";
import "./app/studio.css";

import {recordFailure} from "./features/diagnostics/commands";
window.addEventListener("error",recordFailure);
window.addEventListener("unhandledrejection",recordFailure);
createRoot(document.getElementById("root")!).render(<App />);
import "./app/controls.css";
import "./app/window.css";
