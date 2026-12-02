import { AnimatePresence, motion } from "framer-motion";
import { useEffect } from "react";
import TopBar from "./components/TopBar";
import Toasts from "./components/Toasts";
import { PageSkeleton } from "./components/ui";
import AnalysisPage from "./pages/AnalysisPage";
import ExportPage from "./pages/ExportPage";
import ImpactsPage from "./pages/ImpactsPage";
import QuestionsPage from "./pages/QuestionsPage";
import ReviewPage from "./pages/ReviewPage";
import UnderstandPage from "./pages/UnderstandPage";
import UploadPage from "./pages/UploadPage";
import VerifyArtworkPage from "./pages/VerifyArtworkPage";
import { useApp } from "./store/useApp";

export default function App() {
  const { step, project, loadConfig, syncFromHash } = useApp();

  useEffect(() => {
    void loadConfig();
    syncFromHash();
    const onPop = () => syncFromHash();
    window.addEventListener("popstate", onPop);
    window.addEventListener("hashchange", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("hashchange", onPop);
    };
  }, [loadConfig, syncFromHash]);

  const needsProject = step !== "upload";
  let page;
  if (needsProject && !project) page = <PageSkeleton />;
  else if (step === "upload") page = <UploadPage />;
  else if (step === "analysis") page = <AnalysisPage />;
  else if (step === "verify") page = <VerifyArtworkPage />;
  else if (step === "understand") page = <UnderstandPage />;
  else if (step === "impacts") page = <ImpactsPage />;
  else if (step === "questions") page = <QuestionsPage />;
  else if (step === "review") page = <ReviewPage />;
  else page = <ExportPage />;

  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 btn-ghost">
        Skip to content
      </a>
      <TopBar />
      <AnimatePresence mode="wait">
        <motion.main
          id="main"
          key={step}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.22, ease: "easeOut" }}
        >
          {page}
        </motion.main>
      </AnimatePresence>
      <Toasts />
    </div>
  );
}
