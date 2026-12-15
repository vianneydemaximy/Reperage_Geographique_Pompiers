import { useEffect } from "react";
import { startAutoSave } from "./app/actions";
import { DialogHost } from "./components/Dialogs";
import { BuildingScreen } from "./screens/BuildingScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { SiteScreen } from "./screens/SiteScreen";
import { requestPersistentStorage } from "./services/db";
import { warmUp } from "./services/pipeline";
import { usePlanStore } from "./store/planStore";
import { useUiStore } from "./store/uiStore";

export function App() {
  const hasBuilding = usePlanStore((s) => s.building !== null);
  const { theme, busy, toast, siteFlow } = useUiStore();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const stop = startAutoSave();
    void requestPersistentStorage();
    // Préchargement d'OpenCV dans le worker pour gagner ~1 s sur la 1re photo.
    void warmUp().catch((e) => console.warn("Préchargement OpenCV impossible", e));
    return stop;
  }, []);

  return (
    <>
      {siteFlow ? <SiteScreen /> : hasBuilding ? <BuildingScreen /> : <HomeScreen />}
      <DialogHost />
      {busy && (
        <div className="busy" role="alert" aria-busy="true">
          <div className="box">
            <div className="spinner" /> {busy}
          </div>
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
