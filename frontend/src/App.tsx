import { useCallback, useState } from "react";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import { Illustration } from "./art";
import Analytics from "./pages/Analytics";
import Incidents from "./pages/Incidents";
import Investigation from "./pages/Investigation";
import LogExplorer from "./pages/LogExplorer";
import Overview from "./pages/Overview";
import Runbooks from "./pages/Runbooks";
import Settings from "./pages/Settings";
import { Shell } from "./shell";
import { Empty, Panel, ToastContext } from "./ui";

export default function App() {
  const [toasts, setToasts] = useState<{ id: number; text: string; tone: string }[]>([]);
  const location = useLocation();
  const toast = useCallback((text: string, tone: "ok" | "error" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "error" ? 8000 : 3500);
  }, []);

  return (
    <ToastContext.Provider value={toast}>
      <Shell>
        <div className="page" key={location.pathname.split("/")[1]}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/incidents" element={<Incidents />} />
            <Route path="/incidents/:id" element={<Investigation />} />
            <Route path="/logs/:id?" element={<LogExplorer />} />
            <Route path="/runbooks/:id?" element={<Runbooks />} />
            <Route path="/analytics" element={<Analytics />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Panel><Empty title="Page not found" art={<Illustration scene="broken" />}><Link to="/">Go to the overview</Link></Empty></Panel>} />
          </Routes>
        </div>
      </Shell>
      <div className="toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className={t.tone}>{t.text}</div>)}</div>
    </ToastContext.Provider>
  );
}
