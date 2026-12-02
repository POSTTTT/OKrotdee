import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { Link, NavLink, Route, Routes, useLocation } from "react-router-dom";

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
import Dashboard from "./pages/Dashboard";
import PaymentForm from "./pages/PaymentForm";
import Rules from "./pages/Rules";
import Settings from "./Settings";
import ErrorBoundary from "./ErrorBoundary";
import { errorMessage, logInfo, UNHANDLED } from "./errors";
import Modal from "./Modal";
import Updates, { UpdateNotes, VERSIONS } from "./pages/Updates";
import UpdatePrompt from "./UpdatePrompt";

export default function App() {
  const { t } = useApp();
  const { pathname } = useLocation();
  const [settings, setSettings] = useState(false);
  const [rules, setRules] = useState(false);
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
  const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? "on" : "");

  return (
    <>
      <header>
        <Link className="brand" to="/">
          {t("app_name")}
        </Link>
        <nav>
          <NavLink to="/" end className={navClass}>
            {t("dashboard")}
          </NavLink>
          <NavLink to="/calendar" className={navClass}>
            {t("calendar")}
          </NavLink>
          <NavLink to="/clients" className={navClass}>
            {t("clients")}
          </NavLink>
          <NavLink to="/cars" className={navClass}>
            {t("cars")}
          </NavLink>
          <NavLink to="/contracts" className={navClass}>
            {t("contracts")}
          </NavLink>
          {/* The rules open over the screen in use, like settings; the link
              still names the page for anyone who opens it by address. */}
          <NavLink
            to="/rules"
            className={rules ? "on" : ""}
            onClick={(event) => {
              event.preventDefault();
              setRules(true);
            }}
          >
            {t("rules")}
          </NavLink>
        </nav>
        <span className="side">
          {/* Settings is upkeep, not a place in the shop's day: it opens over
              whatever screen the staff are on and closes back onto it. */}
          <button className="ghost" onClick={() => setSettings(true)}>
            {t("settings")}
          </button>
        </span>
      </header>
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
            told a new page arrived rather than having to read the heading. */}
        <div className="route" key={pathname}>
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
            <Route path="/installments/:id/pay" element={<PaymentForm />} />
            <Route path="/rules" element={<Rules />} />
            <Route path="/updates" element={<Updates />} />
            <Route path="/updates/:version" element={<Updates />} />
          </Routes>
          </ErrorBoundary>
        </div>
      </main>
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
      <UpdatePrompt />
    </>
  );
}
