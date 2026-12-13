import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { startChat, stopChat, watchLink } from "../lib/chatStore";
import { ipc } from "../lib/ipc";
import { useRoute } from "../lib/route";
import { onUnpaired, reconnectSync, startSync, stopSync, syncLooksDead } from "../lib/sync";
import { usePcPacer } from "../lib/talkSync";
import { useTalkKey } from "../lib/voiceStore";
import { isIPad, useIsMobile } from "../lib/mobile";

/* Each layout loads only its own code and stylesheets: an iPad never loads the PC pages, and the PC never loads the iPad's. */
const Arm = lazy(() => import("../pages/Arm").then((m) => ({ default: m.Arm })));
const Calendar = lazy(() => import("../pages/Calendar").then((m) => ({ default: m.Calendar })));
const Home = lazy(() => import("../pages/Home").then((m) => ({ default: m.Home })));
const Memory = lazy(() => import("../pages/Memory").then((m) => ({ default: m.Memory })));
const Settings = lazy(() => import("../pages/Settings").then((m) => ({ default: m.Settings })));
const StudyPC = lazy(() => import("../pages/study/StudyPC").then((m) => ({ default: m.StudyPC })));
const PhoneApp = lazy(() => import("../phone/PhoneApp").then((m) => ({ default: m.PhoneApp })));
const Pair = lazy(() => import("./Pair").then((m) => ({ default: m.Pair })));
const IPadApp = lazy(() => import("../ipad/IPadApp").then((m) => ({ default: m.IPadApp })));
const IPadPair = lazy(() => import("../ipad/IPadApp").then((m) => ({ default: m.IPadPair })));

export default function App() {
  const [paired, setPaired] = useState<boolean | null>(null);
  const route = useRoute();
  const mobile = useIsMobile();
  useTalkKey();
  usePcPacer();
  const refresh = useCallback(() => {
    void ipc.getSettings().then((s) => setPaired(s.paired));
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);
  useEffect(() => {
    if (!paired) return;
    const drop = () => setPaired(false);
    onUnpaired.add(drop);
    void startSync();
    void startChat();
    const unwatch = watchLink(async () => void (await reconnectSync()));
    const syncTick = setInterval(() => syncLooksDead() && void reconnectSync(), 15_000);
    return () => {
      unwatch();
      clearInterval(syncTick);
      onUnpaired.delete(drop);
      void stopSync();
      void stopChat();
    };
  }, [paired]);

  // the companion window opens pages here ("OPEN HOME", "PLAN")
  useEffect(() => {
    let off: (() => void) | undefined;
    void ipc.onNavigate((r) => (location.hash = "/" + r)).then((f) => (off = f));
    return () => off?.();
  }, []);

  if (paired === null) return null;
  return <Suspense fallback={null}>{pick()}</Suspense>;

  function pick() {
    if (!paired) return isIPad ? <IPadPair onPaired={() => setPaired(true)} /> : <Pair onPaired={() => setPaired(true)} />;
    if (isIPad) return <IPadApp />;
    if (mobile) return <PhoneApp onUnpaired={() => setPaired(false)} />;
    switch (route) {
      case "calendar":
        return <Calendar />;
      case "memory":
        return <Memory />;
      case "arm":
        return <Arm />;
      case "settings":
        return <Settings />;
      case "study":
        return <StudyPC />;
      default:
        return <Home />;
    }
  }
}
