import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { Route, Routes, useLocation } from "react-router-dom";

import { useApp } from "./context";
import CarDetail from "./pages/CarDetail";
import CarForm from "./pages/CarForm";
import Cars from "./pages/Cars";
import Calendar from "./pages/Calendar";
import ClientDetail from "./pages/ClientDetail";
import ClientForm from "./pages/ClientForm";
import Clients from "./pages/Clients";
import ContractDetail from "./pages/ContractDetail";
import ContractForm from "./pages/ContractForm";
import FeeForm from "./pages/FeeForm";
import LateFees from "./pages/LateFees";
import Contracts from "./pages/Contracts";
import SaleDetail from "./pages/SaleDetail";
import SaleForm from "./pages/SaleForm";
import Sales from "./pages/Sales";
import Dashboard from "./pages/Dashboard";
import PaymentForm from "./pages/PaymentForm";
import Rules from "./pages/Rules";
import Settings from "./Settings";
import Sidebar from "./Sidebar";
import ErrorBoundary from "./ErrorBoundary";
import { errorMessage, logInfo, UNHANDLED } from "./errors";
import Modal from "./Modal";
import Updates, { UpdateNotes, VERSIONS } from "./pages/Updates";
import UpdatePrompt from "./UpdatePrompt";
import { useUpdate } from "./updateCheck";

export default function App() {
  const { t } = useApp();
  const { pathname } = useLocation();
  const [settings, setSettings] = useState(false);
  const [rules, setRules] = useState(false);
  const { update, asking, ask, dismiss } = useUpdate();
  // The version whose notes pop up on its first open, until closed.
  const [fresh, setFresh] = useState<string | null>(null);
  // An error no screen handled — a failed load, a button whose work threw —
  // shown here rather than lost, so the staff know the last step did not happen.
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const show = (reason: unknown) => setFailure(errorMessage(reason, t, UNHANDLED));
    const onRejection = (event: PromiseRejectionEvent) => show(event.reason);
    const onError = (event: ErrorEvent) => show(event.error ?? event.message);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    return () => {
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  }, [t]);

  // The first open of a new version shows what changed in it, once.
  useEffect(() => {
    getVersion().then((version) => {
      logInfo(`started ${version}`);
      if (localStorage.getItem("seenVersion") === version) return;
      localStorage.setItem("seenVersion", version);
      if (VERSIONS.includes(version)) setFresh(version);
    }, () => {});
  }, []);
  return (
    <div className="app-shell">
      <Sidebar
        rulesOpen={rules}
        onOpenRules={() => setRules(true)}
        onOpenSettings={() => setSettings(true)}
        updateVersion={update?.version ?? null}
        onOpenUpdate={ask}
      />
      <div className="app-content">
        <main>
        {failure && (
          <div className="flash crash" role="alert">
            <p>
              {failure}
            </p>
            <button type="button" className="ghost" onClick={() => setFailure(null)}>
              {t("close")}
            </button>
          </div>
        )}
        {/* Keyed on the path so every screen is drawn fresh, and the eye is
            told a new page arrived rather than having to read the heading.
            Updates is one screen whichever version is open: redrawn, its rail
            would have no marker to slide. */}
        <div className="route" key={pathname.startsWith("/updates") ? "/updates" : pathname}>
          {/* Keyed with the route, so leaving a broken screen clears it. */}
          <ErrorBoundary t={t}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/calendar" element={<Calendar />} />
            <Route path="/clients" element={<Clients />} />
            <Route path="/clients/:id" element={<ClientDetail />} />
            <Route path="/clients/:id/edit" element={<ClientForm />} />
            <Route path="/cars" element={<Cars />} />
            <Route path="/cars/:id" element={<CarDetail />} />
            <Route path="/cars/:id/edit" element={<CarForm />} />
            <Route path="/contracts" element={<Contracts />} />
            <Route path="/contracts/new" element={<ContractForm />} />
            <Route path="/contracts/:id" element={<ContractDetail />} />
            <Route path="/contracts/:id/fees/:type" element={<FeeForm />} />
            <Route path="/contracts/:id/late-fees/:kind" element={<LateFees />} />
            <Route path="/sales" element={<Sales />} />
            <Route path="/sales/new" element={<SaleForm />} />
            <Route path="/sales/:id" element={<SaleDetail />} />
            <Route path="/sales/:id/edit" element={<SaleForm />} />
            <Route path="/installments/:id/pay" element={<PaymentForm />} />
            <Route path="/rules" element={<Rules />} />
            <Route path="/updates" element={<Updates />} />
            <Route path="/updates/:version" element={<Updates />} />
            {/* Any other address says so, instead of an empty page. */}
            <Route path="*" element={<p>{t("not_found")}</p>} />
          </Routes>
          </ErrorBoundary>
        </div>
        </main>
      </div>
      {settings && <Settings onClose={() => setSettings(false)} />}
      {rules && (
        <Modal onClose={() => setRules(false)}>
          <Rules onDone={() => setRules(false)} />
        </Modal>
      )}
      {fresh && (
        <Modal onClose={() => setFresh(null)}>
          <UpdateNotes version={fresh} sidebar />
        </Modal>
      )}
      {update && asking && <UpdatePrompt update={update} onClose={dismiss} />}
    </div>
  );
}
